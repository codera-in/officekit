//! System Stats, the resource overview and the support summary, read by the app itself on macOS
//! (`GET /api/system/metrics`, `/resources` and `/info`). Python keeps the same three for agents and other systems;
//! the field names and limits here follow its response models in `app.py`. Nothing is sampled in the background:
//! rates cover the time since the page last asked.
use crate::system_native::{self as native, Interface, Memory, Ticks};
use regex::Regex;
use serde_json::{json, Map, Value};
use std::collections::BTreeMap;
use std::sync::{LazyLock, Mutex, MutexGuard, PoisonError};
use std::time::{Duration, Instant};

const CACHE: Duration = Duration::from_secs(1);
const CPU_SAMPLE: Duration = Duration::from_millis(100);
const TOOL_LIMIT: Duration = Duration::from_secs(2);
const TOOL_BYTES: u64 = 1024 * 1024;
/// `system_profiler` takes about a second and battery health changes over months.
const CAPACITY_CACHE: Duration = Duration::from_secs(30 * 60);
const GIB: f64 = 1024.0 * 1024.0 * 1024.0;
const MAX_VOLUMES: usize = 8;
const MAX_ACCESSORIES: usize = 12;
/// The connected devices change when someone connects or leaves; a profiler read takes about a second.
const DEVICES_CACHE: Duration = Duration::from_secs(20);
const MAX_WORKERS: u64 = 32;

pub fn locked<T>(mutex: &Mutex<T>) -> MutexGuard<'_, T> {
    mutex.lock().unwrap_or_else(PoisonError::into_inner)
}

pub fn round(value: f64, digits: i32) -> f64 {
    let scale = 10_f64.powi(digits);
    (value * scale).round() / scale
}

fn share(part: u64, whole: u64) -> Option<f64> {
    (whole > 0).then(|| round((part as f64 / whole as f64 * 100.0).clamp(0.0, 100.0), 1))
}

/// Printable text of at most `limit` characters, or `None`.
fn label(value: &Value, limit: usize) -> Option<String> {
    let text = value.as_str()?.trim();
    let valid = !text.is_empty() && !text.chars().any(char::is_control);
    valid.then(|| text.chars().take(limit).collect())
}

fn within(value: Option<f64>, low: f64, high: f64, digits: i32) -> Option<f64> {
    value
        .filter(|value| (low..=high).contains(value))
        .map(|value| round(value, digits))
}

pub fn captured_now() -> String {
    chrono::Utc::now().to_rfc3339_opts(chrono::SecondsFormat::Micros, false)
}

// ---------------------------------------------------------------------------
// Processor
// ---------------------------------------------------------------------------

/// User, system, idle and nice ticks between two readings. The counters wrap at 32 bits.
fn elapsed(before: Ticks, after: Ticks) -> [u64; 4] {
    std::array::from_fn(|at| u64::from(after[at].wrapping_sub(before[at])))
}

fn busy_percent(before: Ticks, after: Ticks) -> Option<f64> {
    let ticks = elapsed(before, after);
    let total: u64 = ticks.iter().sum();
    share(total - ticks[2], total)
}

fn cpu_split(before: Ticks, after: Ticks) -> Option<Value> {
    let [user, system, idle, nice] = elapsed(before, after);
    let total = user + system + idle + nice;
    Some(json!({
        "user_percent": share(user + nice, total)?,
        "system_percent": share(system, total)?,
        "idle_percent": share(idle, total)?,
    }))
}

/// The processor load over a tenth of a second, for a first reading with nothing to compare to.
fn sampled_cpu() -> Option<f64> {
    let before = native::cpu_ticks()?;
    std::thread::sleep(CPU_SAMPLE);
    busy_percent(before, native::cpu_ticks()?)
}

fn cpu_topology() -> Option<Value> {
    let model = label(
        &Value::String(native::sysctl_text("machdep.cpu.brand_string")?),
        64,
    )?;
    let cores = |level: u8| {
        native::sysctl_number(&format!("hw.perflevel{level}.logicalcpu"))
            .filter(|count| (1..=256).contains(count))
    };
    Some(json!({
        "model": model, "performance_cores": cores(0), "efficiency_cores": cores(1),
    }))
}

