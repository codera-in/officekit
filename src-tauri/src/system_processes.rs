//! The process list and Quit in System Stats, answered by the app on macOS (`GET /api/system/processes`,
//! `POST /api/system/processes/terminate`). Same fields and rules as Python's `engine_process_manager.py`, which
//! still answers agents and other systems.
use crate::system_native::{self as native, Process, Usage};
use crate::system_stats::{captured_now, locked, round};
use regex::Regex;
use serde::Serialize;
use serde_json::{json, Value};
use std::cmp::Ordering;
use std::collections::{HashMap, HashSet};
use std::path::{Path, PathBuf};
use std::sync::{LazyLock, Mutex};
use std::time::{Duration, Instant};

const CACHE: Duration = Duration::from_secs(1);
const MAX_PID: i64 = 4_194_304;
const MAX_NAME: usize = 128;
const MAX_INFO_BYTES: u64 = 512 * 1024;
const MAX_CACHED_APPS: usize = 512;
/// How far up from a helper process its application is looked for.
const MAX_ANCESTORS: usize = 9;

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Sort {
    Cpu,
    Memory,
    Gpu,
    Energy,
}

impl Sort {
    pub fn parse(name: &str) -> Option<Self> {
        match name {
            "cpu" => Some(Self::Cpu),
            "memory" => Some(Self::Memory),
            "gpu" => Some(Self::Gpu),
            "energy" => Some(Self::Energy),
            _ => None,
        }
    }
}

/// The numbers a process and an application are both sorted by.
trait Load {
    fn cpu(&self) -> f64;
    fn gpu(&self) -> Option<f64>;
    fn memory(&self) -> u64;
}

fn heaviest_first<T: Load>(sort: Sort, a: &T, b: &T) -> Ordering {
    let key = |item: &T| {
        let (cpu, memory) = (item.cpu(), item.memory() as f64);
        match sort {
            Sort::Cpu => [cpu, memory, 0.0],
            Sort::Memory => [memory, cpu, 0.0],
            Sort::Gpu => [item.gpu().unwrap_or(-1.0), cpu, memory],
            // A relative estimate: processor plus graphics activity.
            Sort::Energy => [cpu + item.gpu().unwrap_or(0.0), memory, 0.0],
        }
    };
    key(b).partial_cmp(&key(a)).unwrap_or(Ordering::Equal)
}

#[derive(Clone, Debug, Serialize)]
struct Row {
    pid: i32,
    name: String,
    app_name: String,
    cpu_percent: f64,
    gpu_percent: Option<f64>,
    memory_bytes: u64,
    memory_mb: f64,
    memory_percent: f64,
    status: &'static str,
    is_killable: bool,
    #[serde(skip)]
    bundle: Option<PathBuf>,
    /// The application's own process, not one of its helpers.
    #[serde(skip)]
    is_main: bool,
}

#[derive(Clone, Debug, Serialize)]
struct Application {
    name: String,
    pid: i32,
    process_count: usize,
    process_names: Vec<String>,
    cpu_percent: f64,
    gpu_percent: Option<f64>,
    memory_bytes: u64,
    memory_mb: f64,
    memory_percent: f64,
    status: &'static str,
    is_killable: bool,
}

macro_rules! impl_load {
    ($($kind:ty),*) => {$(
        impl Load for $kind {
            fn cpu(&self) -> f64 { self.cpu_percent }
            fn gpu(&self) -> Option<f64> { self.gpu_percent }
            fn memory(&self) -> u64 { self.memory_bytes }
        }
    )*};
}
impl_load!(Row, Application);

fn megabytes(bytes: u64) -> f64 {
    round(bytes as f64 / (1024.0 * 1024.0), 1)
}

fn clean_name(name: &str) -> Option<String> {
    let clean: String = name.chars().filter(|c| !c.is_control()).collect();
    let clean: String = clean.trim().chars().take(MAX_NAME).collect();
    (!clean.is_empty()).then_some(clean)
}

fn shown_name(name: &str) -> String {
    clean_name(name).unwrap_or_else(|| "unknown".to_owned())
}

// ---------------------------------------------------------------------------
// Applications
// ---------------------------------------------------------------------------

fn name_from_bundle(bundle: &Path) -> Option<String> {
    let info = bundle.join("Contents/Info.plist");
    let details = std::fs::metadata(&info).ok()?;
    if !details.is_file() || details.len() > MAX_INFO_BYTES {
        return None;
    }
    let info = plist::Value::from_file(&info).ok()?;
    let info = info.as_dictionary()?;
    ["CFBundleDisplayName", "CFBundleName"]
        .iter()
        .find_map(|key| clean_name(info.get(key)?.as_string()?))
}

