//! Localhost bridge run by the watcher: global hotkeys and `solstice next` queue player commands, which the patched
//! Spotify page long-polls (`GET /events`) and runs; the page posts now-playing back for OBS.
//! Any website can reach 127.0.0.1, so every request needs the token and an Origin of Spotify's page (or none).

use crate::themes::{self, Folders};
use crate::{home, log, win, Res};
use std::collections::VecDeque;
use std::fs;
use std::io::{BufRead, BufReader, Read, Write};
use std::net::{TcpListener, TcpStream};
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicUsize, Ordering};
use std::sync::{Arc, Condvar, Mutex};
use std::time::{Duration, Instant};

pub const VERBS: [&str; 5] = ["play", "pause", "toggle", "next", "prev"];
const SPOTIFY_ORIGIN: &str = "https://xpui.app.spotify.com";
const MAX_HEAD: usize = 8 * 1024;
const MAX_BODY: usize = 16 * 1024;
const MAX_THEME_BODY: usize = 1024 * 1024;
const THEMES_CHANGED: &str = "themes-changed";
const MAX_CONNECTIONS: usize = 16;
const POLL_HOLD: Duration = Duration::from_secs(25);
/// The page counts as connected this long after its last poll; commands for a closed Spotify are refused, not queued.
const PAGE_ALIVE: Duration = Duration::from_secs(35);
/// Queued commands older than this are dropped, so presses made while the page was reloading don't fire later.
const COMMAND_TTL: Duration = Duration::from_secs(5);

pub const DEFAULT_HOTKEYS: &str = "\
# Solstice global hotkeys: work while Spotify is minimized or in the background.
# One per line: keys = action. Actions: play, pause, toggle, next, prev.
# Modifiers: ctrl, alt, shift, win (at least one). Keys: a-z, 0-9, f1-f24, left, right, up, down, space,
# home, end, pageup, pagedown, insert, delete. Saved changes apply within 10 seconds.
# Ctrl+Alt+letter is avoided: it is AltGr on many keyboard layouts.
ctrl+alt+space = toggle
ctrl+alt+right = next
ctrl+alt+left = prev
";

#[derive(Debug, Clone, PartialEq)]
pub struct Config {
    pub port: u16,
    pub token: String,
}

fn config_path() -> Res<PathBuf> {
    Ok(home()?.join("bridge.json"))
}

fn config_json(c: &Config) -> String {
    format!("{{\"port\":{},\"token\":\"{}\"}}\n", c.port, c.token)
}

/// Reads only the shape `config_json` writes.
fn parse_config(s: &str) -> Option<Config> {
    let port = s.split("\"port\":").nth(1)?.split(|c: char| !c.is_ascii_digit()).next()?.parse().ok()?;
    let token = s.split("\"token\":\"").nth(1)?.split('"').next()?;
    (token.len() == 64 && token.bytes().all(|b| b.is_ascii_hexdigit())).then(|| Config { port, token: token.into() })
}

fn random_token() -> Res<String> {
    use windows_sys::Win32::Security::Cryptography::{BCryptGenRandom, BCRYPT_USE_SYSTEM_PREFERRED_RNG};
    let mut buf = [0u8; 32];
    // SAFETY: the buffer is valid for 32 bytes; a null algorithm handle is allowed with the system-preferred flag.
    let status = unsafe { BCryptGenRandom(std::ptr::null_mut(), buf.as_mut_ptr(), 32, BCRYPT_USE_SYSTEM_PREFERRED_RNG) };
    if status != 0 {
        return Err(format!("BCryptGenRandom failed: {status:#x}").into());
    }
    Ok(buf.iter().map(|b| format!("{b:02x}")).collect())
}

fn write_atomic(path: &Path, bytes: &[u8]) -> std::io::Result<()> {
    let tmp = path.with_extension(format!("tmp{}", std::process::id()));
    let mut res = fs::write(&tmp, bytes);
    if res.is_ok() {
        // Windows refuses to replace a file while a reader such as OBS has it open; those reads last milliseconds.
        for attempt in 0..5 {
            if attempt > 0 {
                std::thread::sleep(Duration::from_millis(20));
            }
            res = fs::rename(&tmp, path);
            if res.is_ok() {
                return res;
            }
        }
    }
    let _ = fs::remove_file(&tmp);
    res
}

/// The stored config, or a new one (free port, fresh token). Kept across restarts: both are baked into the patched
/// solstice.js, so a change means a re-patch and a Spotify restart. Shared by the CLI's apply and the watcher.
pub fn load_or_create() -> Res<Config> {
    let path = config_path()?;
    if let Some(c) = fs::read_to_string(&path).ok().and_then(|s| parse_config(&s)) {
        return Ok(c);
    }
    let port = TcpListener::bind("127.0.0.1:0")?.local_addr()?.port();
    let cfg = Config { port, token: random_token()? };
    fs::create_dir_all(path.parent().ok_or("bad home")?)?;
    let tmp = path.with_extension(format!("new{}", std::process::id()));
    fs::write(&tmp, config_json(&cfg))?;
    // A hard link never replaces: if another process created it first (install starts the watcher, then applies), use theirs.
    let linked = fs::hard_link(&tmp, &path);
    let _ = fs::remove_file(&tmp);
    if linked.is_err() || fs::read_to_string(&path).ok().as_deref() != Some(&config_json(&cfg)) {
        if let Some(c) = fs::read_to_string(&path).ok().and_then(|s| parse_config(&s)) {
            return Ok(c);
        }
        write_atomic(&path, config_json(&cfg).as_bytes())?; // unreadable old file
    }
    Ok(cfg)
}

/// The line the patcher adds to solstice.js. Port is a number and token hex, so both are safe in JS.
pub fn page_line(c: &Config) -> String {
    format!("window.solsticeBridge={{port:{},token:\"{}\"}};\n", c.port, c.token)
}

// ---- HTTP ----

#[derive(Debug, Default, PartialEq)]
struct Request {
    method: String,
    path: String,
    headers: Vec<(String, String)>,
    body: Vec<u8>,
}

fn header<'a>(r: &'a Request, name: &str) -> Option<&'a str> {
    r.headers.iter().find(|(n, _)| n == name).map(|(_, v)| v.as_str())
}