fn graphics() -> Option<Value> {
    let accelerators = native::registry("IOAccelerator", &["PerformanceStatistics"]);
    let percent = |stats: &Value, key: &str| within(stats[key].as_f64(), 0.0, 100.0, 1);
    accelerators.iter().find_map(|accelerator| {
        let stats = &accelerator["PerformanceStatistics"];
        let values = [
            "Device Utilization %",
            "Renderer Utilization %",
            "Tiler Utilization %",
        ]
        .map(|key| percent(stats, key));
        values.iter().any(Option::is_some).then(|| {
            json!({
                "utilization_percent": values[0],
                "renderer_percent": values[1],
                "tiler_percent": values[2],
            })
        })
    })
}

fn graphics_model() -> Option<Value> {
    let entries = native::registry("AGXAccelerator", &["model", "gpu-core-count"]);
    let entry = entries.first()?;
    let model = label(&entry["model"], 48);
    let cores = entry["gpu-core-count"]
        .as_u64()
        .filter(|count| (1..=256).contains(count));
    (model.is_some() || cores.is_some()).then(|| json!({"model": model, "core_count": cores}))
}

// ---------------------------------------------------------------------------
// Memory
// ---------------------------------------------------------------------------

impl Memory {
    /// App, wired and compressed: Activity Monitor's "Memory Used". The percentage and the split both come from here.
    fn used(&self) -> u64 {
        (self.anonymous.saturating_sub(self.purgeable) + self.wired + self.compressed)
            .min(self.total)
    }

    fn in_use_percent(&self) -> Option<f64> {
        share(self.used(), self.total)
    }

    /// What a new program could take without swapping.
    fn available(&self) -> u64 {
        (self.inactive + self.free).min(self.total)
    }

    /// The split Activity Monitor shows.
    fn breakdown(&self) -> Value {
        let app = self.anonymous.saturating_sub(self.purgeable);
        let used = self.used();
        json!({
            "total_bytes": self.total,
            "used_bytes": used,
            "app_bytes": app.min(used),
            "wired_bytes": self.wired.min(used),
            "compressed_bytes": self.compressed.min(used),
            "free_bytes": self.total - used,
        })
    }
}

fn memory_pressure() -> Option<&'static str> {
    match native::sysctl_number("kern.memorystatus_vm_pressure_level")? {
        1 => Some("normal"),
        2 => Some("warning"),
        4 => Some("critical"),
        _ => None,
    }
}

fn swap() -> Option<Value> {
    let (used, total) = native::swap()?;
    Some(json!({
        "used_bytes": used, "total_bytes": total, "percent": share(used, total).unwrap_or(0.0),
    }))
}

// ---------------------------------------------------------------------------
// Storage
// ---------------------------------------------------------------------------

/// The volume with the user's files; "/" is the sealed system volume and reads almost empty.
fn data_volume() -> &'static str {
    const DATA: &str = "/System/Volumes/Data";
    if std::path::Path::new(DATA).is_dir() {
        DATA
    } else {
        "/"
    }
}

/// Bytes read and written since start-up, over all drives.
fn disk_totals() -> Option<(u64, u64)> {
    let drives = native::registry("IOBlockStorageDriver", &["Statistics"]);
    let sum = |key: &str| {
        drives
            .iter()
            .filter_map(|drive| drive["Statistics"][key].as_u64())
            .sum()
    };
    (!drives.is_empty()).then(|| (sum("Bytes (Read)"), sum("Bytes (Write)")))
}

fn volumes() -> Option<Vec<Value>> {
    let volumes: Vec<Value> = native::mount_points()
        .iter()
        .filter(|point| *point == "/" || point.starts_with("/Volumes/"))
        .filter_map(|point| {
            let (path, name) = match point.as_str() {
                "/" => (data_volume(), "Macintosh HD"),
                other => (other, other.rsplit('/').next().unwrap_or(other)),
            };
            let volume = native::volume(path).filter(|volume| volume.total > 0)?;
            let name: String = name.chars().take(40).collect();
            Some(json!({"name": name, "used_bytes": volume.used, "total_bytes": volume.total}))
        })
        .take(MAX_VOLUMES)
        .collect();
    (!volumes.is_empty()).then_some(volumes)
}

