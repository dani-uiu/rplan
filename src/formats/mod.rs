//! Every file format other than `.plan` and Microsoft Project XML: bytes in, bytes out, so it
//! all runs in the browser too.
//!
//! `import` looks at the contents first and at the name second. Whatever can't be brought over
//! is said in `notes`, in words a person can use.

pub mod api;
mod csv;
mod gan;
mod ics;
mod json;
pub mod notes;
pub mod table;
mod text;
mod values;
mod xer;
mod xlsx;
mod xml;
mod zip;

use crate::calendar::*;
use crate::model::*;
use crate::schedule::{schedule, Schedule};
use crate::{mspdi, pod, server};
use std::collections::{HashMap, HashSet};
use notes::{sample, Arg, Note};
pub use table::{Options, TableInfo};

#[derive(Debug)]
pub struct Imported {
    pub project: Project,
    /// What the person should know: what was assumed, changed or left out.
    pub notes: Vec<Note>,
    /// Id of the format, as in `list`.
    pub format: &'static str,
    /// For tables: the columns and what each was taken for.
    pub table: Option<TableInfo>,
    /// For files with several projects.
    pub choices: Vec<Choice>,
}

#[derive(Debug, Clone)]
pub struct Choice {
    pub id: String,
    pub name: String,
    pub tasks: usize,
}

#[derive(Debug)]
pub struct File {
    pub name: String,
    pub mime: &'static str,
    pub bytes: Vec<u8>,
    /// What this format can't hold.
    pub notes: Vec<Note>,
}

pub struct Format {
    pub id: &'static str,
    pub label: &'static str,
    pub extensions: &'static [&'static str],
    pub import: bool,
    pub export: bool,
    pub about: &'static str,
}

const FORMATS: &[Format] = &[
    Format { id: "xlsx", label: "Excel workbook", extensions: &["xlsx", "xlsm", "xltx"], import: true, export: true, about: "Tasks, people and a Gantt drawn in cells, for people who work in Excel. Reads any sheet with a header row." },
    Format { id: "csv", label: "CSV table", extensions: &["csv", "txt"], import: true, export: true, about: "A plain table of tasks that every spreadsheet and most planning tools read and write." },
    Format { id: "tsv", label: "Tab-separated table", extensions: &["tsv", "tab"], import: true, export: true, about: "The same table separated by tabs, ready to paste into a spreadsheet." },
    Format { id: "xml", label: "Microsoft Project XML", extensions: &["xml"], import: true, export: true, about: "For Microsoft Project and ProjectLibre, with calendars, people, costs and baselines." },
    Format { id: "pod", label: "ProjectLibre file", extensions: &["pod"], import: true, export: false, about: "A project saved by ProjectLibre." },
    Format { id: "xer", label: "Primavera P6 XER", extensions: &["xer"], import: true, export: true, about: "For Oracle Primavera P6: WBS, activities, relationships, calendars, resources and activity codes." },
    Format { id: "gan", label: "GanttProject", extensions: &["gan"], import: true, export: true, about: "For the free program GanttProject. It plans in whole days." },
    Format { id: "ics", label: "Calendar (iCalendar)", extensions: &["ics"], import: false, export: true, about: "Tasks, milestones and deadlines as all-day events for Google Calendar, Outlook or Apple Calendar." },
    Format { id: "mermaid", label: "Mermaid Gantt", extensions: &["mmd", "mermaid"], import: false, export: true, about: "A Gantt chart as text for GitHub, GitLab, Notion or Obsidian pages." },
    Format { id: "md", label: "Markdown status table", extensions: &["md", "markdown"], import: false, export: true, about: "A short status report with a table, for a wiki, an issue or a message." },
    Format { id: "json", label: "JSON", extensions: &["json"], import: true, export: true, about: "The whole project with its calculated dates, for scripts and other programs." },
    Format { id: "html", label: "Web page", extensions: &["html", "htm"], import: false, export: true, about: "A Gantt chart that opens in any browser, to share or print." },
    Format { id: "plan", label: "rplan project", extensions: &["plan"], import: true, export: true, about: "rplan's own plain-text file, with nothing left out." },
];

pub fn list() -> &'static [Format] {
    FORMATS
}

/// The format for an id (`xlsx`) or a file name's extension.
pub fn by_name(name: &str) -> Option<&'static Format> {
    let n = name.trim().to_ascii_lowercase();
    FORMATS.iter().find(|f| f.id == n).or_else(|| FORMATS.iter().find(|f| f.extensions.contains(&extension(&n).as_str())))
}

