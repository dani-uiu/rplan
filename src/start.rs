//! Starting out: the templates, a new project with its calendar, and how the recent ones are doing.
//!
//! A template (`assets/templates/*.plan`) is a plan in two languages: `English == Español` wherever
//! there are words, and nothing about dates or calendars, which come from whoever uses it.

use crate::calendar::*;
use crate::model::*;
use crate::report::finish_day;
use crate::schedule::{schedule, update_progress, Schedule};
use crate::server::{js, load, parse_resolved, project_json, reply, safe_file_name, save_noted, stale, Ctx, Req, Resp};
use crate::store::{self, dir_of};
use std::path::{Path, PathBuf};

const TEMPLATES: [(&str, &str); 8] = [
    ("website", include_str!("../assets/templates/website.plan")),
    ("software", include_str!("../assets/templates/software.plan")),
    ("renovation", include_str!("../assets/templates/renovation.plan")),
    ("event", include_str!("../assets/templates/event.plan")),
    ("campaign", include_str!("../assets/templates/campaign.plan")),
    ("thesis", include_str!("../assets/templates/thesis.plan")),
    ("move", include_str!("../assets/templates/move.plan")),
    ("onboarding", include_str!("../assets/templates/onboarding.plan")),
];

fn side(s: &str, es: bool) -> &str {
    s.split_once("==").map_or(s, |(a, b)| if es { b } else { a }).trim()
}

/// A template in one language: its name, what it is, and its people and tasks as `.plan` lines.
fn template(id: &str, es: bool) -> Result<(String, String, String), String> {
    let text = TEMPLATES.iter().find(|t| t.0 == id).ok_or_else(|| format!("there's no template called “{id}”"))?.1;
    let (mut name, mut about, mut body) = (String::new(), String::new(), String::new());
    let mut people: Vec<(&str, &str)> = vec![];
    for line in text.lines() {
        let indent = &line[..line.len() - line.trim_start().len()];
        let Some((word, rest)) = line.trim().split_once(' ') else { continue };
        match word {
            "project" => name = side(rest, es).into(),
            "#" => about = side(rest, es).into(),
            "resource" => {
                people.push((side(rest, false), side(rest, es)));
                body += &format!("resource {}\n", side(rest, es));
            }
            _ => {
                let mut f: Vec<String> = rest.split('|').map(|x| side(x, es).to_string()).collect();
                if let Some(who) = f.get_mut(4) {
                    let say = |w: &str| {
                        let (n, more) = w.split_at(w.find('[').unwrap_or(w.len()));
                        format!("{}{more}", people.iter().find(|p| p.0 == n.trim()).map_or(n, |p| p.1))
                    };
                    *who = who.split(',').map(say).collect::<Vec<_>>().join(",");
                }
                body += &format!("{indent}{word} {}\n", f.join(" | "));
            }
        }
    }
    Ok((name, about, body))
}

/// What a new project is made of.
#[derive(Clone)]
struct New {
    /// `None` = the first working day after today.
    start: Option<i64>,
    week: [Hours; 7],
    day_minutes: i64,
    exceptions: Vec<Exception>,
    recurring: Vec<Recurring>,
    es: bool,
}

impl New {
    /// `days=Mon-Fri&hours=08:00-12:00 13:00-17:00&country=CO&start=2027-01-11&lang=es`
    fn from(req: &Req) -> Result<New, String> {
        let get = |k: &str| req.param(k).filter(|v| !v.trim().is_empty());
        let mut week = default_week();
        if let Some(d) = get("days") {
            let hours = get("hours").map_or_else(|| Ok(default_week()[1].clone()), |h| parse_hours(&h))?;
            if hours.is_empty() {
                return Err("a working day needs hours, like 08:00-12:00 13:00-17:00".into());
            }
            week = Default::default();
            for d in parse_weekdays(&d)? {
                week[d] = hours.clone();
            }
        }
        let recurring = match get("country") {
            Some(c) => country_holidays(&c).ok_or_else(|| format!("unknown country '{c}'"))?.iter().map(|r| parse_recurring(r)).collect::<Result<_, _>>()?,
            None => vec![],
        };
        let day = week.iter().map(|h| h.iter().map(|(a, b)| (b - a) as i64).sum()).max().unwrap_or(480);
        Ok(New { start: get("start").map(|s| parse_date(&s)).transpose()?, week, day_minutes: day, exceptions: vec![], recurring, es: get("lang").is_some_and(|l| l == "es") })
    }

