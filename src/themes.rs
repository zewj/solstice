//! Reading and saving the user's *.css for the in-app editor. Requests name a file, never a path.
use crate::bridge::json_str;
use crate::{safe_name, user_entries, win, Res};
use std::fs::{self, File};
use std::io::{ErrorKind, Read, Write};
use std::path::{Path, PathBuf};
use std::sync::Mutex;
use std::time::{Duration, UNIX_EPOCH};

/// The two folders in %APPDATA%\solstice. Both may hold *.css; on the same name `themes` wins.
#[derive(Clone)]
pub struct Folders {
    pub themes: PathBuf,
    pub plugins: PathBuf,
}

/// Status and JSON body.
pub type Reply = (u16, String);

fn error(code: u16, msg: impl std::fmt::Display) -> Reply {
    (code, format!("{{\"error\":{}}}", json_str(&msg.to_string())))
}

/// Microseconds since 1970: as fine as fits a JavaScript number exactly.
fn modified(m: &fs::Metadata) -> i64 {
    m.modified().ok().and_then(|t| t.duration_since(UNIX_EPOCH).ok()).map_or(0, |d| d.as_micros() as i64)
}

/// Waits out an editor or virus scanner that has the file for a moment.
fn retry<T>(mut f: impl FnMut() -> std::io::Result<T>) -> std::io::Result<T> {
    let mut res = f();
    for _ in 0..5 {
        match &res {
            Err(e) if e.kind() != ErrorKind::NotFound && e.kind() != ErrorKind::AlreadyExists => {}
            _ => break,
        }
        std::thread::sleep(Duration::from_millis(20));
        res = f();
    }
    res
}

pub fn list(dirs: &Folders) -> Reply {
    match list_json(dirs) {
        Ok(json) => (200, json),
        Err(e) => error(500, e),
    }
}

fn list_json(dirs: &Folders) -> Res<String> {
    let mut out = vec![];
    for (name, path) in user_entries(&dirs.plugins, &dirs.themes)?.0 {
        if !name.ends_with(".css") {
            continue;
        }
        let read = retry(|| {
            let mut f = File::open(&path)?;
            let stamp = modified(&f.metadata()?); // before reading, so a change in between is a conflict later
            let mut css = vec![];
            f.read_to_end(&mut css)?;
            Ok((stamp, css))
        });
        let (stamp, css) = match read {
            Ok(r) => r,
            Err(e) if e.kind() == ErrorKind::NotFound => continue,
            Err(e) => return Err(format!("can't read {name}: {e}").into()),
        };
        let folder = if path.parent() == Some(&*dirs.themes) { "themes" } else { "extensions" };
        out.push(format!(
            "{{\"name\":{},\"css\":{},\"modified\":{stamp},\"folder\":\"{folder}\"}}",
            json_str(&name),
            json_str(&String::from_utf8_lossy(&css))
        ));
    }
    Ok(format!("{{\"themes\":[{}]}}", out.join(",")))
}

fn valid_name(name: &str) -> bool {
    let device = name.split('.').next().unwrap_or("").to_ascii_uppercase();
    let numbered = |p: &str| device.strip_prefix(p).is_some_and(|n| n.len() == 1 && n.as_bytes()[0].is_ascii_digit());
    name.len() <= 100
        && name.len() > ".css".len()
        && name.ends_with(".css")
        && safe_name(name)
        && !["CON", "PRN", "AUX", "NUL"].contains(&device.as_str())
        && !numbered("COM")
        && !numbered("LPT")
}

pub fn save(dirs: &Folders, body: &[u8]) -> Reply {
    let Some(fields) = std::str::from_utf8(body).ok().and_then(json_object) else { return error(400, "bad JSON") };
    let get = |k: &str| fields.iter().find(|(n, _)| n == k).map(|(_, v)| v);
    let (Some(Json::Str(name)), Some(Json::Str(css))) = (get("name"), get("css")) else {
        return error(400, "name and css must be text");
    };
    let seen = match get("modified") {
        Some(Json::Int(n)) => Some(*n),
        Some(Json::Null) => None,
        _ => return error(400, "modified must be a whole number or null"),
    };
    if !valid_name(name) {
        return error(400, "use only letters, digits, '.', '_' and '-' in the name, ending in .css");
    }
    write(dirs, name, css.as_bytes(), seen).unwrap_or_else(|e| error(500, format!("can't save {name}: {e}")))
}

