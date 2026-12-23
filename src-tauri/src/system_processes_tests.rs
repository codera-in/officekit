use super::*;

const MB: u64 = 1024 * 1024;

fn process(pid: i32, parent: i32, executable: &str, memory: u64) -> Process {
    Process {
        pid,
        parent,
        user: 501,
        state: libc::SSLEEP,
        name: executable.rsplit('/').next().unwrap().to_owned(),
        executable: Some(executable.to_owned()),
        usage: Some(Usage {
            started: (1, 0),
            cpu_nanoseconds: 0,
            resident_bytes: memory * MB,
        }),
    }
}

fn reading(at: Instant, processes: &[Process], gpu: Option<HashMap<i32, u64>>) -> Reading {
    let usage = processes.iter().filter_map(|p| Some((p.pid, p.usage?)));
    Reading {
        at,
        usage: usage.collect(),
        gpu,
    }
}

fn machine(protected: &[i32]) -> Machine {
    Machine {
        user: 501,
        memory_total: 1000 * MB,
        protected: protected.iter().copied().collect(),
    }
}

#[test]
fn load_is_measured_between_two_readings() {
    let start = Instant::now();
    let mut processes = vec![process(10, 1, "/bin/a", 100), process(11, 1, "/bin/b", 50)];
    let before = reading(start, &processes, Some(HashMap::from([(10, 0)])));
    let first = rows(&processes, &machine(&[]), None, &before);
    assert_eq!(first[0].cpu_percent, 0.0);
    assert_eq!(first[0].gpu_percent, None, "no earlier reading to compare");
    assert_eq!(first[1].gpu_percent, Some(0.0), "no graphics client");

    processes[0].usage.as_mut().unwrap().cpu_nanoseconds = 3_000_000_000;
    processes[1].usage.as_mut().unwrap().cpu_nanoseconds = 3_000_000_000;
    processes[1].usage.as_mut().unwrap().started = (2, 0);
    let gpu = Some(HashMap::from([(10, 500_000_000)]));
    let now = reading(start + Duration::from_secs(2), &processes, gpu);
    let rows = rows(&processes, &machine(&[]), Some(&before), &now);
    assert_eq!(rows[0].cpu_percent, 150.0, "one and a half cores");
    assert_eq!(rows[0].gpu_percent, Some(25.0));
    assert_eq!(rows[0].memory_percent, 10.0);
    assert_eq!(
        rows[1].cpu_percent, 0.0,
        "the number was reused by a new process"
    );
}

#[test]
fn only_the_users_own_programs_can_be_quit() {
    let mut processes = vec![
        process(10, 1, "/bin/a", 1),
        process(11, 1, "/bin/b", 1),
        process(12, 1, "/bin/OfficeKit Helper", 1),
        process(13, 1, "/bin/c", 1),
    ];
    processes[1].user = 0;
    let now = reading(Instant::now(), &processes, None);
    let killable = |machine: &Machine| -> Vec<bool> {
        let rows = rows(&processes, machine, None, &now);
        rows.iter().map(|row| row.is_killable).collect()
    };
    assert_eq!(killable(&machine(&[13])), [true, false, false, false]);
    let root = Machine {
        user: 0,
        ..machine(&[])
    };
    assert_eq!(killable(&root), [false; 4]);
}

#[test]
fn officekit_its_parents_and_its_helpers_are_protected() {
    let processes = [
        process(1, 0, "/sbin/launchd", 1),
        process(20, 1, "/bin/shell", 1),
        process(30, 20, "/bin/officekit", 1),
        process(31, 30, "/bin/python", 1),
        process(32, 31, "/bin/ocr", 1),
        process(40, 20, "/bin/other", 1),
    ];
    let protected = protected_pids(30, &processes);
    for pid in [1, 20, 30, 31, 32] {
        assert!(protected.contains(&pid), "{pid}");
    }
    assert!(!protected.contains(&40));
    let loops = [process(5, 6, "/bin/a", 1), process(6, 5, "/bin/b", 1)];
    assert!(protected_pids(5, &loops).contains(&6));
}

