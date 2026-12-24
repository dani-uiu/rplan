//! GanttProject files (`.gan`). It plans in whole days, links point from the predecessor to
//! the task that waits, and pay rates are per day.

use super::xml::{esc, Attrs, Ev, Reader};
use super::table::person;
use super::notes::Note;
use super::{keep_dates, lost, ALWAYS};
use crate::calendar::*;
use crate::model::*;
use crate::schedule::Schedule;
use std::collections::HashMap;
use std::fmt::Write;

const DAYS: [&str; 7] = ["sun", "mon", "tue", "wed", "thu", "fri", "sat"];
/// Their priorities 0–4: low, normal, high, lowest, highest.
const PRIORITY: [u32; 5] = [300, 500, 700, 100, 900];

pub fn import(src: &str) -> Result<(Project, Vec<Note>), String> {
    let mut p = Project::default();
    let mut notes = vec![];
    let dm = p.day_minutes;
    let hours = p.week[1].clone();
    let mut open: Vec<usize> = vec![];
    let mut listed: Vec<Option<i64>> = vec![];
    let mut links: Vec<(u32, Dep)> = vec![];
    let mut columns: HashMap<String, (String, bool)> = HashMap::new();
    let mut staff: HashMap<String, usize> = HashMap::new();
    let mut work: Vec<(u32, String, f64)> = vec![];
    let mut old: Vec<(usize, u32, i64, i64)> = vec![];
    let (mut state, mut states) = (0usize, 0usize);
    let mut manual_cost = false;
    let (mut tag, mut text) = (String::new(), String::new());
    let mut resource: Option<usize> = None;
    let whole = |a: Attrs, k: &str| a.get(k).and_then(|v| v.trim().parse::<f64>().ok()).filter(|v| v.is_finite() && v.abs() < 20_000.0);
    let mut r = Reader::new(src);
    while let Some(e) = r.next()? {
        match e {
            Ev::Open("project", a, _) => p.name = a.get("name").unwrap_or_default().into_owned(),
            Ev::Open("default-week", a, _) => {
                // 1 marks a day off.
                for (d, k) in DAYS.iter().enumerate() {
                    p.week[d] = if a.get(k).is_some_and(|v| v == "1") { vec![] } else { hours.clone() };
                }
                if p.week.iter().all(Vec::is_empty) {
                    p.week = default_week();
                }
            }
            Ev::Open("date", a, empty) => {
                let (Some(m), Some(d)) = (a.num::<i64>("month"), a.num::<i64>("date")) else { continue };
                let kind = a.get("type").unwrap_or_default();
                if kind == "NEUTRAL" || !(1..=12).contains(&m) || !(1..=31).contains(&d) {
                    continue;
                }
                match a.num::<i64>("year") {
                    Some(y) => {
                        if let Ok(day) = parse_date(&format!("{y}-{m}-{d}")) {
                            p.exceptions.push(Exception { from: day, to: day, name: String::new(), hours: if kind == "WORKING_DAY" { hours.clone() } else { vec![] } });
                            tag = if empty { String::new() } else { "date".into() };
                        }
                    }
                    None => {
                        p.recurring.push(Recurring { rule: Rule::Fixed { month: m as u8, day: d as u8 }, shift: Shift::None, name: String::new() });
                        tag = if empty { String::new() } else { "yearly".into() };
                    }
                }
                text.clear();
            }
            Ev::Open("taskproperty", a, _) if a.get("type").is_some_and(|t| t == "custom") => {
                if let (Some(id), Some(name)) = (a.get("id"), a.get("name")) {
                    let kind = match a.get("valuetype").as_deref() {
                        Some("int" | "double") => "number",
                        Some("date") => "date",
                        Some("boolean") => "flag",
                        _ => "text",
                    };
                    let name = clean_field(&name);
                    if !name.is_empty() {
                        columns.insert(id.into_owned(), (name.clone(), kind == "flag"));
                        p.fields.push(FieldDef { name, kind: kind.into(), values: vec![] });
                    }
                }
            }
            Ev::Open("task", a, empty) => {
                let id = a.num("id").ok_or("the file has a task without an id")?;
                let days = whole(a, "duration").unwrap_or(1.0).max(0.0);
                let stone = a.get("meeting").is_some_and(|v| v == "true");
                let mut t = Task::new(id, &clean(&a.get("name").unwrap_or_default()), if stone { 0 } else { (days * dm as f64) as i64 });
                t.level = open.len();
                t.pct = whole(a, "complete").unwrap_or(0.0).clamp(0.0, 100.0) as u8;
                if let Some(x) = a.num::<usize>("priority").and_then(|k| PRIORITY.get(k)) {
                    t.priority = *x;
                }
                if let Some(d) = a.get("thirdDate").or(a.get("third-date")).and_then(|d| parse_date(&d).ok()) {
                    t.constraint = Constraint::Snet(d * DAY);
                }
                if a.get("cost-calculated").is_some_and(|v| v == "false") {
                    t.cost = whole_money(a).unwrap_or(0.0);
                    manual_cost |= t.cost > 0.0;
                }
                listed.push(a.get("start").and_then(|d| parse_date(&d).ok()));
                if !empty {
                    open.push(p.tasks.len());
                }
                p.tasks.push(t);
            }
            Ev::Close("task") => {
                open.pop();
            }
            Ev::Open("notes", _, false) => {
                tag = "notes".into();
                text.clear();
            }
            Ev::Open("depend", a, _) => {
                let (Some(&i), Some(to)) = (open.last(), a.num("id")) else { continue };
                let kind = match a.num("type") {
                    Some(1) => Link::SS,
                    Some(3) => Link::FF,
                    Some(4) => Link::SF,
                    _ => Link::FS,
                };
                let lag = (whole(a, "difference").unwrap_or(0.0) * dm as f64) as i64;
                links.push((to, Dep { id: p.tasks[i].id, kind, lag, elapsed: false, pct: None }));
            }
            Ev::Open("customproperty", a, _) => {
                let (Some(&i), Some((name, flag)), Some(v)) = (open.last(), a.get("taskproperty-id").and_then(|k| columns.get(&*k)), a.get("value")) else { continue };
                let v = if *flag { if v == "true" { "yes".into() } else { String::new() } } else { clean(&v) };
                if !v.is_empty() {
                    p.tasks[i].fields.push((name.clone(), v));
                }
            }
            Ev::Open("resource", a, _) => {
                let mut x = Resource::new(&person(&a.get("name").unwrap_or_default()));
                if x.name.is_empty() {
                    x.name = format!("Resource {}", p.resources.len() + 1);
                }
                while p.resources.iter().any(|r| r.name == x.name) {
                    x.name.push_str(" (2)");
                }
                x.email = clean(&a.get("contacts").unwrap_or_default());
                staff.insert(a.get("id").unwrap_or_default().into_owned(), p.resources.len());
                resource = Some(p.resources.len());
                p.resources.push(x);
            }
            Ev::Open("rate", a, _) => {
                if let Some(i) = resource {
                    p.resources[i].rate = (a.num::<f64>("value").filter(|v| v.is_finite() && *v >= 0.0).unwrap_or(0.0) * 60.0 / dm as f64 * 1e4).round() / 1e4;
                }
            }
            Ev::Open("allocation", a, _) => {
                if let (Some(t), Some(x)) = (a.num("task-id"), a.get("resource-id")) {
                    work.push((t, x.into_owned(), whole(a, "load").unwrap_or(100.0)));
                }
            }
            Ev::Open("vacation", a, _) => {
                let day = |k: &str| a.get(k).and_then(|d| parse_date(&d).ok());
                if let (Some(&i), Some(from), Some(to)) = (a.get("resourceid").and_then(|k| staff.get(&*k)), day("start"), day("end")) {
                    p.resources[i].off.push((from, to.max(from)));
                }
            }
            Ev::Open("previous-tasks", _, _) => {
                state = states;
                states += 1;
            }
            Ev::Open("previous-task", a, _) => {
                if let (Some(id), Some(d), Some(n)) = (a.num("id"), a.get("start").and_then(|d| parse_date(&d).ok()), whole(a, "duration")) {
                    old.push((state, id, d, if a.get("meeting").is_some_and(|m| m == "true") { 0 } else { (n.max(0.0) * dm as f64) as i64 }));
                }
            }
            Ev::Text(t) if !tag.is_empty() => text.push_str(&t),
            Ev::Close("date") => {
                let name = clean(&text);
                match std::mem::take(&mut tag).as_str() {
                    "date" => if let Some(e) = p.exceptions.last_mut() { e.name = name },
                    "yearly" => if let Some(e) = p.recurring.last_mut() { e.name = name },
                    _ => {}
                }
            }
            Ev::Close("notes") => {
                tag.clear();
                if let Some(&i) = open.last() {
                    p.tasks[i].note = clean(&text);
                }
            }
            _ => {}
        }
    }
    if p.tasks.is_empty() {
        return Err("this GanttProject file has no tasks".into());
    }
    let mut at: HashMap<u32, usize> = HashMap::new();
    for (i, t) in p.tasks.iter().enumerate() {
        at.entry(t.id).or_insert(i);
    }
    for (to, d) in links {
        if let Some(&i) = at.get(&to) {
            p.tasks[i].deps.push(d);
        }
    }
    for (t, x, load) in work {
        if let (Some(&i), Some(&k)) = (at.get(&t), staff.get(&x)) {
            let name = &p.resources[k].name;
            if !p.tasks[i].who.iter().any(|a| a.name == *name) && load > 0.0 {
                p.tasks[i].who.push(Assign::person(name, (load.round() as u32).clamp(1, 1000)));
            }
        }
    }
    // A phase's progress comes from its tasks.
    let phases = p.summary_flags();
    p.tasks.iter_mut().zip(phases).filter(|x| x.1).for_each(|(t, _)| t.pct = 0);
    p.start = listed.iter().flatten().min().copied().unwrap_or_else(crate::today);
    let cal = p.calendar()?;
    for (n, id, d, len) in old {
        if let Some(&i) = at.get(&id).filter(|_| n < BASELINES) {
            let start = cal.next_work(d * DAY);
            p.tasks[i].baselines[n] = Some(Baseline { start, finish: if len > 0 { cal.add(start, len) } else { start }, cost: 0.0, work: 0 });
        }
    }
    let n = keep_dates_sound(&mut p, &listed, &mut notes)?;
    if n > 0 {
        notes.push(Note::new("dates-later", vec![n.into()]));
    }
    if manual_cost && p.resources.iter().any(|r| r.rate > 0.0) {
        notes.push(Note::plain("gan-costs"));
    }
    Ok((p, notes))
}

