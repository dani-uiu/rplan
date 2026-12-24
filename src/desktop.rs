//! What only a program on a computer has: where it keeps its things, the recent projects, the
//! system's own file dialogs, and one window per project file.
//!
//! These requests are answered before the project's lock is taken (see `host`), because a file
//! dialog can stay open for minutes.

use crate::server::{js, load, project_json, reply, safe_file_name, sibling, Ctx, Req, Resp};
use crate::{clock, install, store};
use std::collections::BTreeMap;
use std::io::{Read, Write};
use std::net::TcpStream;
use std::path::{Path, PathBuf};
use std::sync::{mpsc, Mutex, OnceLock};
use std::time::Duration;

/// How many projects the start screen remembers.
const KEEP: usize = 12;

// ---------- where things are kept ----------

fn env_dir(k: &str) -> Option<PathBuf> {
    std::env::var_os(k).filter(|v| !v.is_empty()).map(PathBuf::from)
}

/// Settings, recent projects and the web view's own files. `RPLAN_HOME` moves all of it (tests use it).
pub fn home() -> PathBuf {
    if let Some(h) = env_dir("RPLAN_HOME") {
        return h;
    }
    let user = |rest: &str| env_dir("HOME").map(|h| h.join(rest));
    let base = if cfg!(windows) {
        env_dir("LOCALAPPDATA")
    } else if cfg!(target_os = "macos") {
        user("Library/Application Support")
    } else {
        env_dir("XDG_DATA_HOME").or_else(|| user(".local/share"))
    };
    base.unwrap_or_else(std::env::temp_dir).join("rplan")
}

/// Where new projects go unless someone chooses another folder.
pub fn projects_folder() -> PathBuf {
    match setting("folder").map(PathBuf::from).filter(|f| f.is_absolute()) {
        Some(f) => f,
        None if env_dir("RPLAN_HOME").is_some() => home().join("projects"),
        None => documents().join("rplan"),
    }
}

/// Documents may live elsewhere (OneDrive, another drive), so Windows is asked.
#[cfg(windows)]
fn documents() -> PathBuf {
    use windows::Win32::UI::Shell::{FOLDERID_Documents, SHGetKnownFolderPath, KF_FLAG_DEFAULT};
    let found = unsafe { SHGetKnownFolderPath(&FOLDERID_Documents, KF_FLAG_DEFAULT, None).ok().map(|p| taken(p)) };
    found.map(PathBuf::from).or_else(|| env_dir("USERPROFILE")).unwrap_or_else(|| ".".into())
}
#[cfg(not(windows))]
fn documents() -> PathBuf {
    let h = env_dir("HOME").unwrap_or_else(|| ".".into());
    let ask = || std::process::Command::new("xdg-user-dir").arg("DOCUMENTS").output().ok().map(|o| PathBuf::from(String::from_utf8_lossy(&o.stdout).trim()));
    let said = if cfg!(target_os = "macos") { None } else { ask() };
    said.filter(|d| d.is_absolute() && *d != h).unwrap_or_else(|| h.join("Documents"))
}

/// Text that Windows allocated for us.
#[cfg(windows)]
unsafe fn taken(p: windows::core::PWSTR) -> String {
    let s = String::from_utf16_lossy(p.as_wide());
    windows::Win32::System::Com::CoTaskMemFree(Some(p.0.cast()));
    s
}

// ---------- settings ----------

/// What is remembered between runs. The page can only set these.
const SETTINGS: [&str; 9] = ["lang", "theme", "days", "hours", "country", "folder", "offer", "started", "style"];

fn settings_in(dir: &Path) -> BTreeMap<String, String> {
    let t = store::read(dir.join("settings")).unwrap_or_default();
    t.lines().filter_map(|l| l.split_once('=').map(|(k, v)| (k.to_string(), v.to_string()))).collect()
}

pub fn setting(k: &str) -> Option<String> {
    settings_in(&home()).remove(k).filter(|v| !v.is_empty())
}

