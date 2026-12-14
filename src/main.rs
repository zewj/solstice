use solstice::{apply, default_spa, ext_dir, home, restore, status, Res};
use std::fs;
use std::path::{Path, PathBuf};
use std::process::{exit, Command, Stdio};

const USAGE: &str = "usage: solstice <install|uninstall|apply|restore|status> [--spa <path to xpui.spa>]
       solstice <play|pause|toggle|next|prev|now>
  install    copy Solstice to %LOCALAPPDATA%\\solstice, patch Spotify, re-patch after every Spotify update
  uninstall  stop re-patching and restore Spotify (pass the same --spa you installed with)
  apply      patch Spotify once (restart Spotify to see it)
  restore    put Spotify's original files back (once installed, the watcher re-patches: use uninstall)
  status     show whether Spotify is patched
  play, pause, toggle, next, prev   control the running Spotify (needs install)
  now        print the current track as \"Artist - Title\"

Themes and extensions: put *.css and *.js files in %APPDATA%\\solstice\\extensions.
After install they are picked up automatically; restart Spotify to see changes.";

const RUN_KEY: &str = r"HKCU\Software\Microsoft\Windows\CurrentVersion\Run";
const WATCH_EXE: &str = "solstice-watch.exe";

fn main() {
    let args: Vec<String> = std::env::args().skip(1).collect();
    if let Some(verb) = args.first().filter(|a| a.as_str() == "now" || solstice::bridge::VERBS.contains(&a.as_str())) {
        if let Err(e) = solstice::bridge::cli(verb) {
            fail(&format!("solstice: {e}"));
        }
        return;
    }
    let spa_arg = args.iter().position(|a| a == "--spa").map(|i| match args.get(i + 1) {
        Some(p) => PathBuf::from(p),
        None => fail(USAGE),
    });
    let spa = spa_arg.clone().map_or_else(default_spa, Ok);
    let result = spa.and_then(|spa| match args.first().map(String::as_str) {
        Some("install") => install(&spa, spa_arg.is_some()),
        Some("uninstall") => uninstall(&spa),
        Some("apply") => ext_dir().and_then(|ext| apply(&spa, &ext).map(drop)),
        Some("restore") => restore(&spa),
        Some("status") => status(&spa),
        _ => fail(USAGE),
    });
    if let Err(e) = result {
        fail(&format!("solstice: {e}"));
    }
}

fn fail(msg: &str) -> ! {
    eprintln!("{msg}");
    exit(1)
}

/// Full path, so a reg.exe/taskkill.exe dropped next to solstice.exe can't run instead.
fn system32(exe: &str) -> PathBuf {
    let root = std::env::var_os("SystemRoot").unwrap_or_else(|| r"C:\Windows".into());
    PathBuf::from(root).join("System32").join(exe)
}

/// Stop our own watcher by the pid it recorded (the image-name filter guards against a reused pid),
/// then wait for it to exit so its exe can be overwritten.
fn stop_watcher() -> Res<()> {
    let home = home()?;
    if let Ok(pid) = fs::read_to_string(home.join("watch.pid")) {
        let _ = Command::new(system32("taskkill.exe"))
            .args(["/F", "/PID", pid.trim(), "/FI", &format!("IMAGENAME eq {WATCH_EXE}")])
            .output();
    }
    for _ in 0..50 {
        // The watcher holds watch.lock exclusively while it runs.
        if !home.join("watch.lock").exists() || fs::OpenOptions::new().write(true).open(home.join("watch.lock")).is_ok() {
            return Ok(());
        }
        std::thread::sleep(std::time::Duration::from_millis(100));
    }
    Err("the Solstice watcher didn't stop; end solstice-watch.exe in Task Manager and retry".into())
}

/// The Run value: the watcher, plus `--spa` when install was given one (the watcher defaults to Spotify's usual spa).
fn run_value(watcher: &Path, spa: Option<&Path>) -> Res<String> {
    let mut v = format!("\"{}\"", watcher.display());
    if let Some(spa) = spa {
        let s = spa.display().to_string();
        // Inside quotes, a '"' or a trailing '\' would end the argument early when Windows splits the command line.
        if s.contains('"') || s.ends_with('\\') {
            return Err(format!("can't watch {s}: unsupported path").into());
        }
        v += &format!(" --spa \"{s}\"");
    }
    Ok(v)
}

fn install(spa: &Path, explicit_spa: bool) -> Res<()> {
    let here = std::env::current_exe()?;
    let src_dir = here.parent().ok_or("can't find solstice.exe's folder")?;
    let bin = home()?.join("bin");
    fs::create_dir_all(&bin)?;
    let watcher = bin.join(WATCH_EXE);
    // Absolute: the watcher starts at logon in another working directory. Checked before the watcher is stopped,
    // so a bad --spa leaves the running one alone.
    let watched = if explicit_spa { Some(std::path::absolute(spa)?) } else { None };
    let run = run_value(&watcher, watched.as_deref())?;
    if here != bin.join("solstice.exe") && !src_dir.join(WATCH_EXE).exists() {
        return Err(format!("{WATCH_EXE} must sit next to solstice.exe").into()); // before the running watcher is stopped
    }
    stop_watcher()?; // the running watcher locks its exe
    if here != bin.join("solstice.exe") {
        fs::copy(&here, bin.join("solstice.exe"))?;
        fs::copy(src_dir.join(WATCH_EXE), bin.join(WATCH_EXE))
            .map_err(|e| format!("{WATCH_EXE} must sit next to solstice.exe: {e}"))?;
    }
    let ok = Command::new(system32("reg.exe"))
        .args(["add", RUN_KEY, "/v", "Solstice", "/t", "REG_SZ", "/f", "/d"])
        .arg(run)
        .output()?
        .status
        .success();
    if !ok {
        return Err("couldn't add Solstice to startup (reg add failed)".into());
    }
    let ext = ext_dir()?;
    fs::create_dir_all(&ext)?;
    // Start the watcher first so a failed apply below doesn't leave Solstice without it until next logon.
    // No inherited console: the watcher outlives this window.
    let mut cmd = Command::new(&watcher);
    if let Some(p) = &watched {
        cmd.arg("--spa").arg(p);
    }
    cmd.stdin(Stdio::null()).stdout(Stdio::null()).stderr(Stdio::null()).spawn()?;
    apply(spa, &ext)?;
    println!("installed to {}; Solstice will re-patch Spotify after updates", bin.display());
    println!("put themes (*.css) and extensions (*.js) in {}", ext.display());
    Ok(())
}

fn uninstall(spa: &Path) -> Res<()> {
    let _ = Command::new(system32("reg.exe")).args(["delete", RUN_KEY, "/v", "Solstice", "/f"]).output();
    stop_watcher()?;
    restore(spa)?;
    let _ = fs::remove_file(spa.with_extension("spa.solstice-bak"));
    println!("uninstalled; {} can be deleted", home()?.display());
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn test_run_value_quotes_spa() {
        let w = Path::new(r"C:\a b\solstice-watch.exe");
        assert_eq!(run_value(w, None).unwrap(), r#""C:\a b\solstice-watch.exe""#);
        assert_eq!(
            run_value(w, Some(Path::new(r"D:\my spot\xpui.spa"))).unwrap(),
            r#""C:\a b\solstice-watch.exe" --spa "D:\my spot\xpui.spa""#
        );
        assert!(run_value(w, Some(Path::new(r#"D:\x"y.spa"#))).is_err());
        assert!(run_value(w, Some(Path::new("D:\\dir\\"))).is_err());
    }
}
