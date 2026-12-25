use std::error::Error;
use std::fs::{self, File};
use std::io::{Read, Write};
use std::path::{Path, PathBuf};
use std::time::{Duration, Instant};
use zip::write::SimpleFileOptions;
use zip::{CompressionMethod, ZipArchive, ZipWriter};

pub type Res<T> = Result<T, Box<dyn Error>>;

pub mod bridge;

const LOADER: &str = include_str!("../dist/solstice.js");
const MARKER: &str = "solstice.js";
const ANCHOR: &str = r#"<script defer="defer" src="/xpui-snapshot.js"></script>"#;
const TAG: &str = r#"<script defer="defer" src="/solstice.js"></script>"#;

fn env_dir(var: &str) -> Res<PathBuf> {
    Ok(PathBuf::from(std::env::var_os(var).ok_or(format!("{var} is not set"))?))
}

pub fn default_spa() -> Res<PathBuf> {
    Ok(env_dir("APPDATA")?.join(r"Spotify\Apps\xpui.spa"))
}

/// The user's themes and extensions: every *.css and *.js here is loaded into Spotify.
pub fn ext_dir() -> Res<PathBuf> {
    Ok(env_dir("APPDATA")?.join(r"solstice\extensions"))
}

/// Where Solstice keeps its installed exes and logs.
pub fn home() -> Res<PathBuf> {
    Ok(env_dir("LOCALAPPDATA")?.join("solstice"))
}

fn backup_of(spa: &Path) -> PathBuf {
    spa.with_extension("spa.solstice-bak")
}

pub fn is_patched(spa: &Path) -> Res<bool> {
    Ok(ZipArchive::new(File::open(spa)?)?.index_for_name(MARKER).is_some())
}

const ERROR_SHARING_VIOLATION: i32 = 32;

/// Exclusive lock next to the spa, held for a whole apply/restore so the CLI and the watcher never interleave
/// (they share one tmp file and the backup). Waits up to 30 s for the other side to finish.
fn patch_lock(spa: &Path) -> Res<File> {
    use std::os::windows::fs::OpenOptionsExt;
    let path = spa.with_extension("spa.solstice-lock");
    for _ in 0..60 {
        match fs::OpenOptions::new().write(true).create(true).share_mode(0).open(&path) {
            Ok(f) => return Ok(f),
            Err(e) if e.raw_os_error() == Some(ERROR_SHARING_VIOLATION) => {}
            // Spotify's folder is missing or not writable: waiting won't help.
            Err(e) => return Err(format!("can't create {}: {e}", path.display()).into()),
        }
        std::thread::sleep(std::time::Duration::from_millis(500));
    }
    Err(format!("{} is busy (another Solstice is patching); try again", path.display()).into())
}

/// Returns the names of user files that were skipped because of unsafe names.
pub fn apply(spa: &Path, ext: &Path) -> Res<Vec<String>> {
    // Without a bridge config Spotify still gets patched; only the hotkeys/CLI/OBS bridge is missing.
    apply_with(spa, ext, &bridge::load_or_create().map(|c| bridge::page_line(&c)).unwrap_or_default())
}

type Stamp = Option<(u64, std::time::SystemTime)>;

fn stamp(p: &Path) -> Stamp {
    fs::metadata(p).and_then(|m| Ok((m.len(), m.modified()?))).ok()
}

/// Give Spotify's updater time to finish writing before touching the file. A future mtime (Err) counts as settled.
fn just_written(spa: &Path) -> bool {
    stamp(spa).is_some_and(|(_, t)| t.elapsed().is_ok_and(|d| d.as_secs() < 5))
}

fn replace_if_unchanged(tmp: &Path, spa: &Path, before: Stamp) -> Res<()> {
    // Spotify's updater wrote a new spa meanwhile: don't bury it under a patch of the old one; the watcher retries.
    if stamp(spa) != before {
        let _ = fs::remove_file(tmp);
        return Err(format!("{} changed while patching (Spotify updating?); try again", spa.display()).into());
    }
    replace(tmp, spa)
}

