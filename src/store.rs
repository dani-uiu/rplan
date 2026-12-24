//! Project files. On a computer they are real files; in the browser they live in memory
//! and the page keeps a copy in its own storage (see `web/`).

use std::path::Path;

/// One file of a folder.
pub struct Entry {
    pub name: String,
    pub path: String,
    pub modified_ms: u64,
}

#[cfg(not(target_arch = "wasm32"))]
mod imp {
    use super::Entry;
    use std::fs;
    use std::io::{BufRead, BufReader, Write};
    use std::path::{Path, PathBuf};
    use std::time::UNIX_EPOCH;

    pub fn read(path: &Path) -> Result<String, String> {
        fs::read_to_string(path).map_err(|e| e.to_string())
    }

    /// Replaces the file in one step, so it's never left half-written.
    pub fn write(path: &Path, text: &str) -> Result<(), String> {
        if let Some(dir) = path.parent().filter(|d| !d.as_os_str().is_empty() && !d.exists()) {
            fs::create_dir_all(dir).map_err(|e| format!("can't create {}: {e}", dir.display()))?;
        }
        let mut tmp = path.as_os_str().to_owned();
        tmp.push(".tmp");
        fs::write(&tmp, text).map_err(|e| format!("can't write {}: {e}", Path::new(&tmp).display()))?;
        fs::rename(&tmp, path).map_err(|e| format!("can't replace {}: {e}", path.display()))
    }

    pub fn rename(from: &Path, to: &Path) -> Result<(), String> {
        if let Some(dir) = to.parent().filter(|d| !d.as_os_str().is_empty()) {
            fs::create_dir_all(dir).map_err(|e| format!("can't create {}: {e}", dir.display()))?;
        }
        fs::rename(from, to).map_err(|e| format!("can't move {}: {e}", from.display()))
    }

    pub fn remove(path: &Path) -> Result<(), String> {
        fs::remove_file(path).map_err(|e| format!("can't delete {}: {e}", path.display()))
    }

    pub fn append(path: &Path, text: &str) -> Result<(), String> {
        if let Some(dir) = path.parent().filter(|d| !d.as_os_str().is_empty()) {
            fs::create_dir_all(dir).map_err(|e| e.to_string())?;
        }
        fs::OpenOptions::new().create(true).append(true).open(path).and_then(|mut f| f.write_all(text.as_bytes())).map_err(|e| e.to_string())
    }

    pub fn modified_us(path: &Path) -> u64 {
        fs::metadata(path).and_then(|m| m.modified()).ok().and_then(|t| t.duration_since(UNIX_EPOCH).ok()).map_or(0, |d| d.as_micros() as u64)
    }

    pub fn size(path: &Path) -> Option<u64> {
        fs::metadata(path).ok().map(|m| m.len())
    }

    pub fn is_file(path: &Path) -> bool {
        path.is_file()
    }

    pub fn list(dir: &Path) -> Vec<Entry> {
        let Ok(rd) = fs::read_dir(dir) else { return vec![] };
        rd.flatten()
            .filter(|e| e.path().is_file())
            .map(|e| Entry { name: e.file_name().to_string_lossy().to_string(), path: e.path().to_string_lossy().to_string(), modified_ms: modified_us(&e.path()) / 1000 })
            .collect()
    }

    /// The first lines only, without reading the whole file.
    pub fn head(path: &Path, lines: usize) -> Vec<String> {
        fs::File::open(path).map(|f| BufReader::new(f).lines().take(lines).map_while(Result::ok).collect()).unwrap_or_default()
    }

    pub fn canonical(path: &Path) -> PathBuf {
        fs::canonicalize(path).unwrap_or_else(|_| path.to_path_buf())
    }
}

/// The browser's files: a map from name to text that remembers what changed.
#[cfg(any(target_arch = "wasm32", test))]
pub mod mem {
    use super::Entry;
    use std::collections::{BTreeMap, BTreeSet};
    use std::path::{Component, Path, PathBuf};
    use std::sync::{Mutex, MutexGuard};

