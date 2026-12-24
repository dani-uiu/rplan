//! Runs the interface on this computer: a small local web server, and the window or
//! browser tab that shows it. What the server answers is in `server`.

use crate::clock::now_us;
use crate::desktop;
use crate::report::{BLD, DIM, GRN, RST};
use crate::server::{check, load, new_token, route, Ctx, Req, Resp};
use std::fmt::Write as _;
use std::io::{BufRead, BufReader, Read, Write};
use std::net::{TcpListener, TcpStream};
use std::path::{Path, PathBuf};
use std::sync::atomic::Ordering;
use std::sync::Arc;
use std::thread;
use std::time::Duration;

const MAX_BODY: usize = 64 << 20;
/// The request line and headers together.
const MAX_HEAD: u64 = 64 << 10;

/// How `serve` shows the editor.
#[derive(Clone, Copy, PartialEq, Eq)]
pub enum Launch {
    /// Just print the address.
    None,
    /// Open a tab in the default browser.
    Browser,
    /// Open a standalone app window; quit when it closes.
    Window,
}

fn read_req(st: &TcpStream) -> Result<Req, Resp> {
    let mut rd = BufReader::new(st).take(MAX_HEAD);
    let mut line = String::new();
    rd.read_line(&mut line).map_err(|_| Resp::err(400, "bad request"))?;
    let mut parts = line.split_whitespace();
    let method = parts.next().unwrap_or("").to_string();
    let target = parts.next().unwrap_or("/").to_string();
    let (path, query) = target.split_once('?').map(|(a, b)| (a.to_string(), b.to_string())).unwrap_or((target.clone(), String::new()));
    let mut headers = vec![];
    let mut len = 0usize;
    loop {
        let mut h = String::new();
        if rd.read_line(&mut h).unwrap_or(0) == 0 || h == "\r\n" || h == "\n" {
            break;
        }
        if headers.len() > 100 {
            return Err(Resp::err(431, "too many headers"));
        }
        if let Some((k, v)) = h.split_once(':') {
            if k.eq_ignore_ascii_case("content-length") {
                len = v.trim().parse().map_err(|_| Resp::err(400, "bad content-length"))?;
                if len > MAX_BODY {
                    return Err(Resp::err(413, "request too large"));
                }
            }
            headers.push((k.trim().to_string(), v.trim().to_string()));
        }
    }
    if rd.limit() == 0 {
        return Err(Resp::err(431, "request headers too large"));
    }
    rd.set_limit(len as u64);
    let mut body = vec![0u8; len];
    rd.read_exact(&mut body).map_err(|_| Resp::err(400, "incomplete body"))?;
    Ok(Req { method, path, query, headers, body })
}

fn write_resp(mut st: &TcpStream, r: Resp) {
    let reason = match r.code {
        200 => "OK",
        400 => "Bad Request",
        403 => "Forbidden",
        404 => "Not Found",
        409 => "Conflict",
        413 => "Payload Too Large",
        431 => "Request Header Fields Too Large",
        _ => "Error",
    };
    let mut head = format!(
        "HTTP/1.1 {} {reason}\r\nContent-Type: {}\r\nContent-Length: {}\r\n{}X-Content-Type-Options: nosniff\r\nX-Frame-Options: DENY\r\nReferrer-Policy: no-referrer\r\nConnection: close\r\n",
        r.code,
        r.ctype,
        r.body.len(),
        if r.extra.iter().any(|(k, _)| k.eq_ignore_ascii_case("Cache-Control")) { "" } else { "Cache-Control: no-store\r\n" }
    );
    for (k, v) in &r.extra {
        let _ = write!(head, "{k}: {v}\r\n");
    }
    head.push_str("\r\n");
    let _ = st.write_all(head.as_bytes());
    let _ = st.write_all(&r.body);
    let _ = st.flush();
}