// ---------------------------------------------------------------------------
// Network
// ---------------------------------------------------------------------------

type Counters = BTreeMap<String, Interface>;

/// The adapters that count: running physical ones, so VPN traffic is not counted twice, or else any that runs.
fn active_interfaces(all: Counters) -> Counters {
    let running: Counters = all
        .into_iter()
        .filter(|(name, interface)| interface.running && !name.starts_with("lo"))
        .collect();
    let physical: Counters = running
        .iter()
        .filter(|(name, _)| ["en", "eth", "wl"].iter().any(|p| name.starts_with(p)))
        .map(|(name, interface)| (name.clone(), *interface))
        .collect();
    if physical.is_empty() {
        running
    } else {
        physical
    }
}

/// Bytes sent and received per second, or why there is no rate yet.
fn network_rates(
    before: Option<&Counters>,
    now: &Counters,
    seconds: f64,
) -> Result<(f64, f64), &'static str> {
    if now.is_empty() {
        return Err("Network information unavailable.");
    }
    let before = before.ok_or("Network rates warming up.")?;
    let (mut sent, mut received) = (0, 0);
    for (name, interface) in now {
        let deltas = before.get(name).and_then(|old| {
            let sent = interface.sent.checked_sub(old.sent)?;
            Some((sent, interface.received.checked_sub(old.received)?))
        });
        let (up, down) =
            deltas.ok_or("Network counters reset or interface changed; rates warming up.")?;
        sent += up;
        received += down;
    }
    Ok((sent as f64 / seconds, received as f64 / seconds))
}

/// The interface in use, its local address and its totals. The public address is never read here.
fn network_details(active: &Counters) -> Option<Value> {
    let addresses = native::ipv4_addresses();
    let first = active.keys().next()?;
    let (name, address) = active
        .keys()
        .find_map(|name| Some((name, Some(addresses.get(name)?))))
        .unwrap_or((first, None));
    let sum = |bytes: fn(&Interface) -> u64| active.values().map(bytes).sum::<u64>();
    Some(json!({
        "interface": name,
        "local_address": address,
        "sent_total_bytes": sum(|interface| interface.sent),
        "received_total_bytes": sum(|interface| interface.received),
    }))
}

// ---------------------------------------------------------------------------
// Batteries
// ---------------------------------------------------------------------------

/// Battery levels of connected accessories. Their names are shown and never logged.
fn accessories(entries: &[Value]) -> Option<Vec<Value>> {
    let found: Vec<Value> = entries
        .iter()
        .filter_map(|entry| {
            let name = label(&entry["Product"], 40).or_else(|| label(&entry["DeviceName"], 40))?;
            let percent = entry["BatteryPercent"]
                .as_u64()
                .filter(|level| *level <= 100)?;
            Some(json!({"name": name, "percent": percent}))
        })
        .take(MAX_ACCESSORIES)
        .collect();
    (!found.is_empty()).then_some(found)
}

/// A battery level as `system_profiler` writes it ("100%"), or None.
fn profiler_percent(value: &Value) -> Option<u64> {
    value
        .as_str()?
        .trim()
        .trim_end_matches('%')
        .trim()
        .parse()
        .ok()
        .filter(|level| *level <= 100)
}

