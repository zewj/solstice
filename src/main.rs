use solstice::{apply, default_spa, ext_dir, home, restore, startup_warning, status, themes_dir, Res};
use std::fs;
use std::path::{Path, PathBuf};
use std::process::{exit, Command, Stdio};

const USAGE: &str = "usage: solstice <install|uninstall|apply|restore|status> [--spa <path to xpui.spa>]
       solstice <play|pause|toggle|next|prev|now>
  install    copy Solstice to %LOCALAPPDATA%\\solstice, patch Spotify, re-patch after every Spotify update
  uninstall  stop re-patching and restore Spotify (pass the same --spa you installed with)
  apply      patch Spotify once (restart Spotify to see it)
  restore    put Spotify's original files back (once installed, the watcher re-patches: use uninstall)
  status     show whether Spotify is patched and the watcher is running
  play, pause, toggle, next, prev   control the running Spotify (needs install)
  now        print the current track as \"Artist - Title\"

Themes: put *.css files in %APPDATA%\\solstice\\themes. Plugins: put *.js files in %APPDATA%\\solstice\\extensions.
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
    let Some((command, spa_arg)) = parse_args(&args) else { fail(USAGE) };
    let spa = spa_arg.clone().map_or_else(default_spa, Ok);
    let result = spa.and_then(|spa| match command {
        "install" | "apply" | "restore" | "status" if !spotify_present(&spa) => Err(no_spotify(&spa).into()),
        "install" => install(&spa, spa_arg.is_some()),
        "uninstall" => uninstall(&spa, spa_arg.is_some()),
        "apply" => ext_dir().and_then(|ext| apply(&spa, &ext).map(drop)),
        "restore" => restore(&spa),
        "status" => status(&spa),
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

/// The command and its `--spa` path. Anything else is refused: a mistyped `--spa` must not act on the default Spotify.
fn parse_args(args: &[String]) -> Option<(&str, Option<PathBuf>)> {
    match args {
        [command] => Some((command, None)),
        [command, flag, spa] if flag == "--spa" => Some((command, Some(spa.into()))),
        _ => None,
    }
}

/// A backup without the spa still counts: `restore` can bring the spa back from it.
fn spotify_present(spa: &Path) -> bool {
    spa.exists() || spa.with_extension("spa.solstice-bak").exists()
}

fn no_spotify(spa: &Path) -> String {
    format!(
        "{} not found. Solstice needs the desktop Spotify from spotify.com (the Microsoft Store version isn't supported)",
        spa.display()
    )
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
    Err("the Solstice watcher didn't stop; retry from an administrator terminal, or end solstice-watch.exe in Task Manager first".into())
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

/// Whether reg.exe succeeded.
fn reg(args: &[&str]) -> Res<bool> {
    Ok(Command::new(system32("reg.exe")).args(args).output()?.status.success())
}

/// By file, not by spelling: Windows paths ignore case, and copying a running exe onto itself fails.
fn same_file(a: &Path, b: &Path) -> bool {
    matches!((fs::canonicalize(a), fs::canonicalize(b)), (Ok(a), Ok(b)) if a == b)
}

/// Copy `src` next to `dst`, ready for `swap_in`.
fn stage(src: &Path, dst: &Path) -> Res<(PathBuf, PathBuf)> {
    let tmp = dst.with_extension("exe.new");
    fs::copy(src, &tmp)?;
    Ok((tmp, dst.into()))
}

/// Retried: Windows can keep a killed process's exe locked for a moment after its other files are released.
fn swap_in(tmp: &Path, dst: &Path) -> Res<()> {
    let mut tries = 0;
    while let Err(e) = fs::rename(tmp, dst) {
        tries += 1;
        if tries == 50 {
            return Err(format!("can't replace {}: {e}", dst.display()).into());
        }
        std::thread::sleep(std::time::Duration::from_millis(100));
    }
    Ok(())
}

fn install(spa: &Path, explicit_spa: bool) -> Res<()> {
    let here = std::env::current_exe()?;
    let src_dir = here.parent().ok_or("can't find solstice.exe's folder")?;
    let bin = home()?.join("bin");
    fs::create_dir_all(&bin)?;
    let watcher = bin.join(WATCH_EXE);
    let ext = ext_dir()?;
    // Absolute: the watcher starts at logon in another working directory.
    let watched = if explicit_spa { Some(std::path::absolute(spa)?) } else { None };
    let run = run_value(&watcher, watched.as_deref())?;
    // Everything that can fail comes before the running watcher is stopped, so a failed install leaves it alone.
    let staged = if same_file(&here, &bin.join("solstice.exe")) {
        vec![]
    } else {
        vec![
            stage(&here, &bin.join("solstice.exe"))?,
            stage(&src_dir.join(WATCH_EXE), &watcher)
                .map_err(|e| format!("{WATCH_EXE} must sit next to solstice.exe: {e}"))?,
        ]
    };
    let themes = themes_dir()?;
    fs::create_dir_all(&ext)?;
    fs::create_dir_all(&themes)?;
    let ok = reg(&["add", RUN_KEY, "/v", "Solstice", "/t", "REG_SZ", "/f", "/d", &run])?;
    if !ok {
        return Err("couldn't add Solstice to startup (reg add failed)".into());
    }
    stop_watcher()?; // the running watcher locks its exe
    for (tmp, dst) in &staged {
        swap_in(tmp, dst)?;
    }
    // Start the watcher first so a failed apply below doesn't leave Solstice without it until next logon.
    // No inherited console: the watcher outlives this window.
    let mut cmd = Command::new(&watcher);
    if let Some(p) = &watched {
        cmd.arg("--spa").arg(p);
    }
    solstice::win::keep_output_private();
    cmd.stdin(Stdio::null()).stdout(Stdio::null()).stderr(Stdio::null()).spawn()?;
    if let Some(warning) = startup_warning() {
        println!("{warning}");
    }
    apply(spa, &ext)?;
    println!("installed to {}; Solstice will re-patch Spotify after updates", bin.display());
    println!("put themes (*.css) in {} and plugins (*.js) in {}", themes.display(), ext.display());
    Ok(())
}

fn uninstall(spa: &Path, explicit_spa: bool) -> Res<()> {
    // `delete` also fails when there is no entry, so ask whether one is left: it would re-patch Spotify at next logon.
    if !reg(&["delete", RUN_KEY, "/v", "Solstice", "/f"])? && reg(&["query", RUN_KEY, "/v", "Solstice"])? {
        return Err("couldn't remove Solstice from startup (reg delete failed); nothing was changed".into());
    }
    stop_watcher()?;
    if spotify_present(spa) {
        restore(spa)?;
    } else if explicit_spa {
        return Err(format!("the watcher is removed, but {} was not found: check the --spa path", spa.display()).into());
    } else {
        println!("{} not found, nothing to restore", spa.display()); // Spotify was uninstalled first
    }
    let _ = fs::remove_file(spa.with_extension("spa.solstice-bak"));
    println!("uninstalled; {} can be deleted", home()?.display());
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    fn temp_dir(tag: &str) -> PathBuf {
        let dir = std::env::temp_dir().join(format!("solstice-main-{tag}-{}", std::process::id()));
        let _ = fs::remove_dir_all(&dir);
        fs::create_dir_all(&dir).unwrap();
        dir
    }

    #[test]
    fn test_parse_args_refuses_unknown() {
        let parse = |a: &[&str]| {
            let v: Vec<String> = a.iter().map(|s| s.to_string()).collect();
            parse_args(&v).map(|(c, p)| (c.to_string(), p))
        };
        assert_eq!(parse(&["install"]), Some(("install".into(), None)));
        assert_eq!(parse(&["restore", "--spa", r"D:\x.spa"]), Some(("restore".into(), Some(r"D:\x.spa".into()))));
        for bad in [&[][..], &["restore", "--spa"], &["restore", r"--spa=D:\x.spa"], &["restore", "--sap", "x"], &["apply", "--spa", "a", "b"]] {
            assert_eq!(parse(bad), None, "{bad:?}");
        }
    }

    #[test]
    fn test_spotify_present_accepts_lone_backup() {
        let dir = temp_dir("present");
        let spa = dir.join("xpui.spa");
        assert!(!spotify_present(&spa));
        assert!(!spotify_present(&dir.join("missing").join("xpui.spa")));
        fs::write(dir.join("xpui.spa.solstice-bak"), "b").unwrap();
        assert!(spotify_present(&spa));
        fs::remove_dir_all(&dir).unwrap();
    }

    #[test]
    fn test_same_file_ignores_spelling() {
        let dir = temp_dir("same");
        let exe = dir.join("solstice.exe");
        assert!(!same_file(&exe, &exe), "missing file");
        fs::write(&exe, "x").unwrap();
        fs::write(dir.join("other.exe"), "x").unwrap();
        assert!(same_file(&dir.join("SOLSTICE.EXE"), &exe));
        assert!(!same_file(&dir.join("other.exe"), &exe));
        fs::remove_dir_all(&dir).unwrap();
    }

    #[test]
    fn test_swap_in_waits_for_locked_exe() {
        use std::os::windows::fs::OpenOptionsExt;
        let dir = temp_dir("swap");
        let (src, dst) = (dir.join("src.exe"), dir.join("solstice-watch.exe"));
        fs::write(&src, "new").unwrap();
        fs::write(&dst, "old").unwrap();
        let (tmp, dst) = stage(&src, &dst).unwrap();
        assert_eq!(fs::read(&dst).unwrap(), b"old", "staging leaves the installed exe alone");
        let held = fs::OpenOptions::new().read(true).share_mode(0).open(&dst).unwrap();
        let release = std::thread::spawn(move || {
            std::thread::sleep(std::time::Duration::from_millis(300));
            drop(held);
        });
        swap_in(&tmp, &dst).unwrap();
        release.join().unwrap();
        assert_eq!(fs::read(&dst).unwrap(), b"new");
        assert!(!tmp.exists());
        fs::remove_dir_all(&dir).unwrap();
    }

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