/// `lang=es` lines; an empty value forgets it.
fn set_settings(dir: &Path, lines: &str) -> Result<(), String> {
    static TURN: Mutex<()> = Mutex::new(());
    let _turn = TURN.lock().unwrap_or_else(|e| e.into_inner());
    let mut s = settings_in(dir);
    for (k, v) in lines.lines().filter_map(|l| l.split_once('=')) {
        if !SETTINGS.contains(&k) {
            return Err(format!("there's no setting called “{k}”"));
        }
        s.insert(k.into(), v.trim().into());
    }
    let text: String = s.iter().filter(|(_, v)| !v.is_empty()).map(|(k, v)| format!("{k}={v}\n")).collect();
    store::write(dir.join("settings"), &text)
}

// ---------- recent projects ----------

#[derive(Clone, Debug, PartialEq)]
pub struct Recent {
    pub at: u64,
    pub path: String,
    /// The project's name when it was open: what is left to show if the file is gone.
    pub name: String,
}

fn recents_in(dir: &Path) -> Vec<Recent> {
    let t = store::read(dir.join("recent")).unwrap_or_default();
    let line = |l: &str| {
        let mut f = l.splitn(3, '\t');
        Some(Recent { at: f.next()?.parse().ok()?, path: f.next().filter(|p| !p.is_empty())?.into(), name: f.next().unwrap_or("").into() })
    };
    t.lines().filter_map(line).collect()
}

pub fn recents() -> Vec<Recent> {
    recents_in(&home())
}

fn write_recents(dir: &Path, l: &[Recent]) -> Result<(), String> {
    store::write(dir.join("recent"), &l.iter().take(KEEP).map(|r| format!("{}\t{}\t{}\n", r.at, r.path, r.name)).collect::<String>())
}

fn forget(dir: &Path, path: &str) -> Result<(), String> {
    let mut l = recents_in(dir);
    l.retain(|r| r.path != path);
    write_recents(dir, &l)
}

fn remember(dir: &Path, path: &str, name: &str, at: u64) -> Result<(), String> {
    let mut l = recents_in(dir);
    l.retain(|r| r.path != path);
    l.insert(0, Recent { at, path: path.into(), name: name.replace(['\t', '\n', '\r'], " ") });
    write_recents(dir, &l)
}

/// The full address of a file, without the `\\?\` that Windows puts before it.
fn full(path: &str) -> String {
    let c = store::canonical(path).to_string_lossy().to_string();
    match c.strip_prefix(r"\\?\") {
        Some(r) => r.strip_prefix("UNC").filter(|x| x.starts_with('\\')).map(|x| format!(r"\{x}")).unwrap_or_else(|| r.to_string()),
        None => c,
    }
}

/// The project named here is now the open one.
pub fn opened(path: &str) {
    if store::is_file(path) {
        let title = store::head(path, 40).iter().find_map(|l| l.trim().strip_prefix("project ").map(|n| n.trim().to_string())).unwrap_or_default();
        let _ = remember(&home(), &full(path), &title, clock::now_us() / 1000);
    }
    crate::host::remember_last(path);
    announce(path);
}

// ---------- no project yet ----------

/// What `Ctx::path` says while no project is open: a name no project can have, in the folder where new ones go.
pub fn nothing_open() -> String {
    projects_folder().join(".plan").to_string_lossy().to_string()
}

pub fn is_nothing(path: &str) -> bool {
    Path::new(path).file_name().is_some_and(|f| f == ".plan")
}

// ---------- started how? ----------

/// No arguments: were we double-clicked (open the app), or typed in a terminal (help)?
/// Output that goes to a file, another program or nowhere always means a script.
#[cfg(windows)]
pub fn double_clicked() -> bool {
    use std::io::IsTerminal;
    use windows::Win32::Storage::FileSystem::{GetFileType, FILE_TYPE_UNKNOWN};
    use windows::Win32::System::Console::{GetStdHandle, STD_OUTPUT_HANDLE};
    let nowhere = unsafe { GetStdHandle(STD_OUTPUT_HANDLE).map_or(true, |h| h.is_invalid() || GetFileType(h) == FILE_TYPE_UNKNOWN) };
    own_console() && (nowhere || std::io::stdout().is_terminal())
}
#[cfg(not(windows))]
pub fn double_clicked() -> bool {
    use std::io::IsTerminal;
    use std::os::unix::fs::FileTypeExt;
    let screen = cfg!(target_os = "macos") || env_dir("DISPLAY").or_else(|| env_dir("WAYLAND_DISPLAY")).is_some();
    let script = std::fs::metadata("/dev/fd/1").is_ok_and(|m| m.is_file() || m.file_type().is_fifo());
    screen && !script && !std::io::stdin().is_terminal() && !std::io::stdout().is_terminal() && !std::io::stderr().is_terminal()
}

