//! What-if scenarios: named copies of a project in `<folder>/.rplan-scenarios/<file>/<name>.plan`.
//! They're ordinary `.plan` files; links to other files still count from the project's folder.

use crate::history::history_file;
use crate::insight::Totals;
use crate::server::{js, load, num, parse_resolved, project_json, reply, safe_file_name, save_noted, stale, Ctx, Req, Resp};
use crate::store::{self, dir_of};
use std::path::{Path, PathBuf};

/// The project a scenario's file belongs to, and the scenario's name.
pub fn of(path: &str) -> Option<(String, String)> {
    let p = Path::new(path);
    let (name, file) = (p.file_stem()?, p.parent()?);
    let all = file.parent()?;
    if all.file_name()? != ".rplan-scenarios" {
        return None;
    }
    let home = all.parent()?.join(file.file_name()?);
    Some((home.to_string_lossy().to_string(), name.to_string_lossy().to_string()))
}

/// The project's own file, also when `path` is one of its scenarios: links to other files count from there.
pub fn home(path: &str) -> String {
    of(path).map_or_else(|| path.to_string(), |x| x.0)
}

pub fn folder(path: &str) -> PathBuf {
    let path = &home(path);
    let file = Path::new(path).file_name().map(|f| f.to_string_lossy().to_string()).unwrap_or_else(|| "project.plan".into());
    dir_of(path).join(".rplan-scenarios").join(file)
}

/// The name as it's stored: only what a file name can hold.
fn tidy(name: &str) -> Result<String, String> {
    let name = name.trim().trim_start_matches('.').trim();
    if name.is_empty() {
        return Err("give the scenario a name".into());
    }
    Ok(safe_file_name(name).chars().take(80).collect::<String>().trim().to_string())
}

fn file(path: &str, name: &str) -> Result<PathBuf, String> {
    Ok(folder(path).join(format!("{}.plan", tidy(name)?)))
}

/// The file of the scenario called `name`, if it's there.
pub fn find(path: &str, name: &str) -> Option<String> {
    file(path, name).ok().filter(|f| store::is_file(f)).map(|f| f.to_string_lossy().to_string())
}

pub fn read(path: &str, name: &str) -> Result<String, String> {
    store::read(file(path, name)?).map_err(|_| format!("there's no scenario called “{name}”"))
}

/// (name, when it changed in ms, text), by name.
fn all(path: &str) -> Vec<(String, u64, String)> {
    let mut v: Vec<(String, u64, String)> =
        store::list(folder(path)).into_iter().filter_map(|e| Some((e.name.strip_suffix(".plan")?.to_string(), e.modified_ms, store::read(&e.path).ok()?))).collect();
    v.sort_by_key(|x| (x.0.to_lowercase(), x.0.clone()));
    v
}

