//! `rplan install`: puts the program where this person's other programs are, without administrator
//! rights, and `rplan uninstall` takes away exactly that. Projects and settings are never touched.
//!
//! What has to exist is worked out first as a plain list (`windows`, `linux`) from the folders in
//! `Places`; only then is it applied, through `System`. Tests use other folders and a made-up registry.

use std::fs;
use std::path::{Path, PathBuf};

const VERSION: &str = env!("CARGO_PKG_VERSION");
const PROG_ID: &str = "rplan.project";

pub struct Places {
    /// Windows: `%LOCALAPPDATA%\Programs`. Linux: `~/.local/bin`.
    pub programs: PathBuf,
    /// Windows: the Start menu's programs. Linux: `~/.local/share`.
    pub menu: PathBuf,
    /// The key everything goes under: `Software`, in HKEY_CURRENT_USER.
    pub registry: String,
}

/// One thing that is there when rplan is installed.
#[derive(Clone, Debug, PartialEq)]
pub enum Item {
    /// The program itself.
    Program(PathBuf),
    File(PathBuf, Vec<u8>),
    /// A shortcut to the program.
    Shortcut(PathBuf),
    /// A registry key that is ours from top to bottom.
    Key(String),
    /// Key, name (empty = the key's default) and text.
    Value(String, &'static str, String),
    Number(String, &'static str, u32),
    /// Like `Value`, in a key shared with others: kept if someone else set it, and removed only if it's still ours.
    Shared(String, &'static str, String),
}
use Item::*;

/// What changes on the computer goes through here.
pub trait System {
    fn get(&self, key: &str, name: &str) -> Option<String>;
    fn set(&mut self, key: &str, name: &str, text: &str) -> Result<(), String>;
    fn set_number(&mut self, key: &str, name: &str, n: u32) -> Result<(), String>;
    fn remove_value(&mut self, key: &str, name: &str);
    fn remove_key(&mut self, key: &str);
    fn shortcut(&mut self, at: &Path, to: &Path) -> Result<(), String>;
    /// Files, icons or associations changed: the desktop should look again.
    fn refresh(&mut self) {}
}

pub fn windows(p: &Places, size_kb: u32) -> Vec<Item> {
    let exe = p.programs.join("rplan").join("rplan.exe");
    let (e, r) = (exe.display().to_string(), &p.registry);
    let (classes, uninstall) = (format!(r"{r}\Classes"), format!(r"{r}\Microsoft\Windows\CurrentVersion\Uninstall\rplan"));
    let (kind, app, paths) = (format!(r"{classes}\{PROG_ID}"), format!(r"{classes}\Applications\rplan.exe"), format!(r"{r}\Microsoft\Windows\CurrentVersion\App Paths\rplan.exe"));
    let open = format!("\"{e}\" app \"%1\"");
    vec![
        Program(exe.clone()),
        Shortcut(p.menu.join("rplan.lnk")),
        // The kind of file, what opens it, and rplan in "Open with".
        Key(kind.clone()),
        Value(kind.clone(), "", "rplan project".into()),
        Value(format!(r"{kind}\DefaultIcon"), "", format!("\"{e}\",0")),
        Value(format!(r"{kind}\shell\open\command"), "", open.clone()),
        Key(app.clone()),
        Value(app.clone(), "FriendlyAppName", "rplan".into()),
        Value(format!(r"{app}\SupportedTypes"), ".plan", String::new()),
        Value(format!(r"{app}\shell\open\command"), "", open),
        Shared(format!(r"{classes}\.plan\OpenWithProgids"), PROG_ID, String::new()),
        Shared(format!(r"{classes}\.plan"), "", PROG_ID.into()),
        // `rplan` in the Run box.
        Key(paths.clone()),
        Value(paths, "", e.clone()),
        // Settings ▸ Apps.
        Key(uninstall.clone()),
        Value(uninstall.clone(), "DisplayName", "rplan".into()),
        Value(uninstall.clone(), "DisplayVersion", VERSION.into()),
        Value(uninstall.clone(), "Publisher", "rplan".into()),
        Value(uninstall.clone(), "URLInfoAbout", env!("CARGO_PKG_REPOSITORY").into()),
        Value(uninstall.clone(), "DisplayIcon", format!("{e},0")),
        Value(uninstall.clone(), "InstallLocation", p.programs.join("rplan").display().to_string()),
        Value(uninstall.clone(), "UninstallString", format!("\"{e}\" uninstall")),
        Value(uninstall.clone(), "QuietUninstallString", format!("\"{e}\" uninstall --quiet")),
        Number(uninstall.clone(), "EstimatedSize", size_kb),
        Number(uninstall.clone(), "NoModify", 1),
        Number(uninstall, "NoRepair", 1),
    ]
}

pub fn linux(p: &Places) -> Vec<Item> {
    let exe = p.programs.join("rplan");
    // In Exec, quotes and these four need a backslash (which itself is doubled in the file).
    let quoted: String = exe.display().to_string().chars().flat_map(|c| if "\"`$\\".contains(c) { vec!['\\', '\\', c] } else if c == '%' { vec!['%', '%'] } else { vec![c] }).collect();
    let icons = p.menu.join("icons/hicolor");
    let mut v = vec![
        Program(exe),
        File(p.menu.join("applications/rplan.desktop"), desktop_entry(&format!("\"{quoted}\"")).into()),
        File(p.menu.join("mime/packages/rplan.xml"), include_bytes!("../assets/linux/rplan-mime.xml").to_vec()),
    ];
    for (dir, name) in [("apps", "rplan"), ("mimetypes", "application-x-rplan")] {
        v.push(File(icons.join(format!("scalable/{dir}/{name}.svg")), crate::server::ICON_SVG.to_vec()));
    }
    v
}

fn desktop_entry(exe: &str) -> String {
    include_str!("../assets/linux/rplan.desktop").replace("Exec=rplan", &format!("Exec={exe}"))
}

/// The program can be running from the place it goes to, or from the one it leaves. Windows
/// doesn't let anyone replace a running program, but it can be moved out of the way.
fn put_aside(exe: &Path) -> Result<(), String> {
    if !exe.exists() || fs::remove_file(exe).is_ok() {
        return Ok(());
    }
    let to = std::env::temp_dir().join(format!("rplan-old-{}.exe", crate::clock::now_us()));
    fs::rename(exe, &to).map_err(|e| format!("can't replace {}: {e} — close rplan and try again", exe.display()))
}

fn put(to: &Path, bytes: &[u8]) -> Result<(), String> {
    let why = |e: std::io::Error| format!("can't write {}: {e}", to.display());
    fs::create_dir_all(to.parent().unwrap_or(Path::new("."))).map_err(why)?;
    fs::write(to, bytes).map_err(why)
}

fn program(items: &[Item]) -> &Path {
    items.iter().find_map(|i| if let Program(p) = i { Some(p.as_path()) } else { None }).unwrap_or(Path::new(""))
}

pub fn apply(items: &[Item], me: &Path, sys: &mut dyn System) -> Result<(), String> {
    let exe = program(items);
    for i in items {
        match i {
            Program(to) if crate::store::canonical(to) == crate::store::canonical(me) => {}
            Program(to) => {
                let bytes = fs::read(me).map_err(|e| format!("can't read {}: {e}", me.display()))?;
                put_aside(to)?;
                put(to, &bytes)?;
                #[cfg(unix)]
                {
                    use std::os::unix::fs::PermissionsExt;
                    fs::set_permissions(to, fs::Permissions::from_mode(0o755)).map_err(|e| e.to_string())?;
                }
            }
            File(to, bytes) => put(to, bytes)?,
            Shortcut(at) => {
                fs::create_dir_all(at.parent().unwrap_or(Path::new("."))).map_err(|e| e.to_string())?;
                sys.shortcut(at, exe)?;
            }
            Key(_) => {}
            Value(k, n, v) => sys.set(k, n, v)?,
            Number(k, n, v) => sys.set_number(k, n, *v)?,
            Shared(k, n, v) => {
                if sys.get(k, n).is_none_or(|x| x.is_empty()) {
                    sys.set(k, n, v)?;
                }
            }
        }
    }
    sys.refresh();
    Ok(())
}

pub fn remove(items: &[Item], sys: &mut dyn System) -> Result<(), String> {
    for i in items.iter().rev() {
        match i {
            Program(p) => {
                put_aside(p)?;
                // Its folder, only if nothing else is in it (and never the shared ~/.local/bin).
                if let Some(d) = p.parent().filter(|d| d.ends_with("rplan")) {
                    let _ = fs::remove_dir(d);
                }
            }
            File(p, _) | Shortcut(p) => {
                if let Err(e) = fs::remove_file(p) {
                    if p.exists() {
                        return Err(format!("can't delete {}: {e}", p.display()));
                    }
                }
            }
            Key(k) => sys.remove_key(k),
            Value(..) | Number(..) => {}
            Shared(k, n, v) => {
                if sys.get(k, n).as_deref() == Some(v) {
                    sys.remove_value(k, n);
                }
            }
        }
    }
    sys.refresh();
    Ok(())
}

// ---------- this computer ----------

/// With RPLAN_HOME set (tests, trying things out) everything goes inside it, registry included.
fn trial() -> Option<PathBuf> {
    std::env::var_os("RPLAN_HOME").filter(|h| !h.is_empty()).map(|h| PathBuf::from(h).join("computer"))
}

fn places() -> Result<Places, String> {
    if let Some(t) = trial() {
        return Ok(Places { programs: t.join("programs"), menu: t.join("menu"), registry: "Software".into() });
    }
    let var = |k: &str| std::env::var_os(k).filter(|v| !v.is_empty()).map(PathBuf::from).ok_or(format!("{k} isn't set, so there's no telling where to install"));
    if cfg!(windows) {
        return Ok(Places { programs: var("LOCALAPPDATA")?.join("Programs"), menu: var("APPDATA")?.join(r"Microsoft\Windows\Start Menu\Programs"), registry: "Software".into() });
    }
    let home = var("HOME")?;
    Ok(Places { programs: home.join(".local/bin"), menu: var("XDG_DATA_HOME").unwrap_or(home.join(".local/share")), registry: String::new() })
}

fn items(me: &Path) -> Result<Vec<Item>, String> {
    let p = places()?;
    if cfg!(windows) {
        Ok(windows(&p, fs::metadata(me).map_or(0, |m| (m.len() / 1024) as u32)))
    } else if cfg!(target_os = "macos") {
        Err("on a Mac, drag rplan.app to Applications: that's all it takes (and to the Trash to remove it)".into())
    } else {
        Ok(linux(&p))
    }
}

fn system() -> Box<dyn System> {
    if let Some(t) = trial() {
        return Box::new(Pretend(t.join("registry.txt")));
    }
    #[cfg(windows)]
    return Box::new(real::Windows);
    #[cfg(not(windows))]
    Box::new(Desktop)
}

/// Where the program ended up.
pub fn install() -> Result<PathBuf, String> {
    let me = std::env::current_exe().map_err(|e| e.to_string())?;
    let it = items(&me)?;
    let to = program(&it).to_path_buf();
    if by_setup(&to) {
        return Err("rplan's setup program already installed it here — run the new setup to update it".into());
    }
    apply(&it, &me, &mut *system())?;
    Ok(to)
}

pub fn uninstall() -> Result<PathBuf, String> {
    let it = items(Path::new(""))?;
    let from = program(&it).to_path_buf();
    if by_setup(&from) {
        return Err("rplan was installed with its setup program — remove it from Settings ▸ Apps".into());
    }
    if !from.exists() {
        return Err(format!("rplan isn't installed ({} doesn't exist)", from.display()));
    }
    remove(&it, &mut *system())?;
    Ok(from)
}

/// The setup program (Inno Setup) keeps its own uninstaller beside the program.
fn by_setup(exe: &Path) -> bool {
    exe.with_file_name("unins000.exe").exists()
}

/// Whether offering to install makes sense: it isn't, and nothing else (a package) put it here.
pub fn can_offer() -> bool {
    let me = std::env::current_exe().unwrap_or_default();
    !me.starts_with("/usr") && !me.starts_with("/opt") && items(&me).is_ok_and(|i| !program(&i).exists())
}

/// A registry in a text file, for trying the installation out without touching the computer's.
struct Pretend(PathBuf);
impl Pretend {
    fn lines(&self) -> Vec<(String, String, String)> {
        let t = fs::read_to_string(&self.0).unwrap_or_default();
        t.lines().filter_map(|l| l.split_once('\t').and_then(|(k, r)| r.split_once('\t').map(|(n, v)| (k.into(), n.into(), v.into())))).collect()
    }
    fn save(&self, l: Vec<(String, String, String)>) {
        let _ = put(&self.0, l.iter().map(|(k, n, v)| format!("{k}\t{n}\t{v}\n")).collect::<String>().as_bytes());
    }
}
impl System for Pretend {
    fn get(&self, key: &str, name: &str) -> Option<String> {
        self.lines().into_iter().find(|l| l.0 == key && l.1 == name).map(|l| l.2)
    }
    fn set(&mut self, key: &str, name: &str, text: &str) -> Result<(), String> {
        self.remove_value(key, name);
        let mut l = self.lines();
        l.push((key.into(), name.into(), text.into()));
        self.save(l);
        Ok(())
    }
    fn set_number(&mut self, key: &str, name: &str, n: u32) -> Result<(), String> {
        self.set(key, name, &n.to_string())
    }
    fn remove_value(&mut self, key: &str, name: &str) {
        self.save(self.lines().into_iter().filter(|l| !(l.0 == key && l.1 == name)).collect());
    }
    fn remove_key(&mut self, key: &str) {
        let under = format!(r"{key}\");
        self.save(self.lines().into_iter().filter(|l| l.0 != key && !l.0.starts_with(&under)).collect());
    }
    fn shortcut(&mut self, at: &Path, to: &Path) -> Result<(), String> {
        put(at, to.display().to_string().as_bytes())
    }
}

/// Linux: only files, and then the desktop's caches.
#[cfg(not(windows))]
struct Desktop;
#[cfg(not(windows))]
impl System for Desktop {
    fn get(&self, _: &str, _: &str) -> Option<String> {
        None
    }
    fn set(&mut self, _: &str, _: &str, _: &str) -> Result<(), String> {
        Ok(())
    }
    fn set_number(&mut self, _: &str, _: &str, _: u32) -> Result<(), String> {
        Ok(())
    }
    fn remove_value(&mut self, _: &str, _: &str) {}
    fn remove_key(&mut self, _: &str) {}
    fn shortcut(&mut self, _: &Path, _: &Path) -> Result<(), String> {
        Ok(())
    }
    fn refresh(&mut self) {
        let Ok(p) = places() else { return };
        // Missing tools are fine: the desktop then notices by itself, a bit later.
        for (tool, dir) in [("update-mime-database", "mime"), ("update-desktop-database", "applications"), ("gtk-update-icon-cache", "icons/hicolor")] {
            let _ = std::process::Command::new(tool).arg(p.menu.join(dir)).stdout(std::process::Stdio::null()).stderr(std::process::Stdio::null()).status();
        }
    }
}

#[cfg(windows)]
mod real {
    use super::System;
    use std::path::Path;
    use windows::core::{w, Interface, HSTRING};
    use windows::Win32::System::Com::{CoCreateInstance, CoInitializeEx, IPersistFile, CLSCTX_INPROC_SERVER, COINIT_APARTMENTTHREADED};
    use windows::Win32::System::Registry::*;
    use windows::Win32::UI::Shell::{IShellLinkW, SHChangeNotify, ShellLink, SHCNE_ASSOCCHANGED, SHCNF_IDLIST};

    /// The registry of this person (HKEY_CURRENT_USER) and the shell.
    pub struct Windows;

    fn write(key: &str, name: &str, kind: REG_VALUE_TYPE, bytes: &[u8]) -> Result<(), String> {
        // It makes the key if it isn't there.
        let r = unsafe { RegSetKeyValueW(HKEY_CURRENT_USER, &HSTRING::from(key), &HSTRING::from(name), kind.0, Some(bytes.as_ptr().cast()), bytes.len() as u32) };
        r.ok().map_err(|e| format!("can't write to the registry ({key}): {e}"))
    }

    impl System for Windows {
        fn get(&self, key: &str, name: &str) -> Option<String> {
            let mut buf = [0u16; 1024];
            let mut len = std::mem::size_of_val(&buf) as u32;
            let r = unsafe { RegGetValueW(HKEY_CURRENT_USER, &HSTRING::from(key), &HSTRING::from(name), RRF_RT_REG_SZ, None, Some(buf.as_mut_ptr().cast()), Some(&mut len)) };
            r.is_ok().then(|| String::from_utf16_lossy(&buf[..(len as usize / 2).saturating_sub(1)]))
        }
        fn set(&mut self, key: &str, name: &str, text: &str) -> Result<(), String> {
            let b: Vec<u8> = text.encode_utf16().chain([0]).flat_map(u16::to_le_bytes).collect();
            write(key, name, REG_SZ, &b)
        }
        fn set_number(&mut self, key: &str, name: &str, n: u32) -> Result<(), String> {
            write(key, name, REG_DWORD, &n.to_le_bytes())
        }
        fn remove_value(&mut self, key: &str, name: &str) {
            let _ = unsafe { RegDeleteKeyValueW(HKEY_CURRENT_USER, &HSTRING::from(key), &HSTRING::from(name)) };
        }
        fn remove_key(&mut self, key: &str) {
            let _ = unsafe { RegDeleteTreeW(HKEY_CURRENT_USER, &HSTRING::from(key)) };
        }
        fn shortcut(&mut self, at: &Path, to: &Path) -> Result<(), String> {
            let make = || unsafe {
                let _ = CoInitializeEx(None, COINIT_APARTMENTTHREADED);
                let l: IShellLinkW = CoCreateInstance(&ShellLink, None, CLSCTX_INPROC_SERVER)?;
                l.SetPath(&HSTRING::from(to))?;
                l.SetArguments(w!("app"))?;
                l.SetDescription(w!("rplan"))?;
                l.SetIconLocation(&HSTRING::from(to), 0)?;
                l.cast::<IPersistFile>()?.Save(&HSTRING::from(at), true)
            };
            make().map_err(|e: windows::core::Error| format!("can't create {}: {e}", at.display()))
        }
        fn refresh(&mut self) {
            unsafe { SHChangeNotify(SHCNE_ASSOCCHANGED, SHCNF_IDLIST, None, None) };
        }
    }

    #[cfg(test)]
    mod tests {
        use super::super::{apply, remove, windows, Places};
        use super::*;

        /// The real registry, under a key of its own that goes away at the end.
        #[test]
        fn writes_and_cleans_a_throwaway_key() {
            struct Gone(String);
            impl Drop for Gone {
                fn drop(&mut self) {
                    Windows.remove_key(&self.0);
                }
            }
            let root = Gone(format!(r"Software\rplan-test-{}", crate::server::new_token()));
            let dir = std::env::temp_dir().join(format!("rplan-reg-{}", crate::server::new_token()));
            let me = dir.join("me.exe");
            super::super::put(&me, b"program").unwrap();
            let p = Places { programs: dir.join("Programs"), menu: dir.join("Menu"), registry: root.0.clone() };
            let (it, mut sys) = (windows(&p, 1234), Windows);
            let plan = format!(r"{}\Classes\.plan", root.0);
            sys.set(&plan, "PerceivedType", "text").unwrap();
            apply(&it, &me, &mut sys).unwrap();
            let exe = dir.join(r"Programs\rplan\rplan.exe");
            assert_eq!(sys.get(&format!(r"{}\Classes\rplan.project\shell\open\command", root.0), "").unwrap(), format!("\"{}\" app \"%1\"", exe.display()));
            assert_eq!(sys.get(&plan, "").as_deref(), Some("rplan.project"));
            assert!(dir.join(r"Menu\rplan.lnk").is_file() && exe.is_file());
            remove(&it, &mut sys).unwrap();
            assert!(!exe.exists() && !dir.join(r"Menu\rplan.lnk").exists());
            assert_eq!(sys.get(&plan, ""), None);
            assert_eq!(sys.get(&plan, "PerceivedType").as_deref(), Some("text"), "what others wrote stays");
            assert_eq!(sys.get(&format!(r"{}\Microsoft\Windows\CurrentVersion\Uninstall\rplan", root.0), "DisplayName"), None);
            let _ = std::fs::remove_dir_all(&dir);
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn setup() -> (PathBuf, PathBuf, Pretend, Places) {
        let dir = std::env::temp_dir().join(format!("rplan-inst-{}", crate::server::new_token()));
        let me = dir.join("download").join("rplan.exe");
        put(&me, b"new version").unwrap();
        let p = Places { programs: dir.join("Programs"), menu: dir.join("Menu"), registry: "Software".into() };
        (dir.clone(), me, Pretend(dir.join("registry.txt")), p)
    }
    fn files(dir: &Path) -> Vec<String> {
        let mut out = vec![];
        for e in fs::read_dir(dir).into_iter().flatten().flatten() {
            if e.path().is_dir() {
                out.extend(files(&e.path()));
            } else {
                out.push(e.path().display().to_string());
            }
        }
        out
    }

    #[test]
    fn windows_installs_and_leaves_no_trace() {
        let (dir, me, mut sys, p) = setup();
        let it = windows(&p, 4000);
        apply(&it, &me, &mut sys).unwrap();
        let exe = dir.join("Programs").join("rplan").join("rplan.exe");
        assert_eq!(fs::read(&exe).unwrap(), b"new version");
        assert_eq!(sys.get(r"Software\Classes\.plan", "").as_deref(), Some(PROG_ID));
        assert_eq!(sys.get(r"Software\Microsoft\Windows\CurrentVersion\Uninstall\rplan", "UninstallString").unwrap(), format!("\"{}\" uninstall", exe.display()));
        // Again, over itself and as an update.
        apply(&it, &exe, &mut sys).unwrap();
        fs::write(&me, b"newer").unwrap();
        apply(&it, &me, &mut sys).unwrap();
        assert_eq!(fs::read(&exe).unwrap(), b"newer");
        // Something of the person's in the program's folder stays.
        fs::write(exe.with_file_name("mine.plan"), "project Mine").unwrap();
        remove(&it, &mut sys).unwrap();
        assert_eq!(sys.lines(), vec![]);
        let left = files(&dir);
        assert!(left.len() == 3 && left.iter().any(|f| f.ends_with("mine.plan")), "{left:?}");
        assert!(it.iter().all(|i| !matches!(i, Value(k, ..) | Key(k) | Shared(k, ..) if !k.starts_with(r"Software\"))));
        let _ = fs::remove_dir_all(&dir);
    }

    #[test]
    fn another_program_keeps_its_plan_files() {
        let (dir, me, mut sys, p) = setup();
        sys.set(r"Software\Classes\.plan", "", "Other.App").unwrap();
        let it = windows(&p, 1);
        apply(&it, &me, &mut sys).unwrap();
        assert_eq!(sys.get(r"Software\Classes\.plan", "").as_deref(), Some("Other.App"));
        assert!(sys.get(r"Software\Classes\.plan\OpenWithProgids", PROG_ID).is_some(), "rplan is still offered");
        remove(&it, &mut sys).unwrap();
        assert_eq!(sys.lines(), vec![(r"Software\Classes\.plan".to_string(), String::new(), "Other.App".to_string())]);
        let _ = fs::remove_dir_all(&dir);
    }

    #[test]
    fn linux_adds_the_menu_entry_the_file_type_and_icons() {
        let (dir, me, mut sys, p) = setup();
        put(&p.programs.join("other-tool"), b"x").unwrap();
        let it = linux(&p);
        apply(&it, &me, &mut sys).unwrap();
        let entry = fs::read_to_string(p.menu.join("applications/rplan.desktop")).unwrap();
        assert!(entry.contains("rplan\" app %f\n") && entry.contains("MimeType=application/x-rplan;"), "{entry}");
        assert!(fs::read_to_string(p.menu.join("mime/packages/rplan.xml")).unwrap().contains("*.plan"));
        remove(&it, &mut sys).unwrap();
        let left = files(&dir);
        assert!(left.len() == 2 && left.iter().any(|f| f.ends_with("other-tool")), "{left:?}");
        let odd = linux(&Places { programs: "/home/a b/$x%".into(), menu: "/m".into(), registry: String::new() });
        assert!(odd.iter().any(|i| matches!(i, File(_, b) if String::from_utf8_lossy(b).contains("Exec=\"/home/a b/\\\\$x%%"))), "odd names are quoted");
        let _ = fs::remove_dir_all(&dir);
    }
}