fn application_name(bundle: &Path) -> Option<String> {
    static NAMES: LazyLock<Mutex<HashMap<PathBuf, Option<String>>>> = LazyLock::new(Mutex::default);
    let mut names = locked(&NAMES);
    if let Some(name) = names.get(bundle) {
        return name.clone();
    }
    let name =
        name_from_bundle(bundle).or_else(|| clean_name(&bundle.file_stem()?.to_string_lossy()));
    if names.len() >= MAX_CACHED_APPS {
        names.clear();
    }
    names.insert(bundle.to_owned(), name.clone());
    name
}

/// The outermost `.app` around an executable.
fn bundle_of(executable: &str) -> Option<PathBuf> {
    Path::new(executable)
        .ancestors()
        .skip(1)
        .filter(|parent| {
            parent
                .extension()
                .is_some_and(|extension| extension.eq_ignore_ascii_case("app"))
        })
        .last()
        .map(Path::to_owned)
}

/// The application a process belongs to: its own, or that of the nearest parent that has one.
fn application_of(process: &Process, all: &HashMap<i32, &Process>) -> Option<(PathBuf, String)> {
    let mut current = Some(process);
    for _ in 0..MAX_ANCESTORS {
        let process = current?;
        let bundle = process.executable.as_deref().and_then(bundle_of);
        if let Some(found) = bundle.and_then(|path| Some((path.clone(), application_name(&path)?)))
        {
            return Some(found);
        }
        current = all.get(&process.parent).copied();
    }
    None
}

fn applications(rows: &[Row]) -> Vec<Application> {
    let mut groups: Vec<Vec<&Row>> = Vec::new();
    let mut known: HashMap<String, usize> = HashMap::new();
    for row in rows {
        let key = match &row.bundle {
            Some(bundle) => bundle.to_string_lossy().to_lowercase(),
            None => format!("process:{}", row.pid),
        };
        let at = *known.entry(key).or_insert_with(|| {
            groups.push(Vec::new());
            groups.len() - 1
        });
        groups[at].push(row);
    }
    groups
        .into_iter()
        .map(|mut members| {
            members.sort_by(|a, b| {
                b.is_main
                    .cmp(&a.is_main)
                    .then_with(|| heaviest_first(Sort::Cpu, *a, *b))
            });
            let main = members[0];
            let memory_bytes = members.iter().map(|row| row.memory_bytes).sum();
            let gpu: Option<f64> = members.iter().map(|row| row.gpu_percent).sum();
            let mut process_names: Vec<String> = Vec::new();
            for row in &members {
                if process_names.len() < 4 && !process_names.contains(&row.name) {
                    process_names.push(row.name.clone());
                }
            }
            let percent = |value: f64| round(value.min(100.0), 1);
            Application {
                name: main.app_name.clone(),
                pid: main.pid,
                process_count: members.len(),
                process_names,
                cpu_percent: round(members.iter().map(|row| row.cpu_percent).sum(), 1),
                gpu_percent: gpu.map(percent),
                memory_bytes,
                memory_mb: megabytes(memory_bytes),
                memory_percent: percent(members.iter().map(|row| row.memory_percent).sum()),
                status: if members.iter().any(|row| row.status == "running") {
                    "running"
                } else {
                    main.status
                },
                is_killable: main.is_killable,
            }
        })
        .collect()
}

// ---------------------------------------------------------------------------
// Graphics
// ---------------------------------------------------------------------------

