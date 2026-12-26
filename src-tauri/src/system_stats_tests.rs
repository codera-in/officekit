use super::*;

const GB: u64 = 1 << 30;

fn interface(sent: u64, received: u64, running: bool) -> Interface {
    Interface {
        sent,
        received,
        running,
    }
}

fn counters(list: &[(&str, Interface)]) -> Counters {
    list.iter()
        .map(|(name, interface)| (name.to_string(), *interface))
        .collect()
}

#[test]
fn processor_time_is_split_over_the_time_between_two_readings() {
    let split = cpu_split([100, 100, 100, 0], [120, 110, 160, 10]).unwrap();
    assert_eq!(
        split,
        json!({"user_percent": 30.0, "system_percent": 10.0, "idle_percent": 60.0})
    );
    assert_eq!(
        busy_percent([100, 100, 100, 0], [120, 110, 160, 10]),
        Some(40.0)
    );
    assert!(cpu_split([5; 4], [5; 4]).is_none(), "no time has passed");
    // The kernel's counters start again at zero after 32 bits.
    assert_eq!(busy_percent([u32::MAX, 0, 0, 0], [9, 0, 10, 0]), Some(50.0));
}

#[test]
fn memory_is_counted_the_way_activity_monitor_does() {
    let memory = Memory {
        total: 32 * GB,
        free: 3 * GB,
        speculative: GB,
        inactive: 6 * GB,
        wired: 4 * GB,
        purgeable: GB,
        compressed: 5 * GB,
        file_backed: 6 * GB,
        anonymous: 12 * GB,
    };
    assert_eq!(memory.in_use_percent(), Some(62.5));
    let parts = memory.breakdown();
    assert_eq!(parts["app_bytes"], 11 * GB);
    assert_eq!(parts["used_bytes"], 20 * GB);
    assert_eq!(parts["free_bytes"], 12 * GB);
    let overview = resource_overview(12.5, 10, memory).unwrap();
    assert_eq!(overview["available_ram_gb"], 9.0);
    assert_eq!(overview["memory_percent"], 71.9);
    assert_eq!(overview["optimal_workers"], 18);
    let none_left = Memory {
        total: GB,
        ..Memory::default()
    };
    let overview = resource_overview(0.0, 8, none_left).unwrap();
    assert_eq!(overview["optimal_workers"], 1);
}

#[test]
fn network_rates_add_up_the_physical_adapters_that_run() {
    let all = counters(&[
        ("lo0", interface(9, 9, true)),
        ("en0", interface(100, 200, true)),
        ("en5", interface(0, 0, true)),
        ("en7", interface(7, 7, false)),
        ("utun3", interface(50, 50, true)),
    ]);
    let before = active_interfaces(all);
    assert_eq!(before.keys().collect::<Vec<_>>(), ["en0", "en5"]);
    let tunnel = counters(&[("utun3", interface(1, 1, true))]);
    assert_eq!(active_interfaces(tunnel.clone()), tunnel);

    let now = counters(&[
        ("en0", interface(300, 1200, true)),
        ("en5", interface(100, 0, true)),
    ]);
    assert_eq!(network_rates(Some(&before), &now, 2.0), Ok((150.0, 500.0)));
    let reason = |before, now: &Counters| network_rates(before, now, 1.0).unwrap_err();
    assert!(reason(None, &now).contains("warming up"));
    assert!(reason(Some(&now), &before).contains("reset"));
    assert!(reason(Some(&tunnel), &now).contains("changed"));
    assert!(reason(Some(&now), &Counters::new()).contains("unavailable"));
}

