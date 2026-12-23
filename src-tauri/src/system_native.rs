//! Raw macOS readings for the system pages: one function per kernel or IOKit call, no policy. Every reading is
//! optional; a call that fails gives `None` and the page leaves that part out.
use serde_json::Value;
use std::collections::BTreeMap;
use std::ffi::{CStr, CString};
use std::io::Read;
use std::mem::{size_of, zeroed, MaybeUninit};
use std::process::{Command, Stdio};
use std::sync::OnceLock;
use std::time::{Duration, Instant};

/// User, system, idle and nice ticks since start-up (the kernel's order).
pub type Ticks = [u32; 4];

#[allow(deprecated)] // libc points to the mach2 crate for this one call.
fn host() -> libc::mach_port_t {
    // Each call adds a reference to the port, so it is asked for once.
    static HOST: OnceLock<libc::mach_port_t> = OnceLock::new();
    // SAFETY: no arguments; returns this process's host port.
    *HOST.get_or_init(|| unsafe { libc::mach_host_self() })
}

fn host_statistics<T>(flavor: i32) -> Option<T> {
    let mut value = MaybeUninit::<T>::zeroed();
    let mut count = (size_of::<T>() / size_of::<libc::integer_t>()) as libc::mach_msg_type_number_t;
    // SAFETY: `count` is the size of `value` in the kernel's units; the kernel writes at most that much, and the
    // struct is plain integers, so any fields it leaves out stay zero.
    unsafe {
        let status = libc::host_statistics64(host(), flavor, value.as_mut_ptr().cast(), &mut count);
        (status == libc::KERN_SUCCESS).then(|| value.assume_init())
    }
}

/// All cores together. Added up here because the kernel refreshes its own total only a few times a second, so two
/// readings close together would show no time passing.
pub fn cpu_ticks() -> Option<Ticks> {
    let sum =
        |total: Ticks, core: Ticks| std::array::from_fn(|at| total[at].wrapping_add(core[at]));
    core_ticks()?.into_iter().reduce(sum)
}

pub fn core_ticks() -> Option<Vec<Ticks>> {
    let mut cores: libc::natural_t = 0;
    let mut info: libc::processor_info_array_t = std::ptr::null_mut();
    let mut count: libc::mach_msg_type_number_t = 0;
    // SAFETY: the kernel allocates `info` with `count` integers, four per core; it is copied out and freed.
    unsafe {
        let status = libc::host_processor_info(
            host(),
            libc::PROCESSOR_CPU_LOAD_INFO,
            &mut cores,
            &mut info,
            &mut count,
        );
        if status != libc::KERN_SUCCESS || info.is_null() {
            return None;
        }
        let ticks = std::slice::from_raw_parts(info.cast::<u32>(), count as usize)
            .chunks_exact(4)
            .take(cores as usize)
            .map(|core| [core[0], core[1], core[2], core[3]])
            .collect();
        #[allow(deprecated)]
        libc::vm_deallocate(
            libc::mach_task_self(),
            info as libc::vm_address_t,
            count as usize * size_of::<libc::integer_t>(),
        );
        Some(ticks)
    }
}

/// Memory in bytes, named as `vm_stat` and Activity Monitor name it.
#[derive(Clone, Copy, Debug, Default)]
pub struct Memory {
    pub total: u64,
    pub free: u64,
    pub speculative: u64,
    pub inactive: u64,
    pub wired: u64,
    pub purgeable: u64,
    pub compressed: u64,
    pub file_backed: u64,
    pub anonymous: u64,
}

pub fn memory() -> Option<Memory> {
    let pages = host_statistics::<libc::vm_statistics64>(libc::HOST_VM_INFO64)?;
    // SAFETY: a constant lookup.
    let page = u64::try_from(unsafe { libc::sysconf(libc::_SC_PAGESIZE) }).ok()?;
    let bytes = |count: libc::natural_t| u64::from(count) * page;
    Some(Memory {
        total: sysctl_number("hw.memsize")?,
        free: bytes(pages.free_count),
        speculative: bytes(pages.speculative_count),
        inactive: bytes(pages.inactive_count),
        wired: bytes(pages.wire_count),
        purgeable: bytes(pages.purgeable_count),
        compressed: bytes(pages.compressor_page_count),
        file_backed: bytes(pages.external_page_count),
        anonymous: bytes(pages.internal_page_count),
    })
}