/// Every connected Bluetooth device: its name and kind from `system_profiler`, its battery where the device has one
/// (AirPods report left, right and case levels there; the registry's level is kept for the rest). A device without a
/// battery is still listed. Names are shown and never logged; addresses and serial numbers are not read.
fn bluetooth_devices(registry: &[Value], report: Option<&Value>) -> Option<Vec<Value>> {
    let connected: Vec<&Value> = report
        .and_then(|value| value["SPBluetoothDataType"][0]["device_connected"].as_array())
        .into_iter()
        .flatten()
        .collect();
    let names: Vec<String> = connected
        .iter()
        .filter_map(|device| {
            let (raw, _) = device.as_object()?.iter().next()?;
            label(&Value::String(raw.clone()), 40)
        })
        .collect();
    let registry_levels = accessories(registry).unwrap_or_default();
    // A name two devices share cannot say which registry level belongs to which, so neither takes it. Each device keeps
    // its own profiler readings, and every registry entry no device took is still listed.
    let mut matched = vec![false; registry_levels.len()];
    let mut found: Vec<Value> = Vec::new();
    for device in connected {
        let Some((raw, details)) = device.as_object().and_then(|map| map.iter().next()) else {
            continue;
        };
        let Some(name) = label(&Value::String(raw.clone()), 40) else {
            continue;
        };
        let unambiguous = names.iter().filter(|known| **known == name).count() == 1
            && registry_levels
                .iter()
                .filter(|entry| entry["name"] == json!(name))
                .count()
                == 1;
        let registry_level = if unambiguous {
            registry_levels
                .iter()
                .position(|entry| entry["name"] == json!(name))
                .and_then(|index| {
                    matched[index] = true;
                    registry_levels[index]["percent"].as_u64()
                })
        } else {
            None
        };
        found.push(json!({
            "name": name,
            "kind": label(&details["device_minorType"], 40).unwrap_or_default(),
            "percent": registry_level.or_else(|| profiler_percent(&details["device_batteryLevelMain"])),
            "left": profiler_percent(&details["device_batteryLevelLeft"]),
            "right": profiler_percent(&details["device_batteryLevelRight"]),
            "case": profiler_percent(&details["device_batteryLevelCase"]),
        }));
    }
    // A registry level no profiler device took (not listed by the profiler, or sharing a name) is still shown.
    for (index, entry) in registry_levels.iter().enumerate() {
        if !matched[index] {
            found.push(json!({"name": entry["name"], "kind": "", "percent": entry["percent"], "left": null, "right": null, "case": null}));
        }
    }
    found.truncate(MAX_ACCESSORIES);
    (!found.is_empty()).then_some(found)
}

/// The profiler's Bluetooth report, read at most once per `DEVICES_CACHE`.
fn connected_report() -> Option<Value> {
    static LAST: Mutex<Option<(Instant, Option<Value>)>> = Mutex::new(None);
    let mut last = locked(&LAST);
    if let Some((at, value)) = last.as_ref() {
        if at.elapsed() < DEVICES_CACHE {
            return value.clone();
        }
    }
    let value = native::tool_output(
        "/usr/sbin/system_profiler",
        &["SPBluetoothDataType", "-json"],
        Duration::from_secs(5),
        TOOL_BYTES,
    )
    .and_then(|text| serde_json::from_str(&text).ok());
    *last = Some((Instant::now(), value.clone()));
    value
}

/// The "87%" System Settings shows as Maximum Capacity, anywhere in `system_profiler`'s power report.
fn find_capacity(value: &Value) -> Option<u64> {
    let parse = |text: &str| text.trim().trim_end_matches('%').trim().parse().ok();
    match value {
        Value::Object(map) => map
            .get("sppower_battery_health_maximum_capacity")
            .and_then(Value::as_str)
            .and_then(parse)
            .filter(|percent| (1..=100).contains(percent))
            .or_else(|| map.values().find_map(find_capacity)),
        Value::Array(list) => list.iter().find_map(find_capacity),
        _ => None,
    }
}

fn reported_capacity() -> Option<u64> {
    static LAST: Mutex<Option<(Instant, Option<u64>)>> = Mutex::new(None);
    let mut last = locked(&LAST);
    if let Some((at, value)) = *last {
        if at.elapsed() < CAPACITY_CACHE {
            return value;
        }
    }
    let report = native::tool_output(
        "/usr/sbin/system_profiler",
        &["SPPowerDataType", "-json"],
        Duration::from_secs(5),
        TOOL_BYTES,
    );
    let value = report
        .and_then(|text| serde_json::from_str(&text).ok())
        .and_then(|report| find_capacity(&report));
    *last = Some((Instant::now(), value));
    value
}

const BATTERY_KEYS: &[&str] = &[
    "BatteryData",
    "IsCharging",
    "AppleRawMaxCapacity",
    "NominalChargeCapacity",
    "FullChargeCapacity",
    "MaxCapacity",
    "DesignCapacity",
    "CycleCount",
    "MaximumCapacityPercent",
    "BatteryHealth",
    "Condition",
    "AdapterDetails",
    "Voltage",
    "Amperage",
    "Temperature",
];