fn extension(name: &str) -> String {
    name.rsplit(['/', '\\']).next().unwrap_or("").rsplit_once('.').map(|x| x.1.trim().to_ascii_lowercase()).unwrap_or_default()
}

fn stem(name: &str) -> String {
    let base = name.rsplit(['/', '\\']).next().unwrap_or("");
    let s = clean(base.rsplit_once('.').map_or(base, |x| x.0)).replace('_', " ");
    if s.trim().is_empty() { "Imported project".into() } else { s.trim().to_string() }
}

/// "1 task", "3 tasks"
fn plural(n: usize, one: &str, many: &str) -> String {
    format!("{n} {}", if n == 1 { one } else { many })
}

// ---------- import ----------

pub fn import(name: &str, bytes: &[u8]) -> Result<Imported, String> {
    import_with(name, bytes, &Options::default())
}

/// Imports with a person's choices: columns, sheet, date order, which project.
pub fn import_with(name: &str, bytes: &[u8], opt: &Options) -> Result<Imported, String> {
    let ext = extension(name);
    let stem = stem(name);
    let done = |format: &'static str, (mut project, mut notes): (Project, Vec<Note>)| -> Result<Imported, String> {
        if project.name.trim().is_empty() {
            project.name = stem.clone();
        }
        finish(&mut project, &mut notes)?;
        Ok(Imported { project, notes, format, table: None, choices: vec![] })
    };
    // ---------- by content: binary files ----------
    if bytes.iter().all(u8::is_ascii_whitespace) {
        return Err("the file is empty".into());
    }
    if bytes.starts_with(b"PK") {
        let z = zip::Archive::open(bytes)?;
        if z.has("xl/workbook.xml") {
            return table::import(&xlsx::read(&z)?, opt, &stem, "xlsx");
        }
        return Err(if z.has("xl/workbook.bin") {
            "this is a binary Excel workbook (.xlsb): save it as .xlsx and import that".into()
        } else if z.has("content.xml") {
            "this is an OpenDocument file: save it as .xlsx or .csv and import that".into()
        } else if z.has("word/document.xml") {
            "this is a Word document: copy its table into a spreadsheet and import that".into()
        } else {
            "this zip file isn't an Excel workbook: unzip it and import the file inside".to_string()
        });
    }
    if ext == "pod" || bytes.starts_with(&[0xAC, 0xED, 0, 5]) {
        return pod::import(bytes).and_then(|x| done("pod", x));
    }
    if bytes.starts_with(&[0xD0, 0xCF, 0x11, 0xE0]) {
        return Err(if ext == "mpp" || ext == "mpt" {
            "this is a Microsoft Project .mpp file: in Project choose File ▸ Save as ▸ XML and import that file".into()
        } else {
            "this is an old Excel file (.xls): open it in Excel, save it as .xlsx and import that".to_string()
        });
    }
    if bytes.starts_with(b"%PDF") {
        return Err("this is a PDF, which has no tasks to read: export the plan to Excel, CSV or XML instead".into());
    }
    // ---------- by content: text ----------
    let (text, encoding) = csv::decode(bytes);
    let t = text.trim_start_matches(['\u{FEFF}', ' ', '\t', '\r', '\n']);
    if text.bytes().take(4000).filter(|b| *b == 0).count() > 0 {
        return Err(format!("“{name}” isn't a file rplan can read (it holds binary data)"));
    }
    if t.starts_with("ERMHDR") {
        return xer::import(t, opt, &stem);
    }
    if t.starts_with('<') {
        let mut r = xml::Reader::new(t);
        let root = loop {
            match r.next()? {
                Some(xml::Ev::Open(n, a, _)) => break (n, a.get("xmlns").unwrap_or_default().into_owned()),
                None => break ("", String::new()),
                _ => {}
            }
        };
        return match root.0 {
            "Project" => mspdi::import_bytes(bytes).and_then(|x| done("xml", x)),
            "project" => gan::import(t).and_then(|x| done("gan", x)),
            "APIBusinessObjects" => Err("this is Primavera's own XML: in P6 choose File ▸ Export ▸ Primavera PM (XER) and import that file".into()),
            n if n.eq_ignore_ascii_case("html") || n.eq_ignore_ascii_case("table") => Err("this is a web page, even if it's named like a spreadsheet: open it in Excel, save it as .xlsx and import that".into()),
            n => Err(format!("this XML file isn't a project rplan knows (it holds <{n}>)")),
        };
    }
    if t.starts_with('{') {
        let j = json::parse(t.trim_end()).map_err(|e| format!("the file can't be read: {e}"))?;
        let plan = j.get("text").and_then(json::Json::str).ok_or("this JSON file isn't an rplan project (it has no “text” with the plan)")?;
        return Project::parse(plan).and_then(|p| done("json", (p, vec![])));
    }
    if t.starts_with("BEGIN:VCALENDAR") {
        return Err("this is a calendar file: rplan can make them but not read them, because they have no durations or links".into());
    }
    let is_plan = || {
        let mut l = t.lines().map(str::trim).filter(|l| !l.is_empty() && !l.starts_with('#'));
        l.next().is_some_and(|l| ["project ", "start "].iter().any(|k| l.starts_with(k))) && l.any(|l| l.starts_with("start ") || l.starts_with("task "))
    };
    if ext == "plan" || is_plan() {
        return Project::parse(&text).and_then(|p| done("plan", (p, vec![])));
    }
    if matches!(ext.as_str(), "md" | "mmd" | "mermaid" | "html" | "ics" | "json" | "xml" | "xer" | "gan" | "xlsx" | "xls" | "mpp") {
        return Err(format!("“{}” doesn't look like a .{ext} file rplan can import", clean(name)));
    }
    let grid = csv::read(&text, &stem);
    let tabbed = ext == "tsv" || ext == "tab" || text.lines().next().is_some_and(|l| l.contains('\t'));
    let mut r = table::import(&[grid], opt, &stem, if tabbed { "tsv" } else { "csv" })?;
    if let Some(e) = encoding.filter(|e| *e != "UTF-16") {
        r.notes.push(Note::new("encoding", vec![e.into()]));
    }
    Ok(r)
}