fn sysctl(name: &str) -> Option<Vec<u8>> {
    let name = CString::new(name).ok()?;
    let mut length = 0;
    // SAFETY: the first call only asks for the size; the second writes at most `length` bytes.
    unsafe {
        let none = std::ptr::null_mut();
        if libc::sysctlbyname(name.as_ptr(), none, &mut length, none, 0) != 0 {
            return None;
        }
        let mut value = vec![0_u8; length];
        let into = value.as_mut_ptr().cast();
        if libc::sysctlbyname(name.as_ptr(), into, &mut length, none, 0) != 0 {
            return None;
        }
        value.truncate(length);
        Some(value)
    }
}

pub fn sysctl_text(name: &str) -> Option<String> {
    let value = sysctl(name)?;
    let text = value.split(|byte| *byte == 0).next()?;
    Some(std::str::from_utf8(text).ok()?.trim().to_owned())
}

/// A 32 or 64 bit number.
pub fn sysctl_number(name: &str) -> Option<u64> {
    let value = sysctl(name)?;
    match value.len() {
        4 => u64::try_from(i32::from_ne_bytes(value.try_into().ok()?)).ok(),
        8 => Some(u64::from_ne_bytes(value.try_into().ok()?)),
        _ => None,
    }
}

fn sysctl_struct<T: Copy>(name: &str) -> Option<T> {
    let value = sysctl(name)?;
    // SAFETY: the size matches and `T` is one of the kernel's plain structs.
    (value.len() == size_of::<T>()).then(|| unsafe { value.as_ptr().cast::<T>().read_unaligned() })
}

/// Used and total bytes of swap.
pub fn swap() -> Option<(u64, u64)> {
    let swap: libc::xsw_usage = sysctl_struct("vm.swapusage")?;
    Some((swap.xsu_used, swap.xsu_total))
}

/// Seconds since the epoch at which this Mac started.
pub fn boot_time() -> Option<i64> {
    let started: libc::timeval = sysctl_struct("kern.boottime")?;
    (started.tv_sec > 0).then_some(started.tv_sec)
}

pub fn load_average() -> Option<[f64; 3]> {
    let mut load = [0.0; 3];
    // SAFETY: room for the three values asked for.
    (unsafe { libc::getloadavg(load.as_mut_ptr(), 3) } == 3).then_some(load)
}

#[derive(Clone, Copy, Debug)]
pub struct Volume {
    pub used: u64,
    pub total: u64,
    pub available: u64,
}

/// The space used on the volume holding `path`. APFS volumes share one pool, so the used part is asked for by
/// name; free space subtracted from the total would count the other volumes too.
pub fn volume(path: &str) -> Option<Volume> {
    #[repr(C, packed(4))]
    struct Answer {
        length: u32,
        used: u64,
    }
    let path = CString::new(path).ok()?;
    // SAFETY: both structs are zeroed plain data, the path is a C string and the sizes are the structs' own.
    unsafe {
        let mut stats: libc::statfs = zeroed();
        if libc::statfs(path.as_ptr(), &mut stats) != 0 {
            return None;
        }
        let block = u64::from(stats.f_bsize);
        let total = stats.f_blocks.checked_mul(block)?;
        let mut wanted: libc::attrlist = zeroed();
        wanted.bitmapcount = libc::ATTR_BIT_MAP_COUNT;
        wanted.volattr = libc::ATTR_VOL_INFO | libc::ATTR_VOL_SPACEUSED;
        let mut answer: Answer = zeroed();
        let status = libc::getattrlist(
            path.as_ptr(),
            (&raw mut wanted).cast(),
            (&raw mut answer).cast(),
            size_of::<Answer>(),
            0,
        );
        let complete = status == 0 && answer.length as usize == size_of::<Answer>();
        let used = if complete {
            answer.used
        } else {
            total.checked_sub(stats.f_bfree.checked_mul(block)?)?
        };
        Some(Volume {
            used,
            total,
            available: stats.f_bavail.checked_mul(block)?,
        })
    }
}