fn write(dirs: &Folders, name: &str, css: &[u8], seen: Option<i64>) -> Res<Reply> {
    static ONE_AT_A_TIME: Mutex<()> = Mutex::new(());
    let _one = ONE_AT_A_TIME.lock().unwrap_or_else(|e| e.into_inner());
    // The listing skips links, so a name found here is a real file in one of the two folders.
    let found = user_entries(&dirs.plugins, &dirs.themes)?.0.into_iter().find(|(n, _)| n.eq_ignore_ascii_case(name));
    let path = match (&found, seen) {
        (Some(_), None) => return Ok(error(409, format!("{name} already exists"))),
        (None, Some(_)) => return Ok(error(409, format!("{name} was deleted or renamed on disk"))),
        (Some((_, path)), Some(_)) => path.clone(),
        (None, None) => dirs.themes.join(name),
    };
    let folder = path.parent().ok_or("no folder")?;
    fs::create_dir_all(folder)?;
    let tmp = folder.join(format!("{name}.tmp{}", std::process::id()));
    let _ = fs::remove_file(&tmp);
    let result = (|| {
        // create_new never writes through a link somebody put there.
        let mut f = File::create_new(&tmp)?;
        f.write_all(css)?;
        f.sync_all()?;
        drop(f);
        // Read before the rename: an edit right after it must not pass for ours.
        let stamp = modified(&fs::metadata(&tmp)?);
        match seen {
            None => match retry(|| win::rename_new(&tmp, &path)) {
                Err(e) if e.kind() == ErrorKind::AlreadyExists => return Ok(error(409, format!("{name} already exists"))),
                r => r?,
            },
            Some(seen) => {
                if !fs::symlink_metadata(&path).is_ok_and(|m| m.is_file() && modified(&m) == seen) {
                    return Ok(error(409, format!("{name} was changed on disk")));
                }
                retry(|| fs::rename(&tmp, &path))?;
            }
        }
        Ok((200, format!("{{\"modified\":{stamp}}}")))
    })();
    let _ = fs::remove_file(&tmp);
    result
}

/// Which folder a `POST /open` body asks for.
pub fn folder_of<'a>(dirs: &'a Folders, body: &[u8]) -> Option<&'a Path> {
    let fields = json_object(std::str::from_utf8(body).ok()?)?;
    match fields.iter().find(|(n, _)| n == "folder") {
        Some((_, Json::Str(s))) if s == "themes" => Some(&dirs.themes),
        Some((_, Json::Str(s))) if s == "plugins" => Some(&dirs.plugins),
        _ => None,
    }
}

/// Name, length and time of every *.css in `dir`.
pub fn css_stamp(dir: &Path) -> Vec<(std::ffi::OsString, u64, i64)> {
    let mut out: Vec<_> = fs::read_dir(dir)
        .into_iter()
        .flatten()
        .flatten()
        .filter(|e| e.file_name().to_string_lossy().ends_with(".css"))
        .filter_map(|e| fs::metadata(e.path()).ok().map(|m| (e.file_name(), m.len(), modified(&m))))
        .collect();
    out.sort();
    out
}

#[derive(Debug, PartialEq)]
enum Json {
    Str(String),
    Int(i64),
    Null,
}

/// A flat JSON object of strings, whole numbers and nulls: all these routes take. Repeated keys are refused.
fn json_object(s: &str) -> Option<Vec<(String, Json)>> {
    let mut rest = s.trim_start().strip_prefix('{')?.trim_start();
    let mut out: Vec<(String, Json)> = vec![];
    if !rest.starts_with('}') {
        loop {
            let (key, r) = json_string(rest)?;
            let r = r.trim_start().strip_prefix(':')?.trim_start();
            let (value, r) = if r.starts_with('"') {
                let (v, r) = json_string(r)?;
                (Json::Str(v), r)
            } else if let Some(r) = r.strip_prefix("null") {
                (Json::Null, r)
            } else {
                let end = r.find(|c: char| !c.is_ascii_digit() && c != '-').unwrap_or(r.len());
                (Json::Int(r[..end].parse().ok()?), &r[end..])
            };
            if out.iter().any(|(k, _)| *k == key) {
                return None;
            }
            out.push((key, value));
            rest = r.trim_start();
            match rest.strip_prefix(',') {
                Some(r) => rest = r.trim_start(),
                None => break,
            }
        }
    }
    rest.strip_prefix('}')?.trim().is_empty().then_some(out)
}

