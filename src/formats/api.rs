//! The endpoints for importing and exporting.

use super::table::{role_codes, Options, TableInfo};
use super::notes::Note;
use super::{by_name, export_as, import_with, list, Imported, Want};
use crate::calendar::*;
use crate::model::*;
use crate::report::finish_day;
use crate::schedule::schedule;
use crate::server::{js, load, parse_resolved, project_json, reply, safe_file_name, save_noted, stale, Ctx, Req, Resp};
use crate::store::{self, dir_of};

fn strings<'a>(v: impl IntoIterator<Item = &'a str>) -> String {
    format!("[{}]", v.into_iter().map(js).collect::<Vec<_>>().join(","))
}

fn formats() -> String {
    let f: Vec<String> = list().iter().map(|f| format!(r#"{{"id":"{}","label":{},"extensions":{},"import":{},"export":{},"about":{}}}"#, f.id, js(f.label), strings(f.extensions.iter().copied()), f.import, f.export, js(f.about))).collect();
    let roles: Vec<String> = role_codes().map(|(c, l)| format!(r#"{{"id":"{c}","label":{}}}"#, js(l))).collect();
    format!(r#"{{"ok":true,"formats":[{}],"roles":[{}]}}"#, f.join(","), roles.join(","))
}

fn table_json(t: &TableInfo) -> String {
    let cols: Vec<String> = t.columns.iter().map(|c| format!(r#"{{"index":{},"header":{},"role":"{}","sample":{}}}"#, c.index, js(&c.header), c.role, strings(c.sample.iter().map(String::as_str)))).collect();
    format!(
        r#"{{"sheets":{},"sheet":{},"header":{},"dates":"{}","unclearDates":{},"columns":[{}]}}"#,
        strings(t.sheets.iter().map(String::as_str)),
        js(&t.sheet),
        t.header,
        if t.day_first { "dmy" } else { "mdy" },
        t.unclear_dates,
        cols.join(",")
    )
}

/// The same notes as codes with their details, for the interface to say in its language.
fn codes(n: &[Note]) -> String {
    format!("[{}]", n.iter().map(Note::json).collect::<Vec<_>>().join(","))
}

/// What every answer adds: notes, format, and what was detected.
fn extra(i: &Imported) -> String {
    let choices: Vec<String> = i.choices.iter().map(|c| format!(r#"{{"id":{},"name":{},"tasks":{}}}"#, js(&c.id), js(&c.name), c.tasks)).collect();
    format!(r#""notes":{},"noteCodes":{},"format":"{}","table":{},"projects":[{}]"#, strings(i.notes.iter().map(|n| &**n)), codes(&i.notes), i.format, i.table.as_ref().map_or("null".into(), table_json), choices.join(","))
}

fn preview(i: &Imported) -> Result<String, String> {
    let p = &i.project;
    let s = schedule(p)?;
    let first: Vec<String> = p
        .tasks
        .iter()
        .zip(&s.tasks)
        .take(12)
        .map(|(t, x)| format!(r#"{{"id":{},"name":{},"level":{},"summary":{},"start":"{}","finish":"{}","dur":{},"pct":{},"deps":{},"who":{}}}"#, t.id, js(&t.name), t.level, x.summary, fmt_date(x.es.div_euclid(DAY)), fmt_date(finish_day(x)), js(&crate::report::days_str(x.span, p.day_minutes)), x.pct.round(), js(&fmt_deps(&t.deps, p.day_minutes)), js(&fmt_who(&t.who))))
        .collect();
    Ok(format!(
        r#"{{"ok":true,"preview":true,"name":{},"tasks":{},"people":{},"links":{},"start":"{}","finish":"{}","first":[{}],{}}}"#,
        js(&p.name),
        p.tasks.len(),
        p.all_resources().len(),
        p.tasks.iter().map(|t| t.deps.len()).sum::<usize>(),
        fmt_date(p.start),
        fmt_date((s.finish - 1).div_euclid(DAY).max(p.start)),
        first.join(","),
        extra(i)
    ))
}

fn import(req: &Req, ctx: &Ctx) -> Resp {
    let path = ctx.path();
    let fresh = match req.param("as").as_deref() {
        None | Some("" | "replace") => false,
        Some("new") => true,
        Some(x) => return Resp::err(400, &format!("“as” can only be “new” or “replace” (not “{x}”)")),
    };
    let look = req.param("preview").is_some_and(|v| v == "1");
    if !fresh && !look {
        if let Some(r) = stale(req, &path) {
            return r;
        }
    }
    reply((|| {
        let mut opt = match req.param("map").filter(|m| !m.trim().is_empty()) {
            Some(m) => Options::from_json(&m)?,
            None => Options::default(),
        };
        if let Some(p) = req.param("project").filter(|p| !p.is_empty()) {
            opt.project = Some(p);
        }
        let i = import_with(&req.param("name").unwrap_or_default(), &req.body, &opt)?;
        if look {
            return preview(&i);
        }
        let to = if fresh {
            let base = safe_file_name(if i.project.name.is_empty() { "Imported project" } else { &i.project.name });
            let dir = dir_of(&path);
            let free = (1..1000).map(|n| dir.join(if n == 1 { format!("{base}.plan") } else { format!("{base} {n}.plan") })).find(|f| !store::is_file(f));
            free.ok_or("there are too many projects with this name in the folder")?.to_string_lossy().to_string()
        } else {
            path.clone()
        };
        let p = parse_resolved(&i.project.serialize(), &to)?;
        save_noted(&to, &p, "Import", true)?;
        let j = project_json(&p, &to)?;
        if fresh {
            ctx.switch(to);
        }
        Ok(format!("{},{}}}", &j[..j.len() - 1], extra(&i)))
    })())
}

/// Headers are ASCII: percent-encoded (decodeURIComponent, JSON.parse).
fn header(j: String) -> String {
    j.bytes().map(|b| if b.is_ascii_alphanumeric() || b"-_.~".contains(&b) { (b as char).to_string() } else { format!("%{b:02X}") }).collect()
}

fn download(req: &Req, ctx: &Ctx, format: &str) -> Resp {
    if by_name(format).is_none() {
        return Resp::err(404, &format!("rplan can't write “{format}” files"));
    }
    let want = Want { who: req.param("who").filter(|w| !w.is_empty()), stones: req.param("only").is_some_and(|o| o == "milestones"), spanish: req.param("lang").is_some_and(|l| l == "es") };
    match load(&ctx.path()).and_then(|p| export_as(&p, format, &want)) {
        Ok(f) => {
            let mut r = Resp::download(f.mime, &f.name, f.bytes);
            if !f.notes.is_empty() {
                r.extra.push(("X-Rplan-Notes".into(), header(strings(f.notes.iter().map(|n| &**n)))));
                r.extra.push(("X-Rplan-Note-Codes".into(), header(codes(&f.notes))));
            }
            r
        }
        Err(e) => Resp::err(400, &e),
    }
}

pub fn route(req: &Req, ctx: &Ctx) -> Option<Resp> {
    match (req.method.as_str(), req.path.as_str()) {
        ("GET", "/api/formats") => Some(Resp::json(200, formats())),
        ("POST", "/api/import") => Some(import(req, ctx)),
        ("GET", p) => p.strip_prefix("/api/export/").map(|f| download(req, ctx, f)),
        _ => None,
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use super::super::export;
    use crate::server::answer;

    fn ctx() -> Ctx {
        let dir = std::env::temp_dir().join(format!("rplan-formats-{}-{:?}", std::process::id(), std::thread::current().id()).replace(['(', ')'], ""));
        std::fs::create_dir_all(&dir).unwrap();
        for old in std::fs::read_dir(&dir).unwrap().flatten() {
            let _ = std::fs::remove_file(old.path());
        }
        let path = dir.join("t.plan").to_string_lossy().to_string();
        std::fs::write(&path, crate::DEMO).unwrap();
        Ctx::new(&path, 7999, "secret".into())
    }

    fn send(c: &Ctx, method: &str, url: &str, body: &[u8], headers: &[(&str, &str)]) -> (u16, String, Resp) {
        let (path, query) = url.split_once('?').unwrap_or((url, ""));
        let r = answer(&Req { method: method.into(), path: path.into(), query: query.into(), headers: headers.iter().map(|(k, v)| (k.to_string(), v.to_string())).collect(), body: body.to_vec() }, c);
        (r.code, String::from_utf8_lossy(&r.body).into_owned(), r)
    }

    #[test]
    fn imports_previews_and_exports_over_http() {
        let c = ctx();
        let disk = |p: &str| std::fs::read_to_string(p).unwrap();
        let (code, list, _) = send(&c, "GET", "/api/formats", b"", &[]);
        assert!(code == 200 && list.contains(r#""id":"xlsx","label":"Excel workbook","extensions":["xlsx""#) && super::super::json::parse(&list).is_ok());

        // A look first: nothing is saved.
        let csv = "Tarea;Inicio;Fin\nExcavar;09/11/2026;11/11/2026\nFundir;12/11/2026;13/11/2026\n".as_bytes();
        let (code, j, _) = send(&c, "POST", "/api/import?name=obra.csv&preview=1", csv, &[]);
        assert_eq!(code, 200, "{j}");
        assert!(super::super::json::parse(&j).is_ok(), "{j}");
        for part in [r#""name":"obra","tasks":2,"people":0"#, r#""format":"csv""#, r#"{"index":1,"header":"Inicio","role":"start","sample":["09/11/2026""#, r#""dates":"dmy""#, r#""start":"2026-11-09","finish":"2026-11-11""#] {
            assert!(j.contains(part), "{part}\n{j}");
        }
        assert_eq!(disk(&c.path()), crate::DEMO);
        // Another mapping, percent-encoded.
        let (_, j, _) = send(&c, "POST", "/api/import?name=obra.csv&preview=1&map=%7B%220%22%3A%22name%22%2C%221%22%3A%22ignore%22%2C%222%22%3A%22deadline%22%7D", csv, &[]);
        assert!(j.contains(r#""header":"Fin","role":"deadline""#), "{j}");

        // As a new project, twice: the current one stays as it was.
        let first = c.path();
        let (code, j, _) = send(&c, "POST", "/api/import?name=obra.csv&as=new", csv, &[]);
        assert!(code == 200 && j.contains(r#""notes":["#) && j.contains("Excavar"), "{j}");
        assert!(c.path().ends_with("obra.plan") && disk(&first) == crate::DEMO);
        send(&c, "POST", "/api/import?name=obra.csv&as=new", csv, &[]);
        assert!(c.path().ends_with("obra 2.plan"));

        // In place of the current one, unless it changed on disk.
        assert_eq!(send(&c, "POST", "/api/import?name=obra.csv", csv, &[("X-Rplan-Rev", "1")]).0, 409);
        let xlsx = export(&Project::parse(crate::DEMO).unwrap(), "xlsx").unwrap().bytes;
        let (code, j, _) = send(&c, "POST", "/api/import?name=x.xlsx", &xlsx, &[]);
        assert!(code == 200 && j.contains(r#""format":"xlsx""#) && super::super::json::parse(&j).is_ok(), "{j}");
        assert!(disk(&c.path()).contains("Backend API"));
        // The old call, with only a Microsoft Project file.
        let xml = send(&c, "GET", "/api/export/xml", b"", &[]).1;
        assert_eq!(send(&c, "POST", "/api/import", xml.as_bytes(), &[]).0, 200);
        let (code, j, _) = send(&c, "POST", "/api/import?name=x.csv", b"1,2\n3,4\n", &[]);
        assert!(code == 400 && j.contains("header row"), "{code} {j}");

        for f in list_ids() {
            let (code, _, r) = send(&c, "GET", &format!("/api/export/{f}"), b"", &[]);
            assert_eq!((code, r.extra.iter().any(|(k, _)| k == "Content-Disposition")), (200, true), "{f}");
        }
        let r = send(&c, "GET", "/api/export/gan", b"", &[]).2;
        assert!(r.extra.iter().any(|(k, v)| k == "X-Rplan-Notes" && v.contains("deadlines") && v.is_ascii()));
        let codes = &r.extra.iter().find(|(k, _)| k == "X-Rplan-Note-Codes").unwrap().1;
        assert!(codes.starts_with("%5B") && codes.is_ascii(), "{codes}");
        // A calendar of one person, or only of the milestones; and a document in Spanish.
        let events = |q: &str| send(&c, "GET", &format!("/api/export/ics{q}"), b"", &[]).1.matches("BEGIN:VEVENT").count();
        let (all, ana, stones) = (events(""), events("?who=Ana"), events("?only=milestones"));
        assert!(0 < ana && ana < all && 0 < stones && stones < all, "{all} {ana} {stones}");
        assert!(send(&c, "GET", "/api/export/html?lang=es", b"", &[]).1.contains("lang=\"es\""));
        assert_eq!(send(&c, "GET", "/api/export/doc", b"", &[]).0, 404);
        let _ = std::fs::remove_dir_all(dir_of(&c.path()));
    }

    fn list_ids() -> Vec<&'static str> {
        list().iter().filter(|f| f.export).map(|f| f.id).collect()
    }
}