/// How the charge is going, for the battery's face: from how fast it fills (`rate` is a share of a full battery an hour,
/// so a weak charger and a busy Mac both read as slow) or from how little is left.
fn battery_mood(state: &str, percent: Option<u64>, rate: Option<f64>) -> Option<&'static str> {
    let left = percent.unwrap_or(100);
    match state {
        "charging" => Some(match rate {
            Some(rate) if rate >= 0.7 => "fast",
            // The last fifth always fills slowly, whatever the charger.
            Some(rate) if rate <= 0.2 && left < 80 => "slow",
            _ => "charging",
        }),
        "discharging" => Some(match left {
            0..=10 => "empty",
            11..=20 => "low",
            _ => "battery",
        }),
        "charged" => Some("full"),
        "holding" => Some("holding"),
        _ => None,
    }
}

/// Charge and health of the internal battery, from its registry entry and `pmset -g batt`.
fn battery(
    record: &Value,
    power: &str,
    system_capacity: impl FnOnce() -> Option<u64>,
) -> Option<Value> {
    static PERCENT: LazyLock<Regex> = LazyLock::new(|| Regex::new(r"\b(\d{1,3})%").unwrap());
    static REMAINING: LazyLock<Regex> =
        LazyLock::new(|| Regex::new(r"\b(\d{1,4}):(\d{2}) remaining\b").unwrap());
    static NOT_CHARGING: LazyLock<Regex> =
        LazyLock::new(|| Regex::new(r"\b(discharging|not charging)\b").unwrap());
    static CHARGING: LazyLock<Regex> = LazyLock::new(|| Regex::new(r"\bcharging\b").unwrap());

    let power = power.to_lowercase();
    if power.contains("no batteries available") {
        return None;
    }
    let percent = PERCENT
        .captures(&power)
        .and_then(|found| found[1].parse::<u64>().ok())
        .filter(|percent| *percent <= 100);
    let source = if power.contains("ac power") {
        Some("ac")
    } else {
        power.contains("battery power").then_some("battery")
    };
    if percent.is_none() && source.is_none() {
        return None;
    }
    // The registry entry can be a minute old; `pmset` knows at once when the cable goes in or out.
    let charging = if NOT_CHARGING.is_match(&power) {
        Some(false)
    } else if CHARGING.is_match(&power) {
        Some(true)
    } else if source == Some("battery") {
        Some(false)
    } else {
        record["IsCharging"].as_bool()
    };

    // On Apple silicon the outer MaxCapacity is a percentage; no real battery holds 100 mAh or less.
    let capacity = |keys: &[&str]| {
        keys.iter()
            .flat_map(|key| [&record[*key], &record["BatteryData"][*key]])
            .find_map(|value| value.as_u64().filter(|charge| *charge > 100))
    };
    let full = capacity(&[
        "AppleRawMaxCapacity",
        "NominalChargeCapacity",
        "FullChargeCapacity",
        "MaxCapacity",
    ]);
    let designed = capacity(&["DesignCapacity"]);
    let reported = [record, &record["BatteryData"]]
        .iter()
        .find_map(|source| source["MaximumCapacityPercent"].as_u64())
        .filter(|percent| (1..=100).contains(percent))
        .or_else(system_capacity);
    let health = reported
        .map(|percent| percent as f64)
        .or_else(|| share(full?, designed?));
    let condition = label(&record["BatteryHealth"], 41)
        .or_else(|| label(&record["Condition"], 41))
        .filter(|text| text.chars().count() <= 40)
        .map(|text| match text.to_lowercase().as_str() {
            "good" | "normal" => "Normal".to_owned(),
            "replace soon" | "service recommended" | "fair" => "Service recommended".to_owned(),
            "replace now" | "poor" => "Service required".to_owned(),
            _ => text,
        });
    let remaining = REMAINING.captures(&power).and_then(|found| {
        Some(found[1].parse::<u64>().ok()? * 3600 + found[2].parse::<u64>().ok()? * 60)
            .filter(|seconds| *seconds > 0)
    });
    let state = if charging == Some(true) {
        "charging"
    } else if source == Some("battery") {
        "discharging"
    } else if power.contains("charged") || (source == Some("ac") && percent == Some(100)) {
        "charged"
    } else if source == Some("ac") && charging == Some(false) {
        "holding" // plugged in, and macOS keeps the charge where it is
    } else {
        "unknown"
    };
    let millivolts = within(record["Voltage"].as_f64(), 1.0, 40_000.0, 0);
    // The registry stores a negative current as an unsigned number.
    let amperage = &record["Amperage"];
    let amperage = amperage
        .as_i64()
        .or_else(|| amperage.as_u64().map(|value| value as i64));
    let milliamps = within(amperage.map(|value| value as f64), -20_000.0, 20_000.0, 0)
        // For a while after the cable goes in or out macOS still gives 0, or the current from before: no reading yet.
        .filter(|current| match state {
            "charging" => *current > 0.0,
            "discharging" => *current < 0.0,
            _ => *current != 0.0,
        });
    let mood = battery_mood(
        state,
        percent,
        milliamps.zip(full).map(|(now, full)| now / full as f64),
    );
    let temperature = record["Temperature"].as_f64().map(|value| value / 100.0);
    Some(json!({
        "percent": percent,
        "power_source": source,
        "state": state,
        "mood": mood,
        "time_remaining_seconds": remaining,
        "cycle_count": record["CycleCount"].as_u64(),
        "designed_capacity_mah": designed,
        "full_charge_capacity_mah": full,
        "health_percent": health,
        "condition": condition,
        "adapter_watts": within(record["AdapterDetails"]["Watts"].as_f64(), 1.0, 500.0, 0),
        "voltage_v": millivolts.map(|value| round(value / 1000.0, 2)),
        "current_a": milliamps.map(|value| round(value / 1000.0, 2)),
        "power_w": millivolts.zip(milliamps).map(|(v, a)| round(v * a / 1_000_000.0, 1)),
        "temperature_c": within(temperature, -20.0, 100.0, 1),
    }))
}