/// Graphics time per process in nanoseconds, from `ioreg`'s listing of open graphics clients.
fn parse_gpu_times(listing: &str) -> Option<HashMap<i32, u64>> {
    static CREATOR: LazyLock<Regex> =
        LazyLock::new(|| Regex::new(r#""IOUserClientCreator"\s*=\s*"pid\s+(\d+),"#).unwrap());
    static TIME: LazyLock<Regex> =
        LazyLock::new(|| Regex::new(r#""accumulatedGPUTime"\s*=\s*(\d+)"#).unwrap());
    let mut times: HashMap<i32, u64> = HashMap::new();
    for client in listing.split("+-o AGXDeviceUserClient").skip(1) {
        let Some(creator) = CREATOR.captures(client) else {
            continue;
        };
        let Ok(pid) = creator[1].parse() else {
            continue;
        };
        let mut counters = TIME.captures_iter(client).peekable();
        counters.peek()?;
        let mut time: u64 = 0;
        for counter in counters {
            time = time.checked_add(counter[1].parse().ok()?)?;
        }
        let total = times.entry(pid).or_default();
        *total = total.saturating_add(time);
    }
    (!times.is_empty()).then_some(times)
}

fn gpu_times() -> Option<HashMap<i32, u64>> {
    native::tool_output(
        "/usr/sbin/ioreg",
        &["-r", "-c", "AGXDeviceUserClient", "-d", "0"],
        Duration::from_secs(2),
        4 * 1024 * 1024,
    )
    .and_then(|listing| parse_gpu_times(&listing))
}

// ---------------------------------------------------------------------------
// The list
// ---------------------------------------------------------------------------

struct Reading {
    at: Instant,
    usage: HashMap<i32, Usage>,
    gpu: Option<HashMap<i32, u64>>,
}

struct Machine {
    user: u32,
    memory_total: u64,
    protected: HashSet<i32>,
}

fn status_name(state: u32) -> &'static str {
    match state {
        libc::SIDL => "idle",
        libc::SRUN => "running",
        libc::SSLEEP => "sleeping",
        libc::SSTOP => "stopped",
        libc::SZOMB => "zombie",
        _ => "unknown",
    }
}

/// OfficeKit, the processes it was started by and the helpers it started: never offered Quit.
fn protected_pids(own: i32, processes: &[Process]) -> HashSet<i32> {
    let parents: HashMap<i32, i32> = processes.iter().map(|p| (p.pid, p.parent)).collect();
    let line = |pid: i32| {
        let mut seen = HashSet::new();
        let mut next = Some(pid);
        while let Some(pid) = next.filter(|pid| seen.insert(*pid)) {
            next = parents.get(&pid).copied();
        }
        seen
    };
    let mut protected = line(own);
    let helpers = processes.iter().filter(|p| line(p.pid).contains(&own));
    protected.extend(helpers.map(|process| process.pid));
    protected
}

fn rows(
    processes: &[Process],
    machine: &Machine,
    before: Option<&Reading>,
    now: &Reading,
) -> Vec<Row> {
    let all: HashMap<i32, &Process> = processes.iter().map(|p| (p.pid, p)).collect();
    let elapsed = before.map(|before| {
        let elapsed = now.at.duration_since(before.at).as_nanos() as f64;
        elapsed.max(1.0)
    });
    processes
        .iter()
        .map(|process| {
            let name = shown_name(&process.name);
            let earlier = before
                .and_then(|before| before.usage.get(&process.pid))
                .zip(process.usage)
                .filter(|(before, now)| before.started == now.started);
            let cpu = earlier
                .zip(elapsed)
                .map_or(0.0, |((before, now), elapsed)| {
                    let used = now.cpu_nanoseconds.saturating_sub(before.cpu_nanoseconds);
                    round((used as f64 / elapsed * 100.0).min(10_000.0), 1)
                });
            // No graphics client means none was used; a client seen for the first time has no rate yet.
            let gpu = now.gpu.as_ref().and_then(|times| {
                let Some(time) = times.get(&process.pid) else {
                    return Some(0.0);
                };
                let earlier = before?.gpu.as_ref()?.get(&process.pid)?;
                let used = time.checked_sub(*earlier)? as f64;
                Some(round((used / elapsed? * 100.0).min(100.0), 1))
            });
            let memory_bytes = process.usage.map_or(0, |usage| usage.resident_bytes);
            let memory_share = memory_bytes as f64 / machine.memory_total.max(1) as f64 * 100.0;
            let is_killable = process.pid >= 2
                && process.user == machine.user
                && machine.user != 0
                && !machine.protected.contains(&process.pid)
                && !name.to_lowercase().starts_with("officekit");
            let (bundle, app_name) = match application_of(process, &all) {
                Some((bundle, app_name)) => (Some(bundle), app_name),
                None => (None, name.clone()),
            };
            let is_main = bundle.as_ref().is_some_and(|bundle| {
                let folder = process.executable.as_deref().map(Path::new);
                folder.and_then(Path::parent) == Some(&bundle.join("Contents/MacOS"))
            });
            Row {
                pid: process.pid,
                name,
                app_name,
                cpu_percent: cpu,
                gpu_percent: gpu,
                memory_bytes,
                memory_mb: megabytes(memory_bytes),
                memory_percent: round(memory_share.min(100.0), 1),
                status: status_name(process.state),
                is_killable,
                bundle,
                is_main,
            }
        })
        .collect()
}

#[derive(Default)]
struct Service {
    reading: Option<Reading>,
    rows: Option<Vec<Row>>,
}

static SERVICE: LazyLock<Mutex<Service>> = LazyLock::new(Mutex::default);

fn running_processes() -> Vec<Process> {
    native::pids()
        .into_iter()
        .filter_map(native::process)
        .collect()
}

fn own_pid() -> i32 {
    std::process::id() as i32
}

impl Service {
    fn current(&mut self) -> &[Row] {
        let fresh = self
            .reading
            .as_ref()
            .is_some_and(|reading| reading.at.elapsed() < CACHE);
        if !fresh || self.rows.is_none() {
            let gpu = gpu_times();
            let processes = running_processes();
            let now = Reading {
                at: Instant::now(),
                usage: processes
                    .iter()
                    .filter_map(|process| Some((process.pid, process.usage?)))
                    .collect(),
                gpu,
            };
            let machine = Machine {
                // SAFETY: no arguments and no failure case.
                user: unsafe { libc::getuid() },
                memory_total: native::sysctl_number("hw.memsize").unwrap_or(0),
                protected: protected_pids(own_pid(), &processes),
            };
            self.rows = Some(rows(&processes, &machine, self.reading.as_ref(), &now));
            self.reading = Some(now);
        }
        self.rows.as_deref().unwrap_or_default()
    }
}

/// The payload of `GET /api/system/processes`.
pub fn list(limit: usize, sort: Sort) -> Value {
    let mut service = locked(&SERVICE);
    let rows = service.current();
    let mut applications = applications(rows);
    let total_applications = applications.len();
    applications.sort_by(|a, b| heaviest_first(sort, a, b));
    applications.truncate(limit);
    let mut processes: Vec<&Row> = rows.iter().collect();
    processes.sort_by(|a, b| heaviest_first(sort, *a, *b));
    processes.truncate(limit);
    json!({
        "processes": processes,
        "applications": applications,
        "total_applications": total_applications,
        "total_count": rows.len(),
        "captured_at": captured_now(),
    })
}

// ---------------------------------------------------------------------------
// Quit
// ---------------------------------------------------------------------------

#[derive(Debug, PartialEq, Eq)]
pub struct Refusal(pub u16, pub String);

fn send(pid: i32, signal: libc::c_int) -> Result<(), i32> {
    // SAFETY: a plain system call; the caller has checked that `pid` names one process, not a group.
    match unsafe { libc::kill(pid, signal) } {
        0 => Ok(()),
        _ => Err(std::io::Error::last_os_error().raw_os_error().unwrap_or(0)),
    }
}

/// Whether a running process is the one first looked at. A start time can become unreadable when a program
/// changes user; without one it counts as the same process, because it has not been seen to end.
fn is_same(first: Option<(u64, u64)>, now: Option<(u64, u64)>) -> bool {
    first.is_none() || now.is_none() || first == now
}

/// Waits until the process that had this start time is gone.
fn ends_within(pid: i32, started: Option<(u64, u64)>, limit: Duration) -> bool {
    let deadline = Instant::now() + limit;
    loop {
        let same = native::process(pid).is_some_and(|process| {
            process.state != libc::SZOMB
                && is_same(started, process.usage.map(|usage| usage.started))
        });
        if !same {
            return true;
        }
        if Instant::now() >= deadline {
            return false;
        }
        std::thread::sleep(Duration::from_millis(20));
    }
}

fn quit(pid: i64, force: bool, protected: &HashSet<i32>) -> Result<Value, Refusal> {
    if !(2..=MAX_PID).contains(&pid) {
        let message = format!("PID {pid} is outside permitted termination bounds.");
        return Err(Refusal(403, message));
    }
    let pid = pid as i32;
    if protected.contains(&pid) {
        let message =
            "Terminating OfficeKit, its parent application or its helpers is not permitted.";
        return Err(Refusal(403, message.to_owned()));
    }
    let process = native::process(pid)
        .filter(|process| process.state != libc::SZOMB)
        .ok_or_else(|| {
            let message = format!("Process {pid} was not found or has already terminated.");
            Refusal(404, message)
        })?;
    let name = shown_name(&process.name);
    let started = process.usage.map(|usage| usage.started);
    let refuse = |error: i32| {
        if error == libc::ESRCH {
            Refusal(
                404,
                format!("Process {name} (PID {pid}) has already exited."),
            )
        } else {
            let message = format!("Permission denied: cannot terminate {name} (PID {pid}).");
            Refusal(403, message)
        }
    };
    if force {
        send(pid, libc::SIGKILL).map_err(refuse)?;
    } else {
        send(pid, libc::SIGTERM).map_err(refuse)?;
        if !ends_within(pid, started, Duration::from_secs(1)) {
            match send(pid, libc::SIGKILL) {
                // It ended by itself in the meantime.
                Ok(()) | Err(libc::ESRCH) => {}
                Err(error) => return Err(refuse(error)),
            }
            ends_within(pid, started, Duration::from_millis(500));
        }
    }
    Ok(json!({
        "success": true,
        "pid": pid,
        "name": name,
        "message": format!("Successfully terminated {name} (PID {pid})."),
    }))
}

/// The answer to `POST /api/system/processes/terminate`.
pub fn terminate(pid: i64, force: bool) -> Result<Value, Refusal> {
    let answer = quit(pid, force, &protected_pids(own_pid(), &running_processes()))?;
    // The next list must not show the process that was just ended.
    locked(&SERVICE).rows = None;
    Ok(answer)
}

#[cfg(test)]
#[path = "system_processes_tests.rs"]
mod tests;