    #[derive(Default)]
    pub struct Files {
        map: BTreeMap<String, (String, u64)>,
        changed: BTreeSet<String>,
    }

    static FILES: Mutex<Files> = Mutex::new(Files { map: BTreeMap::new(), changed: BTreeSet::new() });

    fn files() -> MutexGuard<'static, Files> {
        FILES.lock().unwrap_or_else(|e| e.into_inner())
    }

    /// `./a/../b.plan` → `b.plan`
    fn key(path: &Path) -> String {
        let mut out: Vec<String> = vec![];
        for c in path.components() {
            match c {
                Component::Normal(s) => out.push(s.to_string_lossy().to_string()),
                Component::ParentDir => {
                    out.pop();
                }
                _ => {}
            }
        }
        out.join("/")
    }

    /// Puts a file there without marking it as changed (it comes from the page's storage).
    pub fn put(path: &str, text: String, modified_us: u64) {
        files().map.insert(key(Path::new(path)), (text, modified_us));
    }

    pub fn remove(path: &str) {
        let k = key(Path::new(path));
        let mut f = files();
        f.map.remove(&k);
        f.changed.insert(k);
    }

    /// Files changed since the last call, as (name, contents and time); `None` = deleted.
    pub fn take_changes() -> Vec<(String, Option<(String, u64)>)> {
        let mut f = files();
        let names = std::mem::take(&mut f.changed);
        names.into_iter().map(|n| (n.clone(), f.map.get(&n).cloned())).collect()
    }

    pub fn read(path: &Path) -> Result<String, String> {
        files().map.get(&key(path)).map(|f| f.0.clone()).ok_or_else(|| "there's no such file".into())
    }

    pub fn write(path: &Path, text: &str) -> Result<(), String> {
        let k = key(path);
        let mut f = files();
        // Two changes within the clock's resolution still get different times.
        let at = crate::clock::now_us().max(f.map.get(&k).map_or(0, |x| x.1 + 1));
        f.map.insert(k.clone(), (text.to_string(), at));
        f.changed.insert(k);
        Ok(())
    }

    pub fn rename(from: &Path, to: &Path) -> Result<(), String> {
        let text = read(from)?;
        remove(&key(from));
        write(to, &text)
    }

    pub fn append(path: &Path, text: &str) -> Result<(), String> {
        let mut t = read(path).unwrap_or_default();
        t.push_str(text);
        write(path, &t)
    }

    pub fn modified_us(path: &Path) -> u64 {
        files().map.get(&key(path)).map_or(0, |f| f.1)
    }

    pub fn size(path: &Path) -> Option<u64> {
        files().map.get(&key(path)).map(|f| f.0.len() as u64)
    }

    pub fn is_file(path: &Path) -> bool {
        files().map.contains_key(&key(path))
    }

    pub fn list(dir: &Path) -> Vec<Entry> {
        let d = key(dir);
        let prefix = if d.is_empty() { d } else { d + "/" };
        files()
            .map
            .iter()
            .filter_map(|(k, (_, at))| k.strip_prefix(&prefix).filter(|n| !n.contains('/')).map(|n| Entry { name: n.to_string(), path: k.clone(), modified_ms: at / 1000 }))
            .collect()
    }

    pub fn head(path: &Path, lines: usize) -> Vec<String> {
        files().map.get(&key(path)).map(|f| f.0.lines().take(lines).map(String::from).collect()).unwrap_or_default()
    }

    pub fn canonical(path: &Path) -> PathBuf {
        PathBuf::from(key(path))
    }

    #[cfg(test)]
    mod tests {
        use super::*;

        #[test]
        fn keeps_files_and_reports_changes() {
            put("a.plan", "one".into(), 5);
            assert!(take_changes().is_empty(), "loading isn't a change");
            write(Path::new("./a.plan"), "two").unwrap();
            append(Path::new(".rplan-history/a.plan.history"), "x\n").unwrap();
            append(Path::new(".rplan-history/a.plan.history"), "y\n").unwrap();
            assert_eq!(read(Path::new("sub/../a.plan")).unwrap(), "two");
            let t1 = modified_us(Path::new("a.plan"));
            write(Path::new("a.plan"), "three").unwrap();
            assert!(modified_us(Path::new("a.plan")) > t1, "every change gets a new time");
            let names: Vec<String> = list(Path::new(".")).into_iter().map(|e| e.name).collect();
            assert_eq!(names, vec!["a.plan"], "only the files of that folder");
            let ch = take_changes();
            assert_eq!(ch.len(), 2);
            assert_eq!(ch[0].1.as_ref().unwrap().0, "x\ny\n");
            rename(Path::new("a.plan"), Path::new("b.plan")).unwrap();
            assert_eq!(take_changes().iter().map(|(n, f)| (n.as_str(), f.as_ref().map(|f| f.0.as_str()))).collect::<Vec<_>>(), vec![("a.plan", None), ("b.plan", Some("three"))]);
            rename(Path::new("b.plan"), Path::new("a.plan")).unwrap();
            take_changes();
            remove("a.plan");
            assert!(!is_file(Path::new("a.plan")));
            assert_eq!(take_changes(), vec![("a.plan".to_string(), None)]);
        }
    }
}