fn list(path: &str) -> Result<String, String> {
    let now = load(path)?;
    let cur = Totals::measure(&now)?;
    let cal = now.calendar()?;
    let rows: Vec<String> = all(path)
        .iter()
        .map(|(name, ms, text)| {
            let head = format!(r#""name":{},"modified":{ms}"#, js(name));
            match parse_resolved(text, path).and_then(|p| Totals::measure(&p)) {
                Ok(t) => format!(
                    r#"{{{head},{},"finishDays":{},"costDelta":{},"overDelta":{}}}"#,
                    t.members(now.start),
                    num(cal.work_between(cur.finish, t.finish) as f64 / now.day_minutes as f64),
                    num(t.cost - cur.cost),
                    t.over as i64 - cur.over as i64
                ),
                Err(e) => format!(r#"{{{head},"error":{}}}"#, js(&e)),
            }
        })
        .collect();
    Ok(format!(r#"{{"ok":true,"current":{{{}}},"scenarios":[{}]}}"#, cur.members(now.start), rows.join(",")))
}

/// The plan in the request, or the project as it is if there's none.
fn given(req: &Req, path: &str) -> Result<String, String> {
    let text = req.text()?;
    let p = if text.trim().is_empty() { load(path)? } else { parse_resolved(text, path)? };
    crate::plan_text(&p)
}

fn change(req: &Req, path: &str, what: &str) -> Result<String, String> {
    let name = tidy(&req.param("name").unwrap_or_default())?;
    let at = file(path, &name)?;
    let there = store::is_file(&at);
    let gone = || format!("there's no scenario called “{name}”");
    match what {
        "" => {
            if there {
                return Err(format!("there's already a scenario called “{name}”"));
            }
            store::write(&at, &given(req, path)?)?;
        }
        "update" => {
            if !there {
                return Err(gone());
            }
            store::write(&at, &given(req, path)?)?;
        }
        "rename" => {
            let to = tidy(&req.param("to").unwrap_or_default())?;
            if !there {
                return Err(gone());
            }
            // Changing only capitals is the same file on some systems.
            if to.to_lowercase() != name.to_lowercase() && store::is_file(file(path, &to)?) {
                return Err(format!("there's already a scenario called “{to}”"));
            }
            let new = file(path, &to)?;
            let (old_log, new_log) = (history_file(&at.to_string_lossy()), history_file(&new.to_string_lossy()));
            store::rename(&at, new)?;
            if store::is_file(&old_log) {
                store::rename(old_log, new_log)?;
            }
        }
        "delete" => {
            let text = read(path, &name)?;
            store::remove(&at)?;
            let log = history_file(&at.to_string_lossy());
            if store::is_file(&log) {
                store::remove(log)?;
            }
            // The text comes back so the interface can offer to undo it.
            let l = list(path)?;
            return Ok(format!(r#"{},"deleted":{{"name":{},"text":{}}}}}"#, &l[..l.len() - 1], js(&name), js(&text)));
        }
        _ => return Err("not found".into()),
    }
    list(path)
}

pub fn route(req: &Req, ctx: &Ctx) -> Option<Resp> {
    let path = home(&ctx.path());
    let what = req.path.strip_prefix("/api/scenarios")?;
    Some(match (req.method.as_str(), what) {
        ("GET", "") => reply(list(&path)),
        // A scenario as a whole project, to look at without changing anything.
        ("GET", "/open") => reply(read(&path, &req.param("name").unwrap_or_default()).and_then(|t| parse_resolved(&t, &path)).and_then(|p| project_json(&p, &path))),
        ("POST", "/apply") => {
            if let Some(r) = stale(req, &path) {
                return Some(r);
            }
            let name = req.param("name").unwrap_or_default();
            reply(read(&path, &name).and_then(|t| parse_resolved(&t, &path)).and_then(|p| {
                let note = format!("Applied the scenario “{}”", tidy(&name)?);
                save_noted(&path, &p, &note, true)?;
                let j = project_json(&p, &path)?;
                Ok(format!(r#"{},"note":{}}}"#, &j[..j.len() - 1], js(&note)))
            }))
        }
        ("POST", "" | "/update" | "/rename" | "/delete") => reply(change(req, &path, what.trim_start_matches('/'))),
        _ => return None,
    })
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::insight::tests::{call, check_json, ctx};

    #[test]
    fn life_of_a_scenario() {
        let c = ctx(crate::DEMO);
        let ok = |m: &str, u: &str, b: &str| {
            let (code, body) = call(&c, m, u, b);
            assert_eq!(code, 200, "{u}: {body}");
            check_json(&body);
            body
        };
        assert!(ok("GET", "/api/scenarios", "").contains(r#""scenarios":[]"#));
        ok("POST", "/api/scenarios?name=Plan+B", "");
        assert_eq!(call(&c, "POST", "/api/scenarios?name=Plan+B", "").0, 400, "no overwriting");
        let longer = crate::DEMO.replace("Integration | 3d", "Integration | 8d");
        let l = ok("POST", "/api/scenarios/update?name=Plan+B", &longer);
        assert!(l.contains(r#""finishDays":5"#), "{l}");
        assert_eq!(store::read(c.path()).unwrap(), crate::DEMO, "the project isn't touched");
        ok("POST", "/api/scenarios/rename?name=Plan+B&to=Slow%3A+caf%C3%A9", "");
        assert_eq!(call(&c, "GET", "/api/scenarios/open?name=Plan+B", "").0, 400);
        assert!(ok("GET", "/api/scenarios/open?name=Slow%3A+caf%C3%A9", "").contains(r#""ok":true"#));
        assert!(ok("POST", "/api/compare?b=scenario%3ASlow%3A+caf%C3%A9", "").contains(r#""finishDays":5"#));
        let a = ok("POST", "/api/scenarios/apply?name=Slow%3A+caf%C3%A9", "");
        assert!(a.contains("Applied the scenario"));
        assert!(store::read(c.path()).unwrap().contains("Integration | 8d"));
        assert_eq!(crate::history::entries(&c.path()).last().unwrap().text, crate::DEMO, "the old plan is in the history");
        let d = ok("POST", "/api/scenarios/delete?name=Slow%3A+caf%C3%A9", "");
        assert!(d.contains(r#""scenarios":[]"#) && d.contains("Integration | 8d"));
        assert_eq!(call(&c, "POST", "/api/scenarios/delete?name=Slow%3A+caf%C3%A9", "").0, 400);
    }

    #[test]
    fn working_inside_a_scenario() {
        let c = ctx(crate::DEMO);
        let send = |m: &str, u: &str, b: &str, name: &str, rev: &str| {
            let (path, query) = u.split_once('?').unwrap_or((u, ""));
            let mut headers = vec![("X-Rplan-Scenario".to_string(), name.to_string())];
            if !rev.is_empty() {
                headers.push(("X-Rplan-Rev".into(), rev.into()));
            }
            let r = crate::server::answer(&Req { method: m.into(), path: path.into(), query: query.into(), headers, body: b.as_bytes().to_vec() }, &c);
            let body = String::from_utf8(r.body).unwrap();
            check_json(&body);
            (r.code, body)
        };
        let plan = || store::read(c.path()).unwrap();
        assert_eq!(send("GET", "/api/project", "", "Caf%C3%A9", "").0, 410, "not there yet");
        assert_eq!(send("POST", "/api/save", crate::DEMO, "Caf%C3%A9", "").0, 410, "and nothing is saved anywhere else");
        assert_eq!(call(&c, "POST", "/api/scenarios?name=Caf%C3%A9", "").0, 200);
        let longer = crate::DEMO.replace("Integration | 3d", "Integration | 8d");
        let (code, j) = send("POST", "/api/save?note=Edit", &longer, "Caf%C3%A9", "");
        assert!(code == 200 && j.contains(r#""scenario":"Café""#) && j.contains(&format!(r#""path":{}"#, js(&c.path()))), "{}", &j[..300]);
        assert_eq!(plan(), crate::DEMO, "the plan isn't touched");
        assert!(read(&c.path(), "Café").unwrap().contains("Integration | 8d"));
        assert_eq!(send("POST", "/api/save", crate::DEMO, "Caf%C3%A9", "1").0, 409, "it has a rev of its own");
        assert_eq!(send("POST", "/api/level", "", "Caf%C3%A9", "").0, 200);
        assert_eq!(plan(), crate::DEMO);
        // Its history is its own; what's about the folder stays with the project.
        assert!(send("GET", "/api/history", "", "Caf%C3%A9", "").1.contains("\"n\":0"));
        assert!(!store::is_file(history_file(&c.path())));
        assert!(send("GET", "/api/scenarios", "", "Caf%C3%A9", "").1.contains(r#""name":"Café""#));
        assert!(call(&c, "GET", "/api/project", "").1.contains(r#""scenario":null"#));
        // Comparisons made from inside reach the other scenarios.
        assert_eq!(send("POST", "/api/compare?a=scenario%3ACaf%C3%A9&b=current", "", "Caf%C3%A9", "").0, 200);
        assert_eq!(call(&c, "POST", "/api/scenarios/rename?name=Caf%C3%A9&to=B", "").0, 200);
        let log = |n: &str| store::is_file(folder(&c.path()).join(format!("{n}.history")));
        assert!(log("B") && !log("Café"));
        assert_eq!(call(&c, "POST", "/api/scenarios/delete?name=B", "").0, 200);
        assert!(!log("B"));
        // The team file is still found from in there.
        store::write(dir_of(&c.path()).join("team.plan"), "project Team\nresource Zoe | rate 7\n").unwrap();
        let pooled = "project P\nstart 2026-11-09\npool team.plan\ntask 1 | A | 1d | | Zoe\n";
        assert_eq!(call(&c, "POST", "/api/scenarios?name=Pool", pooled).0, 200);
        let j = send("GET", "/api/project", "", "Pool", "").1;
        assert!(j.contains("Zoe") && j.contains(r#""warnings":[]"#), "{j}");
    }

    #[test]
    fn bad_names_and_broken_files() {
        let c = ctx(crate::DEMO);
        for bad in ["", "+", "..", "."] {
            assert_eq!(call(&c, "POST", &format!("/api/scenarios?name={bad}"), "").0, 400, "'{bad}'");
        }
        assert_eq!(call(&c, "POST", "/api/scenarios?name=..%2F..%2Fescape", "").0, 200);
        assert_eq!(all(&c.path()).len(), 1, "it stays in its folder");
        assert!(!store::is_file(dir_of(&c.path()).join("escape.plan")));
        assert_eq!(call(&c, "POST", "/api/scenarios?name=Loop", "start 2026-11-09\ntask 1 | A | 1d | 2\ntask 2 | B | 1d | 1").0, 400);
        store::write(folder(&c.path()).join("Broken.plan"), "nonsense").unwrap();
        let (code, l) = call(&c, "GET", "/api/scenarios", "");
        check_json(&l);
        assert!(code == 200 && l.contains(r#""name":"Broken","modified":"#) && l.contains(r#""error":"line 1"#), "{l}");
    }
}