/// `bridge_line` is `bridge::page_line` (or empty), written into solstice.js.
fn apply_with(spa: &Path, ext: &Path, bridge_line: &str) -> Res<Vec<String>> {
    let _lock = patch_lock(spa)?;
    let bak = backup_of(spa);
    let before = stamp(spa);
    if !is_patched(spa)? {
        // An unpatched spa is the newest pristine copy (fresh install or Spotify update), so it becomes the backup.
        // Synced before the patched spa replaces the original, so a power cut can't leave a garbage backup.
        let bak_tmp = spa.with_extension("spa.solstice-bak-tmp");
        copy_synced(spa, &bak_tmp)?;
        fs::rename(&bak_tmp, &bak)?;
    } else if !bak.exists() {
        return Err(format!("{} is patched but {} is missing; reinstall Spotify", spa.display(), bak.display()).into());
    }
    let tmp = spa.with_extension("spa.solstice-tmp");
    let skipped = match patch(&bak, &tmp, ext, bridge_line) {
        Ok(skipped) => skipped,
        Err(e) => {
            let _ = fs::remove_file(&tmp);
            return Err(e);
        }
    };
    replace_if_unchanged(&tmp, spa, before)?;
    println!("patched {} (restart Spotify to load Solstice)", spa.display());
    for name in &skipped {
        eprintln!("skipped {name}: rename it using only letters, digits, '.', '_' and '-'");
    }
    Ok(skipped)
}

pub fn restore(spa: &Path) -> Res<()> {
    let _lock = patch_lock(spa)?;
    let bak = backup_of(spa);
    let before = stamp(spa);
    // A missing spa or one that isn't a readable zip (crash mid-write, disk error) is recovered from the backup.
    let patched = match File::open(spa) {
        Ok(f) => match ZipArchive::new(f) {
            Ok(z) => z.index_for_name(MARKER).is_some(),
            Err(_) if just_written(spa) => {
                return Err(format!("{} is still being written (Spotify updating?); try again in a few seconds", spa.display()).into());
            }
            Err(_) => true,
        },
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => true,
        Err(e) => return Err(format!("can't read {}: {e}", spa.display()).into()), // in use, not broken
    };
    if !patched {
        // Also covers a Spotify update: never put an older backup over a newer pristine spa.
        println!("{} is not patched, nothing to restore", spa.display());
        return Ok(());
    }
    // Never swap a working patched spa for a damaged backup.
    match is_patched(&bak) {
        Ok(false) => {}
        Ok(true) => return Err(format!("the backup {} is itself patched; reinstall Spotify", bak.display()).into()),
        Err(e) => return Err(format!("the backup {} is missing or damaged ({e}); reinstall Spotify", bak.display()).into()),
    }
    let tmp = spa.with_extension("spa.solstice-tmp");
    copy_synced(&bak, &tmp)?;
    replace_if_unchanged(&tmp, spa, before)?;
    println!("restored {}", spa.display());
    Ok(())
}

pub fn status(spa: &Path) -> Res<()> {
    let state = if is_patched(spa)? { "patched" } else { "not patched" };
    let bak = if backup_of(spa).exists() { "backup present" } else { "no backup" };
    println!("{}: {state}, {bak}", spa.display());
    Ok(())
}