/// Loops and wrong links have to go before the dates can be compared.
fn keep_dates_sound(p: &mut Project, listed: &[Option<i64>], notes: &mut Vec<Note>) -> Result<usize, String> {
    super::finish(p, notes)?;
    keep_dates(p, listed)
}

fn whole_money(a: Attrs) -> Option<f64> {
    a.num::<f64>("cost-manual-value").filter(|v| v.is_finite() && *v >= 0.0)
}

pub fn export(p: &Project, s: &Schedule) -> Result<(Vec<u8>, Vec<Note>), String> {
    let (cal, dm) = (p.calendar()?, p.day_minutes);
    let flags = p.summary_flags();
    let mut o = String::new();
    let _ = write!(o, "<?xml version=\"1.0\" encoding=\"UTF-8\"?>\n<project name=\"{}\" company=\"\" webLink=\"\" view-date=\"{}\" view-index=\"0\" gantt-divider-location=\"400\" resource-divider-location=\"300\" version=\"3.3.3300\" locale=\"en\">\n<description/>\n<view zooming-state=\"default:2\" id=\"gantt-chart\"/>\n<view id=\"resource-table\"/>\n<calendars><day-types><day-type id=\"0\"/><day-type id=\"1\"/><default-week id=\"1\" name=\"default\"", esc(&p.name), fmt_date(p.start));
    for (d, k) in DAYS.iter().enumerate() {
        let _ = write!(o, " {k}=\"{}\"", p.week[d].is_empty() as u8);
    }
    o.push_str("/><only-show-weekends value=\"false\"/><overriden-day-types/><days/></day-types>");
    // Fixed yearly dates stay yearly; the others are written out for the plan's years.
    let (fixed, moving): (Vec<Recurring>, Vec<Recurring>) = p.recurring.iter().cloned().partition(|r| matches!(r.rule, Rule::Fixed { .. }) && r.shift == Shift::None);
    let mut date = |y: String, m: i64, d: i64, kind: &str, name: &str| {
        let _ = write!(o, "<date year=\"{y}\" month=\"{m}\" date=\"{d}\" type=\"{kind}\">{}</date>", esc(name));
    };
    for r in &fixed {
        if let Rule::Fixed { month, day } = r.rule {
            date(String::new(), month as i64, day as i64, "HOLIDAY", &r.name);
        }
    }
    let years = civil_from_days(p.start).0..=civil_from_days(s.finish.div_euclid(DAY)).0 + 1;
    for e in p.exceptions.iter().cloned().chain(expand_recurring(&moving, years)) {
        for d in e.from..=e.to.min(e.from + 1000) {
            let (y, m, day) = civil_from_days(d);
            date(y.to_string(), m, day, if e.hours.is_empty() { "HOLIDAY" } else { "WORKING_DAY" }, &e.name);
        }
    }
    o.push_str("</calendars>\n<tasks empty-milestones=\"true\"><taskproperties>");
    for (i, (n, k)) in [("type", "icon"), ("priority", "icon"), ("info", "icon"), ("name", "text"), ("begindate", "date"), ("enddate", "date"), ("duration", "int"), ("completion", "int"), ("coordinator", "text"), ("predecessorsr", "text")].iter().enumerate() {
        let _ = write!(o, "<taskproperty id=\"tpd{i}\" name=\"{n}\" type=\"default\" valuetype=\"{k}\"/>");
    }
    for (i, f) in p.fields.iter().enumerate() {
        let k = match f.kind.as_str() { "number" => "double", "date" => "date", "flag" => "boolean", _ => "text" };
        let _ = write!(o, "<taskproperty id=\"tpc{i}\" name=\"{}\" type=\"custom\" valuetype=\"{k}\"/>", esc(&f.name));
    }
    o.push_str("</taskproperties>\n");
    let mut next: HashMap<u32, Vec<(u32, &Dep, bool)>> = HashMap::new();
    let mut parts = false;
    for (i, t) in p.tasks.iter().enumerate() {
        // Held back by more than its links: GanttProject may not pull it forward.
        let held = t.constraint != Constraint::Asap || t.delay > 0 || t.actual_start.is_some() || p.status.is_some();
        for d in &t.deps {
            parts |= d.elapsed || d.pct.is_some() || d.lag % dm != 0;
            next.entry(d.id).or_default().push((t.id, d, held));
        }
        parts |= !flags[i] && s.tasks[i].dur % dm != 0;
    }
    let whole = |m: i64| (m + dm - 1).div_euclid(dm);
    let mut depth = 0;
    for (i, t) in p.tasks.iter().enumerate() {
        let sc = &s.tasks[i];
        while depth > t.level {
            o.push_str("</task>");
            depth -= 1;
        }
        let stone = !flags[i] && sc.ef == sc.es;
        let len = if stone { 0 } else if t.elapsed { whole(cal.work_between(sc.es, sc.ef)).max(1) } else { whole(sc.span).max(1) };
        let _ = write!(o, "<task id=\"{}\" name=\"{}\" color=\"{}\" meeting=\"{stone}\" start=\"{}\" duration=\"{len}\" complete=\"{:.0}\"", t.id, esc(&t.name), if sc.crit { "#c8460c" } else { "#1a7f8f" }, fmt_date(cal.next_work(sc.es).div_euclid(DAY)), sc.pct);
        if let Constraint::Snet(d) = t.constraint {
            let _ = write!(o, " thirdDate=\"{}\" thirdDate-constraint=\"1\"", fmt_date(d.div_euclid(DAY)));
        }
        let near = (0..5).min_by_key(|&k| PRIORITY[k].abs_diff(t.priority)).unwrap_or(1);
        if near != 1 {
            let _ = write!(o, " priority=\"{near}\"");
        }
        if t.cost > 0.0 {
            let _ = write!(o, " cost-manual-value=\"{}\" cost-calculated=\"false\"", fmt_num(if flags[i] { t.cost } else { sc.cost }));
        }
        o.push_str(" expand=\"true\">");
        if !t.note.is_empty() {
            let _ = write!(o, "<notes><![CDATA[{}]]></notes>", t.note.replace("]]>", "]] >"));
        }
        for (to, d, held) in next.get(&t.id).into_iter().flatten() {
            let kind = match d.kind { Link::SS => 1, Link::FS => 2, Link::FF => 3, Link::SF => 4 };
            let lag = match d.pct {
                Some(x) => (sc.span * x as i64 / 100) as f64 / dm as f64,
                None => d.lag as f64 / if d.elapsed { 1440.0 } else { dm as f64 },
            };
            let _ = write!(o, "<depend id=\"{to}\" type=\"{kind}\" difference=\"{}\" hardness=\"{}\"/>", lag.round() as i64, if *held { "Rubber" } else { "Strong" });
        }
        for (k, f) in p.fields.iter().enumerate() {
            if let Some(v) = t.field(&f.name) {
                let _ = write!(o, "<customproperty taskproperty-id=\"tpc{k}\" value=\"{}\"/>", if f.kind == "flag" { "true".into() } else { esc(v) });
            }
        }
        depth = t.level + 1;
    }
    o.push_str(&"</task>".repeat(depth));
    o.push_str("</tasks>\n<resources>");
    let all = p.all_resources();
    for (i, r) in all.iter().enumerate() {
        let _ = write!(o, "<resource id=\"{i}\" name=\"{}\" function=\"Default:0\" contacts=\"{}\" phone=\"\">", esc(&r.name), esc(&r.email));
        if r.rate > 0.0 && r.kind == ResKind::Work {
            let _ = write!(o, "<rate name=\"standard\" value=\"{}\"/>", fmt_num(r.rate * dm as f64 / 60.0));
        }
        o.push_str("</resource>");
    }
    o.push_str("</resources>\n<allocations>");
    for t in &p.tasks {
        for (k, a) in t.who.iter().enumerate() {
            if let Some(r) = all.iter().position(|r| r.name == a.name) {
                let _ = write!(o, "<allocation task-id=\"{}\" resource-id=\"{r}\" function=\"Default:0\" responsible=\"{}\" load=\"{}.0\"/>", t.id, k == 0, a.units);
            }
        }
    }
    o.push_str("</allocations>\n<vacations>");
    for (i, r) in all.iter().enumerate() {
        for (a, b) in &r.off {
            let _ = write!(o, "<vacation start=\"{}\" end=\"{}\" resourceid=\"{i}\"/>", fmt_date(*a), fmt_date(*b));
        }
    }
    o.push_str("</vacations>\n<previous>");
    for n in 0..BASELINES {
        if p.tasks.iter().any(|t| t.baselines[n].is_some()) {
            let _ = write!(o, "<previous-tasks name=\"{}\">", if n == 0 { "Baseline".into() } else { format!("Baseline {n}") });
            for (i, t) in p.tasks.iter().enumerate() {
                if let Some(b) = &t.baselines[n] {
                    let _ = write!(o, "<previous-task id=\"{}\" start=\"{}\" duration=\"{}\" meeting=\"{}\" super=\"{}\"/>", t.id, fmt_date(b.start.div_euclid(DAY)), whole(cal.work_between(b.start, b.finish)), b.start == b.finish, flags[i]);
                }
            }
            o.push_str("</previous-tasks>");
        }
    }
    o.push_str("</previous>\n<roles roleset-name=\"Default\"/>\n</project>\n");
    let mut gone: Vec<(&'static str, bool)> = ALWAYS.iter().filter(|k| **k != "extra-baselines").map(|k| (*k, false)).collect();
    gone.push(("people-calendars", false));
    gone.push(("deadlines", p.tasks.iter().any(|t| t.deadline.is_some())));
    gone.push(("constraints", p.tasks.iter().any(|t| !matches!(t.constraint, Constraint::Asap | Constraint::Snet(_)))));
    gone.push(("materials", all.iter().any(|r| r.kind != ResKind::Work)));
    let mut notes = lost(p, &gone);
    if parts {
        notes.push(Note::plain("gan-whole-days"));
    }
    Ok((o.into_bytes(), notes))
}