#[test]
fn a_laptop_battery_is_read_with_its_health() {
    let record = json!({
        "IsCharging": false, "MaxCapacity": 100, "AppleRawMaxCapacity": 5200, "CycleCount": 212,
        "BatteryData": {"DesignCapacity": 6000}, "BatteryHealth": "Good", "Voltage": 12000,
        "Amperage": 18_446_744_073_709_550_616_u64, "Temperature": 3051,
        "AdapterDetails": {"Watts": 96},
    });
    let power = "Now drawing from 'Battery Power'\n -InternalBattery-0\t81%; discharging; 3:05 remaining present: true";
    let read = battery(&record, power, || None).unwrap();
    assert_eq!(read["percent"], 81);
    assert_eq!(read["power_source"], "battery");
    assert_eq!(read["state"], "discharging");
    assert_eq!(read["time_remaining_seconds"], 11_100);
    assert_eq!(read["full_charge_capacity_mah"], 5200);
    assert_eq!(read["health_percent"], 86.7);
    assert_eq!(read["condition"], "Normal");
    assert_eq!(read["current_a"], -1.0);
    assert_eq!(read["power_w"], -12.0);
    assert_eq!(read["temperature_c"], 30.5);
    assert_eq!(read["adapter_watts"], 96.0);
    let shown = battery(&record, power, || Some(87)).unwrap();
    assert_eq!(
        shown["health_percent"], 87.0,
        "what System Settings shows wins"
    );
}

/// Owner report 2026-12-23: "0.0 W, 0.00 A" while discharging, and nothing told a fast charger from a slow one.
#[test]
fn a_battery_says_how_the_charge_is_going() {
    let read = |power: &str, amps: i64| {
        let record = json!({"AppleRawMaxCapacity": 5000, "Voltage": 12000, "Amperage": amps});
        battery(&record, power, || None).unwrap()
    };
    let (on, off) = (
        "Now drawing from 'AC Power'\n ",
        "Now drawing from 'Battery Power'\n ",
    );
    for (power, amps, mood) in [
        (format!("{on}41%; charging"), 3500, "fast"),
        (format!("{on}41%; charging"), 3499, "charging"),
        (format!("{on}41%; charging"), 1000, "slow"),
        (format!("{on}80%; charging"), 1000, "charging"),
        (format!("{on}41%; charging"), 0, "charging"),
        (format!("{on}80%; AC attached; not charging"), 0, "holding"),
        (format!("{on}100%; charged"), 0, "full"),
        (format!("{off}21%; discharging"), -500, "battery"),
        (format!("{off}20%; discharging"), -500, "low"),
        (format!("{off}10%; discharging"), -500, "empty"),
    ] {
        assert_eq!(read(&power, amps)["mood"], mood, "{power} {amps}");
    }
    for (power, amps) in [("81%; discharging", 0), ("81%; discharging", 900)] {
        let read = read(&format!("{off}{power}; 0:00 remaining"), amps);
        for key in ["current_a", "power_w", "time_remaining_seconds"] {
            assert!(read[key].is_null(), "{key} {amps}: {read}");
        }
    }
    assert!(read(&format!("{on}41%; charging"), -300)["current_a"].is_null());
    assert!(battery(&json!({}), "AC Power 50%", || None).unwrap()["mood"].is_null());
}

#[test]
fn a_cable_that_just_went_in_or_out_counts_before_the_registry_catches_up() {
    let state = |charging: bool, power: &str| {
        battery(&json!({ "IsCharging": charging }), power, || None).unwrap()["state"].clone()
    };
    assert_eq!(state(false, "'AC Power' 37%; charging;"), "charging");
    assert_eq!(
        state(true, "'Battery Power' 37%; discharging;"),
        "discharging"
    );
    assert_eq!(state(true, "'Battery Power' 37%;"), "discharging");
}

#[test]
fn battery_states_and_missing_batteries() {
    let state = |power: &str| battery(&json!({}), power, || None).map(|b| b["state"].clone());
    let plugged = "Now drawing from 'AC Power'\n -InternalBattery-0\t";
    assert_eq!(
        state(&format!("{plugged}100%; charged;")).unwrap(),
        "charged"
    );
    assert_eq!(
        state(&format!("{plugged}50%; charging; 1:00 remaining")).unwrap(),
        "charging"
    );
    assert_eq!(
        state(&format!("{plugged}80%; AC attached; not charging")).unwrap(),
        "holding"
    );
    assert_eq!(
        state(&format!("{plugged}100%; AC attached; not charging")).unwrap(),
        "charged"
    );
    assert_eq!(state(&format!("{plugged}50%")).unwrap(), "unknown");
    assert!(state("No batteries available").is_none());
    assert!(state("").is_none());
    let odd = json!({"Voltage": 0, "Temperature": 90_000, "BatteryHealth": "x".repeat(60), "DesignCapacity": 100});
    let read = battery(&odd, "Battery Power 999%", || None).unwrap();
    for key in [
        "percent",
        "voltage_v",
        "temperature_c",
        "condition",
        "designed_capacity_mah",
    ] {
        assert!(read[key].is_null(), "{key}: {read}");
    }
}

