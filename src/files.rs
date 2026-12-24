//! Looking after the project files of a folder: rename, duplicate and delete.
//! Only plain `.plan` names next to the open project; their version history and scenarios go with them.

use crate::history::{self, history_file};
use crate::model::{clean, Project};
use crate::scenarios;
use crate::server::{files_json, js, reply, safe_file_name, sibling, stale, Ctx, Req, Resp};
use crate::store::{self, dir_of};
use std::path::Path;

/// Deleted files wait here, next to the project, until someone empties the folder.
#[cfg(not(target_arch = "wasm32"))]
const TRASH: &str = ".rplan-trash";

/// `POST /api/files/rename|duplicate|delete?file=<name>`; the body is the new name.
pub fn route(req: &Req, ctx: &Ctx) -> Option<Resp> {
    let what = req.path.strip_prefix("/api/files/")?;
    if req.method != "POST" {
        return None;
    }
    let open = ctx.path();
    let from = match sibling(&open, &req.param("file").unwrap_or_default()) {
        Ok(p) => p,
        Err(e) => return Some(Resp::err(400, &e)),
    };
    let is_open = store::canonical(&from) == store::canonical(&open);
    if is_open {
        if let Some(r) = stale(req, &open) {
            return Some(r);
        }
    }
    let done = match what {
        "rename" => req.text().and_then(|name| rename(&from, &name)).inspect(|to| {
            if is_open {
                ctx.switch(to.clone());
            }
        }),
        "duplicate" => req.text().and_then(|name| duplicate(&from, &name)),
        "delete" if is_open => Err("this project is open — open another one before deleting it".into()),
        "delete" => delete(&from).map(|_| from.clone()),
        _ => return None,
    };
    Some(reply(done.map(|to| {
        let links = if what == "duplicate" { vec![] } else { linked_from(&from) };
        let j = files_json(&ctx.path());
        format!(r#"{},"from":{},"file":{},"links":[{}]}}"#, &j[..j.len() - 1], js(&name_of(&from)), js(&name_of(&to)), links.iter().map(|l| js(l)).collect::<Vec<_>>().join(","))
    })))
}

fn name_of(path: &str) -> String {
    Path::new(path).file_name().map(|f| f.to_string_lossy().to_string()).unwrap_or_default()
}

fn title_of(text: &str) -> Option<&str> {
    text.lines().find_map(|l| l.trim().strip_prefix("project ")).map(str::trim)
}

/// The same text with another project name; everything else, comments included, stays as it was.
fn with_title(text: &str, title: &str) -> String {
    let mut done = false;
    let out: String = text
        .split_inclusive('\n')
        .map(|l| {
            if done || !l.trim().starts_with("project ") {
                return l.to_string();
            }
            done = true;
            let end = &l[l.trim_end_matches(['\r', '\n']).len()..];
            format!("project {title}{end}")
        })
        .collect();
    if done {
        out
    } else {
        format!("project {title}\n{text}")
    }
}

/// What someone typed (`Office move` or `Office move.plan`) as a project name and a file name.
fn typed(name: &str) -> Result<(String, String), String> {
    let name = clean(name.trim());
    let cut = name.len().saturating_sub(5);
    let title = if name.is_char_boundary(cut) && name[cut..].eq_ignore_ascii_case(".plan") { name[..cut].trim() } else { &name };
    if title.is_empty() {
        return Err("give the project a name".into());
    }
    let mut stem = safe_file_name(title);
    if stem.starts_with('.') {
        stem.insert(0, '_'); // hidden files aren't listed
    }
    Ok((title.to_string(), format!("{stem}.plan")))
}

/// Renames the project and its file. The version history moves along.
fn rename(from: &str, name: &str) -> Result<String, String> {
    let (title, file) = typed(name)?;
    let to = dir_of(from).join(&file);
    // `site.plan` → `Site.plan` is the same file where case doesn't count.
    let moves = name_of(from) != file;
    if moves && store::is_file(&to) && store::canonical(&to) != store::canonical(Path::new(from)) {
        return Err(format!("{file} already exists — choose another name"));
    }
    let text = store::read(from)?;
    if moves {
        store::rename(from, &to)?;
        let (old, new) = (history_file(from), history_file(&to.to_string_lossy()));
        if store::is_file(&old) {
            if store::is_file(&new) && store::canonical(&new) != store::canonical(&old) {
                discard(&new)?; // left behind by a file that is gone
            }
            store::rename(&old, &new)?;
        }
        let new = scenarios::folder(&to.to_string_lossy());
        if store::canonical(&new) != store::canonical(scenarios::folder(from)) {
            discard_scenarios(&to.to_string_lossy())?; // left behind too
        }
        for e in store::list(scenarios::folder(from)) {
            store::rename(&e.path, new.join(&e.name))?;
        }
    }
    let to = to.to_string_lossy().to_string();
    if title_of(&text) != Some(&title) {
        history::record(&to, &text, "Renamed project", true);
        store::write(&to, &with_title(&text, &title))?;
    }
    Ok(to)
}

/// A copy next to it, with a name of its own. Its history starts now.
fn duplicate(from: &str, name: &str) -> Result<String, String> {
    let text = store::read(from)?;
    let name = if name.trim().is_empty() { title_of(&text).map(String::from).unwrap_or_else(|| name_of(from)) } else { name.to_string() };
    let (title, _) = typed(&name)?;
    for n in 1..1000 {
        let title = if n == 1 { title.clone() } else { format!("{title} ({n})") };
        let to = dir_of(from).join(typed(&title)?.1);
        if !store::is_file(&to) {
            store::write(&to, &with_title(&text, &title))?;
            return Ok(to.to_string_lossy().to_string());
        }
    }
    Err("there are too many copies with that name".into())
}

fn delete(path: &str) -> Result<(), String> {
    let old = history_file(path);
    discard(Path::new(path))?;
    if store::is_file(&old) {
        discard(&old)?;
    }
    discard_scenarios(path)
}

fn discard_scenarios(path: &str) -> Result<(), String> {
    for e in store::list(scenarios::folder(path)) {
        discard(Path::new(&e.path))?;
    }
    Ok(())
}

/// On a computer, files go to `.rplan-trash` in the project's folder, with a number if there's
/// one with that name already. The browser has no such place.
#[cfg(not(target_arch = "wasm32"))]
fn discard(path: &Path) -> Result<(), String> {
    let last = |p: &Path| p.file_name().unwrap_or_default().to_string_lossy().to_string();
    let up = |p: &Path| p.parent().map(Path::to_path_buf).unwrap_or_default();
    let (mut dir, mut name) = (up(path), last(path));
    if last(&dir) == ".rplan-history" {
        dir = up(&dir);
    } else if last(&up(&dir)) == ".rplan-scenarios" {
        name = format!("{} - {name}", last(&dir).trim_end_matches(".plan"));
        dir = up(&up(&dir));
    }
    let free = |n: u32| { dir.join(TRASH).join(if n == 1 { name.clone() } else { format!("{n} {name}") }) };
    let to = (1..).map(free).find(|p| !store::is_file(p)).unwrap_or_default();
    store::rename(path, to)
}
#[cfg(target_arch = "wasm32")]
fn discard(path: &Path) -> Result<(), String> {
    store::remove(path)
}

/// The projects of the folder that refer to this file by its name, which now points nowhere.
fn linked_from(path: &str) -> Vec<String> {
    let name = name_of(path);
    if store::is_file(path) {
        return vec![];
    }
    let is = |f: &str| f.trim().trim_start_matches("./").eq_ignore_ascii_case(&name);
    let mut out: Vec<String> = store::list(dir_of(path))
        .into_iter()
        .filter(|e| e.name.to_ascii_lowercase().ends_with(".plan"))
        .filter(|e| {
            store::read(&e.path).ok().filter(|t| t.contains(&name)).and_then(|t| Project::parse(&t).ok()).is_some_and(|p| {
                p.pool.as_deref().is_some_and(is) || p.tasks.iter().any(|t| t.sub.as_deref().is_some_and(is) || t.xdeps.iter().any(|x| is(&x.file)))
            })
        })
        .map(|e| e.name)
        .collect();
    out.sort();
    out
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::fs;
    use std::path::PathBuf;

    fn setup() -> (Ctx, PathBuf) {
        let dir = std::env::temp_dir().join(format!("rplan-files-{}", crate::server::new_token()));
        fs::create_dir_all(dir.join(".rplan-history")).unwrap();
        fs::write(dir.join("Open.plan"), "project Open\nstart 2026-11-09\ntask 1 | A | 1d | | | 0 | sub=Site.plan\n").unwrap();
        fs::write(dir.join("Site.plan"), "# keep me\r\nproject Site\r\nstart 2026-11-09\r\ntask 1 | Dig | 3d\r\n").unwrap();
        fs::write(dir.join(".rplan-history/Site.plan.history"), "=== 1 | Edit\nproject Old\n").unwrap();
        (Ctx::new(&dir.join("Open.plan").to_string_lossy(), 7999, "t".into()), dir)
    }
    fn post(c: &Ctx, what: &str, file: &str, body: &str) -> (u16, String) {
        let req = Req { method: "POST".into(), path: format!("/api/files/{what}"), query: format!("file={}", file.replace(' ', "%20")), headers: vec![], body: body.as_bytes().to_vec() };
        let r = route(&req, c).unwrap();
        (r.code, String::from_utf8(r.body).unwrap())
    }

    #[test]
    fn renames_with_the_history_and_keeps_the_text() {
        let (c, dir) = setup();
        let (code, j) = post(&c, "rename", "Site.plan", "North: site.plan");
        assert_eq!(code, 200, "{j}");
        assert!(j.contains(r#""from":"Site.plan","file":"North- site.plan","links":["Open.plan"]"#), "{j}");
        assert_eq!(fs::read_to_string(dir.join("North- site.plan")).unwrap(), "# keep me\r\nproject North: site\r\nstart 2026-11-09\r\ntask 1 | Dig | 3d\r\n");
        assert!(!dir.join("Site.plan").exists() && !dir.join(".rplan-history/Site.plan.history").exists());
        let h = history::entries(&dir.join("North- site.plan").to_string_lossy());
        assert!(h.len() == 2 && h[0].text.contains("Old") && h[1].text.contains("project Site"), "the old name can be brought back");
        assert!(c.path().ends_with("Open.plan"), "the open project stays open");
        assert_eq!(post(&c, "rename", "North- site.plan", "Open").0, 400, "never over another project");
        assert_eq!(post(&c, "rename", "North- site.plan", "  .plan ").0, 400);
        // The open one: the app follows it. Only the case changes here.
        assert_eq!(post(&c, "rename", "Open.plan", "OPEN").0, 200);
        assert!(c.path().ends_with("OPEN.plan"), "{}", c.path());
        assert!(fs::read_to_string(c.path()).unwrap().starts_with("project OPEN\n"));
    }

    #[test]
    fn duplicates_under_a_free_name() {
        let (c, dir) = setup();
        assert!(post(&c, "duplicate", "Site.plan", "").1.contains(r#""file":"Site (2).plan","links":[]"#));
        assert!(post(&c, "duplicate", "Site.plan", "").1.contains(r#""file":"Site (3).plan""#));
        assert!(fs::read_to_string(dir.join("Site (3).plan")).unwrap().contains("project Site (3)\r\n"));
        assert!(!dir.join(".rplan-history/Site (2).plan.history").exists());
    }

    #[test]
    fn deletes_into_the_trash_but_never_the_open_project() {
        let (c, dir) = setup();
        let (code, j) = post(&c, "delete", "Open.plan", "");
        assert!(code == 400 && j.contains("is open") && dir.join("Open.plan").exists());
        assert_eq!(post(&c, "delete", "Site.plan", "").0, 200);
        assert!(!dir.join("Site.plan").exists() && !dir.join(".rplan-history/Site.plan.history").exists());
        assert!(dir.join(".rplan-trash/Site.plan").exists() && dir.join(".rplan-trash/Site.plan.history").exists());
        fs::write(dir.join("Site.plan"), "project Second\n").unwrap();
        assert_eq!(post(&c, "delete", "Site.plan", "").0, 200);
        assert!(fs::read_to_string(dir.join(".rplan-trash/Site.plan")).unwrap().contains("Dig"), "the first one is still there");
        assert!(dir.join(".rplan-trash/2 Site.plan").exists());
    }

    #[test]
    fn scenarios_follow_their_project() {
        let (c, dir) = setup();
        let put = |f: &str, name: &str, text: &str| store::write(dir.join(".rplan-scenarios").join(f).join(name), text).unwrap();
        put("Site.plan", "Two crews.plan", "project A\n");
        put("Yard.plan", "Old idea.plan", "project B\n"); // its project is gone
        assert_eq!(post(&c, "rename", "Site.plan", "Yard").0, 200);
        let names = |f: &str| store::list(dir.join(".rplan-scenarios").join(f)).into_iter().map(|e| e.name).collect::<Vec<_>>();
        assert_eq!((names("Yard.plan"), names("Site.plan")), (vec!["Two crews.plan".to_string()], vec![]));
        assert_eq!(post(&c, "rename", "Yard.plan", "YARD").0, 200);
        assert_eq!(names("YARD.plan"), ["Two crews.plan"], "only the capitals change");
        assert_eq!(post(&c, "delete", "YARD.plan", "").0, 200);
        assert!(names("YARD.plan").is_empty() && names("Yard.plan").is_empty());
        for f in ["Yard - Old idea.plan", "YARD - Two crews.plan"] {
            assert!(dir.join(".rplan-trash").join(f).exists(), "{f}");
        }
    }

    #[test]
    fn stays_inside_the_folder() {
        let (c, dir) = setup();
        fs::write(dir.join("notes.txt"), "x").unwrap();
        for bad in ["..%2FSite.plan", "..\\Site.plan", ".rplan-history/Site.plan.history", "notes.txt", "missing.plan", ".plan", ""] {
            for what in ["rename", "duplicate", "delete"] {
                assert_eq!(post(&c, what, bad, "New").0, 400, "{what} {bad}");
            }
        }
        let (_, j) = post(&c, "rename", "Site.plan", "../../up");
        assert!(j.contains(r#""file":"_..-..-up.plan""#), "{j}");
        assert!(dir.join("_..-..-up.plan").exists());
    }
}