/// True if no terminal is waiting for us: there is no console, or nobody else uses it.
#[cfg(windows)]
pub fn own_console() -> bool {
    let mut ids = [0u32; 4];
    unsafe { windows::Win32::System::Console::GetConsoleProcessList(&mut ids) <= 1 }
}

/// Windows before 11 24H2 opens a console for us even from the Explorer (later ones read the manifest): drop it.
pub fn hide_own_console() {
    #[cfg(windows)]
    if own_console() {
        let _ = unsafe { windows::Win32::System::Console::FreeConsole() };
    }
}

/// Something to say when there may be no terminal to say it in. True if it was shown.
pub fn say(text: &str, wrong: bool) -> bool {
    #[cfg(windows)]
    if double_clicked() && env_dir("RPLAN_HOME").is_none() {
        use windows::core::{w, HSTRING};
        use windows::Win32::UI::WindowsAndMessaging::{MessageBoxW, MB_ICONERROR, MB_ICONINFORMATION};
        unsafe { MessageBoxW(None, &HSTRING::from(text), w!("rplan"), if wrong { MB_ICONERROR } else { MB_ICONINFORMATION }) };
        return true;
    }
    let _ = (text, wrong);
    false
}

// ---------- one window per project ----------

struct Me {
    file: PathBuf,
    port: u16,
    token: String,
}
static ME: OnceLock<Me> = OnceLock::new();
/// What brings this program's window to the front.
static SHOW: OnceLock<Box<dyn Fn() + Send + Sync>> = OnceLock::new();

/// From now on other rplans can find this one, by the project it has open.
pub fn join(port: u16, token: &str, show: impl Fn() + Send + Sync + 'static) {
    let _ = SHOW.set(Box::new(show));
    let _ = ME.set(Me { file: home().join("open").join(std::process::id().to_string()), port, token: token.into() });
}

fn announce(path: &str) {
    if let Some(m) = ME.get() {
        // The secret of this window is for this person only (on Windows, their folder already is).
        #[cfg(unix)]
        if let Some(dir) = m.file.parent() {
            use std::os::unix::fs::{DirBuilderExt, PermissionsExt};
            let _ = std::fs::DirBuilder::new().recursive(true).mode(0o700).create(dir);
            let _ = std::fs::set_permissions(dir, std::fs::Permissions::from_mode(0o700));
        }
        let _ = store::write(&m.file, &format!("{}\n{}\n{path}\n", m.port, m.token));
    }
}

pub fn leave() {
    if let Some(m) = ME.get() {
        let _ = std::fs::remove_file(&m.file);
    }
}

pub fn others() -> usize {
    std::fs::read_dir(home().join("open")).map_or(0, |d| d.count())
}

fn same(a: &str, b: &str) -> bool {
    if is_nothing(a) || is_nothing(b) {
        return is_nothing(a) && is_nothing(b);
    }
    store::canonical(a) == store::canonical(b)
}

/// If another window has this project open, brings it to the front.
pub fn shown_elsewhere(path: &str) -> bool {
    let me = std::process::id().to_string();
    for e in std::fs::read_dir(home().join("open")).into_iter().flatten().flatten() {
        let pid = e.file_name().to_string_lossy().to_string();
        let t = std::fs::read_to_string(e.path()).unwrap_or_default();
        let l: Vec<&str> = t.lines().collect();
        let [port, token, open] = l[..] else { continue };
        if pid == me || !same(open, path) {
            continue;
        }
        let Ok(port) = port.parse::<u16>() else { continue };
        // The front is ours to give: we were just started, or clicked.
        #[cfg(windows)]
        if let Ok(id) = pid.parse() {
            let _ = unsafe { windows::Win32::UI::WindowsAndMessaging::AllowSetForegroundWindow(id) };
        }
        match knock(port, token) {
            Some(true) => return true,
            Some(false) => {}
            // It ended without saying goodbye.
            None => drop(std::fs::remove_file(e.path())),
        }
    }
    false
}