#[test]
fn maximum_capacity_is_found_anywhere_in_the_power_report() {
    let report = |text: &str| json!({"SPPowerDataType": [{"a": 1}, {"info": {"sppower_battery_health_maximum_capacity": text}}]});
    assert_eq!(find_capacity(&report("87%")), Some(87));
    for text in ["0%", "101%", "unknown", ""] {
        assert_eq!(find_capacity(&report(text)), None, "{text}");
    }
}

#[test]
fn every_connected_device_is_listed_and_its_battery_only_where_macos_reports_one() {
    let report = json!({"SPBluetoothDataType": [{
        "device_connected": [
            {"Cyd k8pro": {"device_address": "6C:93:08:63:AC:FB", "device_minorType": "Keyboard", "device_serialNumber": "SECRET"}},
            {"Sedhu’s AirPods Pro": {"device_minorType": "Headphones", "device_batteryLevelLeft": "100%",
                "device_batteryLevelRight": "90%", "device_batteryLevelCase": "55%", "device_serialNumberLeft": "SECRET"}},
            {"Sedhu’s Magic Trackpad": {"device_minorType": "Magic Trackpad"}},
        ],
    }]});
    let registry = [json!({"Product": "Sedhu’s Magic Trackpad", "BatteryPercent": 34})];
    let found = bluetooth_devices(&registry, Some(&report)).unwrap();
    assert_eq!(found.len(), 3, "the keyboard is listed without a battery");
    assert_eq!(
        found[0],
        json!({"name": "Cyd k8pro", "kind": "Keyboard", "percent": null, "left": null, "right": null, "case": null})
    );
    assert_eq!(found[1]["left"], json!(100));
    assert_eq!(
        (found[1]["right"].clone(), found[1]["case"].clone()),
        (json!(90), json!(55))
    );
    assert_eq!(
        found[2]["percent"],
        json!(34),
        "the registry's level is kept for a device without profiler levels"
    );
    assert!(
        !serde_json::to_string(&found).unwrap().contains("SECRET"),
        "serial numbers are never shown"
    );
}

#[test]
fn a_device_only_the_registry_reports_is_still_listed() {
    let found = bluetooth_devices(
        &[json!({"DeviceName": "Magic Mouse", "BatteryPercent": 18})],
        None,
    )
    .unwrap();
    assert_eq!(
        found,
        [
            json!({"name": "Magic Mouse", "kind": "", "percent": 18, "left": null, "right": null, "case": null})
        ]
    );
    assert!(bluetooth_devices(&[], None).is_none());
}

#[test]
fn two_devices_with_one_name_do_not_share_a_registry_level() {
    let registry = [
        json!({"DeviceName": "Keyboard", "BatteryPercent": 40}),
        json!({"DeviceName": "Keyboard", "BatteryPercent": 70}),
    ];
    let report = json!({"SPBluetoothDataType": [{"device_connected": [
        {"Keyboard": {"device_minorType": "Keyboard"}},
        {"Keyboard": {"device_minorType": "Keyboard"}},
    ]}]});
    let found = bluetooth_devices(&registry, Some(&report)).unwrap();
    // Both devices are listed without a percent they may not have, and both registry levels are still shown.
    let percents: Vec<&Value> = found.iter().map(|device| &device["percent"]).collect();
    assert_eq!(
        percents,
        [&json!(null), &json!(null), &json!(40), &json!(70)]
    );
}

#[test]
fn a_unique_name_takes_its_registry_level_once() {
    let registry = [json!({"DeviceName": "Magic Mouse", "BatteryPercent": 18})];
    let report = json!({"SPBluetoothDataType": [{"device_connected": [
        {"Magic Mouse": {"device_minorType": "Mouse"}},
    ]}]});
    let found = bluetooth_devices(&registry, Some(&report)).unwrap();
    assert_eq!(found.len(), 1, "matched, not listed twice: {found:?}");
    assert_eq!(found[0]["percent"], json!(18));
}

