//! The few Windows calls the watcher and `status` need.
use std::ffi::c_void;
use std::path::{Path, PathBuf};
use std::ptr::{null, null_mut};
use std::time::Duration;
use windows_sys::Win32::Foundation::{CloseHandle, HANDLE, INVALID_HANDLE_VALUE, WAIT_OBJECT_0};

fn wide(s: impl AsRef<std::ffi::OsStr>) -> Vec<u16> {
    use std::os::windows::ffi::OsStrExt;
    s.as_ref().encode_wide().chain([0]).collect()
}

/// Wakes the watcher when something changes in Spotify's folder; its poll interval stays as the fallback.
pub struct DirWatch {
    dir: PathBuf,
    subtree: bool,
    handle: Option<HANDLE>,
}

impl DirWatch {
    pub fn new(spa: &Path) -> Self {
        let parent = spa.parent().unwrap_or(spa);
        // An open handle on `Apps` would stop an updater from renaming the Spotify folder above it, so watch from there.
        let (dir, subtree) = match parent.parent() {
            Some(up) if parent.file_name().is_some_and(|n| n.eq_ignore_ascii_case("Apps")) => (up, true),
            _ => (parent, false),
        };
        Self::open(dir, subtree)
    }

    /// Just this folder, without what is below it.
    pub fn folder(dir: &Path) -> Self {
        Self::open(dir, false)
    }

    fn open(dir: &Path, subtree: bool) -> Self {
        let mut w = DirWatch { dir: dir.into(), subtree, handle: None };
        w.reopen();
        w
    }

    fn close(&mut self) {
        use windows_sys::Win32::Storage::FileSystem::FindCloseChangeNotification;
        if let Some(h) = self.handle.take() {
            unsafe { FindCloseChangeNotification(h) };
        }
    }

    fn reopen(&mut self) {
        use windows_sys::Win32::Storage::FileSystem::{
            FindFirstChangeNotificationW, FILE_NOTIFY_CHANGE_DIR_NAME, FILE_NOTIFY_CHANGE_FILE_NAME, FILE_NOTIFY_CHANGE_LAST_WRITE,
            FILE_NOTIFY_CHANGE_SIZE,
        };
        self.close();
        let what = FILE_NOTIFY_CHANGE_FILE_NAME | FILE_NOTIFY_CHANGE_DIR_NAME | FILE_NOTIFY_CHANGE_LAST_WRITE | FILE_NOTIFY_CHANGE_SIZE;
        let h = unsafe { FindFirstChangeNotificationW(wide(&self.dir).as_ptr(), self.subtree.into(), what) };
        self.handle = (h != INVALID_HANDLE_VALUE && !h.is_null()).then_some(h);
    }

    /// Returns after a change or after `timeout`. Changes made since the last call count.
    pub fn wait(&mut self, timeout: Duration) {
        use windows_sys::Win32::Storage::FileSystem::FindNextChangeNotification;
        use windows_sys::Win32::System::Threading::WaitForSingleObject;
        let Some(h) = self.handle else {
            std::thread::sleep(timeout);
            return self.reopen();
        };
        let changed = unsafe { WaitForSingleObject(h, timeout.as_millis() as u32) } == WAIT_OBJECT_0;
        if changed {
            std::thread::sleep(Duration::from_millis(50)); // one wake-up for a burst of writes
        }
        // Reopened now and then because the handle follows a folder that was renamed away or deleted.
        if !changed || !self.dir.exists() || unsafe { FindNextChangeNotification(h) } == 0 {
            self.reopen();
        }
    }
}

impl Drop for DirWatch {
    fn drop(&mut self) {
        self.close();
    }
}

/// A value under HKEY_CURRENT_USER, or None when it is missing or unreadable.
pub fn user_reg_value(key: &str, name: &str) -> Option<Vec<u8>> {
    use windows_sys::Win32::System::Registry::{RegGetValueW, HKEY_CURRENT_USER, RRF_RT_ANY};
    let mut buf = vec![0u8; 4096];
    let mut len = buf.len() as u32;
    let status = unsafe {
        RegGetValueW(HKEY_CURRENT_USER, wide(key).as_ptr(), wide(name).as_ptr(), RRF_RT_ANY, null_mut(), buf.as_mut_ptr().cast(), &mut len)
    };
    (status == 0).then(|| {
        buf.truncate(len as usize);
        buf
    })
}