/// Asks the rplan at this port to come to the front. `None`: nobody there.
fn knock(port: u16, token: &str) -> Option<bool> {
    let mut s = TcpStream::connect_timeout(&([127, 0, 0, 1], port).into(), Duration::from_millis(500)).ok()?;
    let _ = s.set_read_timeout(Some(Duration::from_secs(2)));
    write!(s, "POST /api/desktop/show HTTP/1.1\r\nHost: 127.0.0.1:{port}\r\nX-Rplan-Token: {token}\r\nContent-Length: 0\r\n\r\n").ok()?;
    let mut answer = String::new();
    let _ = s.read_to_string(&mut answer);
    // Someone else at that port now (or an rplan with another secret) isn't who we look for.
    if answer.starts_with("HTTP/1.1 200") {
        Some(answer.contains(r#""ok":true"#))
    } else {
        None
    }
}

// ---------- file dialogs ----------

#[derive(Clone, Copy, PartialEq, Debug)]
pub enum Kind {
    Open,
    Save,
    Folder,
}

/// What to ask with the system's own dialog.
#[derive(Clone, Debug)]
pub struct Pick {
    pub kind: Kind,
    pub title: String,
    pub folder: PathBuf,
    pub name: String,
    /// What the kind of file is called, in the person's language.
    pub files: String,
}

type Picker = Box<dyn Fn(Pick, mpsc::Sender<Option<PathBuf>>) + Send + Sync>;
/// How the window asks, set once it's there. Without it there are no dialogs of the system.
static PICKER: OnceLock<Picker> = OnceLock::new();

pub fn picks_with(f: impl Fn(Pick, mpsc::Sender<Option<PathBuf>>) + Send + Sync + 'static) {
    let _ = PICKER.set(Box::new(f));
}

fn pick(req: &Req) -> Result<String, String> {
    let get = |k: &str| req.param(k).unwrap_or_default();
    let kind = match get("kind").as_str() {
        "open" => Kind::Open,
        "save" => Kind::Save,
        "folder" => Kind::Folder,
        _ => return Err("a file dialog is for “open”, “save” or “folder”".into()),
    };
    // The dialog starts in the nearest folder that exists.
    let wanted = Some(PathBuf::from(get("folder"))).filter(|f| f.is_absolute()).unwrap_or_else(projects_folder);
    let folder = wanted.ancestors().find(|f| f.is_dir()).unwrap_or(&wanted).to_path_buf();
    let ask = Pick { kind, title: get("title"), folder, name: safe_file_name(&get("name")), files: get("files") };
    let picker = PICKER.get().ok_or("there's no file dialog here")?;
    let (tx, rx) = mpsc::channel();
    picker(ask, tx);
    let mut to = rx.recv().map_err(|_| "the file dialog could not be opened")?;
    if let (Kind::Save, Some(p)) = (kind, &mut to) {
        if !p.to_string_lossy().to_ascii_lowercase().ends_with(".plan") {
            p.as_mut_os_string().push(".plan");
            // The dialog asked about another name, so this one hasn't been approved for replacing.
            if p.exists() {
                return Err(format!("{} already exists — choose another name", p.file_name().unwrap_or_default().to_string_lossy()));
            }
        }
    }
    Ok(format!(r#"{{"ok":true,"path":{}}}"#, to.map_or("null".into(), |p| js(&p.to_string_lossy()))))
}

/// Windows' own dialog, in the thread that answers the request. `owner` is our window.
#[cfg(windows)]
pub fn system_dialog(p: &Pick, owner: isize) -> Option<PathBuf> {
    use windows::core::{w, HSTRING, PCWSTR};
    use windows::Win32::Foundation::HWND;
    use windows::Win32::System::Com::*;
    use windows::Win32::UI::Shell::{Common::COMDLG_FILTERSPEC, *};
    let run = || unsafe {
        let _ = CoInitializeEx(None, COINIT_APARTMENTTHREADED);
        let d: IFileDialog = CoCreateInstance(if p.kind == Kind::Save { &FileSaveDialog } else { &FileOpenDialog }, None, CLSCTX_INPROC_SERVER)?;
        d.SetOptions(d.GetOptions()? | FOS_FORCEFILESYSTEM | if p.kind == Kind::Folder { FOS_PICKFOLDERS } else { FOS_OVERWRITEPROMPT })?;
        if !p.title.is_empty() {
            d.SetTitle(&HSTRING::from(p.title.as_str()))?;
        }
        if let Ok(f) = SHCreateItemFromParsingName::<_, _, IShellItem>(&HSTRING::from(p.folder.as_path()), None) {
            d.SetFolder(&f)?;
        }
        if p.kind != Kind::Folder {
            let what = HSTRING::from(if p.files.is_empty() { "rplan" } else { &p.files });
            d.SetFileTypes(&[COMDLG_FILTERSPEC { pszName: PCWSTR(what.as_ptr()), pszSpec: w!("*.plan") }])?;
            d.SetDefaultExtension(w!("plan"))?;
        }
        if p.kind == Kind::Save {
            d.SetFileName(&HSTRING::from(format!("{}.plan", p.name)))?;
        }
        d.Show(Some(HWND(owner as *mut _)))?;
        d.GetResult()?.GetDisplayName(SIGDN_FILESYSPATH).map(|s| taken(s))
    };
    // Cancelling is an "error" too.
    let r: windows::core::Result<String> = run();
    r.ok().map(PathBuf::from)
}

/// macOS wants its panels in the main thread, so the window's event loop calls this.
#[cfg(target_os = "macos")]
pub fn system_dialog(p: &Pick) -> Option<PathBuf> {
    use objc2_app_kit::{NSModalResponseOK, NSOpenPanel, NSSavePanel};
    use objc2_foundation::{MainThreadMarker, NSArray, NSString, NSURL};
    let mtm = MainThreadMarker::new()?;
    let folder = NSURL::fileURLWithPath(&NSString::from_str(&p.folder.to_string_lossy()));
    let ours = NSArray::from_retained_slice(&[NSString::from_str("plan")]);
    let ready = |d: &NSSavePanel| {
        d.setDirectoryURL(Some(&folder));
        d.setMessage(Some(&NSString::from_str(&p.title)));
        // The newer call needs one more framework, only to say "plan".
        #[allow(deprecated)]
        if p.kind != Kind::Folder {
            d.setAllowedFileTypes(Some(&ours));
        }
    };
    let url = if p.kind == Kind::Save {
        let d = NSSavePanel::savePanel(mtm);
        ready(&d);
        d.setNameFieldStringValue(&NSString::from_str(&format!("{}.plan", p.name)));
        (d.runModal() == NSModalResponseOK).then(|| d.URL()).flatten()
    } else {
        let d = NSOpenPanel::openPanel(mtm);
        ready(&d);
        d.setCanChooseDirectories(p.kind == Kind::Folder);
        d.setCanChooseFiles(p.kind != Kind::Folder);
        d.setCanCreateDirectories(true);
        (d.runModal() == NSModalResponseOK).then(|| d.URL()).flatten()
    };
    url?.path().map(|s| PathBuf::from(s.to_string()))
}

/// Linux: GNOME's or KDE's little dialog program, if there is one.
#[cfg(all(unix, not(target_os = "macos")))]
pub fn dialog_program() -> Option<&'static str> {
    let kde = std::env::var("XDG_CURRENT_DESKTOP").is_ok_and(|d| d.contains("KDE"));
    let has = |n: &&str| std::env::var_os("PATH").is_some_and(|p| std::env::split_paths(&p).any(|d| d.join(n).is_file()));
    if kde { ["kdialog", "zenity"] } else { ["zenity", "kdialog"] }.into_iter().find(has)
}
#[cfg(all(unix, not(target_os = "macos")))]
pub fn system_dialog(p: &Pick, program: &str) -> Option<PathBuf> {
    let o = std::process::Command::new(program).args(dialog_args(p, program)).output().ok()?;
    let path = String::from_utf8_lossy(&o.stdout).trim_end_matches('\n').to_string();
    (o.status.success() && !path.is_empty()).then(|| path.into())
}

#[cfg(any(test, all(unix, not(target_os = "macos"))))]
fn dialog_args(p: &Pick, program: &str) -> Vec<String> {
    let at = p.folder.join(if p.kind == Kind::Save { format!("{}.plan", p.name) } else { String::new() }).to_string_lossy().to_string();
    let mut v: Vec<String> = vec![];
    if program == "kdialog" {
        v.extend(["--title".into(), p.title.clone()]);
        v.push(match p.kind { Kind::Open => "--getopenfilename", Kind::Save => "--getsavefilename", Kind::Folder => "--getexistingdirectory" }.into());
        v.push(at);
        if p.kind != Kind::Folder {
            v.push("*.plan".into());
        }
    } else {
        v.extend(["--file-selection".into(), format!("--title={}", p.title), format!("--filename={at}")]);
        match p.kind {
            Kind::Open => v.push("--file-filter=*.plan".into()),
            Kind::Save => v.extend(["--save".into(), "--confirm-overwrite".into()]),
            Kind::Folder => v.push("--directory".into()),
        }
    }
    v
}

// ---------- files dropped on the window ----------

static DROPPED: Mutex<Vec<PathBuf>> = Mutex::new(vec![]);

/// The page may read the files that were just dropped on the window, and no others.
pub fn dropped(files: Vec<PathBuf>) -> String {
    let list = format!("[{}]", files.iter().map(|f| js(&f.to_string_lossy())).collect::<Vec<_>>().join(","));
    *DROPPED.lock().unwrap_or_else(|e| e.into_inner()) = files;
    list
}

fn read_dropped(req: &Req) -> Resp {
    let n: usize = req.param("n").and_then(|n| n.parse().ok()).unwrap_or(usize::MAX);
    let f = DROPPED.lock().unwrap_or_else(|e| e.into_inner()).get(n).cloned();
    let Some(f) = f else { return Resp::err(404, "not found") };
    if std::fs::metadata(&f).is_ok_and(|m| m.len() > 64 << 20) {
        return Resp::err(400, "this file is too large");
    }
    match std::fs::read(&f) {
        Ok(b) => Resp::new(200, "application/octet-stream", b),
        Err(e) => Resp::err(400, &format!("can't read {}: {e}", f.display())),
    }
}

// ---------- requests ----------

/// Why the app is in a browser instead of its window, if that wasn't the idea.
pub static NOTE: OnceLock<&'static str> = OnceLock::new();

fn about() -> String {
    let s: Vec<String> = settings_in(&home()).iter().map(|(k, v)| format!("{}:{}", js(k), js(v))).collect();
    format!(
        r#"{{"ok":true,"dialogs":{},"window":{},"folder":{},"settings":{{{}}},"offer":{},"note":{}}}"#,
        PICKER.get().is_some(),
        ME.get().is_some(),
        js(&projects_folder().to_string_lossy()),
        s.join(","),
        ME.get().is_some() && install::can_offer(),
        js(NOTE.get().unwrap_or(&""))
    )
}

fn plan_file(req: &Req) -> Result<String, String> {
    let p = req.text()?.trim().trim_matches('"');
    if !Path::new(p).is_absolute() || !p.to_ascii_lowercase().ends_with(".plan") || is_nothing(p) {
        return Err(format!("“{p}” isn't the full path of a .plan file"));
    }
    Ok(p.to_string())
}

fn in_front(p: &str) -> String {
    format!("“{}” is open in another window, now in front", Path::new(p).file_stem().unwrap_or_default().to_string_lossy())
}

fn open(req: &Req, ctx: &Ctx) -> Result<String, String> {
    let p = plan_file(req)?;
    if shown_elsewhere(&p) {
        return Err(in_front(&p));
    }
    let _guard = ctx.lock.lock().unwrap_or_else(|e| e.into_inner());
    if !store::is_file(&p) {
        return Err(format!("“{p}” doesn't exist any more"));
    }
    let j = project_json(&load(&p)?, &p)?;
    ctx.switch(p);
    Ok(j)
}

/// Another file for the open project, which is the one edited from then on.
fn save_as(req: &Req, ctx: &Ctx) -> Result<String, String> {
    let to = plan_file(req)?;
    let _guard = ctx.lock.lock().unwrap_or_else(|e| e.into_inner());
    let from = ctx.path();
    if is_nothing(&from) {
        return Err("no project is open".into());
    }
    if !same(&from, &to) {
        if store::is_file(&to) {
            if req.param("over").is_none() {
                return Err(format!("{} already exists — choose another name", Path::new(&to).file_name().unwrap_or_default().to_string_lossy()));
            }
            if shown_elsewhere(&to) {
                return Err(in_front(&to));
            }
        }
        store::write(&to, &store::read(&from)?)?;
    }
    let j = project_json(&load(&to)?, &to)?;
    ctx.switch(to);
    Ok(j)
}

/// The recent projects are read side by side, and one on a drive that doesn't answer isn't waited for.
fn recent(now: &str) -> String {
    let jobs: Vec<_> = recents()
        .into_iter()
        .map(|r| {
            let (tx, rx) = mpsc::channel();
            let (p, n, at) = (r.path.clone(), r.name.clone(), r.at);
            std::thread::spawn(move || tx.send(crate::start::card(&p, &n, at)));
            (r, rx)
        })
        .collect();
    let until = std::time::Instant::now() + Duration::from_secs(2);
    let cards: Vec<String> = jobs.into_iter().map(|(r, rx)| rx.recv_timeout(until.saturating_duration_since(std::time::Instant::now())).unwrap_or_else(|_| crate::start::card_frame(&r.path, &r.name, r.at, r#""slow":true"#))).collect();
    // The open project as the list writes it: the same file can have several addresses.
    let open = if is_nothing(now) { "null".to_string() } else { js(&full(now)) };
    format!(r#"{{"ok":true,"open":{open},"recent":[{}]}}"#, cards.join(","))
}

/// Answers what belongs to the computer. The request has passed the server's checks.
pub fn route(req: &Req, ctx: &Ctx) -> Option<Resp> {
    let done = |r: Result<(), String>| reply(r.map(|_| r#"{"ok":true}"#.to_string()));
    let get = req.method == "GET";
    Some(match req.path.as_str() {
        "/api/project" if get && is_nothing(&ctx.path()) => Resp::json(200, r#"{"ok":true,"none":true}"#.into()),
        "/api/start/recent" if get => Resp::json(200, recent(&ctx.path())),
        "/api/start/plans" if get => return crate::start::route(req, ctx),
        // The list of the folder: a project that another window has open is shown there.
        "/api/open" if !get => {
            let p = req.text().and_then(|n| sibling(&ctx.path(), n.trim())).ok().filter(|p| shown_elsewhere(p))?;
            Resp::err(400, &in_front(&p))
        }
        "/api/desktop" if get => Resp::json(200, about()),
        "/api/desktop/dropped" if get => read_dropped(req),
        _ if get => return None,
        "/api/desktop/settings" => done(req.text().and_then(|t| set_settings(&home(), t))),
        "/api/desktop/forget" => done(req.text().and_then(|p| forget(&home(), p))),
        "/api/desktop/pick" => reply(pick(req)),
        "/api/desktop/open" => reply(open(req, ctx)),
        "/api/desktop/save-as" => reply(save_as(req, ctx)),
        "/api/desktop/install" => reply(install::install().map(|p| format!(r#"{{"ok":true,"path":{}}}"#, js(&p.to_string_lossy())))),
        "/api/desktop/show" => {
            let show = SHOW.get();
            if let Some(f) = show {
                f();
            }
            Resp::json(200, format!(r#"{{"ok":{}}}"#, show.is_some()))
        }
        _ => return None,
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    fn dir() -> PathBuf {
        let d = std::env::temp_dir().join(format!("rplan-desk-{}", crate::server::new_token()));
        std::fs::create_dir_all(&d).unwrap();
        d
    }

    #[test]
    fn recent_projects_are_kept_in_order_and_can_be_forgotten() {
        let d = dir();
        assert_eq!(recents_in(&d), vec![]);
        for k in 0..15 {
            remember(&d, &format!("/p/{k}.plan"), &format!("Plan\t{k}"), k).unwrap();
        }
        remember(&d, "/p/9.plan", "Nine", 99).unwrap();
        let l = recents_in(&d);
        assert_eq!((l.len(), l[0].name.as_str(), l[1].name.as_str(), l[1].path.as_str()), (KEEP, "Nine", "Plan 14", "/p/14.plan"));
        assert_eq!(l.iter().filter(|r| r.path == "/p/9.plan").count(), 1);
        forget(&d, "/p/9.plan").unwrap();
        assert_eq!(recents_in(&d)[0].path, "/p/14.plan");
        // A damaged list loses only the damaged lines.
        std::fs::write(d.join("recent"), "what\n5\t/a.plan\tA\n7\t\tno path\n").unwrap();
        assert_eq!(recents_in(&d), vec![Recent { at: 5, path: "/a.plan".into(), name: "A".into() }]);
        let _ = std::fs::remove_dir_all(d);
    }

    #[test]
    fn settings_are_only_the_known_ones() {
        let d = dir();
        set_settings(&d, "lang=es\ncountry=CO\n").unwrap();
        set_settings(&d, "lang=en\ncountry=").unwrap();
        assert_eq!(settings_in(&d).into_iter().collect::<Vec<_>>(), vec![("lang".to_string(), "en".to_string())]);
        assert!(set_settings(&d, "path=x").is_err());
        let _ = std::fs::remove_dir_all(d);
    }

    #[test]
    fn opens_only_complete_addresses_of_plans() {
        let d = dir();
        let f = d.join("A.plan").to_string_lossy().to_string();
        std::fs::write(&f, crate::DEMO).unwrap();
        let ctx = Ctx::new(&d.join(".plan").to_string_lossy(), 7999, "t".into());
        let ask = |path: &str, body: &str| {
            let (path, query) = path.split_once('?').unwrap_or((path, ""));
            let r = route(&Req { method: "POST".into(), path: path.into(), query: query.into(), headers: vec![], body: body.into() }, &ctx).unwrap();
            (r.code, String::from_utf8(r.body).unwrap())
        };
        assert!(is_nothing(&ctx.path()));
        for bad in ["A.plan", "../A.plan", &d.join("x.txt").to_string_lossy(), &d.join("none.plan").to_string_lossy(), &d.join(".plan").to_string_lossy(), ""] {
            assert_eq!(ask("/api/desktop/open", bad).0, 400, "{bad}");
        }
        assert_eq!(ask("/api/desktop/save-as", &f).0, 400, "nothing to save");
        assert_eq!(ask("/api/desktop/open", &format!("\"{f}\"")).0, 200, "as copied from the Explorer");
        assert_eq!(ctx.path(), f);
        let b = d.join("sub").join("B.plan").to_string_lossy().to_string();
        assert_eq!(ask("/api/desktop/save-as", &b).0, 200);
        assert_eq!((ctx.path(), std::fs::read_to_string(&b).unwrap()), (b.clone(), crate::DEMO.to_string()));
        std::fs::write(&f, "project Mine\nstart 2026-01-05\n").unwrap();
        let (code, j) = ask("/api/desktop/save-as", &f);
        assert!(code == 400 && j.contains("already exists"), "{j}");
        assert_eq!(ask("/api/desktop/save-as?over=1", &f).0, 200, "the system's dialog asked already");
        let _ = std::fs::remove_dir_all(d);
    }

    #[test]
    fn linux_dialogs_get_the_right_words() {
        let mut p = Pick { kind: Kind::Save, title: "Save as".into(), folder: "/home/a".into(), name: "My plan".into(), files: String::new() };
        let z = dialog_args(&p, "zenity");
        assert!(z.contains(&"--save".to_string()) && z.iter().any(|a| a.starts_with("--filename=/home/a") && a.ends_with("My plan.plan")), "{z:?}");
        p.kind = Kind::Folder;
        assert!(dialog_args(&p, "kdialog").contains(&"--getexistingdirectory".to_string()));
        assert!(dialog_args(&p, "zenity").contains(&"--directory".to_string()));
    }

    #[test]
    fn nobody_at_the_port_is_not_a_window() {
        assert_eq!(knock(1, "x"), None);
    }
}