/// Makes an imported project sound: unique ids, links that can be followed, no loops, and
/// text that reads back. Says what it had to change.
fn finish(p: &mut Project, notes: &mut Vec<Note>) -> Result<Schedule, String> {
    for t in &mut p.tasks {
        t.name = clean(&t.name);
        if t.name.is_empty() {
            t.name = "Untitled".into();
        }
    }
    p.name = clean(&p.name);
    p.normalize();
    // Ids start at 1; some programs count from 0.
    if p.tasks.iter().any(|t| t.id == 0) && p.tasks.iter().all(|t| t.id < u32::MAX) {
        for t in &mut p.tasks {
            t.id += 1;
            t.deps.iter_mut().for_each(|d| d.id = d.id.saturating_add(1));
        }
    }
    let mut at: HashMap<u32, usize> = HashMap::new();
    let mut top = p.tasks.iter().map(|t| t.id).max().unwrap_or(0);
    let mut renamed = 0;
    for (i, t) in p.tasks.iter_mut().enumerate() {
        if at.contains_key(&t.id) {
            top = top.checked_add(1).ok_or("the task ids in this file are too large")?;
            t.id = top;
            renamed += 1;
        }
        at.insert(t.id, i);
    }
    if renamed > 0 {
        notes.push(Note::new("ids-repeated", vec![renamed.into()]));
    }
    // Links to nothing, to itself, or between a summary and its own tasks.
    let parents = p.parents();
    let above = |a: usize, mut b: usize| {
        while let Some(x) = parents[b] {
            if x == a {
                return true;
            }
            b = x;
        }
        false
    };
    let mut dropped: Vec<String> = vec![];
    for i in 0..p.tasks.len() {
        let deps = std::mem::take(&mut p.tasks[i].deps);
        let mut seen = HashSet::new();
        for d in deps {
            match at.get(&d.id) {
                Some(&j) if j != i && !above(j, i) && !above(i, j) => {
                    if seen.insert(d.id) {
                        p.tasks[i].deps.push(d);
                    }
                }
                _ => dropped.push(p.tasks[i].name.clone()),
            }
        }
    }
    if !dropped.is_empty() {
        notes.push(Note::new("links-invalid", vec![dropped.len().into(), sample(&dropped)]));
    }
    let cut = break_loops(p);
    if !cut.is_empty() {
        notes.push(Note::new("links-loop", vec![cut.len().into(), sample(&cut)]));
    }
    let s = schedule(p)?;
    let text = p.serialize();
    Project::parse(&text).map_err(|e| format!("the file has something rplan can't store ({e})"))?;
    Ok(s)
}