/// Re-apply whenever Spotify replaces xpui.spa (its updates do) or the user's extensions change.
/// Runs forever; one instance per user.
pub fn watch(spa: &Path, ext: &Path) -> Res<()> {
    use std::os::windows::fs::OpenOptionsExt;
    let home = home()?;
    fs::create_dir_all(&home)?;
    // share_mode(0) keeps the lock file exclusively open, so a second watcher can't open it and exits.
    let _lock = fs::OpenOptions::new()
        .write(true)
        .create(true)
        .share_mode(0)
        .open(home.join("watch.lock"))
        .map_err(|_| "another watcher is already running")?;
    let _ = fs::write(home.join("watch.pid"), std::process::id().to_string());
    let hotkeys = ext.parent().unwrap_or(ext).join("hotkeys.txt");
    let bridge_line = match bridge::start(hotkeys) {
        Ok(cfg) => bridge::page_line(&cfg),
        Err(e) => {
            log(&home, &format!("bridge not started: {e}"));
            String::new()
        }
    };
    let mut last_error = String::new();
    // After a failure, wait for the spa or the extensions to change (or RETRY_FAILED) instead of rewriting 12 MB every 10 s.
    let mut failed_on = None;
    let mut last_ok = None;
    loop {
        std::thread::sleep(std::time::Duration::from_secs(10));
        let inputs = inputs(spa, ext, &bridge_line);
        if retry_blocked(failed_on, inputs) {
            continue;
        }
        let result = watch_tick(spa, ext, &bridge_line, &mut last_ok);
        failed_on = result.is_err().then(|| (inputs, Instant::now()));
        match result {
            Ok(Some(skipped)) => {
                last_error.clear();
                log(&home, "re-applied Solstice (Spotify updated or extensions changed)");
                for name in skipped {
                    log(&home, &format!("skipped {name}: rename it using only letters, digits, '.', '_' and '-'"));
                }
            }
            Ok(None) => last_error.clear(),
            Err(e) if e.to_string() != last_error => {
                last_error = e.to_string();
                log(&home, &last_error);
            }
            Err(_) => {} // same error as last time, don't flood the log
        }
    }
}

/// A failed patch is retried this long after the last try even when nothing changed.
const RETRY_FAILED: Duration = Duration::from_secs(300);

fn retry_blocked(failed_on: Option<(u64, Instant)>, inputs: u64) -> bool {
    failed_on.is_some_and(|(i, at)| i == inputs && at.elapsed() < RETRY_FAILED)
}

/// Cheap fingerprint of what a tick depends on: the spa's and every extension's name, length and mtime, and the bridge line.
/// Length catches a file copied over another (which keeps the old mtime).
/// shortcut: a same-length, same-mtime swap is missed until the next real change; hash contents if that ever matters.
fn inputs(spa: &Path, ext: &Path, bridge_line: &str) -> u64 {
    use std::hash::{Hash, Hasher};
    let meta = |p: &Path| fs::metadata(p).ok().map(|m| (m.len(), m.modified().ok()));
    let mut files: Vec<_> = fs::read_dir(ext)
        .into_iter()
        .flatten()
        .flatten()
        .map(|e| (e.file_name(), meta(&e.path())))
        .collect();
    files.sort();
    let mut h = std::collections::hash_map::DefaultHasher::new();
    (meta(spa), files, bridge_line).hash(&mut h);
    h.finish()
}

/// `Some(skipped files)` when it re-applied, `None` when nothing needed doing.
/// `last_ok` remembers the inputs of the last tick that found the spa up to date, so idle ticks skip the zip reads.
fn watch_tick(spa: &Path, ext: &Path, bridge_line: &str, last_ok: &mut Option<u64>) -> Res<Option<Vec<String>>> {
    if !spa.exists() {
        return Ok(None);
    }
    if just_written(spa) {
        return Ok(None);
    }
    // Taken before reading, so a change made during this tick is seen by the next one.
    let now = inputs(spa, ext, bridge_line);
    if *last_ok == Some(now) {
        return Ok(None);
    }
    // Compare contents, not times: copying a file over another keeps the old modification time.
    // The bridge line too: a new port or token only reaches the page through a re-patch.
    if is_patched(spa)? && bundled_files(spa)? == user_files(ext)?.0 && manifest(spa)?.contains(bridge_line) {
        *last_ok = Some(now);
        return Ok(None);
    }
    apply_with(spa, ext, bridge_line).map(Some)
}