/// Rename that fails with AlreadyExists instead of replacing.
pub fn rename_new(from: &Path, to: &Path) -> std::io::Result<()> {
    use windows_sys::Win32::Storage::FileSystem::MoveFileExW;
    match unsafe { MoveFileExW(wide(from).as_ptr(), wide(to).as_ptr(), 0) } {
        0 => Err(std::io::Error::last_os_error()),
        _ => Ok(()),
    }
}

/// Shows a folder in Explorer.
pub fn open_folder(dir: &Path) -> bool {
    use windows_sys::Win32::UI::{Shell::ShellExecuteW, WindowsAndMessaging::SW_SHOWNORMAL};
    // The trailing separator keeps Windows from trying `themes.exe` next to the folder.
    let path = wide(dir.join(""));
    let done = unsafe { ShellExecuteW(null_mut(), null(), path.as_ptr(), null(), null(), SW_SHOWNORMAL) };
    done as usize > 32
}

/// Process ids of every running `exe`.
pub fn pids_of(exe: &str) -> Vec<u32> {
    use windows_sys::Win32::System::Diagnostics::ToolHelp::{
        CreateToolhelp32Snapshot, Process32FirstW, Process32NextW, PROCESSENTRY32W, TH32CS_SNAPPROCESS,
    };
    let mut out = vec![];
    unsafe {
        let snap = CreateToolhelp32Snapshot(TH32CS_SNAPPROCESS, 0);
        if snap == INVALID_HANDLE_VALUE {
            return out;
        }
        let mut e: PROCESSENTRY32W = std::mem::zeroed();
        e.dwSize = size_of::<PROCESSENTRY32W>() as u32;
        let mut more = Process32FirstW(snap, &mut e);
        while more != 0 {
            let len = e.szExeFile.iter().position(|&c| c == 0).unwrap_or(e.szExeFile.len());
            if String::from_utf16_lossy(&e.szExeFile[..len]).eq_ignore_ascii_case(exe) {
                out.push(e.th32ProcessID);
            }
            more = Process32NextW(snap, &mut e);
        }
        CloseHandle(snap);
    }
    out
}

/// Windows hands every inheritable handle to a child, even one started with null output. The watcher would then hold our
/// output pipe open, and whatever reads it (a script capturing `solstice install`) would wait until the watcher ends.
pub fn keep_output_private() {
    use std::os::windows::io::AsRawHandle;
    for h in [std::io::stdout().as_raw_handle(), std::io::stderr().as_raw_handle()] {
        unsafe { windows_sys::Win32::Foundation::SetHandleInformation(h as _, windows_sys::Win32::Foundation::HANDLE_FLAG_INHERIT, 0) };
    }
}

/// A COM object, released on drop. windows-sys has no COM interfaces, so methods are called by their place in the vtable.
struct Com(*mut c_void);

impl Com {
    /// SAFETY: `F` must be the signature of method `index` of this interface.
    unsafe fn method<F: Copy>(&self, index: usize) -> F {
        let vtable = *(self.0 as *const *const *const c_void);
        std::mem::transmute_copy(&*vtable.add(index))
    }

    /// The object a call wrote to its out pointer.
    fn made(call: impl FnOnce(*mut *mut c_void) -> i32) -> Option<Com> {
        let mut p = null_mut();
        (call(&mut p) >= 0 && !p.is_null()).then_some(Com(p))
    }
}

impl Drop for Com {
    fn drop(&mut self) {
        unsafe { self.method::<unsafe extern "system" fn(*mut c_void) -> u32>(2)(self.0) };
    }
}

/// Every recording stream on this PC as (is it running, process id). None when Windows' audio service can't be asked.
/// The microphone entries under CapabilityAccessManager would be simpler, but Windows 11 doesn't list every app there.
fn recording_sessions() -> Option<Vec<(bool, u32)>> {
    use windows_sys::Win32::System::Com::{CoInitializeEx, CoUninitialize, COINIT_MULTITHREADED};
    unsafe {
        if CoInitializeEx(null(), COINIT_MULTITHREADED as u32) < 0 {
            return None;
        }
        let out = read_recording_sessions();
        CoUninitialize();
        out
    }
}