/// Minimal HTTP/1.1 request reader: capped head and body, Content-Length only.
fn read_request(r: &mut impl BufRead) -> Result<Request, u16> {
    let mut head = r.by_ref().take(MAX_HEAD as u64);
    let mut lines = Vec::new();
    loop {
        let mut line = String::new();
        if head.read_line(&mut line).map_err(|_| 400u16)? == 0 {
            return Err(if head.limit() == 0 { 431 } else { 400 });
        }
        if !line.ends_with('\n') {
            return Err(if head.limit() == 0 { 431 } else { 400 });
        }
        let line = line.trim_end_matches(['\r', '\n']);
        if line.is_empty() {
            break;
        }
        lines.push(line.to_string());
    }
    let first = lines.first().ok_or(400u16)?;
    let mut parts = first.split(' ');
    let (Some(method), Some(path), Some(version), None) = (parts.next(), parts.next(), parts.next(), parts.next()) else {
        return Err(400);
    };
    if !version.starts_with("HTTP/1.") {
        return Err(400);
    }
    let mut req = Request { method: method.into(), path: path.into(), ..Default::default() };
    for line in &lines[1..] {
        let (name, value) = line.split_once(':').ok_or(400u16)?;
        let name = name.trim().to_ascii_lowercase();
        // One value each, so a proxy-style trick can't make the check and the use read different headers.
        if ["host", "origin", "x-solstice-token", "content-length"].contains(&name.as_str()) && header(&req, &name).is_some() {
            return Err(400);
        }
        if name == "transfer-encoding" {
            return Err(400);
        }
        req.headers.push((name, value.trim().into()));
    }
    let len: usize = match header(&req, "content-length") {
        Some(v) => v.parse().map_err(|_| 400u16)?,
        None => 0,
    };
    let max = if (req.method.as_str(), req.path.as_str()) == ("POST", "/themes") { MAX_THEME_BODY } else { MAX_BODY };
    if len > max {
        return Err(413);
    }
    req.body = vec![0; len];
    r.read_exact(&mut req.body).map_err(|_| 400u16)?;
    Ok(req)
}

fn same_secret(a: &str, b: &str) -> bool {
    a.len() == b.len() && a.bytes().zip(b.bytes()).fold(0, |acc, (x, y)| acc | (x ^ y)) == 0
}

/// Host (against DNS rebinding), Origin (Spotify's page, or none for the CLI) and the token.
fn check(req: &Request, cfg: &Config) -> Result<(), u16> {
    let host = header(req, "host").unwrap_or("");
    if host != format!("127.0.0.1:{}", cfg.port) && host != format!("localhost:{}", cfg.port) {
        return Err(403);
    }
    if header(req, "origin").is_some_and(|o| o != SPOTIFY_ORIGIN) {
        return Err(403);
    }
    match header(req, "x-solstice-token") {
        Some(t) if same_secret(t, &cfg.token) => Ok(()),
        _ => Err(401),
    }
}

fn form_decode(body: &[u8]) -> Vec<(String, String)> {
    fn dec(s: &str) -> String {
        let b = s.as_bytes();
        let mut out = Vec::with_capacity(b.len());
        let mut i = 0;
        while i < b.len() {
            let hex = |j: usize| b.get(j).and_then(|c| (*c as char).to_digit(16));
            match b[i] {
                b'+' => out.push(b' '),
                b'%' if hex(i + 1).is_some() && hex(i + 2).is_some() => {
                    out.push((hex(i + 1).unwrap() * 16 + hex(i + 2).unwrap()) as u8);
                    i += 2;
                }
                c => out.push(c),
            }
            i += 1;
        }
        String::from_utf8_lossy(&out).into_owned()
    }
    String::from_utf8_lossy(body)
        .split('&')
        .filter(|p| !p.is_empty())
        .map(|p| {
            let (k, v) = p.split_once('=').unwrap_or((p, ""));
            (dec(k), dec(v))
        })
        .collect()
}

pub(crate) fn json_str(s: &str) -> String {
    let mut out = String::from("\"");
    for c in s.chars() {
        match c {
            '"' => out += "\\\"",
            '\\' => out += "\\\\",
            '\n' => out += "\\n",
            '\r' => out += "\\r",
            '\t' => out += "\\t",
            c if (c as u32) < 0x20 => out += &format!("\\u{:04x}", c as u32),
            c => out.push(c),
        }
    }
    out + "\""
}

// ---- Server ----

#[derive(Default)]
struct State {
    queue: VecDeque<(Instant, &'static str)>,
    last_poll: Option<Instant>,
    /// Bumped by each new /events: only the newest poll may take commands (an old page's dead poll returns []).
    poll_gen: u64,
    now: String,
    /// The OBS files were blanked after the page went away; refilled from `posted` when it polls again.
    obs_blank: bool,
    /// The page's last now-playing post (it only posts changes, so a returning page may not post again).
    posted: Vec<u8>,
    /// A flag, not a queue entry: many saves collapse into one event and never take a hotkey's place.
    themes_changed: bool,
}

fn page_alive(st: &State) -> bool {
    st.last_poll.is_some_and(|t| t.elapsed() < PAGE_ALIVE)
}

pub struct Bridge {
    cfg: Config,
    out_dir: PathBuf,
    state: Mutex<State>,
    wake: Condvar,
    active: AtomicUsize,
    dirs: Folders,
    /// Shows a folder in Explorer; replaced in tests.
    open: fn(&Path) -> bool,
    /// Whether Discord is in a call; replaced in tests.
    call: fn() -> Option<bool>,
}

impl Bridge {
    /// Tell the page that a *.css file changed. A closed Spotify reads them all when it starts.
    fn themes_changed(&self) {
        let mut st = self.state.lock().unwrap_or_else(|e| e.into_inner());
        if page_alive(&st) {
            st.themes_changed = true;
            self.wake.notify_all();
        }
    }

    fn open(&self, body: &[u8]) -> (u16, String) {
        let Some(dir) = themes::folder_of(&self.dirs, body) else { return (400, "unknown folder".into()) };
        match fs::create_dir_all(dir) {
            Ok(()) if (self.open)(dir) => (204, String::new()),
            Ok(()) => (500, "Windows couldn't open the folder".into()),
            Err(e) => (500, e.to_string()),
        }
    }