/// The string at the start of `s` and what follows it.
fn json_string(s: &str) -> Option<(String, &str)> {
    let s = s.strip_prefix('"')?;
    let mut out = String::new();
    let mut from = 0;
    loop {
        let at = from + s[from..].find(['"', '\\'])?;
        out += &s[from..at];
        if s.as_bytes()[at] == b'"' {
            return Some((out, &s[at + 1..]));
        }
        from = at + 2;
        out.push(match s.as_bytes().get(at + 1)? {
            b'n' => '\n',
            b'r' => '\r',
            b't' => '\t',
            b'b' => '\u{8}',
            b'f' => '\u{c}',
            c @ (b'"' | b'\\' | b'/') => *c as char,
            b'u' => {
                let hex = |i: usize| {
                    let h = s.get(i..i + 4).filter(|h| h.bytes().all(|b| b.is_ascii_hexdigit()))?;
                    u16::from_str_radix(h, 16).ok()
                };
                let first = hex(from)?;
                from += 4;
                let mut units = vec![first];
                if (0xD800..0xDC00).contains(&first) && s[from..].starts_with("\\u") {
                    if let Some(low) = hex(from + 2).filter(|l| (0xDC00..0xE000).contains(l)) {
                        units.push(low);
                        from += 6;
                    }
                }
                char::decode_utf16(units).next()?.unwrap_or('\u{fffd}')
            }
            _ => return None,
        });
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn temp(tag: &str) -> (PathBuf, Folders) {
        let dir = std::env::temp_dir().join(format!("solstice-themes-{tag}-{}", std::process::id()));
        let _ = fs::remove_dir_all(&dir);
        let dirs = Folders { themes: dir.join("themes"), plugins: dir.join("extensions") };
        fs::create_dir_all(&dirs.themes).unwrap();
        fs::create_dir_all(&dirs.plugins).unwrap();
        (dir, dirs)
    }

    fn post(dirs: &Folders, name: &str, css: &str, modified: Option<i64>) -> Reply {
        let m = modified.map_or("null".into(), |m| m.to_string());
        save(dirs, format!("{{\"name\":{},\"css\":{},\"modified\":{m}}}", json_str(name), json_str(css)).as_bytes())
    }

    fn stamp_of(r: &Reply) -> i64 {
        assert_eq!(r.0, 200, "{}", r.1);
        r.1.strip_prefix("{\"modified\":").unwrap().trim_end_matches('}').parse().unwrap()
    }

    #[test]
    fn names() {
        for ok in ["a.css", "My-Theme_2.dark.css", "console.css", "com10.css", "..css"] {
            assert!(valid_name(ok), "{ok}");
        }
        let long = format!("{}.css", "a".repeat(100));
        for bad in [
            "", ".css", "a.js", "a.css.exe", "a.CSS", "../a.css", "..\\a.css", "C:a.css", "a/b.css", "a b.css", "é.css", "a.css:x.css",
            "a.css ", "a\0.css", "con.css", "NUL.css", "Aux.x.css", "com1.css", "LPT9.css", &long,
        ] {
            assert!(!valid_name(bad), "{bad:?}");
        }
    }

    #[test]
    fn create_update_and_conflicts() {
        let (dir, dirs) = temp("save");
        let first = stamp_of(&post(&dirs, "a.css", "body{content:\"é\\n\"}", None));
        assert_eq!(fs::read_to_string(dirs.themes.join("a.css")).unwrap(), "body{content:\"é\\n\"}");
        assert_eq!(post(&dirs, "a.css", "x", None).0, 409, "exists");
        assert_eq!(post(&dirs, "A.css", "x", None).0, 409, "the same file on Windows");
        assert_eq!(post(&dirs, "a.css", "x", Some(first - 1)).0, 409, "changed since");
        assert_eq!(post(&dirs, "gone.css", "x", Some(first)).0, 409, "deleted since");
        assert_eq!(post(&dirs, "../a.css", "x", None).0, 400);
        std::thread::sleep(Duration::from_millis(5));
        let second = stamp_of(&post(&dirs, "a.css", "two", Some(first)));
        assert!(second > first);
        assert_eq!(post(&dirs, "a.css", "x", Some(first)).0, 409);
        assert!(list(&dirs).1.contains(&format!("\"css\":\"two\",\"modified\":{second},")), "the same value GET shows");
        fs::create_dir(dirs.themes.join("dir.css")).unwrap();
        assert_eq!(post(&dirs, "dir.css", "x", None).0, 409);
        assert_eq!(fs::read_dir(&dirs.themes).unwrap().count(), 2, "no temp files left");
        fs::remove_dir_all(&dir).unwrap();
    }

    #[test]
    fn both_folders_themes_wins() {
        let (dir, dirs) = temp("both");
        fs::write(dirs.plugins.join("old.css"), "old").unwrap();
        fs::write(dirs.plugins.join("both.css"), "loses").unwrap();
        fs::write(dirs.plugins.join("p.js"), "1").unwrap();
        fs::write(dirs.themes.join("both.css"), "wins").unwrap();
        fs::write(dirs.themes.join("x.js"), "1").unwrap();
        let json = list(&dirs).1;
        let (both, old) = (json.find("both.css").unwrap(), json.find("old.css").unwrap());
        assert!(both < old && json.contains("wins") && !json.contains("loses") && !json.contains(".js"), "{json}");
        assert!(json.contains("\"folder\":\"themes\"") && json.contains("\"folder\":\"extensions\""));
        let seen = modified(&fs::metadata(dirs.plugins.join("old.css")).unwrap());
        stamp_of(&post(&dirs, "old.css", "new", Some(seen)));
        assert_eq!(fs::read(dirs.plugins.join("old.css")).unwrap(), b"new", "saved where it came from");
        assert!(!dirs.themes.join("old.css").exists());
        assert_eq!(fs::read(dirs.plugins.join("both.css")).unwrap(), b"loses");
        fs::remove_dir_all(&dir).unwrap();
    }

    #[test]
    fn links_are_not_followed() {
        let (dir, dirs) = temp("link");
        let secret = dir.join("secret.txt");
        fs::write(&secret, "secret").unwrap();
        // Making links needs Developer Mode or admin rights.
        if std::os::windows::fs::symlink_file(&secret, dirs.themes.join("l.css")).is_err() {
            println!("skipped: can't create links here");
            return;
        }
        assert!(!list(&dirs).1.contains("secret"));
        assert_eq!(post(&dirs, "l.css", "x", None).0, 409);
        assert_eq!(post(&dirs, "l.css", "x", Some(1)).0, 409);
        assert_eq!(fs::read(&secret).unwrap(), b"secret");
        fs::remove_dir_all(&dir).unwrap();
    }

    #[test]
    fn json_objects() {
        let o = json_object(r#" {"a" : "x\"\\\/\n\u00e9\ud83d\ude00é" , "n":-5,"z":null} "#).unwrap();
        assert_eq!(o[0], ("a".into(), Json::Str("x\"\\/\né😀é".into())));
        assert_eq!((&o[1].1, &o[2].1), (&Json::Int(-5), &Json::Null));
        assert_eq!(json_object("{}"), Some(vec![]));
        for bad in ["", "[]", "{", r#"{"a":"x}"#, r#"{"a":1"#, r#"{"a":1}x"#, r#"{"a":1,"a":2}"#, r#"{"a":"\u12"}"#, r#"{"a":"\u+123"}"#, r#"{"a":"\é"}"#, r#"{"a":1.5}"#, r#"{"a":true}"#] {
            assert_eq!(json_object(bad), None, "{bad}");
        }
    }

    #[test]
    fn only_two_folders_open() {
        let (dir, dirs) = temp("open");
        assert_eq!(folder_of(&dirs, br#"{"folder":"themes"}"#), Some(&*dirs.themes));
        assert_eq!(folder_of(&dirs, br#"{"folder":"plugins"}"#), Some(&*dirs.plugins));
        for bad in [&br#"{"folder":"C:\\Windows"}"#[..], br#"{"folder":"extensions"}"#, br#"{"folder":null}"#, b"{}", b"themes"] {
            assert_eq!(folder_of(&dirs, bad), None);
        }
        fs::remove_dir_all(&dir).unwrap();
    }
}