/// SAFETY: COM must be initialized on this thread. Indexes and signatures are those in mmdeviceapi.h and audiopolicy.h.
unsafe fn read_recording_sessions() -> Option<Vec<(bool, u32)>> {
    use windows_sys::core::GUID;
    use windows_sys::Win32::System::Com::{CoCreateInstance, CLSCTX_ALL};
    const ENUMERATOR: GUID = GUID::from_u128(0xBCDE0395_E52F_467C_8E3D_C4579291692E);
    const IMM_DEVICE_ENUMERATOR: GUID = GUID::from_u128(0xA95664D2_9614_4F35_A746_DE8DB63617E6);
    const IAUDIO_SESSION_MANAGER2: GUID = GUID::from_u128(0x77AA99A0_1BD6_484F_8BC7_2C654C9A9B6F);
    const IAUDIO_SESSION_CONTROL2: GUID = GUID::from_u128(0xBFB7FF88_7239_4FC9_8FA2_07C950BE9C6D);
    const CAPTURE: i32 = 1;
    const DEVICE_ACTIVE: u32 = 1;
    const SESSION_ACTIVE: i32 = 1;
    type Out = *mut *mut c_void;
    type Get<T> = unsafe extern "system" fn(*mut c_void, *mut T) -> i32;
    type Item<I> = unsafe extern "system" fn(*mut c_void, I, Out) -> i32;
    type Enum = unsafe extern "system" fn(*mut c_void, i32, u32, Out) -> i32;
    type Activate = unsafe extern "system" fn(*mut c_void, *const GUID, u32, *const c_void, Out) -> i32;
    type Query = unsafe extern "system" fn(*mut c_void, *const GUID, Out) -> i32;

    let enumerator = Com::made(|p| CoCreateInstance(&ENUMERATOR, null_mut(), CLSCTX_ALL, &IMM_DEVICE_ENUMERATOR, p))?;
    let devices = Com::made(|p| enumerator.method::<Enum>(3)(enumerator.0, CAPTURE, DEVICE_ACTIVE, p))?;
    let mut count = 0u32;
    devices.method::<Get<u32>>(3)(devices.0, &mut count);
    let mut out = vec![];
    for i in 0..count {
        // A device unplugged meanwhile is skipped.
        let Some(device) = Com::made(|p| devices.method::<Item<u32>>(4)(devices.0, i, p)) else { continue };
        let Some(manager) = Com::made(|p| device.method::<Activate>(3)(device.0, &IAUDIO_SESSION_MANAGER2, CLSCTX_ALL, null(), p)) else {
            continue;
        };
        let Some(sessions) = Com::made(|p| manager.method::<Get<*mut c_void>>(5)(manager.0, p)) else { continue };
        let mut n = 0i32;
        sessions.method::<Get<i32>>(3)(sessions.0, &mut n);
        for j in 0..n {
            let Some(session) = Com::made(|p| sessions.method::<Item<i32>>(4)(sessions.0, j, p)) else { continue };
            let Some(session) = Com::made(|p| session.method::<Query>(0)(session.0, &IAUDIO_SESSION_CONTROL2, p)) else { continue };
            let (mut state, mut pid) = (0i32, 0u32);
            session.method::<Get<i32>>(3)(session.0, &mut state);
            session.method::<Get<u32>>(14)(session.0, &mut pid);
            out.push((state == SESSION_ACTIVE, pid));
        }
    }
    Some(out)
}

/// Whether one of the `apps` processes (looked up by exe name) has a running stream.
fn records(sessions: &[(bool, u32)], apps: &[&str], pids_of: impl Fn(&str) -> Vec<u32>) -> bool {
    let recording: Vec<u32> = sessions.iter().filter(|(running, pid)| *running && *pid != 0).map(|(_, pid)| *pid).collect();
    !recording.is_empty() && apps.iter().any(|exe| pids_of(exe).iter().any(|pid| recording.contains(pid)))
}

/// Whether Discord's desktop app is recording the microphone, which it does during a call. None when that can't be found out.
pub fn discord_in_call() -> Option<bool> {
    const DISCORD: [&str; 4] = ["Discord.exe", "DiscordPTB.exe", "DiscordCanary.exe", "DiscordDevelopment.exe"];
    Some(records(&recording_sessions()?, &DISCORD, pids_of))
}