fn manifest(spa: &Path) -> Res<String> {
    let mut s = String::new();
    ZipArchive::new(File::open(spa)?)?.by_name(MARKER)?.read_to_string(&mut s)?;
    Ok(s)
}

/// The user files currently inside the spa, in the same shape as `user_files`.
fn bundled_files(spa: &Path) -> Res<Vec<(String, Vec<u8>)>> {
    let mut z = ZipArchive::new(File::open(spa)?)?;
    let mut out = vec![];
    for i in 0..z.len() {
        let mut f = z.by_index(i)?;
        if let Some(name) = f.name().strip_prefix("solstice-ext/") {
            let name = name.to_string();
            let mut bytes = Vec::new();
            f.read_to_end(&mut bytes)?;
            out.push((name, bytes));
        }
    }
    out.sort();
    Ok(out)
}

/// The user's *.css and *.js files sorted by name, plus the names skipped as unsafe.
fn user_files(ext: &Path) -> Res<(Vec<(String, Vec<u8>)>, Vec<String>)> {
    let dir = match fs::read_dir(ext) {
        Ok(dir) => dir,
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => return Ok((vec![], vec![])),
        // Not "no files": that would re-patch Spotify without the user's extensions.
        Err(e) => return Err(format!("can't read {}: {e}", ext.display()).into()),
    };
    let (mut out, mut skipped) = (vec![], vec![]);
    for entry in dir {
        let entry = entry?;
        let name = entry.file_name().to_string_lossy().into_owned();
        if !(name.ends_with(".css") || name.ends_with(".js")) || !entry.file_type()?.is_file() {
            continue;
        }
        // Names go into HTML attributes, so only allow characters that can't break out of them.
        if !name.chars().all(|c| c.is_ascii_alphanumeric() || "._-".contains(c)) {
            skipped.push(name);
            continue;
        }
        out.push((name, fs::read(entry.path())?));
    }
    out.sort();
    Ok((out, skipped))
}

fn log(home: &Path, msg: &str) {
    let secs = std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).unwrap_or_default().as_secs();
    if let Ok(mut f) = fs::OpenOptions::new().append(true).create(true).open(home.join("watch.log")) {
        let _ = writeln!(f, "[unix {secs}] {msg}");
    }
}

fn copy_synced(src: &Path, dst: &Path) -> Res<()> {
    let copied = fs::copy(src, dst).and_then(|_| File::options().write(true).open(dst)?.sync_all()); // flushing needs write access
    if copied.is_err() {
        let _ = fs::remove_file(dst); // a full disk must not stay full of a partial copy
    }
    Ok(copied?)
}

fn replace(tmp: &Path, spa: &Path) -> Res<()> {
    fs::rename(tmp, spa).map_err(|e| {
        let _ = fs::remove_file(tmp);
        format!("can't replace {}: {e}. Close Spotify and try again.", spa.display()).into()
    })
}