/// Removes the links that close a loop. A summary starts before and ends after its tasks, so
/// each one is a start and an end here.
fn break_loops(p: &mut Project) -> Vec<String> {
    let n = p.tasks.len();
    let at: HashMap<u32, usize> = p.tasks.iter().enumerate().map(|(i, t)| (t.id, i)).collect();
    let (parents, summary) = (p.parents(), p.summary_flags());
    let end = |i: usize| if summary[i] { n + i } else { i };
    let mut cut = vec![];
    for round in 0.. {
        // Edges: (to, link it stands for).
        let mut out: Vec<Vec<(usize, Option<(usize, u32)>)>> = vec![vec![]; 2 * n];
        for i in 0..n {
            if let Some(j) = parents[i] {
                out[j].push((i, None));
                out[end(i)].push((end(j), None));
            }
            for d in &p.tasks[i].deps {
                out[end(at[&d.id])].push((i, Some((i, d.id))));
            }
        }
        let mut state = vec![0u8; 2 * n];
        let mut drop: Vec<(usize, u32)> = vec![];
        for root in 0..2 * n {
            if state[root] != 0 {
                continue;
            }
            // (node, next edge, link that led here)
            let mut stack: Vec<(usize, usize, Option<(usize, u32)>)> = vec![(root, 0, None)];
            state[root] = 1;
            while let Some(top) = stack.last_mut() {
                let v = top.0;
                let Some(&(to, link)) = out[v].get(top.1) else {
                    state[v] = 2;
                    stack.pop();
                    continue;
                };
                top.1 += 1;
                if state[to] == 0 {
                    state[to] = 1;
                    stack.push((to, 0, link));
                } else if state[to] == 1 {
                    // The loop runs from `to` up the stack to here: cut its last link.
                    let from = stack.iter().rposition(|s| s.0 == to).unwrap_or(0);
                    if let Some(l) = link.or_else(|| stack[from + 1..].iter().rev().find_map(|s| s.2)) {
                        drop.push(l);
                    }
                }
            }
        }
        if drop.is_empty() {
            break;
        }
        for (i, id) in drop {
            let before = p.tasks[i].deps.len();
            p.tasks[i].deps.retain(|d| d.id != id);
            if p.tasks[i].deps.len() < before {
                cut.push(format!("{} → {}", p.tasks[at[&id]].name, p.tasks[i].name));
            }
        }
        if round > 50 {
            p.tasks.iter_mut().for_each(|t| t.deps.clear());
            break;
        }
    }
    cut
}

/// Pins the tasks that the file starts later than their links ask for, so its dates survive.
/// `listed` holds each task's first day. Returns how many were pinned.
fn keep_dates(p: &mut Project, listed: &[Option<i64>]) -> Result<usize, String> {
    let at: HashMap<u32, usize> = p.tasks.iter().enumerate().map(|(i, t)| (t.id, i)).collect();
    let (parents, summary, cal) = (p.parents(), p.summary_flags(), p.calendar()?);
    let mut pinned = 0;
    for round in 0..25 {
        let Ok(s) = schedule(p) else { return Ok(pinned) };
        let early: Vec<bool> = (0..p.tasks.len())
            .map(|i| !summary[i] && p.tasks[i].manual.is_none() && !s.tasks[i].started && listed[i].is_some_and(|d| cal.next_work(d * DAY).div_euclid(DAY) > cal.next_work(s.tasks[i].es).div_euclid(DAY)))
            .collect();
        // First those whose own predecessors are already in place: the rest may follow.
        let waits = |i: usize| {
            let mut up = Some(i);
            while let Some(j) = up {
                if p.tasks[j].deps.iter().any(|d| at.get(&d.id).is_some_and(|k| early[*k])) {
                    return true;
                }
                up = parents[j];
            }
            false
        };
        let now: Vec<usize> = (0..p.tasks.len()).filter(|&i| early[i] && p.tasks[i].constraint == Constraint::Asap && (round == 24 || !waits(i))).collect();
        if now.is_empty() {
            break;
        }
        for i in now {
            p.tasks[i].constraint = Constraint::Snet(listed[i].unwrap_or(0) * DAY);
            pinned += 1;
        }
    }
    Ok(pinned)
}

// ---------- export ----------