    /// Queue a command for the page. Fails when no Spotify page has polled recently.
    pub fn send(&self, verb: &str) -> Result<(), &'static str> {
        let verb = *VERBS.iter().find(|v| **v == verb).ok_or("unknown command")?;
        let mut st = self.state.lock().unwrap_or_else(|e| e.into_inner());
        if !page_alive(&st) {
            return Err("Spotify isn't running with Solstice");
        }
        st.queue.retain(|(t, _)| t.elapsed() < COMMAND_TTL); // expired presses must not crowd out a fresh one
        if st.queue.len() < 16 {
            st.queue.push_back((Instant::now(), verb));
        }
        self.wake.notify_all();
        Ok(())
    }

    /// Held up to POLL_HOLD; returns the queued commands as a JSON array.
    fn wait_events(&self) -> String {
        let deadline = Instant::now() + POLL_HOLD;
        let mut st = self.state.lock().unwrap_or_else(|e| e.into_inner());
        st.poll_gen += 1;
        let gen = st.poll_gen;
        // Set on arrival only: a poll orphaned by a closed Spotify must not keep the page "alive" when it wakes.
        st.last_poll = Some(Instant::now());
        if st.obs_blank {
            let body = st.posted.clone();
            st.obs_blank = self.write_now(&mut st, &body).is_err();
        }
        loop {
            if st.poll_gen != gen {
                return "[]".into();
            }
            st.queue.retain(|(t, _)| t.elapsed() < COMMAND_TTL);
            let left = deadline.saturating_duration_since(Instant::now());
            if !st.queue.is_empty() || st.themes_changed || left.is_zero() {
                break;
            }
            st = self.wake.wait_timeout(st, left).unwrap_or_else(|e| e.into_inner()).0;
        }
        let mut verbs: Vec<String> = st.queue.drain(..).map(|(_, v)| json_str(v)).collect();
        if std::mem::take(&mut st.themes_changed) {
            verbs.push(json_str(THEMES_CHANGED));
        }
        format!("[{}]", verbs.join(","))
    }

    fn now_playing(&self, body: &[u8]) -> std::io::Result<()> {
        let mut st = self.state.lock().unwrap_or_else(|e| e.into_inner());
        st.obs_blank = false;
        st.posted = body.to_vec();
        self.write_now(&mut st, body)
    }

    /// Called by the watcher's 10 s timer: once the page has stopped polling, blank the OBS files (once).
    fn expire_now(&self) {
        let mut st = self.state.lock().unwrap_or_else(|e| e.into_inner());
        if !page_alive(&st) && !st.obs_blank {
            st.obs_blank = self.write_now(&mut st, b"").is_ok();
        }
    }

    /// The caller holds the lock while writing: concurrent writes would otherwise share the temp file.
    fn write_now(&self, st: &mut State, body: &[u8]) -> std::io::Result<()> {
        let f = form_decode(body);
        let get = |k: &str| f.iter().find(|(n, _)| n == k).map_or("", |(_, v)| v.as_str());
        let line = match (get("artist"), get("title")) {
            (_, "") => String::new(),
            ("", t) => t.to_string(),
            (a, t) => format!("{a} - {t}"),
        }
        .replace(char::is_control, " "); // `solstice now` prints this: no terminal escapes from a track's tags
        let json = format!(
            "{{\"title\":{},\"artist\":{},\"album\":{},\"cover\":{},\"uri\":{},\"playing\":{}}}\n",
            json_str(get("title")),
            json_str(get("artist")),
            json_str(get("album")),
            json_str(get("cover")),
            json_str(get("uri")),
            get("playing") == "true"
        );
        st.now = line.clone();
        fs::create_dir_all(&self.out_dir)?;
        write_atomic(&self.out_dir.join("nowplaying.txt"), line.as_bytes())?;
        write_atomic(&self.out_dir.join("nowplaying.json"), json.as_bytes())
    }

    fn respond(&self, req: &Request) -> (u16, String) {
        if req.method == "OPTIONS" {
            // CORS preflight carries no token: answer it only for Spotify's page, and do nothing else.
            return if header(req, "origin") == Some(SPOTIFY_ORIGIN) { (204, String::new()) } else { (403, String::new()) };
        }
        if let Err(code) = check(req, &self.cfg) {
            return (code, String::new());
        }
        match (req.method.as_str(), req.path.as_str()) {
            ("GET", "/events") => (200, self.wait_events()),
            ("GET", "/now") => {
                let st = self.state.lock().unwrap_or_else(|e| e.into_inner());
                (200, if page_alive(&st) { st.now.clone() } else { String::new() })
            }
            ("POST", "/nowplaying") => match self.now_playing(&req.body) {
                Ok(()) => (204, String::new()),
                Err(e) => (500, e.to_string()),
            },
            ("GET", "/call") => match (self.call)() {
                Some(on) => (200, format!("{{\"discord\":{on}}}")),
                None => (500, "Windows' audio service didn't answer".into()),
            },
            ("GET", "/themes") => themes::list(&self.dirs),
            ("POST", "/themes") => themes::save(&self.dirs, &req.body),
            ("POST", "/open") => self.open(&req.body),
            ("POST", p) if p.starts_with("/cmd/") => match self.send(&p[5..]) {
                Ok(()) => (202, String::new()),
                Err(e) if e == "unknown command" => (404, e.into()),
                Err(e) => (503, e.into()),
            },
            _ => (404, String::new()),
        }
    }

    fn handle(&self, stream: TcpStream) {
        let _ = stream.set_read_timeout(Some(Duration::from_secs(5)));
        let _ = stream.set_write_timeout(Some(Duration::from_secs(5)));
        let Ok(read_half) = stream.try_clone() else {
            return;
        };
        let req = read_request(&mut BufReader::new(read_half));
        let (code, body) = match &req {
            Ok(r) => self.respond(r),
            Err(code) => (*code, String::new()),
        };
        let reason = match code {
            200 => "OK",
            202 => "Accepted",
            204 => "No Content",
            400 => "Bad Request",
            401 => "Unauthorized",
            403 => "Forbidden",
            404 => "Not Found",
            409 => "Conflict",
            413 => "Payload Too Large",
            431 => "Request Header Fields Too Large",
            503 => "Service Unavailable",
            _ => "Error",
        };
        let mut head = format!("HTTP/1.1 {code} {reason}\r\nConnection: close\r\nCache-Control: no-store\r\n");
        if req.as_ref().is_ok_and(|r| header(r, "origin") == Some(SPOTIFY_ORIGIN)) {
            head += &format!("Access-Control-Allow-Origin: {SPOTIFY_ORIGIN}\r\nVary: Origin\r\n");
            head += "Access-Control-Allow-Methods: GET, POST\r\nAccess-Control-Allow-Headers: X-Solstice-Token, Content-Type\r\n";
        }
        head += &format!("Content-Type: text/plain; charset=utf-8\r\nContent-Length: {}\r\n\r\n", body.len());
        let mut stream = stream;
        let _ = stream.write_all(head.as_bytes()).and_then(|_| stream.write_all(body.as_bytes()));
    }
}