    /// With the start and the calendar of a project that is there already.
    fn like(self, p: &Project) -> New {
        New { start: Some(p.start), week: p.week.clone(), day_minutes: p.day_minutes, exceptions: p.exceptions.clone(), recurring: p.recurring.clone(), ..self }
    }

    fn build(&self, id: Option<&str>, name: &str) -> Result<Project, String> {
        let (own, body) = match id {
            Some(id) => template(id, self.es).map(|t| (t.0, t.2))?,
            None => (if self.es { "Proyecto nuevo".to_string() } else { "New project".into() }, String::new()),
        };
        let name = clean(name);
        // The length of a day comes first: the durations of the template are in days.
        let mut p = Project::parse(&format!("project {}\nstart 2026-01-01\ndayhours {}\n{body}", if name.is_empty() { &own } else { &name }, self.day_minutes as f64 / 60.0))?;
        p.week = self.week.clone();
        p.exceptions = self.exceptions.clone();
        p.recurring = self.recurring.clone();
        let today = crate::today();
        p.start = today;
        let cal = p.calendar()?;
        p.start = self.start.unwrap_or_else(|| (today + 1..today + 60).find(|d| cal.is_working_day(*d)).unwrap_or(today + 1));
        Ok(p)
    }
}

/// The rows of a small chart: [name, level, first day, last day, 0 task | 1 phase | 2 milestone, critical], in days
/// from the start. Of a long plan, at most `most`: its first levels, in the order of the plan.
fn outline(p: &Project, s: &Schedule, most: usize) -> Vec<String> {
    let mut shown: Vec<usize> = (0..p.tasks.len()).filter(|i| !p.tasks[*i].inactive).collect();
    shown.sort_by_key(|i| (p.tasks[*i].level, *i));
    shown.truncate(most);
    shown.sort_unstable();
    shown
        .into_iter()
        .map(|i| (&p.tasks[i], &s.tasks[i]))
        .map(|(t, x)| format!("[{},{},{},{},{},{}]", js(&t.name), t.level, x.es.div_euclid(DAY) - p.start, finish_day(x) - p.start, if x.summary { 1 } else if x.dur == 0 { 2 } else { 0 }, x.crit))
        .collect()
}