#[test]
fn accessories_need_a_name_and_a_level() {
    let entries = [
        json!({"Product": " Magic Mouse ", "BatteryPercent": 55}),
        json!({"DeviceName": "Keyboard", "BatteryPercent": 101}),
        json!({"BatteryPercent": 40}),
        json!({"Product": "Bad\nname", "BatteryPercent": 40}),
    ];
    let found = accessories(&entries).unwrap();
    assert_eq!(found, [json!({"name": "Magic Mouse", "percent": 55})]);
    assert!(accessories(&[]).is_none());
}

#[test]
fn the_support_summary_reads_as_before() {
    let summary = support_summary(Some("Mac Studio"), "27.3", "arm64", 10, Some(10), 32 * GB);
    assert_eq!(
        summary["report_text"],
        "Model: Mac Studio\nOperating system: macOS 27.3\nArchitecture: arm64\n\
         CPU cores: 10 physical, 10 logical\nMemory: 32 GB"
    );
    let unknown = support_summary(None, "27.3", "arm64", 10, None, 32 * GB);
    assert!(unknown["model_name"].is_null());
    assert!(unknown["report_text"]
        .as_str()
        .unwrap()
        .contains("CPU cores: 10 logical"));
    assert!(valid_model("MacBook Pro (16-inch, 2021)") && !valid_model("Mac/13"));
}

#[test]
fn a_reading_is_reused_for_one_second() {
    let taken = |ago: Duration| Sample {
        at: Instant::now().checked_sub(ago).unwrap(),
        value: json!({"cpu_percent": 5}),
    };
    let (value, age) = taken(CACHE / 4).fresh().unwrap();
    assert_eq!(value["cpu_percent"], 5);
    assert!(age >= 250);
    assert!(taken(CACHE).fresh().is_none());
}

/// The names in Python's response models, so the page sees the same fields from either side.
#[test]
fn this_mac_answers_with_every_field_the_page_reads() {
    let first = metrics();
    assert!(first["memory"]["used_bytes"].as_u64().unwrap() > 0);
    assert!(first["cpu_percent"].is_number());
    std::thread::sleep(CACHE);
    let second = metrics();
    assert!(second["cpu_breakdown"]["idle_percent"].is_number());
    assert!(!second["cpu_cores_percent"].as_array().unwrap().is_empty());
    assert!(second["disk"]["volumes"][0]["used_bytes"].as_u64().unwrap() > 0);
    let source = include_str!("../../app.py");
    let model = |name: &str| -> Vec<String> {
        let start = source.find(&format!("class {name}(BaseModel):")).unwrap();
        let body = source[start..].split("\n\n\n").next().unwrap();
        body.lines()
            .skip(2)
            .filter_map(|line| line.trim().split_once(':'))
            .map(|(field, _)| field.to_owned())
            .collect()
    };
    let fields =
        |value: &Value| -> Vec<String> { value.as_object().unwrap().keys().cloned().collect() };
    let same = |name: &str, value: &Value| {
        let (mut expected, mut found) = (model(name), fields(value));
        expected.sort();
        found.sort();
        assert_eq!(found, expected, "{name}");
    };
    same("SystemMetricsResponse", &second);
    same("SystemDiskDetailsResponse", &second["disk"]);
    same("SystemMemoryBreakdownResponse", &second["memory"]);
    same("SystemResourceResponse", &resources().unwrap());
    same("SystemInfoResponse", &info().unwrap());
    let battery = battery(&json!({}), "AC Power 50%", || None).unwrap();
    same("SystemBatteryMetricsResponse", &battery);
}

/// `cargo test --lib print_the_answers -- --ignored --nocapture`, to compare with Python's on the same Mac.
#[test]
#[ignore = "prints this Mac's readings"]
fn print_the_answers() {
    metrics();
    let started = Instant::now();
    std::thread::sleep(CACHE * 2);
    let read = Instant::now();
    let answer = metrics();
    println!(
        "{answer:#}\nread in {:?} after {:?}",
        read.elapsed(),
        read - started
    );
    println!("{:#}\n{:#}", resources().unwrap(), info().unwrap());
}
