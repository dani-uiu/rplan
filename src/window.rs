//! The app's own window: a native window hosting the system web view
//! (WebView2 on Windows, WKWebView on macOS). No browser is started.

use crate::desktop;
use crate::store;
#[cfg(windows)]
use std::path::Path;
use std::path::PathBuf;
#[cfg(target_os = "macos")]
use std::sync::mpsc;
use std::sync::OnceLock;
use std::time::{Duration, Instant};
use tao::dpi::{PhysicalPosition, PhysicalSize};
use tao::event::{Event, StartCause, WindowEvent};
use tao::event_loop::{ControlFlow, EventLoopBuilder, EventLoopProxy};
use tao::window::{Theme, Window, WindowBuilder};
use wry::{DragDropEvent, NewWindowResponse, WebContext, WebViewBuilder};

enum UserEvent {
    Title(String),
    /// Something the page says: `theme …`, `close`, `wait` (see start.js).
    Page(String),
    /// Someone opened this project again.
    Show,
    Dropped(Vec<PathBuf>),
    #[cfg(target_os = "macos")]
    Pick(desktop::Pick, mpsc::Sender<Option<PathBuf>>),
}

static PROXY: OnceLock<std::sync::Mutex<EventLoopProxy<UserEvent>>> = OnceLock::new();

fn tell(e: UserEvent) {
    if let Some(p) = PROXY.get() {
        let _ = p.lock().unwrap_or_else(|e| e.into_inner()).send_event(e);
    }
}

/// Brings the window to the front, from any thread.
pub fn show() {
    tell(UserEvent::Show);
}

/// How long to wait for the page to finish when the window is closed.
const GRACE: Duration = Duration::from_millis(2500);

// ---------- size and place ----------

/// Where the window was on one monitor, in its pixels.
#[derive(Clone, Copy, Debug, PartialEq)]
struct Place {
    x: i32,
    y: i32,
    w: u32,
    h: u32,
    max: bool,
}

/// A screen: its name (with its size, which decides whether a place still makes sense) and where it is.
#[derive(Clone, Debug, PartialEq)]
struct Screen {
    key: String,
    x: i32,
    y: i32,
    w: u32,
    h: u32,
}

fn screen(m: tao::monitor::MonitorHandle) -> Screen {
    let (p, s) = (m.position(), m.size());
    Screen { key: format!("{} {}x{}", m.name().unwrap_or_default(), s.width, s.height).replace('\t', " "), x: p.x, y: p.y, w: s.width, h: s.height }
}

/// The file has a line per monitor, the last one used first.
fn places() -> Vec<(String, Place)> {
    let t = store::read(desktop::home().join("window-places")).unwrap_or_default();
    let line = |l: &str| {
        let (key, r) = l.split_once('\t')?;
        let n: Vec<i32> = r.split(' ').map_while(|v| v.parse().ok()).collect();
        let [x, y, w, h, max] = n[..] else { return None };
        Some((key.to_string(), Place { x, y, w: w.try_into().ok()?, h: h.try_into().ok()?, max: max == 1 }))
    };
    t.lines().filter_map(line).collect()
}

fn keep_place(key: String, p: Place) {
    let mut l = places();
    l.retain(|x| x.0 != key);
    l.insert(0, (key, p));
    let text: String = l.iter().take(8).map(|(k, p)| format!("{k}\t{} {} {} {} {}\n", p.x, p.y, p.w, p.h, p.max as i32)).collect();
    let _ = store::write(desktop::home().join("window-places"), &text);
}

/// The place to open at: the last one whose monitor is still there, inside it. `nth` other
/// windows are open already, so this one goes a little lower and to the right.
fn place_for(saved: &[(String, Place)], screens: &[Screen], nth: i32) -> Option<Place> {
    let (p, s) = saved.iter().find_map(|(k, p)| screens.iter().find(|s| s.key == *k).map(|s| (*p, s)))?;
    let (w, h) = (p.w.clamp(320.min(s.w), s.w), p.h.clamp(240.min(s.h), s.h));
    let room = |at: i32, from: i32, size: u32, all: u32| at.clamp(from - 8, from + (all - size) as i32);
    let step = 28 * (nth % 8);
    Some(Place { x: room(p.x + step, s.x, w, s.w), y: room(p.y + step, s.y, h, s.h), w, h, ..p })
}