/// How each template turns out with this start and calendar, for the small charts.
fn plans(req: &Req, ctx: &Ctx) -> Result<String, String> {
    let mut new = New::from(req)?;
    if req.param("mine").is_some() {
        new = new.like(&load(&ctx.path())?);
    }
    let mut out = vec![];
    for (id, _) in TEMPLATES {
        let (name, about, _) = template(id, new.es)?;
        let p = new.build(Some(id), "")?;
        let s = schedule(&p)?;
        let rows = outline(&p, &s, usize::MAX);
        out.push(format!(
            r#"{{"id":"{id}","name":{},"about":{},"finish":"{}","people":[{}],"rows":[{}]}}"#,
            js(&name),
            js(&about),
            fmt_date((s.finish - 1).div_euclid(DAY)),
            p.resources.iter().map(|r| js(&r.name)).collect::<Vec<_>>().join(","),
            rows.join(",")
        ));
    }
    Ok(format!(r#"{{"ok":true,"start":"{}","templates":[{}]}}"#, fmt_date(new.build(None, "")?.start), out.join(",")))
}

/// The names of the sample in Spanish.
const SAMPLE_ES: [(&str, &str); 12] = [
    ("Website Launch", "Lanzamiento del sitio web"),
    ("Kickoff", "Arranque"),
    ("Planning & design", "Planeación y diseño"),
    ("Requirements", "Requisitos"),
    ("UX design", "Diseño de la interfaz"),
    ("Build", "Desarrollo"),
    ("Backend API", "Servidor y API"),
    ("Frontend", "Páginas del sitio"),
    ("Content writing", "Redacción de contenido"),
    ("Integration", "Integración"),
    ("QA & fixes", "Pruebas y correcciones"),
    ("Launch", "Lanzamiento"),
];

/// The sample project as if it had started two working days before `today`, and gone to plan since.
/// There is something done, something under way and, ahead, a week with too much work for one person.
/// `rplan demo` always writes the same dates; opened months later, that one is only a list of delays.
pub fn sample(today: i64, es: bool) -> Result<Project, String> {
    let mut p = Project::parse(crate::DEMO)?;
    let works = |d: i64| (1..=5).contains(&weekday(d));
    let by = (1..).map(|n| today - n).filter(|d| works(*d)).nth(1).unwrap_or(today) - p.start;
    let to = |d: i64| (d + by..).find(|d| works(*d)).unwrap_or(d + by);
    p.start += by;
    for e in &mut p.exceptions {
        (e.from, e.to, e.name) = (to(e.from), to(e.to), if es { "Día libre de la empresa" } else { "Company day off" }.into());
    }
    for off in p.resources.iter_mut().flat_map(|r| &mut r.off) {
        *off = (to(off.0), to(off.1));
    }
    for t in &mut p.tasks {
        (t.pct, t.deadline) = (0, t.deadline.map(to));
    }
    p.status = Some(today - 1);
    update_progress(&mut p)?;
    p.status = None;
    if es {
        for name in std::iter::once(&mut p.name).chain(p.tasks.iter_mut().map(|t| &mut t.name)) {
            if let Some((_, own)) = SAMPLE_ES.iter().find(|(en, _)| en == name) {
                *name = own.to_string();
            }
        }
    }
    Ok(p)
}

/// The plan of the tour: the sample, away from the projects of whoever takes it. It is never listed or kept.
fn practice_folder(port: u16) -> PathBuf {
    #[cfg(target_arch = "wasm32")]
    return PathBuf::from(format!(".practice/{port}"));
    #[cfg(not(target_arch = "wasm32"))]
    crate::desktop::home().join("practice").join(port.to_string())
}

pub fn practice_file(port: u16) -> String {
    practice_folder(port).join("practice.plan").to_string_lossy().to_string()
}

fn practice(req: &Req, ctx: &Ctx) -> Result<String, String> {
    end_practice(ctx);
    // Tours that ended with the browser's tab left theirs behind.
    #[cfg(not(target_arch = "wasm32"))]
    for old in std::fs::read_dir(crate::desktop::home().join("practice")).into_iter().flatten().flatten() {
        let age = old.metadata().and_then(|m| m.modified()).ok().and_then(|t| t.elapsed().ok());
        if age.is_some_and(|a| a.as_secs() > 86_400) {
            let _ = std::fs::remove_dir_all(old.path());
        }
    }
    let file = practice_file(ctx.port);
    let p = sample(crate::today(), req.param("lang").is_some_and(|l| l == "es"))?;
    save_noted(&file, &p, "New project", false)?;
    project_json(&p, &file)
}

/// The plan of the tour and the history of what was tried in it.
fn end_practice(ctx: &Ctx) {
    #[cfg(target_arch = "wasm32")]
    {
        let file = practice_file(ctx.port);
        let _ = store::remove(crate::history::history_file(&file));
        let _ = store::remove(&file);
    }
    #[cfg(not(target_arch = "wasm32"))]
    let _ = std::fs::remove_dir_all(practice_folder(ctx.port));
}

/// A folder someone chose, or the one of the open project.
fn folder(req: &Req, ctx: &Ctx) -> Result<PathBuf, String> {
    match req.param("folder").filter(|f| !f.trim().is_empty() && !cfg!(target_arch = "wasm32")) {
        Some(f) if Path::new(&f).is_absolute() => Ok(f.into()),
        Some(f) => Err(format!("“{f}” isn't the full path of a folder")),
        None => Ok(dir_of(&ctx.path())),
    }
}

fn create(req: &Req, ctx: &Ctx) -> Result<String, String> {
    let id = req.param("template").filter(|t| !t.is_empty());
    let name = clean(req.text()?.trim());
    if name.is_empty() {
        return Err("give the project a name".into());
    }
    let mut p = match id.as_deref() {
        Some("sample") => sample(crate::today(), req.param("lang").is_some_and(|l| l == "es"))?,
        id => New::from(req)?.build(id, &name)?,
    };
    let (dir, stem) = (folder(req, ctx)?, safe_file_name(&name));
    // A name nobody typed can get a number; a typed one is never changed behind their back.
    let tries = if req.param("free").is_some() { 99 } else { 1 };
    let free = (1..=tries).map(|n| if n == 1 { (stem.clone(), name.clone()) } else { (format!("{stem} {n}"), format!("{name} {n}")) }).find(|(f, _)| !store::is_file(dir.join(format!("{f}.plan"))));
    let Some((stem, name)) = free else { return Err(format!("{stem}.plan already exists — choose another name")) };
    p.name = name;
    let to = dir.join(format!("{stem}.plan"));
    let to = to.to_string_lossy().to_string();
    save_noted(&to, &p, "New project", false)?;
    let j = project_json(&p, &to)?;
    ctx.switch(to);
    Ok(j)
}

/// Puts a template in the open project, which keeps its name, start, calendar and people.
fn fill(req: &Req, ctx: &Ctx) -> Result<String, String> {
    let path = ctx.path();
    let cur = load(&path)?;
    if !cur.tasks.is_empty() {
        return Err("this project already has tasks — make a new one from the template".into());
    }
    let t = New::from(req)?.like(&cur).build(req.param("template").as_deref(), &cur.name)?;
    let mut p = cur;
    p.tasks = t.tasks;
    for r in t.resources {
        if !p.resources.iter().any(|x| x.name == r.name) {
            p.resources.push(r);
        }
    }
    let p = parse_resolved(&p.serialize(), &path)?;
    save_noted(&path, &p, "Use a template", true)?;
    project_json(&p, &path)
}

/// One line of the list of recent projects: enough to say in words how it's doing.
pub(crate) fn card(path: &str, name: &str, at: u64) -> String {
    let state = if !store::is_file(path) {
        r#""missing":true"#.to_string()
    } else {
        match load(path).and_then(|p| schedule(&p).map(|s| (p, s))) {
            Err(e) => format!(r#""error":{}"#, js(&e)),
            Ok((p, s)) => {
                let work: Vec<_> = p.tasks.iter().zip(&s.tasks).filter(|(t, x)| !x.summary && !t.inactive).collect();
                let base = p.tasks.iter().filter_map(|t| t.baseline()).map(|b| b.finish).max();
                let slip = base.map_or(0, |b| p.calendar().map_or(0, |c| c.work_between(b, s.finish)) / p.day_minutes.max(1));
                format!(
                    r#""title":{},"tasks":{},"done":{},"late":{},"slip":{slip},"progress":{},"start":"{}","finish":"{}","span":{},"rows":[{}]"#,
                    js(&p.name),
                    work.len(),
                    work.iter().filter(|(_, x)| x.done).count(),
                    work.iter().filter(|(_, x)| x.late).count(),
                    s.progress.round(),
                    fmt_date(p.start),
                    fmt_date((s.finish - 1).div_euclid(DAY).max(p.start)),
                    (s.finish - 1).div_euclid(DAY) - p.start + 1,
                    outline(&p, &s, 40).join(",")
                )
            }
        }
    };
    card_frame(path, name, at, &state)
}

pub(crate) fn card_frame(path: &str, name: &str, at: u64, state: &str) -> String {
    let part = |p: Option<&std::ffi::OsStr>| js(&p.unwrap_or_default().to_string_lossy());
    let full = Path::new(path);
    format!(r#"{{"path":{},"file":{},"folder":{},"name":{},"at":{at},{state}}}"#, js(path), part(full.file_name()), part(full.parent().map(|d| d.as_os_str())), js(name))
}

/// In the browser every project is at hand: the ones changed last.
/// (On a computer the list is `desktop::recent`.)
fn recent(ctx: &Ctx) -> Vec<(String, String, u64)> {
    let mut l: Vec<_> = store::list(dir_of(&ctx.path())).into_iter().filter(|e| e.name.to_ascii_lowercase().ends_with(".plan")).map(|e| (e.path, e.name.trim_end_matches(".plan").to_string(), e.modified_ms)).collect();
    l.sort_by_key(|e| std::cmp::Reverse(e.2));
    l.truncate(12);
    l
}

pub fn route(req: &Req, ctx: &Ctx) -> Option<Resp> {
    let what = req.path.strip_prefix("/api/start/")?;
    Some(match (req.method.as_str(), what) {
        ("GET", "recent") => Resp::json(200, format!(r#"{{"ok":true,"recent":[{}]}}"#, recent(ctx).iter().map(|(p, n, at)| card(p, n, *at)).collect::<Vec<_>>().join(","))),
        ("GET", "plans") => reply(plans(req, ctx)),
        ("POST", "create") => reply(create(req, ctx)),
        ("POST", "practice") => reply(practice(req, ctx)),
        ("POST", "practice-end") => {
            end_practice(ctx);
            Resp::json(200, r#"{"ok":true}"#.into())
        }
        ("POST", "fill") => match stale(req, &ctx.path()) {
            Some(r) => r,
            None => reply(fill(req, ctx)),
        },
        _ => return None,
    })
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::schedule::{level, loads};

    fn ctx() -> (Ctx, PathBuf) {
        let dir = std::env::temp_dir().join(format!("rplan-start-{}", crate::server::new_token()));
        std::fs::create_dir_all(&dir).unwrap();
        std::fs::write(dir.join("Open.plan"), "project Open\nstart 2027-02-01\nweek Sat 08:00-12:00\ndayhours 7\nresource Ana\n").unwrap();
        (Ctx::new(&dir.join("Open.plan").to_string_lossy(), 7999, "t".into()), dir)
    }
    fn ask(c: &Ctx, method: &str, what: &str, query: &str, body: &str) -> (u16, String) {
        let r = route(&Req { method: method.into(), path: format!("/api/start/{what}"), query: query.replace(' ', "%20"), headers: vec![], body: body.as_bytes().to_vec() }, c).unwrap();
        (r.code, String::from_utf8(r.body).unwrap())
    }

    #[test]
    fn every_template_is_a_clean_plan_in_both_languages() {
        for (id, raw) in TEMPLATES {
            for es in [false, true] {
                let new = New { start: Some(parse_date("2027-01-11").unwrap()), week: default_week(), day_minutes: 480, exceptions: vec![], recurring: country_holidays("CO").unwrap().iter().map(|r| parse_recurring(r).unwrap()).collect(), es };
                let p = new.build(Some(id), "").unwrap_or_else(|e| panic!("{id}: {e}"));
                let s = schedule(&p).unwrap();
                assert!((20..=30).contains(&p.tasks.len()), "{id}: {} tasks", p.tasks.len());
                assert!(!p.serialize().contains("=="), "{id}: both languages at once");
                // Everything is linked, ends in a milestone, and nobody is in two places at once.
                for (t, x) in p.tasks.iter().zip(&s.tasks).filter(|(_, x)| !x.summary) {
                    assert!(!t.deps.is_empty() || x.es.div_euclid(DAY) <= p.start + 3, "{id}: “{}” hangs loose", t.name);
                    assert!(t.dur == 0 || !t.who.is_empty() || t.note.is_empty(), "{id}");
                    for a in &t.who {
                        assert!(p.resources.iter().any(|r| r.name == a.name), "{id}: who is {}?", a.name);
                    }
                }
                assert!(p.tasks.iter().any(|t| t.dur == 0 && !t.deps.is_empty()), "{id}: no milestone");
                for l in loads(&p, &s) {
                    assert_eq!(l.over_days, 0, "{id}: {} is over-booked", l.name);
                }
                assert!(!s.tasks.iter().any(|x| x.conflict || x.late), "{id}");
            }
            assert!(raw.lines().filter(|l| l.trim_start().starts_with("task ")).all(|l| l.split('|').nth(1).unwrap().contains("==")), "{id}: a task without its Spanish name");
        }
    }

    #[test]
    fn creates_with_the_calendar_asked_for_and_never_over_a_file() {
        let (c, dir) = ctx();
        let (code, j) = ask(&c, "POST", "create", "template=website&lang=es&start=2027-01-10&days=Mon-Sat&hours=07:00-12:00 13:00-16:00&country=CO", "Sitio: Ana");
        assert_eq!(code, 200, "{j}");
        let text = std::fs::read_to_string(dir.join("Sitio- Ana.plan")).unwrap();
        for has in ["project Sitio: Ana\n", "start 2027-01-10\n", "week Mon-Sat 07:00-12:00 13:00-16:00\n", "Reunión de arranque | 1d", "holiday every", "resource Líder del proyecto"] {
            assert!(text.contains(has), "{has}: {text}");
        }
        assert!(c.path().ends_with("Sitio- Ana.plan"));
        let (code, j) = ask(&c, "POST", "create", "", "Sitio: Ana");
        assert!(code == 400 && j.contains("already exists"), "{j}");
        assert_eq!(std::fs::read_to_string(dir.join("Sitio- Ana.plan")).unwrap(), text);
        // A suggested name gets a number instead.
        assert_eq!(ask(&c, "POST", "create", "free=1", "Sitio: Ana").0, 200);
        assert!(std::fs::read_to_string(dir.join("Sitio- Ana 2.plan")).unwrap().starts_with("project Sitio: Ana 2\n"));
        assert_eq!(ask(&c, "POST", "create", "template=sample", "Sample").0, 200);
        // Without a date: the next working day. In another folder, which is made.
        let to = dir.join("deeper").join("still");
        let (code, j) = ask(&c, "POST", "create", &format!("folder={}", to.display()), "Plain");
        assert_eq!(code, 200, "{j}");
        let p = Project::parse(&std::fs::read_to_string(to.join("Plain.plan")).unwrap()).unwrap();
        assert!(p.tasks.is_empty() && p.start > crate::today() && (1..=5).contains(&weekday(p.start)));
        for (q, name) in [("", " "), ("template=nope", "X"), ("folder=relative/here", "X"), ("country=ZZ", "X"), ("days=Mon&hours=off", "X"), ("start=2027-02-30", "X")] {
            assert_eq!(ask(&c, "POST", "create", q, name).0, 400, "{q}");
        }
    }

    #[test]
    fn the_tour_has_a_plan_of_its_own_that_leaves_nothing_behind() {
        let (c, d) = ctx();
        let port = 7000 + std::process::id() as u16 % 900;
        let c = Ctx::new(&c.path(), port, "t".into());
        let before = std::fs::read_to_string(d.join("Open.plan")).unwrap();
        let (code, j) = ask(&c, "POST", "practice", "lang=es", "");
        assert_eq!(code, 200, "{j}");
        assert!(j.contains("Lanzamiento del sitio web"));
        let on_it = |method: &str, path: &str, body: &str| {
            let r = crate::server::answer(&Req { method: method.into(), path: path.into(), query: String::new(), headers: vec![("X-Rplan-Practice".into(), "1".into())], body: body.as_bytes().to_vec() }, &c);
            (r.code, String::from_utf8_lossy(&r.body).to_string())
        };
        let (code, j) = on_it("POST", "/api/save", "project Mine\nstart 2027-02-01\ntask 1 | Try | 3d\n");
        assert!(code == 200 && j.contains(r#""name":"Mine""#), "{j}");
        assert!(on_it("GET", "/api/project", "").1.contains("Try"));
        assert_eq!(std::fs::read_to_string(d.join("Open.plan")).unwrap(), before, "the open project isn't touched");
        assert!(c.path().ends_with("Open.plan"), "and it is still the open one");
        assert_eq!(ask(&c, "POST", "practice-end", "", "").0, 200);
        assert!(!practice_folder(port).exists());
        assert_eq!(on_it("GET", "/api/project", "").0, 410);
        std::fs::remove_dir_all(d).unwrap();
    }

    #[test]
    fn the_chart_of_a_long_plan_keeps_its_first_levels() {
        let text: String = (0..30).map(|i| format!("task {} | Phase {i} | 1d\n  task {} | Part {i} | 2d\n", i * 2 + 1, i * 2 + 2)).collect();
        let p = Project::parse(&format!("project Long\nstart 2027-02-01\n{text}")).unwrap();
        let s = schedule(&p).unwrap();
        let rows = outline(&p, &s, 40);
        assert_eq!(rows.len(), 40);
        assert_eq!(rows.iter().filter(|r| r.starts_with(r#"["Phase"#)).count(), 30, "every phase, and the first parts");
        assert!(rows[0].starts_with(r#"["Phase 0",0,0,1,1,"#) && rows[1].starts_with(r#"["Part 0",1,0,1,0,"#), "{rows:?}");
        assert_eq!(outline(&p, &s, usize::MAX).len(), 60);
    }

    #[test]
    fn a_template_fills_an_empty_project_and_keeps_its_calendar() {
        let (c, _) = ctx();
        assert_eq!(ask(&c, "POST", "fill", "template=event", "").0, 200);
        let p = load(&c.path()).unwrap();
        assert_eq!((p.name.as_str(), p.day_minutes, fmt_date(p.start)), ("Open", 420, "2027-02-01".to_string()));
        assert!(p.week[6].len() == 1 && p.tasks.len() > 20 && p.resources[0].name == "Ana");
        let (code, j) = ask(&c, "POST", "fill", "template=event", "");
        assert!(code == 400 && j.contains("already has tasks"), "{j}");
    }

    #[test]
    fn the_sample_is_a_plan_under_way_whatever_the_day() {
        let monday = parse_date("2027-03-01").unwrap();
        for today in monday..monday + 7 {
            let (p, es) = (sample(today, false).unwrap(), sample(today, true).unwrap());
            assert!(p.name != es.name && p.tasks.iter().zip(&es.tasks).all(|(a, b)| a.name != b.name && a.pct == b.pct), "every name in Spanish");
            assert_eq!(schedule(&p).unwrap().finish, schedule(&Project::parse(&es.serialize()).unwrap()).unwrap().finish);
            assert_eq!(fmt_date(p.start), ["2027-02-25", "2027-02-26", "2027-03-01", "2027-03-02", "2027-03-03", "2027-03-04", "2027-03-04"][(today - monday) as usize]);
            assert!(!level(&mut p.clone()).unwrap().is_empty(), "someone has too much ahead");
            let (s, now) = (schedule(&p).unwrap(), (today - 1) * DAY);
            assert!(p.tasks.iter().any(|t| t.pct == 100) && p.tasks.iter().any(|t| (1..100).contains(&t.pct)) && p.tasks.iter().any(|t| t.pct == 0));
            for (t, x) in p.tasks.iter().zip(&s.tasks).filter(|(_, x)| !x.summary) {
                assert!(t.pct == 100 || x.ef > now, "{} is behind on day {today}", t.name);
                assert!(!x.late && t.deadline.is_none_or(|d| d > today), "{}", t.name);
            }
        }
    }

    #[test]
    fn previews_say_when_each_template_would_finish() {
        let (c, _) = ctx();
        let (code, j) = ask(&c, "GET", "plans", "lang=es&start=2027-01-11", "");
        assert_eq!(code, 200, "{j}");
        assert!(j.starts_with(r#"{"ok":true,"start":"2027-01-11","templates":[{"id":"website","name":"Lanzamiento de un sitio web""#), "{}", &j[..200]);
        assert_eq!(j.matches(r#""finish":"2027-"#).count(), 8);
    }

    #[test]
    fn a_recent_project_says_how_it_is_doing() {
        let (c, dir) = ctx();
        let f = dir.join("Late.plan").to_string_lossy().to_string();
        std::fs::write(&f, "project Late one\nstart 2027-02-01\ntask 1 | A | 1d | | | 100\ntask 2 | B | 9d | 1 | | 0 | deadline=2027-02-03\n").unwrap();
        let j = card(&f, "x", 5);
        assert!(j.contains(r#""title":"Late one","tasks":2,"done":1,"late":1"#) && j.contains(r#""finish":"2027-02-12""#), "{j}");
        assert!(card(&dir.join("gone.plan").to_string_lossy(), "Gone", 5).contains(r#""name":"Gone","at":5,"missing":true"#));
        std::fs::write(&f, "task nonsense").unwrap();
        assert!(card(&f, "x", 5).contains(r#""error":"#));
        drop(c);
    }
}