pub fn open_browser(url: &str) {
    #[cfg(windows)]
    let _ = std::process::Command::new("explorer.exe").arg(url).spawn();
    #[cfg(target_os = "macos")]
    let _ = std::process::Command::new("open").arg(url).spawn();
    #[cfg(all(unix, not(target_os = "macos")))]
    let _ = std::process::Command::new("xdg-open").arg(url).spawn();
}

/// Chromium-based browsers that support `--app` windows, most preferred first.
pub fn find_app_browser() -> Option<PathBuf> {
    let mut c: Vec<PathBuf> = vec![];
    if cfg!(windows) {
        for base in [std::env::var("ProgramFiles(x86)").ok(), std::env::var("ProgramFiles").ok(), std::env::var("LOCALAPPDATA").ok()].into_iter().flatten() {
            c.push(Path::new(&base).join(r"Microsoft\Edge\Application\msedge.exe"));
            c.push(Path::new(&base).join(r"Google\Chrome\Application\chrome.exe"));
        }
    } else if cfg!(target_os = "macos") {
        c.push("/Applications/Google Chrome.app/Contents/MacOS/Google Chrome".into());
        c.push("/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge".into());
        c.push("/Applications/Chromium.app/Contents/MacOS/Chromium".into());
    } else {
        for n in ["google-chrome", "chromium", "chromium-browser", "microsoft-edge"] {
            c.push(Path::new("/usr/bin").join(n));
        }
    }
    c.into_iter().find(|p| p.is_file())
}

/// Where the Mac app keeps the name of the project it had open last.
#[cfg(target_os = "macos")]
fn last_file() -> PathBuf {
    desktop::home().join("last-project")
}

/// Remembers `path` as the project to reopen when the Mac app is started from the Finder.
pub fn remember_last(path: &str) {
    #[cfg(target_os = "macos")]
    if let Ok(abs) = std::fs::canonicalize(path) {
        let _ = std::fs::create_dir_all(desktop::home());
        let _ = std::fs::write(last_file(), abs.to_string_lossy().as_bytes());
    }
    #[cfg(not(target_os = "macos"))]
    let _ = path;
}

/// The project the Mac app had open last, if it still exists.
#[cfg(target_os = "macos")]
pub fn last_project() -> Option<String> {
    let p = std::fs::read_to_string(last_file()).ok()?;
    let p = p.trim();
    Path::new(p).is_file().then(|| p.to_string())
}

/// Opens the editor in its own window. Returns true if we can tell when it closes.
fn open_window(url: &str, ctx: Arc<Ctx>) -> bool {
    let Some(browser) = find_app_browser() else {
        open_browser(url);
        return false;
    };
    let child = std::process::Command::new(browser)
        .arg(format!("--app={url}"))
        .arg(format!("--user-data-dir={}", desktop::home().join("window").display()))
        .args(["--no-first-run", "--no-default-browser-check", "--window-size=1440,900"])
        .spawn();
    let Ok(mut child) = child else {
        open_browser(url);
        return false;
    };
    thread::spawn(move || {
        let t0 = std::time::Instant::now();
        let _ = child.wait();
        if t0.elapsed() > Duration::from_secs(5) {
            quit(&ctx); // the window was closed
        }
        // The browser handed the window to an already-running instance, so we
        // can't wait on it: quit once the page stops checking in.
        loop {
            thread::sleep(Duration::from_secs(10));
            if (now_us() / 1_000_000).saturating_sub(ctx.last_seen.load(Ordering::Relaxed)) > 150 {
                quit(&ctx);
            }
        }
    });
    true
}

/// Ends the program, once a change that is being written is on disk.
fn quit(ctx: &Ctx) -> ! {
    let _guard = ctx.lock.lock().unwrap_or_else(|e| e.into_inner());
    desktop::leave();
    std::process::exit(0)
}