/// What the plan uses that a format has no place for.
fn lost(p: &Project, what: &[(&'static str, bool)]) -> Vec<Note> {
    let used = |k: &str| match k {
        "task-calendars" => p.tasks.iter().any(|t| t.cal.is_some()),
        "pauses" => p.tasks.iter().any(|t| !t.splits.is_empty() || !t.lsplits.is_empty()),
        "assignment-details" => p.tasks.iter().any(|t| t.who.iter().any(Assign::detailed)),
        "fixed-work" => p.tasks.iter().any(|t| t.work.is_some()),
        "dated-rates" => p.resources.iter().any(|r| !r.rates.is_empty() || !r.caps.is_empty()),
        "extra-baselines" => p.tasks.iter().any(|t| t.baselines.iter().skip(1).any(Option::is_some)),
        "project-links" => p.tasks.iter().any(|t| t.sub.is_some() || !t.xdeps.is_empty()),
        "overtime" => p.tasks.iter().any(|t| t.overtime > 0),
        "leveling" => p.tasks.iter().any(|t| t.delay > 0),
        "people-calendars" => p.resources.iter().any(|r| r.week.is_some()),
        _ => false,
    };
    let gone: Vec<&'static str> = what.iter().filter(|(k, all)| *all || used(k)).map(|x| x.0).collect();
    if gone.is_empty() { vec![] } else { vec![Note::new("no-place", vec![Arg::Things(gone)])] }
}

const ALWAYS: &[&str] = &[
    "task-calendars",
    "pauses",
    "assignment-details",
    "fixed-work",
    "dated-rates",
    "extra-baselines",
    "project-links",
    "overtime",
    "leveling",
];

/// For tables, where people keep their details in brackets: `Ana[50% delay=4h]`.
fn usual(p: &Project) -> Vec<Note> {
    lost(p, &ALWAYS.iter().filter(|k| **k != "assignment-details").map(|k| (*k, false)).collect::<Vec<_>>())
}

/// What a person chose for an export. Formats take what applies to them.
#[derive(Clone, Debug, Default)]
pub struct Want {
    /// Calendar: only the tasks of this person.
    pub who: Option<String>,
    /// Calendar: only milestones and deadlines.
    pub stones: bool,
    /// Calendar and web page: in Spanish.
    pub spanish: bool,
}

pub fn export(p: &Project, format: &str) -> Result<File, String> {
    export_as(p, format, &Want::default())
}

pub fn export_as(p: &Project, format: &str, want: &Want) -> Result<File, String> {
    let f = FORMATS.iter().find(|f| f.id == format).or_else(|| by_name(&format!("x.{format}"))).ok_or_else(|| format!("rplan can't write “{format}” files (it can write {})", FORMATS.iter().filter(|f| f.export).map(|f| f.id).collect::<Vec<_>>().join(", ")))?;
    let s = schedule(p)?;
    let (mime, bytes, notes): (&'static str, Vec<u8>, Vec<Note>) = match f.id {
        "xlsx" => ("application/vnd.openxmlformats-officedocument.spreadsheetml.sheet", xlsx::write(p, &s), usual(p)),
        "csv" => ("text/csv; charset=utf-8", csv::write(p, &s, ','), usual(p)),
        "tsv" => ("text/tab-separated-values; charset=utf-8", csv::write(p, &s, '\t'), usual(p)),
        "xml" => ("application/xml; charset=utf-8", mspdi::export(p)?.into_bytes(), vec![]),
        "xer" => {
            let (b, n) = xer::export(p, &s)?;
            ("application/octet-stream", b, n)
        }
        "gan" => {
            let (b, n) = gan::export(p, &s)?;
            ("application/xml; charset=utf-8", b, n)
        }
        "ics" => {
            let (b, n) = ics::export(p, &s, crate::clock::now_ms() / 1000, want)?;
            ("text/calendar; charset=utf-8", b, vec![Note::new("ics-events", vec![n.into()])])
        }
        "mermaid" => ("text/plain; charset=utf-8", text::mermaid(p, &s).into_bytes(), vec![]),
        "md" => ("text/markdown; charset=utf-8", text::markdown(p, &s, want.spanish).into_bytes(), vec![]),
        "json" => ("application/json; charset=utf-8", server::project_json(p, "")?.into_bytes(), vec![]),
        "html" => ("text/html; charset=utf-8", crate::page::html(p, want.spanish)?.into_bytes(), vec![]),
        "plan" => ("text/plain; charset=utf-8", p.serialize().into_bytes(), vec![]),
        _ => return Err(format!("rplan can read {} files but not write them", f.label)),
    };
    Ok(File { name: format!("{}.{}", server::safe_file_name(&p.name), f.extensions[0]), mime, bytes, notes })
}

#[cfg(test)]
mod tests;