/// Maximized or minimized: not a size or a place to go back to.
fn filled_or_hidden(window: &Window) -> bool {
    #[cfg(windows)]
    {
        use tao::platform::windows::WindowExtWindows;
        use windows::Win32::UI::WindowsAndMessaging::{IsIconic, IsZoomed};
        // tao learns it after telling about the move.
        let h = windows::Win32::Foundation::HWND(window.hwnd() as *mut _);
        unsafe { IsIconic(h).as_bool() || IsZoomed(h).as_bool() }
    }
    #[cfg(not(windows))]
    {
        window.is_maximized() || window.is_minimized()
    }
}

// ---------- the title bar ----------

/// `theme dark #14191C #E7ECEF`: the title bar follows the app's colours (Windows 11; before, only light or dark).
fn colour(window: &Window, words: &[&str]) {
    let dark = words.first() == Some(&"dark");
    window.set_theme(Some(if dark { Theme::Dark } else { Theme::Light }));
    #[cfg(windows)]
    {
        use tao::platform::windows::WindowExtWindows;
        use windows::Win32::Foundation::HWND;
        use windows::Win32::Graphics::Dwm::{DwmSetWindowAttribute, DWMWA_CAPTION_COLOR, DWMWA_TEXT_COLOR};
        for (what, c) in [DWMWA_CAPTION_COLOR, DWMWA_TEXT_COLOR].into_iter().zip(&words[1..]) {
            if let Some([r, g, b]) = rgb(c) {
                let bgr = u32::from_le_bytes([r, g, b, 0]);
                let _ = unsafe { DwmSetWindowAttribute(HWND(window.hwnd() as *mut _), what, (&raw const bgr).cast(), 4) };
            }
        }
    }
}

#[cfg(any(windows, test))]
fn rgb(c: &str) -> Option<[u8; 3]> {
    let n = u32::from_str_radix(c.strip_prefix('#').filter(|c| c.len() == 6)?, 16).ok()?;
    let [_, r, g, b] = n.to_be_bytes();
    Some([r, g, b])
}

/// The app's own settings, for a page that starts with nothing remembered: the address has another
/// port when several windows are open, and the web view keeps things by address.
fn first_script() -> String {
    let known: Vec<String> = ["lang", "theme", "style"].iter().filter_map(|k| desktop::setting(k).map(|v| format!("[{},{}]", crate::server::js(k), crate::server::js(&v)))).collect();
    format!("try{{for(const[k,v]of[{}])localStorage.setItem('rplan.'+k,v)}}catch(e){{}}", known.join(","))
}

/// Microsoft's signed WebView2 loader, delay-loaded (see build.rs). Unpacking it and
/// loading it by full path first means the delay-load finds it already in memory.
#[cfg(windows)]
fn load_webview2(dir: &Path) -> Result<(), String> {
    #[cfg(target_arch = "aarch64")]
    const DLL: &[u8] = include_bytes!("../assets/webview2/arm64/WebView2Loader.dll");
    #[cfg(not(target_arch = "aarch64"))]
    const DLL: &[u8] = include_bytes!("../assets/webview2/x64/WebView2Loader.dll");
    #[link(name = "kernel32")]
    extern "system" {
        fn LoadLibraryW(name: *const u16) -> *mut std::ffi::c_void;
    }
    let f = dir.join("WebView2Loader.dll");
    if std::fs::read(&f).ok().as_deref() != Some(DLL) {
        // A copy may be in use by another open window; write beside it then.
        let tmp = dir.join(format!("WebView2Loader-{}.dll", std::process::id()));
        if std::fs::write(&f, DLL).is_err() {
            std::fs::write(&tmp, DLL).map_err(|e| e.to_string())?;
            return load_path(&tmp);
        }
    }
    return load_path(&f);
    fn load_path(f: &Path) -> Result<(), String> {
        use std::os::windows::ffi::OsStrExt;
        let w: Vec<u16> = f.as_os_str().encode_wide().chain([0]).collect();
        if unsafe { LoadLibraryW(w.as_ptr()) }.is_null() {
            return Err(format!("could not load {}", f.display()));
        }
        Ok(())
    }
}