/// Serve forever on `listener`, one thread per connection (the page's long poll holds one for 25 s).
pub fn serve(listener: TcpListener, bridge: Arc<Bridge>) {
    for stream in listener.incoming().flatten() {
        if bridge.active.fetch_add(1, Ordering::SeqCst) >= MAX_CONNECTIONS {
            bridge.active.fetch_sub(1, Ordering::SeqCst);
            continue; // dropping the stream closes it
        }
        let b = bridge.clone();
        std::thread::spawn(move || {
            b.handle(stream);
            b.active.fetch_sub(1, Ordering::SeqCst);
        });
    }
}

fn new_bridge(cfg: Config, out_dir: PathBuf, dirs: Folders, open: fn(&Path) -> bool, call: fn() -> Option<bool>) -> Arc<Bridge> {
    Arc::new(Bridge { cfg, out_dir, state: Mutex::default(), wake: Condvar::new(), active: AtomicUsize::new(0), dirs, open, call })
}

/// Called once by the watcher (which holds the single-instance lock): bind the stored port (a new one only if it's
/// taken, which means a re-patch), then serve and listen for hotkeys on background threads. Returns the config in use.
pub(crate) fn start(hotkeys_file: PathBuf, dirs: Folders) -> Res<Config> {
    let mut cfg = load_or_create()?;
    let listener = match TcpListener::bind(("127.0.0.1", cfg.port)) {
        Ok(l) => l,
        Err(_) => {
            let l = TcpListener::bind("127.0.0.1:0")?;
            cfg.port = l.local_addr()?.port();
            cfg.token = random_token()?; // the page has to be re-patched anyway, so rotate the secret with it
            write_atomic(&config_path()?, config_json(&cfg).as_bytes())?;
            log(&home()?, &format!("bridge port was taken, moved to {} (restart Spotify to pick it up)", cfg.port));
            l
        }
    };
    let bridge = new_bridge(cfg.clone(), home()?, dirs.clone(), win::open_folder, win::discord_in_call);
    let b = bridge.clone();
    std::thread::spawn(move || serve(listener, b));
    for dir in [dirs.themes, dirs.plugins] {
        let b = bridge.clone();
        std::thread::spawn(move || watch_css(&dir, &b));
    }
    std::thread::spawn(move || hotkey_loop(&hotkeys_file, &bridge));
    Ok(cfg)
}

/// Runs forever, telling the page when a *.css file in `dir` changed.
fn watch_css(dir: &Path, bridge: &Bridge) {
    let mut changes = win::DirWatch::folder(dir);
    let mut seen = themes::css_stamp(dir);
    loop {
        changes.wait(Duration::from_secs(10));
        let now = themes::css_stamp(dir);
        if now != seen {
            seen = now;
            bridge.themes_changed();
        }
    }
}

// ---- Hotkeys ----

const MOD_NOREPEAT: u32 = 0x4000;

fn vk(key: &str) -> Option<u32> {
    let k = key.as_bytes();
    Some(match key {
        _ if k.len() == 1 && k[0].is_ascii_lowercase() => k[0].to_ascii_uppercase() as u32,
        _ if k.len() == 1 && k[0].is_ascii_digit() => k[0] as u32,
        "left" => 0x25,
        "up" => 0x26,
        "right" => 0x27,
        "down" => 0x28,
        "space" => 0x20,
        "pageup" => 0x21,
        "pagedown" => 0x22,
        "end" => 0x23,
        "home" => 0x24,
        "insert" => 0x2D,
        "delete" => 0x2E,
        _ => match key.strip_prefix('f')?.parse::<u32>().ok()? {
            n @ 1..=24 => 0x6F + n,
            _ => return None,
        },
    })
}