/// Runs the editor for `path`; an empty path opens the start screen.
pub fn serve(path: &str, port: u16, launch: Launch) -> Result<(), String> {
    let path = if path.is_empty() { desktop::nothing_open() } else { path.to_string() };
    if launch == Launch::Window {
        desktop::hide_own_console();
        if desktop::shown_elsewhere(&path) {
            let _ = writeln!(std::io::stdout(), "{GRN}✓ It was already open: its window is in front now{RST}");
            return Ok(());
        }
    }
    if !desktop::is_nothing(&path) {
        load(&path)?;
    }
    let listener = (port..port.saturating_add(20)).find_map(|p| TcpListener::bind(("127.0.0.1", p)).ok()).ok_or("could not open a local port")?;
    let port = listener.local_addr().map_err(|e| e.to_string())?.port();
    let mut ctx = Ctx::new(&path, port, new_token());
    ctx.on_switch = desktop::opened;
    let ctx = Arc::new(ctx);
    let url = format!("http://127.0.0.1:{port}/");
    let what = if desktop::is_nothing(&path) { "the start screen".into() } else { format!("editing {path}") };
    let _ = writeln!(std::io::stdout(), "{GRN}✓ rplan is running at {BLD}{url}{RST}  {DIM}({what} — press Ctrl+C to stop){RST}");
    #[cfg(all(unix, not(target_os = "macos")))]
    if let Some(program) = desktop::dialog_program().filter(|_| launch != Launch::None) {
        desktop::picks_with(move |p, tx| drop(tx.send(desktop::system_dialog(&p, program))));
    }
    match launch {
        Launch::None => {}
        Launch::Browser => open_browser(&url),
        Launch::Window => {
            #[cfg(any(windows, target_os = "macos"))]
            {
                let accept = Arc::clone(&ctx);
                thread::spawn(move || accept_loop(listener, accept));
                let title = if desktop::is_nothing(&path) { "rplan".into() } else { format!("{} · rplan", Path::new(&path).file_stem().map(|s| s.to_string_lossy().to_string()).unwrap_or_default()) };
                desktop::join(port, &ctx.token, crate::window::show);
                desktop::opened(&path);
                let (opened, closing) = (Arc::clone(&ctx), Arc::clone(&ctx));
                let on_open = move |f: String| {
                    if desktop::shown_elsewhere(&f) || load(&f).is_err() {
                        return false;
                    }
                    opened.switch(f);
                    true
                };
                let err = crate::window::run(&url, &title, move || quit(&closing), on_open).err().unwrap_or_default();
                // No usable web view (e.g. WebView2 missing): use a browser window instead, and say why there.
                let _ = writeln!(std::io::stderr(), "rplan: the app window could not start ({err}); using a browser window");
                let _ = desktop::NOTE.set(if cfg!(windows) { "webview2" } else { "webview" });
                open_window(&url, Arc::clone(&ctx));
                loop {
                    thread::park();
                }
            }
            #[cfg(not(any(windows, target_os = "macos")))]
            {
                // Nobody can bring a browser's window to the front from outside: another one opens, on this same rplan.
                let (again, at) = (Arc::clone(&ctx), url.clone());
                desktop::join(port, &ctx.token, move || drop(open_window(&at, Arc::clone(&again))));
                desktop::opened(&path);
                open_window(&url, Arc::clone(&ctx));
            }
        }
    }
    if launch != Launch::Window {
        desktop::opened(&path);
    }
    accept_loop(listener, ctx);
    Ok(())
}

fn accept_loop(listener: TcpListener, ctx: Arc<Ctx>) {
    for st in listener.incoming().flatten() {
        let ctx = Arc::clone(&ctx);
        thread::spawn(move || {
            let _ = st.set_read_timeout(Some(Duration::from_secs(15)));
            let _ = st.set_write_timeout(Some(Duration::from_secs(15)));
            let resp = match read_req(&st) {
                // The computer's own requests first: they don't wait for the project.
                Ok(req) => check(&req, &ctx).or_else(|| desktop::route(&req, &ctx)).unwrap_or_else(|| route(&req, &ctx)),
                Err(r) => r,
            };
            write_resp(&st, resp);
        });
    }
}
