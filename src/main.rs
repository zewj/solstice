use solstice::{apply, default_spa, ext_dir, home, restore, status, Res};
use std::fs;
use std::path::PathBuf;
use std::process::{exit, Command};

const USAGE: &str = "usage: solstice <install|uninstall|apply|restore|status> [--spa <path to xpui.spa>]
  install    copy Solstice to %LOCALAPPDATA%\\solstice, patch Spotify, re-patch after every Spotify update
  uninstall  stop re-patching and restore Spotify
  apply      patch Spotify once (restart Spotify to see it)
  restore    put Spotify's original files back (once installed, the watcher re-patches: use uninstall)
  status     show whether Spotify is patched

Themes and extensions: put *.css and *.js files in %APPDATA%\\solstice\\extensions.
After install they are picked up automatically; restart Spotify to see changes.";

const RUN_KEY: &str = r"HKCU\Software\Microsoft\Windows\CurrentVersion\Run";
const WATCH_EXE: &str = "solstice-watch.exe";

fn main() {
    let args: Vec<String> = std::env::args().skip(1).collect();
    let spa = match args.iter().position(|a| a == "--spa") {
        Some(i) => match args.get(i + 1) {
            Some(p) => Ok(PathBuf::from(p)),
            None => fail(USAGE),
        },
        None => default_spa(),
    };
    let result = spa.and_then(|spa| match args.first().map(String::as_str) {
        Some("install") => install(&spa),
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

fn stop_watcher() {
    let _ = Command::new("taskkill").args(["/F", "/IM", WATCH_EXE]).output();
}

fn install(spa: &std::path::Path) -> Res<()> {
    let here = std::env::current_exe()?;
    let src_dir = here.parent().ok_or("can't find solstice.exe's folder")?;
    let bin = home()?.join("bin");
    fs::create_dir_all(&bin)?;
    stop_watcher(); // the running watcher locks its exe
    if here != bin.join("solstice.exe") {
        fs::copy(&here, bin.join("solstice.exe"))?;
        fs::copy(src_dir.join(WATCH_EXE), bin.join(WATCH_EXE))
            .map_err(|e| format!("{WATCH_EXE} must sit next to solstice.exe: {e}"))?;
    }
    let watcher = bin.join(WATCH_EXE);
    let ok = Command::new("reg")
        .args(["add", RUN_KEY, "/v", "Solstice", "/t", "REG_SZ", "/f", "/d"])
        .arg(format!("\"{}\"", watcher.display()))
        .output()?
        .status
        .success();
    if !ok {
        return Err("couldn't add Solstice to startup (reg add failed)".into());
    }
    let ext = ext_dir()?;
    fs::create_dir_all(&ext)?;
    apply(spa, &ext)?;
    Command::new(&watcher).spawn()?;
    println!("installed to {}; Solstice will re-patch Spotify after updates", bin.display());
    println!("put themes (*.css) and extensions (*.js) in {}", ext.display());
    Ok(())
}

fn uninstall(spa: &std::path::Path) -> Res<()> {
    let _ = Command::new("reg").args(["delete", RUN_KEY, "/v", "Solstice", "/f"]).output();
    stop_watcher();
    restore(spa)?;
    println!("uninstalled; {} can be deleted", home()?.display());
    Ok(())
}