fn internal_battery() -> Option<Value> {
    let records = native::registry("AppleSmartBattery", BATTERY_KEYS);
    let record = records.first()?;
    let power = native::tool_output("/usr/bin/pmset", &["-g", "batt"], TOOL_LIMIT, TOOL_BYTES);
    battery(record, &power.unwrap_or_default(), reported_capacity)
}

// ---------------------------------------------------------------------------
// The three answers
// ---------------------------------------------------------------------------

/// The counters of the reading before, which rates are measured from.
struct Previous {
    at: Instant,
    cpu: Option<Ticks>,
    cores: Option<Vec<Ticks>>,
    disk: Option<(u64, u64)>,
    network: Option<Counters>,
}

struct Sample {
    at: Instant,
    value: Value,
}

impl Sample {
    fn fresh(&self) -> Option<(Value, u64)> {
        let age = self.at.elapsed();
        (age < CACHE).then(|| (self.value.clone(), age.as_millis() as u64))
    }
}

/// What never changes while the app runs.
struct Fixed {
    topology: Option<Value>,
    graphics: Option<Value>,
}

static FIXED: LazyLock<Fixed> = LazyLock::new(|| Fixed {
    topology: cpu_topology(),
    graphics: graphics_model(),
});

#[derive(Default)]
struct Metrics {
    previous: Option<Previous>,
    last: Option<Sample>,
}

/// The payload of `GET /api/system/metrics`.
pub fn metrics() -> Value {
    static METRICS: LazyLock<Mutex<Metrics>> = LazyLock::new(Mutex::default);
    let mut service = locked(&METRICS);
    if let Some((mut value, age)) = service.last.as_ref().and_then(Sample::fresh) {
        value["sample_age_ms"] = json!(age);
        return value;
    }
    let (value, previous) = read_metrics(service.previous.take());
    let at = previous.at;
    service.previous = Some(previous);
    service.last = Some(Sample {
        at,
        value: value.clone(),
    });
    value
}