#[test]
fn helpers_are_grouped_under_their_application() {
    let app = "/Applications/Browser.app/Contents";
    let helper = format!("{app}/Frameworks/Helper.app/Contents/MacOS/Helper");
    let mut processes = vec![
        process(50, 1, &helper, 300),
        process(51, 1, &format!("{app}/MacOS/Browser"), 100),
        process(52, 51, "/usr/bin/tool", 10),
        process(60, 1, "/bin/alone", 200),
    ];
    processes[0].state = libc::SRUN;
    let now = reading(Instant::now(), &processes, None);
    let rows = rows(&processes, &machine(&[]), None, &now);
    assert_eq!(rows[2].app_name, "Browser", "a tool started by the app");
    let mut apps = applications(&rows);
    apps.sort_by(|a, b| heaviest_first(Sort::Memory, a, b));
    assert_eq!(apps.len(), 2);
    assert_eq!((apps[0].name.as_str(), apps[0].pid), ("Browser", 51));
    assert_eq!(apps[0].process_count, 3);
    assert_eq!(apps[0].memory_mb, 410.0);
    assert_eq!(apps[0].memory_percent, 41.0);
    assert_eq!(apps[0].status, "running");
    assert_eq!(apps[0].gpu_percent, None);
    assert_eq!(apps[0].process_names, ["Browser", "Helper", "tool"]);
}

#[test]
fn graphics_time_is_added_up_per_process() {
    let client = |pid: &str, time: &str| {
        format!("+-o AGXDeviceUserClient  <class>\n  {{\n \"IOUserClientCreator\" = \"pid {pid}, App\"\n {time}\n }}\n")
    };
    let used = |time: u64| format!("\"AppUsage\" = ({{\"accumulatedGPUTime\"={time}}})");
    let listing = client("7", &used(5)) + &client("8", &used(1)) + &client("7", &used(10));
    assert_eq!(
        parse_gpu_times(&listing),
        Some(HashMap::from([(7, 15), (8, 1)]))
    );
    assert_eq!(
        parse_gpu_times(&client("7", "")),
        None,
        "a client without its time"
    );
    assert_eq!(parse_gpu_times(""), None);
}

#[test]
fn a_program_ends_when_asked_and_when_forced() {
    for force in [false, true] {
        let mut child = std::process::Command::new("/bin/sleep")
            .arg("30")
            .spawn()
            .unwrap();
        let pid = i64::from(child.id());
        // Collected on another thread, as launchd does for programs OfficeKit did not start.
        let ended = std::thread::spawn(move || child.wait().unwrap());
        let answer = quit(pid, force, &HashSet::new()).unwrap();
        assert_eq!(answer["name"], "sleep");
        assert!(!ended.join().unwrap().success());
        let gone = quit(pid, force, &HashSet::new()).unwrap_err();
        assert_eq!(gone.0, 404);
    }
}

#[test]
fn a_program_that_ignores_the_request_is_ended_anyway() {
    let mut child = std::process::Command::new("/bin/sh")
        .args(["-c", "trap '' TERM; echo ready; while :; do sleep 1; done"])
        .stdout(std::process::Stdio::piped())
        .spawn()
        .unwrap();
    let mut ready = [0; 5];
    std::io::Read::read_exact(child.stdout.as_mut().unwrap(), &mut ready).unwrap();
    let pid = i64::from(child.id());
    let ended = std::thread::spawn(move || child.wait().unwrap());
    quit(pid, false, &HashSet::new()).unwrap();
    assert!(!ended.join().unwrap().success());
}

#[test]
fn a_process_with_an_unreadable_start_time_has_not_ended() {
    let (first, other) = (Some((10, 5)), Some((11, 0)));
    assert!(is_same(first, first) && !is_same(first, other));
    assert!(is_same(first, None) && is_same(None, first) && is_same(None, None));
}

#[test]
fn protected_and_system_processes_are_refused() {
    assert_eq!(quit(1, false, &HashSet::new()).unwrap_err().0, 403);
    assert_eq!(quit(-1, true, &HashSet::new()).unwrap_err().0, 403);
    assert_eq!(terminate(i64::from(own_pid()), true).unwrap_err().0, 403);
}

#[test]
fn this_mac_lists_its_processes_within_the_limit() {
    let listed = list(5, Sort::Memory);
    let sizes: Vec<u64> = listed["processes"]
        .as_array()
        .unwrap()
        .iter()
        .map(|row| row["memory_bytes"].as_u64().unwrap())
        .collect();
    assert_eq!(sizes.len(), 5);
    assert!(sizes.is_sorted_by(|a, b| a >= b) && sizes[0] > 0);
    assert!(listed["total_count"].as_u64().unwrap() > 20);
    assert!(
        listed["processes"][0].get("bundle").is_none(),
        "paths stay inside the app"
    );
    assert_eq!(listed["applications"].as_array().unwrap().len(), 5);
}