/// Copy `src` to `dst` untouched except index.html (loader tag added after Spotify's runtime) plus the loader and user files.
fn patch(src: &Path, dst: &Path, ext: &Path, bridge_line: &str) -> Res<Vec<String>> {
    let mut zin = ZipArchive::new(File::open(src)?)?;
    let mut html = String::new();
    zin.by_name("index.html")?.read_to_string(&mut html)?;
    if !html.contains(ANCHOR) {
        return Err("index.html has no xpui-snapshot.js script tag; this Spotify version isn't supported yet".into());
    }
    let (user, skipped) = user_files(ext)?;
    let html = html.replacen(ANCHOR, &format!("{ANCHOR}{TAG}"), 1);
    // The loader injects user files itself, so the in-app settings can switch each one off.
    // Names are already restricted to [A-Za-z0-9._-], so they are safe inside a JS string.
    let names: Vec<String> = user.iter().map(|(n, _)| format!("\"{n}\"")).collect();
    let mut manifest = format!("window.solsticeFiles=[{}];\n", names.join(","));
    // Every GraphQL operation in Spotify's bundle (name -> [kind, hash]), so solstice.graphql() can call any of them
    // without loading the code that defines it. Later duplicates of a name just overwrite earlier ones in JS.
    let mut gql = Vec::new();
    for i in 0..zin.len() {
        let mut f = zin.by_index(i)?;
        if !f.name().ends_with(".js") {
            continue;
        }
        let mut js = Vec::new();
        f.read_to_end(&mut js)?;
        gql.extend(gql_ops(&js).into_iter().map(|(n, kind, hash)| format!("\"{n}\":[\"{kind}\",\"{hash}\"]")));
    }
    manifest += &format!("window.solsticeGql={{{}}};\n", gql.join(","));
    manifest += bridge_line;
    let opts = SimpleFileOptions::default().compression_method(CompressionMethod::Deflated);

    let mut zout = ZipWriter::new(File::create(dst)?);
    for i in 0..zin.len() {
        let f = zin.by_index_raw(i)?;
        if f.name() == "index.html" {
            zout.start_file("index.html", opts)?;
            zout.write_all(html.as_bytes())?;
        } else {
            zout.raw_copy_file(f)?;
        }
    }
    zout.start_file(MARKER, opts)?;
    zout.write_all(manifest.as_bytes())?;
    zout.write_all(LOADER.as_bytes())?;
    for (name, bytes) in &user {
        zout.start_file(format!("solstice-ext/{name}"), opts)?;
        zout.write_all(bytes)?;
    }
    zout.finish()?.sync_all()?; // on disk before the rename, so a crash can't leave a half-written spa
    Ok(skipped)
}

/// GraphQL operations defined in Spotify's bundle as `"name","query","<64 hex>"` (or "mutation"), as
/// (name, kind, hash). Names are ASCII letters/digits only and hashes hex, so all are safe in a JS string.
fn gql_ops(js: &[u8]) -> Vec<(String, &'static str, String)> {
    let mut out = Vec::new();
    for (kind, pat) in [("query", &b"\",\"query\",\""[..]), ("mutation", &b"\",\"mutation\",\""[..])] {
        let kind_pat = pat;
        let mut from = 0;
        while let Some(at) = js[from..].windows(kind_pat.len()).position(|w| w == kind_pat).map(|p| p + from) {
            from = at + kind_pat.len();
            let hash = &js[from..js.len().min(from + 65)];
            let name_start = js[..at].iter().rposition(|&c| c == b'"').map_or(at, |q| q + 1);
            let name = &js[name_start..at];
            if hash.len() == 65 && hash[..64].iter().all(u8::is_ascii_hexdigit) && hash[64] == b'"'
                && !name.is_empty() && name.iter().all(u8::is_ascii_alphanumeric)
            {
                out.push((String::from_utf8_lossy(name).into_owned(), kind, String::from_utf8_lossy(&hash[..64]).into_owned()));
            }
        }
    }
    out
}

#[cfg(test)]
mod tests {
    use super::*;

    const BR: &str = "window.solsticeBridge={port:1,token:\"t\"};\n";

    fn read_all(p: &Path) -> Vec<(String, Vec<u8>)> {
        let mut z = ZipArchive::new(File::open(p).unwrap()).unwrap();
        (0..z.len())
            .map(|i| {
                let mut f = z.by_index(i).unwrap();
                let mut b = Vec::new();
                f.read_to_end(&mut b).unwrap();
                (f.name().to_string(), b)
            })
            .collect()
    }