/// Local time as (year, month, day, hour, minute, second).
pub fn local_time() -> [u16; 6] {
    let mut t = unsafe { std::mem::zeroed() };
    unsafe { windows_sys::Win32::System::SystemInformation::GetLocalTime(&mut t) };
    [t.wYear, t.wMonth, t.wDay, t.wHour, t.wMinute, t.wSecond]
}

/// Copies `s` into a fixed, NUL-terminated field, cutting what doesn't fit.
fn fill(field: &mut [u16], s: &str) {
    let max = field.len() - 1;
    for (to, from) in field[..max].iter_mut().zip(s.encode_utf16()) {
        *to = from;
    }
}

/// A Windows notification that never takes focus. Blocks while it can be seen; false when Windows refused it.
pub fn notify(title: &str, text: &str) -> bool {
    use windows_sys::Win32::UI::Shell::{
        Shell_NotifyIconW, NIF_ICON, NIF_INFO, NIF_TIP, NIIF_INFO, NIM_ADD, NIM_DELETE, NOTIFYICONDATAW,
    };
    use windows_sys::Win32::UI::WindowsAndMessaging::{
        CreateWindowExW, DestroyWindow, DispatchMessageW, LoadIconW, PeekMessageW, HWND_MESSAGE, IDI_INFORMATION, MSG, PM_REMOVE,
    };
    unsafe {
        // The tray icon needs an owner window; a message-only one is never visible.
        let hwnd = CreateWindowExW(0, wide("STATIC").as_ptr(), null(), 0, 0, 0, 0, 0, HWND_MESSAGE, null_mut(), null_mut(), null());
        if hwnd.is_null() {
            return false;
        }
        let mut n: NOTIFYICONDATAW = std::mem::zeroed();
        n.cbSize = size_of::<NOTIFYICONDATAW>() as u32;
        n.hWnd = hwnd;
        n.uID = 1;
        n.uFlags = NIF_ICON | NIF_TIP | NIF_INFO;
        n.hIcon = LoadIconW(null_mut(), IDI_INFORMATION);
        n.dwInfoFlags = NIIF_INFO;
        fill(&mut n.szTip, "Solstice");
        fill(&mut n.szInfoTitle, title);
        fill(&mut n.szInfo, text);
        let shown = Shell_NotifyIconW(NIM_ADD, &n) != 0;
        if shown {
            for _ in 0..300 {
                let mut m: MSG = std::mem::zeroed();
                while PeekMessageW(&mut m, null_mut(), 0, 0, PM_REMOVE) != 0 {
                    DispatchMessageW(&m);
                }
                std::thread::sleep(Duration::from_millis(100));
            }
            Shell_NotifyIconW(NIM_DELETE, &n);
        }
        DestroyWindow(hwnd);
        shown
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn records_needs_a_running_stream_of_that_app() {
        let pids = |exe: &str| if exe == "Discord.exe" { vec![10, 11] } else { vec![] };
        let check = |sessions: &[(bool, u32)]| records(sessions, &["DiscordPTB.exe", "Discord.exe"], pids);
        assert!(check(&[(false, 5), (true, 11)]), "any of its processes");
        assert!(!check(&[(false, 10)]), "stream left open after a call");
        assert!(!check(&[(true, 5)]), "another app records");
        assert!(!check(&[]));
        assert!(!records(&[(true, 0)], &["x.exe"], |_| vec![0]), "pid 0 is Windows itself");
    }

    /// Walks the real COM interfaces: a wrong vtable index or signature would crash here.
    #[test]
    fn recording_sessions_can_be_read_twice() {
        let shape = |s: Option<Vec<(bool, u32)>>| s.is_some(); // None on a machine without the audio service
        assert_eq!(shape(recording_sessions()), shape(recording_sessions()));
    }

    #[test]
    fn fill_cuts_and_terminates() {
        let mut f = [0u16; 4];
        fill(&mut f, "abcdef");
        assert_eq!(f, [97, 98, 99, 0]);
    }

    #[test]
    fn finds_own_process() {
        let me = std::env::current_exe().unwrap();
        assert!(pids_of(me.file_name().unwrap().to_str().unwrap()).contains(&std::process::id()));
        assert!(pids_of("solstice-no-such.exe").is_empty());
    }
}