/// `ctrl+alt+right = next` lines as (modifiers, virtual key, verb), plus a message per bad line.
fn parse_hotkeys(text: &str) -> (Vec<(u32, u32, &'static str)>, Vec<String>) {
    let (mut keys, mut errors) = (vec![], vec![]);
    for (n, raw) in text.trim_start_matches('\u{feff}').lines().enumerate() {
        let line = raw.split('#').next().unwrap_or("").trim().to_ascii_lowercase();
        if line.is_empty() {
            continue;
        }
        let parsed = (|| {
            let (combo, action) = line.split_once('=')?;
            let verb = *VERBS.iter().find(|v| **v == action.trim())?;
            let (mut mods, mut key) = (MOD_NOREPEAT, None);
            for part in combo.split('+').map(str::trim) {
                match part {
                    "alt" => mods |= 1,
                    "ctrl" | "control" => mods |= 2,
                    "shift" => mods |= 4,
                    "win" => mods |= 8,
                    k if key.is_none() => key = Some(vk(k)?),
                    _ => return None,
                }
            }
            // A modifier is required: a bare global key would be stolen from every app.
            (mods != MOD_NOREPEAT).then_some((mods, key?, verb))
        })();
        match parsed {
            Some(k) => keys.push(k),
            None => errors.push(format!("hotkeys.txt line {}: can't use \"{}\"", n + 1, raw.trim())),
        }
    }
    (keys, errors)
}

/// None when the file exists but can't be read right now (an editor is saving it).
fn read_hotkeys(file: &Path) -> Option<String> {
    match fs::read(file) {
        Ok(b) => Some(String::from_utf8_lossy(&b).into_owned()),
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => Some(String::new()),
        Err(_) => None,
    }
}

fn modified(p: &Path) -> Option<std::time::SystemTime> {
    fs::metadata(p).and_then(|m| m.modified()).ok()
}

/// Win32 message loop on this thread: hotkeys registered with no window post WM_HOTKEY here.
/// A 10 s timer re-reads hotkeys.txt when it changes.
fn hotkey_loop(file: &Path, bridge: &Bridge) {
    use windows_sys::Win32::UI::Input::KeyboardAndMouse::{RegisterHotKey, UnregisterHotKey};
    use windows_sys::Win32::UI::WindowsAndMessaging::{GetMessageW, SetTimer, MSG, WM_HOTKEY};
    let Ok(home) = home() else { return };
    if !file.exists() {
        let _ = file.parent().map(fs::create_dir_all);
        let _ = fs::write(file, DEFAULT_HOTKEYS);
    }
    let mut registered: Vec<&'static str> = vec![];
    let mut seen = None;
    // SAFETY: plain Win32 calls with a null window (thread messages) and a valid MSG buffer.
    unsafe {
        SetTimer(std::ptr::null_mut(), 0, 10_000, None); // WM_TIMER only wakes the loop for the file check
        let mut msg: MSG = std::mem::zeroed();
        loop {
            let stamp = modified(file);
            // Unreadable: keep the current keys and try again on the next tick.
            if let Some(text) = (stamp != seen).then(|| read_hotkeys(file)).flatten() {
                seen = stamp;
                for id in 0..registered.len() {
                    UnregisterHotKey(std::ptr::null_mut(), id as i32);
                }
                registered.clear();
                let (keys, errors) = parse_hotkeys(&text);
                errors.iter().for_each(|e| log(&home, e));
                for (mods, key, verb) in keys {
                    if RegisterHotKey(std::ptr::null_mut(), registered.len() as i32, mods, key) == 0 {
                        log(&home, &format!("hotkey for {verb} is already taken by another app; pick another in hotkeys.txt"));
                        registered.push(""); // keep ids aligned; unregistering an unused id is harmless
                    } else {
                        registered.push(verb);
                    }
                }
            }
            if GetMessageW(&mut msg, std::ptr::null_mut(), 0, 0) <= 0 {
                return;
            }
            bridge.expire_now(); // WM_TIMER wakes this every 10 s
            if msg.message == WM_HOTKEY {
                if let Some(verb) = registered.get(msg.wParam).filter(|v| !v.is_empty()) {
                    let _ = bridge.send(verb); // Spotify closed: nothing to do
                }
            }
        }
    }
}

// ---- CLI ----

/// `solstice play|pause|toggle|next|prev|now`, talking to the running watcher.
pub fn cli(verb: &str) -> Res<()> {
    let not_running = "the Solstice watcher isn't running (run `solstice install`)";
    let cfg = fs::read_to_string(config_path()?).ok().and_then(|s| parse_config(&s)).ok_or(not_running)?;
    let addr = std::net::SocketAddr::from(([127, 0, 0, 1], cfg.port));
    let mut s = TcpStream::connect_timeout(&addr, Duration::from_secs(2)).map_err(|_| not_running)?;
    s.set_read_timeout(Some(Duration::from_secs(5)))?;
    let (method, path) = if verb == "now" { ("GET", "/now".to_string()) } else { ("POST", format!("/cmd/{verb}")) };
    write!(
        s,
        "{method} {path} HTTP/1.1\r\nHost: 127.0.0.1:{}\r\nX-Solstice-Token: {}\r\nContent-Length: 0\r\n\r\n",
        cfg.port, cfg.token
    )?;
    let mut resp = String::new();
    s.read_to_string(&mut resp)?;
    let (head, body) = resp.split_once("\r\n\r\n").unwrap_or((&resp, ""));
    let code = head.split(' ').nth(1).unwrap_or("");
    match code {
        "200" if body.is_empty() => println!("nothing playing"),
        "200" => println!("{body}"),
        "202" => {}
        _ if !body.is_empty() => return Err(body.into()),
        _ => return Err(format!("the bridge answered {code}").into()),
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    const SPOTIFY: &str = SPOTIFY_ORIGIN;

    fn cfg() -> Config {
        Config { port: 4711, token: "ab".repeat(32) }
    }

    /// Its theme folders sit next to `out`'s files and nothing is ever opened.
    fn test_bridge(cfg: Config, out: PathBuf) -> Arc<Bridge> {
        let dirs = Folders { themes: out.join("themes"), plugins: out.join("extensions") };
        new_bridge(cfg, out, dirs, |_| panic!("opened a folder"), || Some(true))
    }

    fn req(raw: &str) -> Result<Request, u16> {
        read_request(&mut std::io::BufReader::new(raw.as_bytes()))
    }

    #[test]
    fn test_parse_config_roundtrip() {
        let c = cfg();
        assert_eq!(parse_config(&config_json(&c)), Some(c));
        assert_eq!(parse_config("{\"port\":1,\"token\":\"short\"}"), None, "token must be 64 hex");
        assert_eq!(parse_config("garbage"), None);
    }

    #[test]
    fn test_read_request_parses_line_headers_body() {
        let r = req("POST /nowplaying HTTP/1.1\r\nHost: 127.0.0.1:4711\r\nContent-Length: 5\r\nX-Foo: a:b\r\n\r\nhelloEXTRA")
            .unwrap();
        assert_eq!((r.method.as_str(), r.path.as_str()), ("POST", "/nowplaying"));
        assert_eq!(r.body, b"hello");
        assert_eq!(header(&r, "x-foo"), Some("a:b"));
    }

    #[test]
    fn test_read_request_rejects_bad_input() {
        assert_eq!(req("garbage\r\n\r\n"), Err(400));
        assert_eq!(req("GET / HTTP/1.1\r\nHost: x"), Err(400), "unterminated head");
        assert_eq!(req(&format!("GET / HTTP/1.1\r\nX: {}\r\n\r\n", "a".repeat(9000))), Err(431));
        assert_eq!(req("POST / HTTP/1.1\r\nContent-Length: 999999\r\n\r\n"), Err(413));
        assert_eq!(req("POST / HTTP/1.1\r\nTransfer-Encoding: chunked\r\n\r\n"), Err(400));
        assert_eq!(req("GET / HTTP/1.1\r\nOrigin: a\r\nOrigin: b\r\n\r\n"), Err(400), "duplicate security header");
        assert_eq!(req("POST / HTTP/1.1\r\nContent-Length: 10\r\n\r\nshort"), Err(400));
    }

    fn checked(origin: Option<&str>, host: &str, token: Option<&str>) -> Result<(), u16> {
        let mut r = Request { method: "GET".into(), path: "/now".into(), ..Default::default() };
        r.headers.push(("host".into(), host.into()));
        if let Some(o) = origin {
            r.headers.push(("origin".into(), o.into()));
        }
        if let Some(t) = token {
            r.headers.push(("x-solstice-token".into(), t.into()));
        }
        check(&r, &cfg())
    }

    #[test]
    fn test_check_token_origin_host() {
        let t = cfg().token;
        assert_eq!(checked(None, "127.0.0.1:4711", Some(&t)), Ok(()), "CLI");
        assert_eq!(checked(Some(SPOTIFY), "127.0.0.1:4711", Some(&t)), Ok(()), "page");
        assert_eq!(checked(Some("https://evil.example"), "127.0.0.1:4711", Some(&t)), Err(403));
        assert_eq!(checked(Some("null"), "127.0.0.1:4711", Some(&t)), Err(403));
        assert_eq!(checked(None, "evil.example:4711", Some(&t)), Err(403), "DNS rebinding");
        assert_eq!(checked(None, "127.0.0.1:4711", None), Err(401));
        assert_eq!(checked(None, "127.0.0.1:4711", Some(&"cd".repeat(32))), Err(401));
        assert_eq!(checked(None, "127.0.0.1:4711", Some("ab")), Err(401));
    }

    #[test]
    fn test_parse_hotkeys() {
        let (keys, errors) = parse_hotkeys(
            "# c\n\nctrl+alt+right = next\n Ctrl+Shift+F9=toggle # x\nalt+p=prev\nctrl+q = launch\nq = next\nctrl+nope=next\n",
        );
        assert_eq!(keys, [(0x4003, 0x27, "next"), (0x4006, 0x78, "toggle"), (0x4001, 0x50, "prev")]);
        assert_eq!(errors.len(), 3, "{errors:?}");
        let (defaults, errors) = parse_hotkeys(DEFAULT_HOTKEYS);
        assert!(errors.is_empty() && defaults.len() == 3, "{errors:?}");
    }

    #[test]
    fn test_hotkeys_file_bom_and_locked() {
        use std::os::windows::fs::OpenOptionsExt;
        let f = std::env::temp_dir().join(format!("solstice-hotkeys-{}.txt", std::process::id()));
        assert_eq!(read_hotkeys(&f).as_deref(), Some(""), "deleted file: no hotkeys");
        fs::write(&f, "\u{feff}ctrl+f9 = next\n").unwrap();
        let (keys, errors) = parse_hotkeys(&read_hotkeys(&f).unwrap());
        assert!(errors.is_empty() && keys == [(0x4002, 0x78, "next")], "{errors:?}");
        let locked = fs::OpenOptions::new().read(true).share_mode(0).open(&f).unwrap();
        assert_eq!(read_hotkeys(&f), None, "locked by an editor: retry, don't drop the keys");
        drop(locked);
        fs::write(&f, b"ctrl+f9 = next # \xe9\n").unwrap();
        assert_eq!(parse_hotkeys(&read_hotkeys(&f).unwrap()).0.len(), 1, "an ANSI file still works");
        fs::remove_file(&f).unwrap();
    }

    #[test]
    fn test_write_atomic_while_file_is_read() {
        use std::os::windows::fs::OpenOptionsExt;
        let dir = std::env::temp_dir().join(format!("solstice-atomic-{}", std::process::id()));
        fs::create_dir_all(&dir).unwrap();
        let f = dir.join("nowplaying.txt");
        fs::write(&f, "old").unwrap();
        let open = || fs::OpenOptions::new().read(true).share_mode(3).open(&f).unwrap(); // how OBS opens it
        let reader = open();
        let t = std::thread::spawn(move || {
            std::thread::sleep(Duration::from_millis(30));
            drop(reader);
        });
        write_atomic(&f, b"new").unwrap();
        t.join().unwrap();
        assert_eq!(fs::read_to_string(&f).unwrap(), "new");
        let reader = open();
        assert!(write_atomic(&f, b"newer").is_err());
        drop(reader);
        assert_eq!(fs::read_dir(&dir).unwrap().count(), 1, "no temp file left behind");
        fs::remove_dir_all(&dir).unwrap();
    }

    #[test]
    fn test_send_drops_expired_before_the_cap() {
        let b = test_bridge(cfg(), std::env::temp_dir());
        {
            let mut st = b.state.lock().unwrap();
            st.last_poll = Some(Instant::now());
            let old = Instant::now().checked_sub(COMMAND_TTL + Duration::from_secs(1)).unwrap();
            st.queue.extend([(old, "next"); 16]);
        }
        b.send("pause").unwrap();
        let st = b.state.lock().unwrap();
        assert_eq!(st.queue.iter().map(|(_, v)| *v).collect::<Vec<_>>(), ["pause"]);
    }

    #[test]
    fn test_now_line_has_no_control_chars() {
        let out = std::env::temp_dir().join(format!("solstice-ctrl-{}", std::process::id()));
        let b = test_bridge(cfg(), out.clone());
        b.now_playing(b"title=a%1b%5d0%3bx%07%0ab&artist=A").unwrap();
        assert_eq!(b.state.lock().unwrap().now, "A - a ]0;x  b");
        fs::remove_dir_all(&out).unwrap();
    }

    #[test]
    fn test_form_decode() {
        let f = form_decode(b"title=A+b%26c&artist=%C3%A9&bad=%zz&x");
        let want: Vec<(String, String)> = [("title", "A b&c"), ("artist", "é"), ("bad", "%zz"), ("x", "")]
            .iter()
            .map(|(a, b)| (a.to_string(), b.to_string()))
            .collect();
        assert_eq!(f, want);
    }

    #[test]
    fn test_json_escape() {
        assert_eq!(json_str("a\"b\\c\n\u{1}é"), r#""a\"b\\c\n\u0001é""#);
    }

    fn http(port: u16, raw: &str) -> String {
        let mut s = TcpStream::connect(("127.0.0.1", port)).unwrap();
        s.write_all(raw.as_bytes()).unwrap();
        let mut out = String::new();
        s.read_to_string(&mut out).unwrap();
        out
    }

    #[test]
    fn test_wait_events_newest_poll_wins() {
        let b = test_bridge(cfg(), std::env::temp_dir());
        let gen = |b: &Bridge| b.state.lock().unwrap().poll_gen;
        let b1 = b.clone();
        let old = std::thread::spawn(move || b1.wait_events());
        while gen(&b) < 1 {
            std::thread::sleep(Duration::from_millis(10));
        }
        let b2 = b.clone();
        let new = std::thread::spawn(move || b2.wait_events());
        while gen(&b) < 2 {
            std::thread::sleep(Duration::from_millis(10));
        }
        let started = Instant::now();
        b.send("next").unwrap();
        assert_eq!(new.join().unwrap(), "[\"next\"]");
        assert_eq!(old.join().unwrap(), "[]", "a superseded poll (reloaded page) must not take commands");
        assert!(started.elapsed() < Duration::from_secs(5));
    }

    #[test]
    fn test_wait_events_orphaned_poll_does_not_refresh_page_alive() {
        let b = test_bridge(cfg(), std::env::temp_dir());
        let b1 = b.clone();
        let poll = std::thread::spawn(move || b1.wait_events());
        while b.state.lock().unwrap().poll_gen < 1 {
            std::thread::sleep(Duration::from_millis(10));
        }
        // The poll arrived long ago (Spotify closed since); something queued wakes it.
        let old = Instant::now().checked_sub(PAGE_ALIVE + Duration::from_secs(1));
        {
            let mut st = b.state.lock().unwrap();
            st.last_poll = old;
            st.queue.push_back((Instant::now(), "next"));
        }
        b.wake.notify_all();
        assert_eq!(poll.join().unwrap(), "[\"next\"]");
        let st = b.state.lock().unwrap();
        assert_eq!(st.last_poll, old, "waking must not count as a new poll");
        assert!(!page_alive(&st));
    }

    #[test]
    fn test_themes_changed_collapses_and_leaves_the_queue_alone() {
        let b = test_bridge(cfg(), std::env::temp_dir());
        b.themes_changed();
        assert!(!b.state.lock().unwrap().themes_changed, "no page: nothing to tell");
        b.state.lock().unwrap().last_poll = Some(Instant::now());
        for _ in 0..40 {
            b.themes_changed();
        }
        for _ in 0..16 {
            b.send("next").unwrap();
        }
        let got = b.wait_events();
        assert_eq!((got.matches("next").count(), got.matches(THEMES_CHANGED).count()), (16, 1), "{got}");
        assert!(got.starts_with("[\"next\"") && got.ends_with("\"themes-changed\"]"));
        b.send("pause").unwrap();
        assert_eq!(b.wait_events(), "[\"pause\"]", "told once");
        assert!(b.send(THEMES_CHANGED).is_err(), "not a command others can send");
    }

    #[test]
    fn test_css_change_reaches_a_waiting_poll() {
        let out = std::env::temp_dir().join(format!("solstice-csswatch-{}", std::process::id()));
        let _ = fs::remove_dir_all(&out);
        let b = test_bridge(cfg(), out.clone());
        let dir = b.dirs.themes.clone();
        fs::create_dir_all(&dir).unwrap();
        let b1 = b.clone();
        let poll = std::thread::spawn(move || b1.wait_events());
        let (b2, d2) = (b.clone(), dir.clone());
        std::thread::spawn(move || watch_css(&d2, &b2)); // left running; the test process ends it
        std::thread::sleep(Duration::from_millis(300));
        fs::write(dir.join("notes.txt"), "x").unwrap();
        std::thread::sleep(Duration::from_millis(300));
        assert!(!poll.is_finished(), "only *.css counts");
        let started = Instant::now();
        fs::write(dir.join("a.css"), "x").unwrap();
        assert_eq!(poll.join().unwrap(), "[\"themes-changed\"]");
        assert!(started.elapsed() < Duration::from_secs(2), "{:?}", started.elapsed());
        let _ = fs::remove_dir_all(&out);
    }

    #[test]
    fn test_theme_routes() {
        let out = std::env::temp_dir().join(format!("solstice-routes-{}", std::process::id()));
        let _ = fs::remove_dir_all(&out);
        let dirs = Folders { themes: out.join("themes"), plugins: out.join("extensions") };
        let b = new_bridge(cfg(), out.clone(), dirs, |p| p.is_dir(), || None);
        let send = |method: &str, path: &str, token: &str, body: &str| {
            let raw = format!(
                "{method} {path} HTTP/1.1\r\nHost: 127.0.0.1:4711\r\nOrigin: {SPOTIFY}\r\nX-Solstice-Token: {token}\r\nContent-Length: {}\r\n\r\n{body}",
                body.len()
            );
            req(&raw).map(|r| b.respond(&r))
        };
        let t = cfg().token;
        let new = r#"{"name":"a.css","css":"b{}","modified":null}"#;
        for (m, p, body) in [("GET", "/themes", ""), ("POST", "/themes", new), ("POST", "/open", r#"{"folder":"themes"}"#)] {
            assert_eq!(send(m, p, "no", body).unwrap().0, 401, "{p}");
        }
        assert!(!out.exists(), "nothing touched without the token");
        assert_eq!(send("GET", "/themes", &t, "").unwrap(), (200, "{\"themes\":[]}".into()));
        assert_eq!(send("POST", "/themes", &t, new).unwrap().0, 200);
        assert_eq!(send("POST", "/themes", &t, new).unwrap().0, 409);
        assert!(send("GET", "/themes", &t, "").unwrap().1.contains("\"css\":\"b{}\""));
        assert_eq!(send("POST", "/open", &t, r#"{"folder":"plugins"}"#).unwrap().0, 204, "created, then opened");
        assert_eq!(send("POST", "/open", &t, r#"{"folder":"C:\\"}"#).unwrap().0, 400);

        let css = |n: usize| format!(r#"{{"name":"big.css","css":"{}","modified":null}}"#, "a".repeat(n));
        assert_eq!(send("POST", "/themes", &t, &css(MAX_THEME_BODY - 100)).unwrap().0, 200);
        assert_eq!(send("POST", "/themes", &t, &css(MAX_THEME_BODY)), Err(413));
        assert_eq!(send("POST", "/open", &t, &css(MAX_BODY)), Err(413), "only /themes takes more");
        fs::remove_dir_all(&out).unwrap();
    }

    #[test]
    fn test_call_route() {
        let mut b = test_bridge(cfg(), std::env::temp_dir());
        let get = |b: &Bridge, token: &str| {
            b.respond(&req(&format!("GET /call HTTP/1.1\r\nHost: 127.0.0.1:4711\r\nX-Solstice-Token: {token}\r\n\r\n")).unwrap())
        };
        assert_eq!(get(&b, "no").0, 401);
        assert_eq!(get(&b, &cfg().token), (200, "{\"discord\":true}".into()));
        Arc::get_mut(&mut b).unwrap().call = || Some(false);
        assert_eq!(get(&b, &cfg().token), (200, "{\"discord\":false}".into()));
        Arc::get_mut(&mut b).unwrap().call = || None;
        assert_eq!(get(&b, &cfg().token).0, 500);
    }

    #[test]
    fn test_now_playing_goes_stale() {
        let out = std::env::temp_dir().join(format!("solstice-stale-{}", std::process::id()));
        let b = test_bridge(cfg(), out.clone());
        let auth = |path: &str| {
            let r = format!("GET {path} HTTP/1.1\r\nHost: 127.0.0.1:4711\r\nX-Solstice-Token: {}\r\n\r\n", cfg().token);
            b.respond(&req(&r).unwrap()).1
        };
        b.now_playing(b"title=Song&artist=A").unwrap();
        b.state.lock().unwrap().last_poll = Some(Instant::now());
        assert_eq!(auth("/now"), "A - Song");
        b.expire_now();
        assert_eq!(fs::read_to_string(out.join("nowplaying.txt")).unwrap(), "A - Song", "page alive: keep");

        b.state.lock().unwrap().last_poll = Instant::now().checked_sub(PAGE_ALIVE + Duration::from_secs(1));
        assert_eq!(auth("/now"), "", "page gone: nothing playing");
        b.expire_now();
        assert_eq!(fs::read_to_string(out.join("nowplaying.txt")).unwrap(), "");
        assert!(fs::read_to_string(out.join("nowplaying.json")).unwrap().contains("\"title\":\"\""));
        fs::write(out.join("nowplaying.txt"), "x").unwrap();
        b.expire_now();
        assert_eq!(fs::read_to_string(out.join("nowplaying.txt")).unwrap(), "x", "written once, not every tick");

        // The page comes back without posting (it only posts changes): its last track is restored.
        let b2 = b.clone();
        std::thread::spawn(move || b2.wait_events());
        let started = Instant::now();
        while fs::read_to_string(out.join("nowplaying.txt")).unwrap() != "A - Song" {
            assert!(started.elapsed() < Duration::from_secs(5), "refilled on the next poll");
            std::thread::sleep(Duration::from_millis(10));
        }
        assert_eq!(auth("/now"), "A - Song");
        fs::remove_dir_all(&out).unwrap();
    }

    #[test]
    fn test_server_end_to_end() {
        let out = std::env::temp_dir().join(format!("solstice-bridge-{}", std::process::id()));
        let listener = TcpListener::bind("127.0.0.1:0").unwrap();
        let port = listener.local_addr().unwrap().port();
        let cfg = Config { port, token: "ab".repeat(32) };
        let b = test_bridge(cfg.clone(), out.clone());
        let b2 = b.clone();
        std::thread::spawn(move || serve(listener, b2));
        let auth = format!("Host: 127.0.0.1:{port}\r\nX-Solstice-Token: {}\r\n", cfg.token);

        let r = http(port, &format!("POST /cmd/next HTTP/1.1\r\n{auth}\r\n"));
        assert!(r.starts_with("HTTP/1.1 503"), "no page yet: {r}");
        let r = http(port, &format!("OPTIONS /events HTTP/1.1\r\nOrigin: {SPOTIFY}\r\n\r\n"));
        assert!(r.starts_with("HTTP/1.1 204") && r.contains("Access-Control-Allow-Origin: https://xpui.app.spotify.com"), "{r}");
        assert!(http(port, "OPTIONS /events HTTP/1.1\r\nOrigin: https://evil.example\r\n\r\n").starts_with("HTTP/1.1 403"));
        assert!(http(port, &format!("GET /events HTTP/1.1\r\nHost: 127.0.0.1:{port}\r\nOrigin: {SPOTIFY}\r\n\r\n"))
            .starts_with("HTTP/1.1 401"));

        // The page's long poll returns as soon as a command arrives.
        let poll = std::thread::spawn(move || {
            http(
                port,
                &format!(
                    "GET /events HTTP/1.1\r\nHost: 127.0.0.1:{port}\r\nOrigin: {SPOTIFY}\r\nX-Solstice-Token: {}\r\n\r\n",
                    "ab".repeat(32)
                ),
            )
        });
        let started = Instant::now();
        while b.send("next").is_err() {
            assert!(started.elapsed() < Duration::from_secs(5));
            std::thread::sleep(Duration::from_millis(20));
        }
        let r = poll.join().unwrap();
        assert!(r.starts_with("HTTP/1.1 200") && r.ends_with("[\"next\"]"), "{r}");
        assert!(started.elapsed() < Duration::from_secs(5));
        assert!(http(port, &format!("POST /cmd/rm HTTP/1.1\r\n{auth}\r\n")).starts_with("HTTP/1.1 404"));

        let body = "title=Song&artist=A+%22B%22&cover=https%3A%2F%2Fi.scdn.co%2Fimage%2Fx&playing=true";
        let r = http(port, &format!("POST /nowplaying HTTP/1.1\r\n{auth}Content-Length: {}\r\n\r\n{body}", body.len()));
        assert!(r.starts_with("HTTP/1.1 204"), "{r}");
        assert_eq!(fs::read_to_string(out.join("nowplaying.txt")).unwrap(), "A \"B\" - Song");
        let json = fs::read_to_string(out.join("nowplaying.json")).unwrap();
        assert!(
            json.contains(r#""artist":"A \"B\"""#)
                && json.contains(r#""cover":"https://i.scdn.co/image/x""#)
                && json.contains("\"playing\":true"),
            "{json}"
        );
        assert!(http(port, &format!("GET /now HTTP/1.1\r\n{auth}\r\n")).ends_with("A \"B\" - Song"));
        fs::remove_dir_all(&out).unwrap();
    }
}