    #[test]
    fn finds_graphql_operation_names() {
        let h = "a".repeat(64);
        let js = format!(r#"new i.l("getAlbum","query","{h}",null);x("bad name","query","{h}");y("addToLibrary","mutation","{h}");z("short","query","abc")"#);
        let got: Vec<_> = gql_ops(js.as_bytes()).into_iter().map(|(n, k, h)| (n, k, h.len())).collect();
        assert_eq!(got, [("getAlbum".into(), "query", 64), ("addToLibrary".into(), "mutation", 64)]);
    }

    fn set_age(p: &Path, secs: i64) {
        use std::os::windows::fs::OpenOptionsExt;
        let now = std::time::SystemTime::now();
        let d = std::time::Duration::from_secs(secs.unsigned_abs());
        let t = if secs >= 0 { now - d } else { now + d };
        // FILE_FLAG_BACKUP_SEMANTICS lets this open folders too.
        File::options().write(true).custom_flags(0x0200_0000).open(p).unwrap().set_modified(t).unwrap();
    }

    /// A minimal unpatched spa in a fresh temp dir named after `tag` (tests run in parallel).
    fn fake_spa(tag: &str) -> (PathBuf, PathBuf) {
        let dir = std::env::temp_dir().join(format!("solstice-{tag}-{}", std::process::id()));
        let _ = fs::remove_dir_all(&dir);
        fs::create_dir_all(&dir).unwrap();
        let spa = dir.join("xpui.spa");
        let mut z = ZipWriter::new(File::create(&spa).unwrap());
        z.start_file("a.js", SimpleFileOptions::default()).unwrap();
        z.write_all(b"console.log(1)").unwrap();
        z.start_file("index.html", SimpleFileOptions::default()).unwrap();
        z.write_all(format!("<body>{ANCHOR}</body>").as_bytes()).unwrap();
        z.finish().unwrap();
        (dir, spa)
    }

    #[test]
    fn test_watch_tick_future_mtime_counts_as_settled() {
        let (dir, spa) = fake_spa("future");
        set_age(&spa, -3600);
        assert!(watch_tick(&spa, &dir.join("ext"), BR, &mut None).unwrap().is_some());
        fs::remove_dir_all(&dir).unwrap();
    }

    #[test]
    fn test_watch_tick_skips_unchanged_inputs() {
        let (dir, spa) = fake_spa("memo");
        let ext = dir.join("ext");
        let mut last_ok = None;
        set_age(&spa, 60);
        assert!(watch_tick(&spa, &ext, BR, &mut last_ok).unwrap().is_some());
        set_age(&spa, 60);
        assert!(watch_tick(&spa, &ext, BR, &mut last_ok).unwrap().is_none(), "up to date");
        // Same length and mtime: the memo must answer without opening the zip.
        let len = fs::metadata(&spa).unwrap().len() as usize;
        let mtime = fs::metadata(&spa).unwrap().modified().unwrap();
        fs::write(&spa, vec![0u8; len]).unwrap();
        File::options().write(true).open(&spa).unwrap().set_modified(mtime).unwrap();
        assert!(watch_tick(&spa, &ext, BR, &mut last_ok).unwrap().is_none());
        fs::remove_dir_all(&dir).unwrap();
    }

    #[test]
    fn test_replace_if_unchanged_aborts_when_spa_changed() {
        let (dir, spa) = fake_spa("changed");
        let before = stamp(&spa);
        let tmp = dir.join("xpui.spa.solstice-tmp");
        fs::write(&tmp, b"patched").unwrap();
        fs::write(&spa, b"spotify update, different length").unwrap();
        assert!(replace_if_unchanged(&tmp, &spa, before).is_err());
        assert!(!tmp.exists(), "tmp removed");
        assert_eq!(fs::read(&spa).unwrap(), b"spotify update, different length", "update kept");
        fs::remove_dir_all(&dir).unwrap();
    }

    #[test]
    fn restore_keeps_a_patched_spa_when_the_backup_is_bad() {
        let (dir, spa) = fake_spa("badbak");
        let ext = dir.join("ext");
        apply_with(&spa, &ext, BR).unwrap();
        let patched = fs::read(&spa).unwrap();
        let bak = backup_of(&spa);
        fs::write(&bak, b"truncated").unwrap();
        assert!(restore(&spa).unwrap_err().to_string().contains("damaged"));
        fs::copy(&spa, &bak).unwrap();
        assert!(restore(&spa).unwrap_err().to_string().contains("itself patched"));
        fs::remove_file(&bak).unwrap();
        assert!(restore(&spa).unwrap_err().to_string().contains("missing"));
        assert_eq!(fs::read(&spa).unwrap(), patched);
        assert!(!spa.with_extension("spa.solstice-tmp").exists());
        fs::remove_dir_all(&dir).unwrap();
    }

    #[test]
    fn restore_recovers_a_missing_spa_but_not_one_in_use() {
        use std::os::windows::fs::OpenOptionsExt;
        let (dir, spa) = fake_spa("inuse");
        let original = fs::read(&spa).unwrap();
        apply_with(&spa, &dir.join("ext"), BR).unwrap();
        fs::write(&spa, b"half-written Spotify update").unwrap();
        // Shares only delete: a rename over it could succeed, but reading it can't.
        let updater = File::options().write(true).share_mode(4).open(&spa).unwrap();
        assert!(restore(&spa).unwrap_err().to_string().contains("can't read"));
        drop(updater);
        assert_eq!(fs::read(&spa).unwrap(), b"half-written Spotify update");
        fs::remove_file(&spa).unwrap();
        restore(&spa).unwrap();
        assert_eq!(fs::read(&spa).unwrap(), original);
        fs::remove_dir_all(&dir).unwrap();
    }

    #[test]
    fn missing_spotify_folder_fails_at_once() {
        let dir = std::env::temp_dir().join(format!("solstice-nodir-{}", std::process::id()));
        let start = Instant::now();
        assert!(apply_with(&dir.join("xpui.spa"), &dir, BR).unwrap_err().to_string().contains("can't create"));
        assert!(start.elapsed() < Duration::from_secs(5));
    }

    #[test]
    fn unreadable_extensions_folder_is_an_error() {
        let (dir, spa) = fake_spa("extfile");
        let ext = dir.join("ext");
        fs::write(&ext, b"a file, so read_dir fails").unwrap();
        let original = fs::read(&spa).unwrap();
        assert!(apply_with(&spa, &ext, BR).is_err());
        assert_eq!(fs::read(&spa).unwrap(), original);
        fs::remove_dir_all(&dir).unwrap();
    }

    #[test]
    fn test_retry_blocked_expires() {
        let now = Instant::now();
        assert!(retry_blocked(Some((1, now)), 1), "same inputs, just failed");
        assert!(!retry_blocked(Some((1, now)), 2), "inputs changed");
        assert!(!retry_blocked(None, 1));
        let old = now.checked_sub(RETRY_FAILED + Duration::from_secs(1)).unwrap();
        assert!(!retry_blocked(Some((1, old)), 1), "retry after a while anyway");
    }

    #[test]
    fn apply_is_idempotent_and_restore_is_exact() {
        let (dir, spa) = fake_spa("test");
        let original = fs::read(&spa).unwrap();
        let ext = dir.join("ext"); // doesn't exist yet: no user files
        let age = |p: &Path| set_age(p, 60);

        apply_with(&spa, &ext, BR).unwrap();
        let once = fs::read(&spa).unwrap();
        let entries = read_all(&spa);
        assert_eq!(entries[0], ("a.js".into(), b"console.log(1)".to_vec()));
        assert_eq!(String::from_utf8_lossy(&entries[1].1), format!("<body>{ANCHOR}{TAG}</body>"));
        assert_eq!(entries[2].0, MARKER);

        apply_with(&spa, &ext, BR).unwrap();
        assert_eq!(fs::read(&spa).unwrap(), once, "second apply must not stack");

        restore(&spa).unwrap();
        assert_eq!(fs::read(&spa).unwrap(), original);
        restore(&spa).unwrap(); // no-op when not patched

        // Watcher: a just-written spa is left alone, an older unpatched one gets patched once.
        assert!(watch_tick(&spa, &ext, BR, &mut None).unwrap().is_none(), "must wait for a fresh write to settle");
        age(&spa);
        assert_eq!(watch_tick(&spa, &ext, BR, &mut None).unwrap(), Some(vec![]));
        assert!(is_patched(&spa).unwrap());
        age(&spa);
        assert!(watch_tick(&spa, &ext, BR, &mut None).unwrap().is_none(), "already patched");
        assert!(manifest(&spa).unwrap().contains(BR));
        let br2 = "window.solsticeBridge={port:2,token:\"u\"};\n";
        assert!(watch_tick(&spa, &ext, br2, &mut None).unwrap().is_some(), "a new bridge port or token must re-patch");
        assert!(manifest(&spa).unwrap().contains(br2) && !manifest(&spa).unwrap().contains(BR));
        age(&spa);
        assert!(watch_tick(&dir.join("missing.spa"), &ext, BR, &mut None).unwrap().is_none());

        // User files: loaded after the loader, in name order; a change triggers a re-apply.
        fs::create_dir_all(&ext).unwrap();
        fs::write(ext.join("b.js"), "1").unwrap();
        fs::write(ext.join("a.css"), "body{}").unwrap();
        fs::write(ext.join("notes.txt"), "ignored").unwrap();
        assert_eq!(watch_tick(&spa, &ext, BR, &mut None).unwrap(), Some(vec![]), "extension change must re-apply");
        let entries = read_all(&spa);
        let html = String::from_utf8_lossy(&entries[1].1).into_owned();
        assert_eq!(html, format!("<body>{ANCHOR}{TAG}</body>"));
        let loader = String::from_utf8_lossy(&entries[2].1).into_owned();
        assert!(loader.starts_with("window.solsticeFiles=[\"a.css\",\"b.js\"];\n"), "{loader:.60}");
        let names: Vec<_> = entries.iter().map(|e| e.0.as_str()).collect();
        assert_eq!(names, ["a.js", "index.html", MARKER, "solstice-ext/a.css", "solstice-ext/b.js"]);

        fs::write(ext.join("bad name.js"), "").unwrap();
        assert_eq!(apply_with(&spa, &ext, BR).unwrap(), ["bad name.js"], "unsafe names are skipped, not fatal");
        assert!(!read_all(&spa).iter().any(|e| e.0.contains("bad")));
        for f in ["a.css", "bad name.js", "notes.txt", ""] {
            set_age(&ext.join(f), 120);
        }
        set_age(&ext.join("b.js"), -3600);
        age(&spa);
        assert!(watch_tick(&spa, &ext, BR, &mut None).unwrap().is_none(), "future timestamps must not loop");
        fs::write(ext.join("a.css"), "body{color:red}").unwrap();
        set_age(&ext.join("a.css"), 3600); // copied-over file keeping an old time
        set_age(&ext.join(""), 3600);
        assert!(watch_tick(&spa, &ext, BR, &mut None).unwrap().is_some(), "new content must re-apply even with an old mtime");
        restore(&spa).unwrap();
        assert_eq!(fs::read(&spa).unwrap(), original);

        // A corrupted spa is recovered from the backup.
        fs::write(&spa, b"not a zip").unwrap();
        assert!(restore(&spa).unwrap_err().to_string().contains("still being written"));
        assert_eq!(fs::read(&spa).unwrap(), b"not a zip");
        age(&spa);
        restore(&spa).unwrap();
        assert_eq!(fs::read(&spa).unwrap(), original);
        fs::remove_dir_all(&dir).unwrap();
    }
}