#[cfg(target_arch = "wasm32")]
use mem as imp;

pub fn read(path: impl AsRef<Path>) -> Result<String, String> {
    imp::read(path.as_ref())
}
/// Replaces the file in one step, creating its folder if needed.
pub fn write(path: impl AsRef<Path>, text: &str) -> Result<(), String> {
    imp::write(path.as_ref(), text)
}
/// Moves a file, over whatever is there, creating its new folder if needed.
pub fn rename(from: impl AsRef<Path>, to: impl AsRef<Path>) -> Result<(), String> {
    imp::rename(from.as_ref(), to.as_ref())
}
/// Deletes a file.
pub fn remove(path: impl AsRef<Path>) -> Result<(), String> {
    #[cfg(target_arch = "wasm32")]
    {
        imp::remove(&path.as_ref().to_string_lossy());
        Ok(())
    }
    #[cfg(not(target_arch = "wasm32"))]
    imp::remove(path.as_ref())
}
pub fn append(path: impl AsRef<Path>, text: &str) -> Result<(), String> {
    imp::append(path.as_ref(), text)
}
/// When it last changed, in microseconds since 1970 (0 = there's no such file).
pub fn modified_us(path: impl AsRef<Path>) -> u64 {
    imp::modified_us(path.as_ref())
}
pub fn size(path: impl AsRef<Path>) -> Option<u64> {
    imp::size(path.as_ref())
}
pub fn is_file(path: impl AsRef<Path>) -> bool {
    imp::is_file(path.as_ref())
}
/// The files directly inside a folder.
pub fn list(dir: impl AsRef<Path>) -> Vec<Entry> {
    imp::list(dir.as_ref())
}
/// The first lines of a file.
pub fn head(path: impl AsRef<Path>, lines: usize) -> Vec<String> {
    imp::head(path.as_ref(), lines)
}
/// The same file always gives the same path.
pub fn canonical(path: impl AsRef<Path>) -> std::path::PathBuf {
    imp::canonical(path.as_ref())
}
/// The folder a file is in (`.` if it has none). The browser's files have no folder at all, and
/// each must keep one name: `a.plan`, never `./a.plan`.
pub fn dir_of(path: &str) -> std::path::PathBuf {
    let here = if cfg!(target_arch = "wasm32") { "" } else { "." };
    Path::new(path).parent().filter(|p| !p.as_os_str().is_empty()).map(Into::into).unwrap_or_else(|| here.into())
}