#[cfg(windows)]
fn icon(size: u32) -> Option<tao::window::Icon> {
    use tao::platform::windows::IconExtWindows;
    // The one built into the program (build.rs).
    tao::window::Icon::from_resource(1, Some(PhysicalSize::new(size, size))).ok()
}

/// The macOS menu bar. Without an Edit menu, ⌘C / ⌘V / ⌘X / ⌘A don't work in the web view.
#[cfg(target_os = "macos")]
fn mac_menu() -> Option<muda::Menu> {
    use muda::{AboutMetadata, Menu, PredefinedMenuItem as P, Submenu};
    let about = AboutMetadata { name: Some("rplan".into()), version: Some(env!("CARGO_PKG_VERSION").into()), ..Default::default() };
    let app = Submenu::with_items(
        "rplan",
        true,
        &[&P::about(None, Some(about)), &P::separator(), &P::services(None), &P::separator(), &P::hide(None), &P::hide_others(None), &P::show_all(None), &P::separator(), &P::quit(None)],
    )
    .ok()?;
    let edit = Submenu::with_items("Edit", true, &[&P::undo(None), &P::redo(None), &P::separator(), &P::cut(None), &P::copy(None), &P::paste(None), &P::select_all(None)]).ok()?;
    let win = Submenu::with_items("Window", true, &[&P::minimize(None), &P::maximize(None), &P::fullscreen(None), &P::separator(), &P::close_window(None)]).ok()?;
    let menu = Menu::with_items(&[&app, &edit, &win]).ok()?;
    menu.init_for_nsapp();
    win.set_as_windows_menu_for_nsapp();
    Some(menu)
}