fn read_metrics(before: Option<Previous>) -> (Value, Previous) {
    let now = Previous {
        at: Instant::now(),
        cpu: native::cpu_ticks(),
        cores: native::core_ticks(),
        disk: disk_totals(),
        network: native::interfaces().map(active_interfaces),
    };
    let seconds = before.as_ref().map(|before| {
        now.at
            .duration_since(before.at)
            .as_secs_f64()
            .max(f64::EPSILON)
    });
    let mut reasons = Map::new();

    let ticks = before.as_ref().and_then(|before| before.cpu).zip(now.cpu);
    let breakdown = ticks.and_then(|(before, now)| cpu_split(before, now));
    // The headline covers the same time as the split shown beside it.
    let cpu_percent = match &breakdown {
        Some(split) => split["idle_percent"]
            .as_f64()
            .map(|idle| round(100.0 - idle, 1)),
        None => sampled_cpu(),
    };
    let cores = before
        .as_ref()
        .and_then(|before| before.cores.as_ref())
        .zip(now.cores.as_ref())
        .filter(|(before, now)| before.len() == now.len())
        .and_then(|(before, now)| {
            let pairs = before.iter().zip(now);
            pairs
                .map(|(before, now)| busy_percent(*before, *now))
                .collect::<Option<Vec<f64>>>()
        });

    let memory = native::memory();
    let memory_percent = memory.and_then(|memory| memory.in_use_percent());
    let storage = native::volume(data_volume());
    let storage_percent = storage.and_then(|volume| share(volume.used, volume.total));
    for (field, missing, reason) in [
        (
            "cpu_percent",
            cpu_percent.is_none(),
            "Resource information unavailable.",
        ),
        (
            "memory_percent",
            memory_percent.is_none(),
            "Resource information unavailable.",
        ),
        (
            "storage_percent",
            storage_percent.is_none(),
            "Storage information unavailable.",
        ),
    ] {
        if missing {
            reasons.insert(field.to_owned(), json!(reason));
        }
    }

    let disk = storage.map(|volume| {
        let rates = before
            .as_ref()
            .and_then(|before| before.disk)
            .zip(now.disk)
            .zip(seconds)
            .and_then(|((before, now), seconds)| {
                let read = now.0.checked_sub(before.0)? as f64 / seconds;
                Some((read, now.1.checked_sub(before.1)? as f64 / seconds))
            });
        json!({
            "used_bytes": volume.used,
            "total_bytes": volume.total,
            "read_bytes_per_second": rates.map(|rates| rates.0),
            "write_bytes_per_second": rates.map(|rates| rates.1),
            "read_total_bytes": now.disk.map(|totals| totals.0),
            "write_total_bytes": now.disk.map(|totals| totals.1),
            "volumes": volumes(),
        })
    });

    let network = now.network.clone().unwrap_or_default();
    let rates = network_rates(
        before.as_ref().and_then(|before| before.network.as_ref()),
        &network,
        seconds.unwrap_or(1.0),
    );
    if let Err(reason) = rates {
        reasons.insert("network".to_owned(), json!(reason));
    }
    let rates = rates.ok();

    let mut gpu = graphics();
    if let Some(Value::Object(model)) = &FIXED.graphics {
        let gpu = gpu.get_or_insert_with(|| json!({}));
        for (key, value) in model {
            gpu[key.as_str()] = value.clone();
        }
    }
    let uptime = native::boot_time()
        .map(|started| chrono::Utc::now().timestamp() - started)
        .filter(|seconds| *seconds >= 0);
    let load = native::load_average().map(|load| load.map(|value| round(value, 2)));
    let value = json!({
        "cpu_percent": cpu_percent,
        "memory_percent": memory_percent,
        "storage_percent": storage_percent,
        "volume_label": "Startup disk",
        "upload_bytes_per_second": rates.map(|rates| rates.0),
        "download_bytes_per_second": rates.map(|rates| rates.1),
        "captured_at": captured_now(),
        "sample_age_ms": 0,
        "reasons": reasons,
        "memory": memory.map(|memory| memory.breakdown()),
        "memory_pressure": memory_pressure(),
        "swap": swap(),
        "cpu_breakdown": breakdown,
        "load_average": load,
        "uptime_seconds": uptime,
        "disk": disk,
        "cpu_cores_percent": cores,
        "gpu": gpu,
        "battery": internal_battery(),
        // The page reads temperatures through its own command (`system_sensors.rs`).
        "sensors": null,
        "cpu_topology": FIXED.topology,
        "network": network_details(&network),
        "bluetooth": bluetooth_devices(
            &native::registry("", &["BatteryPercent", "Product", "DeviceName"]),
            connected_report().as_ref(),
        ),
    });
    (value, now)
}