/// Mount points of volumes on a real device.
pub fn mount_points() -> Vec<String> {
    // SAFETY: a null buffer only asks for the count; the second call writes at most the bytes given.
    let mounts = unsafe {
        let count = libc::getfsstat(std::ptr::null_mut(), 0, libc::MNT_NOWAIT);
        if count <= 0 {
            return Vec::new();
        }
        let mut mounts: Vec<libc::statfs> = vec![zeroed(); count as usize];
        let bytes = (mounts.len() * size_of::<libc::statfs>()) as libc::c_int;
        let filled = libc::getfsstat(mounts.as_mut_ptr(), bytes, libc::MNT_NOWAIT);
        mounts.truncate(filled.max(0) as usize);
        mounts
    };
    mounts
        .iter()
        .filter_map(|mount| {
            // SAFETY: the kernel ends both names with a zero byte.
            let (device, point) = unsafe {
                (
                    CStr::from_ptr(mount.f_mntfromname.as_ptr()),
                    CStr::from_ptr(mount.f_mntonname.as_ptr()),
                )
            };
            let device = device.to_str().ok()?;
            let on_device = device.starts_with('/') && std::path::Path::new(device).exists();
            on_device
                .then(|| point.to_str().ok().map(str::to_owned))
                .flatten()
        })
        .collect()
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub struct Interface {
    pub sent: u64,
    pub received: u64,
    pub running: bool,
}

/// Byte counters per network interface since start-up.
pub fn interfaces() -> Option<BTreeMap<String, Interface>> {
    let mut query = [libc::CTL_NET, libc::PF_ROUTE, 0, 0, libc::NET_RT_IFLIST2, 0];
    let none = std::ptr::null_mut();
    let mut length = 0;
    // SAFETY: the first call asks for the size, the second writes at most `length` bytes.
    let messages = unsafe {
        if libc::sysctl(query.as_mut_ptr(), 6, none, &mut length, none, 0) != 0 {
            return None;
        }
        length += 4096; // An interface can appear between the two calls.
        let mut messages = vec![0_u8; length];
        let into = messages.as_mut_ptr().cast();
        if libc::sysctl(query.as_mut_ptr(), 6, into, &mut length, none, 0) != 0 {
            return None;
        }
        messages.truncate(length);
        messages
    };
    let mut found = BTreeMap::new();
    let mut rest = messages.as_slice();
    while rest.len() >= 4 {
        let size = usize::from(u16::from_ne_bytes([rest[0], rest[1]]));
        if size < 4 || size > rest.len() {
            break;
        }
        if i32::from(rest[3]) == libc::RTM_IFINFO2 && size >= size_of::<libc::if_msghdr2>() {
            // SAFETY: the message is at least as long as the struct, which is plain data.
            let message: libc::if_msghdr2 =
                unsafe { rest.as_ptr().cast::<libc::if_msghdr2>().read_unaligned() };
            let mut name = [0 as libc::c_char; libc::IF_NAMESIZE];
            // SAFETY: the buffer has the size the call documents and is zero-terminated on success.
            let name = unsafe {
                (!libc::if_indextoname(message.ifm_index.into(), name.as_mut_ptr()).is_null())
                    .then(|| CStr::from_ptr(name.as_ptr()).to_string_lossy().into_owned())
            };
            if let Some(name) = name {
                let interface = Interface {
                    sent: message.ifm_data.ifi_obytes,
                    received: message.ifm_data.ifi_ibytes,
                    running: message.ifm_flags & libc::IFF_RUNNING != 0,
                };
                found.insert(name, interface);
            }
        }
        rest = &rest[size..];
    }
    Some(found)
}

/// The first IPv4 address of each interface.
pub fn ipv4_addresses() -> BTreeMap<String, String> {
    let mut found = BTreeMap::new();
    // SAFETY: the list is only read between `getifaddrs` and `freeifaddrs`, and an address is read as IPv4 only
    // when its family says so.
    unsafe {
        let mut list = std::ptr::null_mut();
        if libc::getifaddrs(&mut list) != 0 {
            return found;
        }
        let mut next = list;
        while let Some(entry) = next.as_ref() {
            next = entry.ifa_next;
            let is_ipv4 = entry
                .ifa_addr
                .as_ref()
                .is_some_and(|address| i32::from(address.sa_family) == libc::AF_INET);
            if is_ipv4 {
                let address = entry.ifa_addr.cast::<libc::sockaddr_in>().read_unaligned();
                let address = std::net::Ipv4Addr::from(u32::from_be(address.sin_addr.s_addr));
                let name = CStr::from_ptr(entry.ifa_name)
                    .to_string_lossy()
                    .into_owned();
                found.entry(name).or_insert_with(|| address.to_string());
            }
        }
        libc::freeifaddrs(list);
    }
    found
}

unsafe extern "C" {
    fn officekit_macos_registry_read(
        class: *const libc::c_char,
        keys: *const libc::c_char,
        buffer: *mut libc::c_char,
        capacity: i32,
    ) -> i32;
}

/// The named properties of every IOKit entry of `class` that has at least one of them.
pub fn registry(class: &str, keys: &[&str]) -> Vec<Value> {
    let (Ok(class), Ok(keys)) = (CString::new(class), CString::new(keys.join("\n"))) else {
        return Vec::new();
    };
    let mut buffer = vec![0_u8; 64 * 1024];
    // SAFETY: both strings are zero-terminated and the function writes at most `capacity` bytes.
    let length = unsafe {
        officekit_macos_registry_read(
            class.as_ptr(),
            keys.as_ptr(),
            buffer.as_mut_ptr().cast(),
            buffer.len() as i32,
        )
    };
    usize::try_from(length)
        .ok()
        .and_then(|length| serde_json::from_slice(&buffer[..length]).ok())
        .unwrap_or_default()
}

/// The output of a fixed system tool, or `None` when it fails, runs over `limit` or prints more than `max` bytes.
pub fn tool_output(program: &str, args: &[&str], limit: Duration, max: u64) -> Option<String> {
    let mut child = Command::new(program)
        .args(args)
        .stdin(Stdio::null())
        .stdout(Stdio::piped())
        .stderr(Stdio::null())
        .spawn()
        .ok()?;
    let stdout = child.stdout.take()?;
    let reader = std::thread::spawn(move || {
        let mut output = Vec::new();
        let read = stdout.take(max + 1).read_to_end(&mut output);
        read.ok().map(|_| output)
    });
    let deadline = Instant::now() + limit;
    let succeeded = loop {
        match child.try_wait() {
            Ok(Some(status)) => break status.success(),
            Ok(None) if Instant::now() < deadline => std::thread::sleep(Duration::from_millis(5)),
            _ => {
                let _ = child.kill();
                let _ = child.wait();
                break false;
            }
        }
    };
    let output = reader.join().ok().flatten()?;
    (succeeded && output.len() as u64 <= max)
        .then(|| String::from_utf8(output).ok())
        .flatten()
}

/// One process as the kernel reports it. Time and memory are missing for other users' processes.
#[derive(Clone, Debug)]
pub struct Process {
    pub pid: i32,
    pub parent: i32,
    pub user: u32,
    pub state: u32,
    pub name: String,
    pub executable: Option<String>,
    pub usage: Option<Usage>,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub struct Usage {
    /// Tells a reused process number from the process that had it before.
    pub started: (u64, u64),
    pub cpu_nanoseconds: u64,
    pub resident_bytes: u64,
}

pub fn pids() -> Vec<i32> {
    // SAFETY: a null buffer only asks for the count; the second call writes at most the bytes given.
    unsafe {
        let count = libc::proc_listallpids(std::ptr::null_mut(), 0).max(0) as usize;
        let mut pids = vec![0_i32; count + 64];
        let bytes = (pids.len() * size_of::<i32>()) as libc::c_int;
        let filled = libc::proc_listallpids(pids.as_mut_ptr().cast(), bytes);
        pids.truncate(filled.max(0) as usize);
        pids.retain(|pid| *pid > 0);
        pids
    }
}

fn pid_info<T>(pid: i32, flavor: libc::c_int) -> Option<T> {
    let mut info = MaybeUninit::<T>::zeroed();
    let size = size_of::<T>() as libc::c_int;
    // SAFETY: `size` is the size of `info`, a plain kernel struct, and it is used only when it was filled whole.
    unsafe {
        let filled = libc::proc_pidinfo(pid, flavor, 0, info.as_mut_ptr().cast(), size);
        (filled == size).then(|| info.assume_init())
    }
}

/// The kernel counts processor time in its own clock ticks.
#[allow(deprecated)] // libc points to the mach2 crate for this one call.
fn nanoseconds(ticks: u64) -> u64 {
    static BASE: OnceLock<(u64, u64)> = OnceLock::new();
    let (numerator, denominator) = *BASE.get_or_init(|| {
        let mut base = libc::mach_timebase_info { numer: 0, denom: 0 };
        // SAFETY: writes the two fields.
        unsafe { libc::mach_timebase_info(&mut base) };
        (u64::from(base.numer.max(1)), u64::from(base.denom.max(1)))
    });
    (u128::from(ticks) * u128::from(numerator) / u128::from(denominator)) as u64
}

pub fn executable(pid: i32) -> Option<String> {
    let mut path = vec![0_u8; libc::PROC_PIDPATHINFO_MAXSIZE as usize];
    // SAFETY: writes at most the buffer's length and returns how much it wrote.
    let length = unsafe { libc::proc_pidpath(pid, path.as_mut_ptr().cast(), path.len() as u32) };
    path.truncate(usize::try_from(length).ok().filter(|length| *length > 0)?);
    String::from_utf8(path).ok()
}

pub fn process(pid: i32) -> Option<Process> {
    let info: libc::proc_bsdshortinfo = pid_info(pid, libc::PROC_PIDT_SHORTBSDINFO)?;
    let short: Vec<u8> = info
        .pbsi_comm
        .iter()
        .map(|byte| *byte as u8)
        .take_while(|byte| *byte != 0)
        .collect();
    let mut name = String::from_utf8_lossy(&short).into_owned();
    let executable = executable(pid);
    // The kernel cuts names at 15 or 16 bytes; the file name has the rest.
    if short.len() >= 15 {
        let file = executable
            .as_deref()
            .and_then(|path| path.rsplit('/').next());
        if let Some(full) = file.filter(|file| file.as_bytes().starts_with(&short)) {
            name = full.to_owned();
        }
    }
    let usage =
        pid_info::<libc::proc_taskallinfo>(pid, libc::PROC_PIDTASKALLINFO).map(|all| Usage {
            started: (all.pbsd.pbi_start_tvsec, all.pbsd.pbi_start_tvusec),
            cpu_nanoseconds: nanoseconds(
                all.ptinfo
                    .pti_total_user
                    .saturating_add(all.ptinfo.pti_total_system),
            ),
            resident_bytes: all.ptinfo.pti_resident_size,
        });
    Some(Process {
        pid,
        parent: info.pbsi_ppid as i32,
        user: info.pbsi_ruid,
        state: info.pbsi_status,
        name,
        executable,
        usage,
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn this_mac_gives_plausible_readings() {
        let memory = memory().unwrap();
        assert!(memory.total >= 4 << 30);
        for part in [
            memory.free,
            memory.wired,
            memory.anonymous,
            memory.file_backed,
        ] {
            assert!(part > 0 && part < memory.total, "{memory:?}");
        }
        let cores = core_ticks().unwrap();
        assert_eq!(Some(cores.len() as u64), sysctl_number("hw.logicalcpu"));
        assert!(cpu_ticks().unwrap()[2] > 0);
        assert!(boot_time().unwrap() > 1_600_000_000);
        assert!(load_average().is_some() && swap().is_some());
        let data = volume("/System/Volumes/Data")
            .or_else(|| volume("/"))
            .unwrap();
        assert!(data.used > 0 && data.used < data.total, "{data:?}");
        assert!(mount_points().contains(&"/".to_owned()));
        assert!(interfaces().unwrap().contains_key("lo0"));
        assert_eq!(ipv4_addresses()["lo0"], "127.0.0.1");
    }

    #[test]
    fn this_process_is_listed_with_its_own_numbers() {
        let pid = std::process::id() as i32;
        assert!(pids().contains(&pid));
        let own = process(pid).unwrap();
        // SAFETY: no arguments.
        assert_eq!(own.user, unsafe { libc::getuid() });
        let usage = own.usage.unwrap();
        assert!(usage.resident_bytes > 1 << 20 && usage.cpu_nanoseconds > 0);
        assert_eq!(
            own.executable,
            std::env::current_exe()
                .ok()
                .map(|p| p.display().to_string())
        );
        assert!(process(i32::MAX).is_none());
    }

    #[test]
    fn a_tool_is_stopped_at_its_time_and_size_limits() {
        let long = Duration::from_secs(5);
        assert_eq!(
            tool_output("/bin/echo", &["hi"], long, 10).as_deref(),
            Some("hi\n")
        );
        assert!(tool_output("/bin/echo", &["too long"], long, 3).is_none());
        assert!(tool_output("/usr/bin/false", &[], long, 10).is_none());
        let started = Instant::now();
        assert!(tool_output("/bin/sleep", &["5"], Duration::from_millis(50), 10).is_none());
        assert!(started.elapsed() < Duration::from_secs(2));
    }
}