/// Opens `url` in a native window and runs until the window is closed.
/// Returns an error if the web view can't start; the window, if it was there already, goes away.
/// `on_open` gets project files opened from the Finder while the app runs (macOS);
/// it returns true if it switched to the file, and the page is then reloaded.
pub fn run(url: &str, title: &str, on_close: impl Fn() + 'static, on_open: impl Fn(String) -> bool + 'static) -> Result<(), String> {
    let dir = desktop::home().join("webview");
    let _ = std::fs::create_dir_all(&dir);
    #[cfg(windows)]
    {
        load_webview2(&dir)?;
        wry::webview_version().map_err(|e| format!("WebView2 is missing: {e}"))?;
    }
    let event_loop = EventLoopBuilder::<UserEvent>::with_user_event().build();
    let _ = PROXY.set(event_loop.create_proxy().into());
    let screens: Vec<Screen> = event_loop.available_monitors().map(screen).collect();
    let place = place_for(&places(), &screens, desktop::others().saturating_sub(1) as i32);
    let mut b = WindowBuilder::new().with_title(title).with_inner_size(tao::dpi::LogicalSize::new(1440.0, 900.0)).with_min_inner_size(tao::dpi::LogicalSize::new(720.0, 480.0)).with_visible(false);
    #[cfg(windows)]
    {
        use tao::platform::windows::WindowBuilderExtWindows;
        b = b.with_window_icon(icon(16)).with_taskbar_icon(icon(32));
    }
    if let Some(p) = place {
        b = b.with_position(PhysicalPosition::new(p.x, p.y)).with_inner_size(PhysicalSize::new(p.w, p.h));
    }
    let window = b.build(&event_loop).map_err(|e| e.to_string())?;
    if let Some(p) = place {
        // Again: moving to a monitor with another scale changes the size on the way.
        window.set_outer_position(PhysicalPosition::new(p.x, p.y));
        window.set_inner_size(PhysicalSize::new(p.w, p.h));
    }
    let dark = desktop::setting("theme").map_or(window.theme() == Theme::Dark, |t| if t == "system" { window.theme() == Theme::Dark } else { t == "dark" });
    // The panel's colours (tokens.css), until the page says which ones it uses.
    colour(&window, if dark { &["dark", "#14191C", "#E7ECEF"] } else { &["light", "#FFFFFF", "#12181D"] });
    // Seen at once, empty: on a busy computer the web view takes seconds, and one double-clicks again.
    let ground = if dark { (13, 17, 19, 255) } else { (241, 243, 244, 255) };
    window.set_background_color(Some(ground));
    if place.is_some_and(|p| p.max) {
        window.set_maximized(true);
    }
    window.set_visible(true);
    #[cfg(windows)]
    {
        use tao::platform::windows::WindowExtWindows;
        let owner = window.hwnd();
        desktop::picks_with(move |p, tx| drop(tx.send(desktop::system_dialog(&p, owner))));
    }
    #[cfg(target_os = "macos")]
    desktop::picks_with(|p, tx| tell(UserEvent::Pick(p, tx)));
    let mut ctx = WebContext::new(Some(dir));
    let origin = url.trim_end_matches('/').to_string();
    let own = origin.clone();
    let builder = WebViewBuilder::new_with_web_context(&mut ctx)
        .with_url(url)
        .with_background_color(ground)
        .with_initialization_script(first_script())
        // Zoom is the app's own (View ▸ Zoom), so the web view's is turned off.
        .with_hotkeys_zoom(false)
        .with_devtools(cfg!(debug_assertions))
        .with_document_title_changed_handler(|t| tell(UserEvent::Title(t)))
        .with_ipc_handler(|r| tell(UserEvent::Page(r.into_body())))
        // The web view would give the page the file without saying where it is.
        .with_drag_drop_handler(|e| {
            if let DragDropEvent::Drop { paths, .. } = e {
                tell(UserEvent::Dropped(paths));
            }
            true
        })
        // Links to other sites open in the normal browser, never inside the app.
        .with_navigation_handler(move |u| {
            if u.starts_with(&own) || u.starts_with("about:") || u.starts_with("data:") || u.starts_with("blob:") {
                return true;
            }
            crate::host::open_browser(&u);
            false
        })
        .with_new_window_req_handler(move |u, _| {
            if !u.starts_with(&origin) {
                crate::host::open_browser(&u);
            }
            NewWindowResponse::Deny
        });
    #[cfg(windows)]
    let builder = {
        use wry::WebViewBuilderExtWindows;
        builder.with_browser_accelerator_keys(true)
    };
    let webview = builder.build(&window).map_err(|e| e.to_string())?;
    #[cfg(windows)]
    let _ = webview.focus();
    let home = url.to_string();
    // The size to go back to: the last one that wasn't maximized.
    let mut normal = place;
    // Set once someone wants to close it: when to stop waiting for the page, if ever.
    let mut closing: Option<Option<Instant>> = None;
    #[cfg(target_os = "macos")]
    let mut _menu = None;
    event_loop.run(move |event, _, flow| {
        *flow = closing.flatten().map_or(ControlFlow::Wait, ControlFlow::WaitUntil);
        let end = || {
            if let (Some(p), Some(m)) = (normal, window.current_monitor()) {
                keep_place(screen(m).key, Place { max: window.is_maximized(), ..p });
            }
            window.set_visible(false);
            on_close();
        };
        match event {
            #[cfg(target_os = "macos")]
            Event::NewEvents(StartCause::Init) => _menu = mac_menu(),
            // The page didn't answer in time.
            Event::NewEvents(StartCause::ResumeTimeReached { .. }) if closing.flatten().is_some_and(|t| Instant::now() >= t) => end(),
            Event::UserEvent(UserEvent::Title(t)) => window.set_title(&t),
            Event::UserEvent(UserEvent::Show) => {
                window.set_minimized(false);
                window.set_visible(true);
                window.set_focus();
            }
            Event::UserEvent(UserEvent::Page(said)) => match said.split(' ').collect::<Vec<_>>()[..] {
                ["theme", ref words @ ..] if !words.is_empty() => colour(&window, words),
                ["close"] if closing.is_some() => end(),
                // It has a question for the person first, and says "stay" if they change their mind.
                ["wait"] if closing.is_some() => {
                    closing = Some(None);
                    *flow = ControlFlow::Wait;
                }
                ["stay"] => closing = None,
                _ => {}
            },
            Event::UserEvent(UserEvent::Dropped(files)) => {
                let _ = webview.evaluate_script(&format!("window.rplanDropped?.({})", desktop::dropped(files)));
            }
            #[cfg(target_os = "macos")]
            Event::UserEvent(UserEvent::Pick(p, tx)) => drop(tx.send(desktop::system_dialog(&p))),
            Event::Opened { urls } => {
                let mut files = urls.iter().filter_map(|u| u.to_file_path().ok()).map(|f| f.to_string_lossy().to_string());
                // One window, one project: the last file opened wins.
                if let Some(f) = files.rfind(|f| f.to_ascii_lowercase().ends_with(".plan")) {
                    if on_open(f) {
                        // The page may be on Home: this tells it to go to the file.
                        let _ = webview.load_url(&format!("{home}?open"));
                    }
                    window.set_visible(true);
                    window.set_focus();
                }
            }
            Event::WindowEvent { event: WindowEvent::Resized(_) | WindowEvent::Moved(_), .. } if !filled_or_hidden(&window) => {
                if let Ok(at) = window.outer_position() {
                    let s = window.inner_size();
                    normal = Some(Place { x: at.x, y: at.y, w: s.width, h: s.height, max: false });
                }
            }
            Event::WindowEvent { event: WindowEvent::CloseRequested, .. } => {
                // The page first writes what is half-typed and waits for changes on their way. Asking twice is final.
                if closing.is_some() || webview.evaluate_script("window.rplanClosing ? rplanClosing() : window.ipc.postMessage('close')").is_err() {
                    end();
                }
                let until = Instant::now() + GRACE;
                closing = Some(Some(until));
                *flow = ControlFlow::WaitUntil(until);
            }
            _ => {}
        }
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn the_window_comes_back_where_it_was_if_that_monitor_is_there() {
        let s = |key: &str, x, w, h| Screen { key: key.into(), x, y: 0, w, h };
        let (laptop, big) = (s("L 1920x1080", 0, 1920, 1080), s("B 2560x1440", 1920, 2560, 1440));
        let on_big = Place { x: 2000, y: 40, w: 1600, h: 1000, max: false };
        let on_laptop = Place { x: 10, y: 20, w: 1200, h: 800, max: true };
        let saved = vec![("B 2560x1440".to_string(), on_big), ("L 1920x1080".to_string(), on_laptop)];
        assert_eq!(place_for(&saved, &[laptop.clone(), big.clone()], 0), Some(on_big));
        assert_eq!(place_for(&saved, &[laptop.clone()], 0), Some(on_laptop), "unplugged: the place of the one left");
        assert_eq!(place_for(&saved, &[s("X 800x600", 0, 800, 600)], 0), None);
        let far = vec![("L 1920x1080".to_string(), Place { x: 5000, y: -900, w: 9000, h: 700, max: false })];
        assert_eq!(place_for(&far, &[laptop.clone()], 0), Some(Place { x: 0, y: -8, w: 1920, h: 700, max: false }), "never out of sight");
        let second = place_for(&saved, &[laptop, big], 1).unwrap();
        assert_eq!((second.x, second.y), (2028, 68), "not right on top of another window");
    }

    #[test]
    fn colours_of_the_title_bar() {
        assert_eq!(rgb("#14191C"), Some([0x14, 0x19, 0x1c]));
        assert!(rgb("#fff").is_none() && rgb("red").is_none());
    }
}
