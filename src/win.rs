//! The few Windows calls the watcher and `status` need.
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