/// The payload of `GET /api/system/resources`.
pub fn resources() -> Option<Value> {
    static LAST: Mutex<Option<Sample>> = Mutex::new(None);
    let mut last = locked(&LAST);
    if let Some((mut value, age)) = last.as_ref().and_then(Sample::fresh) {
        value["cached"] = json!(true);
        value["sample_age_ms"] = json!(age);
        return Some(value);
    }
    let cpu = sampled_cpu()?;
    let value = resource_overview(
        cpu,
        native::sysctl_number("hw.logicalcpu")?,
        native::memory()?,
    )?;
    *last = Some(Sample {
        at: Instant::now(),
        value: value.clone(),
    });
    Some(value)
}

fn resource_overview(cpu: f64, cores: u64, memory: Memory) -> Option<Value> {
    let available = memory.available();
    let used = memory.total - available;
    // As many workers as the processor and the free memory carry: two per core, half a GiB each.
    let by_memory = (available as f64 / GIB / 0.5) as u64;
    let workers = (cores * 2).min(by_memory).clamp(1, MAX_WORKERS);
    Some(json!({
        "cpu_count": cores,
        "cpu_percent": cpu,
        "cpu_sample_interval_seconds": CPU_SAMPLE.as_secs_f64(),
        "total_ram_gb": round(memory.total as f64 / GIB, 2),
        "available_ram_gb": round(available as f64 / GIB, 2),
        "memory_total_bytes": memory.total,
        "memory_available_bytes": available,
        "memory_used_estimate_bytes": used,
        "memory_percent": share(used, memory.total)?,
        "optimal_workers": workers,
        "cached": false,
        "sample_age_ms": 0,
    }))
}

/// A marketing name or a model identifier, never a serial number.
fn valid_model(name: &str) -> bool {
    static MODEL: LazyLock<Regex> =
        LazyLock::new(|| Regex::new(r"^[A-Za-z0-9][A-Za-z0-9 (),.\-]{0,63}$").unwrap());
    MODEL.is_match(name)
}

fn model_name() -> Option<String> {
    let marketing = native::registry("IOPlatformDevice", &["product-name"])
        .iter()
        .find_map(|entry| label(&entry["product-name"], 64))
        .filter(|name| valid_model(name));
    marketing.or_else(|| native::sysctl_text("hw.model").filter(|name| valid_model(name)))
}

/// The payload of `GET /api/system/info`: what a person can send to support, without identifiers.
pub fn info() -> Option<Value> {
    static MODEL: LazyLock<Option<String>> = LazyLock::new(model_name);
    let version = native::sysctl_text("kern.osproductversion")?;
    let architecture = native::sysctl_text("hw.machine")?;
    let logical = native::sysctl_number("hw.logicalcpu")?;
    let physical = native::sysctl_number("hw.physicalcpu").filter(|count| *count <= logical);
    let memory = native::sysctl_number("hw.memsize")?;
    Some(support_summary(
        MODEL.as_deref(),
        &version,
        &architecture,
        logical,
        physical,
        memory,
    ))
}

fn support_summary(
    model: Option<&str>,
    version: &str,
    architecture: &str,
    logical: u64,
    physical: Option<u64>,
    memory: u64,
) -> Value {
    let gib = round(memory as f64 / GIB, 1);
    let model_line = model.map_or(String::new(), |model| format!("Model: {model}\n"));
    let cores = match physical {
        Some(physical) => format!("{physical} physical, {logical} logical"),
        None => format!("{logical} logical"),
    };
    json!({
        "os_name": "macOS",
        "os_version": version,
        "architecture": architecture,
        "model_name": model,
        "logical_cpu_count": logical,
        "physical_cpu_count": physical,
        "memory_total_bytes": memory,
        "memory_total_gb": gib,
        "privacy_notice": "Contains the Mac model, macOS version, architecture, CPU core counts and memory \
            capacity only. Serial numbers, device identifiers and host/account names are excluded.",
        "report_text": format!(
            "{model_line}Operating system: macOS {version}\nArchitecture: {architecture}\n\
             CPU cores: {cores}\nMemory: {gib} GB"
        ),
    })
}

#[cfg(test)]
#[path = "system_stats_tests.rs"]
mod tests;
