//! Primavera P6 XER: tab-separated tables, one after another (`%T` name, `%F` fields, `%R` row).

use super::csv::encode_1252;
use super::notes::{sample, Note};
use super::table::{person, Options};
use super::{finish, lost, plural, Choice, Imported, ALWAYS};
use crate::calendar::*;
use crate::model::*;
use crate::schedule::Schedule;
use std::collections::{BTreeMap, HashMap};

// ---------- reading ----------

#[derive(Default)]
struct Table<'a> {
    fields: HashMap<&'a str, usize>,
    rows: Vec<Vec<&'a str>>,
}

#[derive(Clone, Copy)]
struct Line<'a, 'b>(&'b Table<'a>, &'b [&'a str]);

impl<'a> Line<'a, '_> {
    fn get(self, k: &str) -> &'a str {
        self.0.fields.get(k).and_then(|i| self.1.get(*i)).map_or("", |v| v.trim())
    }
    fn num(self, k: &str) -> Option<f64> {
        let v = self.get(k);
        // Some computers write a decimal comma.
        parse_num(v).or_else(|| parse_num(&v.replace(',', ".")))
    }
    fn hours(self, k: &str) -> Option<i64> {
        self.num(k).filter(|h| h.abs() < 1e6).map(|h| (h * 60.0).round() as i64)
    }
    fn date(self, k: &str) -> Option<i64> {
        parse_datetime(self.get(k)).ok()
    }
}

struct Tables<'a>(HashMap<&'a str, Table<'a>>);

impl<'a> Tables<'a> {
    fn read(src: &'a str) -> Tables<'a> {
        let mut out: HashMap<&str, Table> = HashMap::new();
        let mut now = "";
        for l in src.lines() {
            let mut f = l.split('\t');
            match f.next() {
                Some("%T") => {
                    now = f.next().unwrap_or("").trim();
                    out.entry(now).or_default();
                }
                Some("%F") => {
                    if let Some(t) = out.get_mut(now) {
                        t.fields = f.enumerate().map(|(i, k)| (k.trim(), i)).collect();
                    }
                }
                Some("%R") => {
                    if let Some(t) = out.get_mut(now) {
                        t.rows.push(f.collect());
                    }
                }
                _ => {}
            }
        }
        Tables(out)
    }
    fn rows<'b>(&'b self, t: &str) -> impl Iterator<Item = Line<'a, 'b>> + 'b {
        self.0.get(t).into_iter().flat_map(|t| t.rows.iter().map(move |r| Line(t, r)))
    }
}

/// A piece of `clndr_data`: `(0||name(a|b|c|d)(children))`.
struct Node<'a> {
    name: &'a str,
    args: Vec<&'a str>,
    kids: Vec<Node<'a>>,
}

fn node<'a>(s: &'a str, at: &mut usize, depth: usize) -> Option<Node<'a>> {
    let gap = |at: &mut usize| {
        let rest = s[*at..].trim_start_matches(|c: char| c.is_whitespace() || c.is_control());
        *at = s.len() - rest.len();
    };
    gap(at);
    if depth > 12 || !s[*at..].starts_with('(') {
        return None;
    }
    *at += 1;
    let k = s[*at..].find('(')?;
    let name = s[*at..*at + k].rsplit('|').next()?.trim();
    *at += k + 1;
    let k = s[*at..].find(')')?;
    let args = s[*at..*at + k].split('|').map(str::trim).collect();
    *at += k + 1;
    gap(at);
    if !s[*at..].starts_with('(') {
        return None;
    }
    *at += 1;
    let mut kids = vec![];
    while let Some(n) = node(s, at, depth + 1) {
        kids.push(n);
    }
    for _ in 0..2 {
        gap(at);
        if s[*at..].starts_with(')') {
            *at += 1;
        }
    }
    Some(Node { name, args, kids })
}

impl Node<'_> {
    fn arg(&self, k: &str) -> Option<&str> {
        self.args.iter().position(|a| *a == k).and_then(|i| self.args.get(i + 1)).copied()
    }
    fn hours(&self) -> Hours {
        let mut v: Hours = self
            .kids
            .iter()
            .filter_map(|k| {
                let (a, b) = (parse_hm(k.arg("s")?).ok()?, parse_hm(k.arg("f")?).ok()?);
                let b = if b == 0 { 1440 } else { b };
                (b > a).then_some((a, b))
            })
            .collect();
        v.sort();
        // Shifts that touch or overlap are one.
        let mut out: Hours = vec![];
        for (a, b) in v {
            match out.last_mut() {
                Some(l) if a <= l.1 => l.1 = l.1.max(b),
                _ => out.push((a, b)),
            }
        }
        out
    }
}

#[derive(Clone, PartialEq)]
struct Cal {
    name: String,
    week: [Hours; 7],
    exceptions: BTreeMap<i64, Hours>,
    day: i64,
}

fn calendar(l: Line) -> Cal {
    let mut c = Cal { name: clean(l.get("clndr_name")), week: default_week(), exceptions: BTreeMap::new(), day: l.hours("day_hr_cnt").filter(|m| (15..=1440).contains(m)).unwrap_or(480) };
    let data = l.get("clndr_data");
    let Some(root) = node(data, &mut 0, 0) else { return c };
    for part in &root.kids {
        match part.name {
            "DaysOfWeek" => {
                let mut week: [Hours; 7] = Default::default();
                for d in &part.kids {
                    if let Some(w) = d.name.parse::<usize>().ok().filter(|w| (1..=7).contains(w)) {
                        week[w - 1] = d.hours();
                    }
                }
                if week.iter().any(|h| !h.is_empty()) {
                    c.week = week;
                }
            }
            "Exceptions" => {
                for e in part.kids.iter().take(20_000) {
                    // Days counted like Excel does, from 1899-12-30.
                    if let Some(d) = e.arg("d").and_then(|d| d.parse::<i64>().ok()).filter(|d| (20_000..120_000).contains(d)) {
                        c.exceptions.insert(d - 25_569, e.hours());
                    }
                }
            }
            _ => {}
        }
    }
    c
}

/// Runs of equal days become one exception.
fn runs(ex: &BTreeMap<i64, Hours>) -> Vec<Exception> {
    let mut out: Vec<Exception> = vec![];
    for (&d, h) in ex {
        match out.last_mut() {
            Some(e) if e.to == d - 1 && e.hours == *h => e.to = d,
            _ => out.push(Exception { from: d, to: d, name: String::new(), hours: h.clone() }),
        }
    }
    out
}

/// Notes come as HTML.
fn plain(html: &str) -> String {
    let mut o = String::new();
    let mut tag = false;
    for c in html.replace("\u{7f}", " ").chars() {
        match c {
            '<' => tag = true,
            '>' if tag => {
                tag = false;
                o.push(' ');
            }
            c if !tag => o.push(c),
            _ => {}
        }
    }
    clean(&super::xml::unescape(&o).replace("&nbsp;", " ")).split_whitespace().collect::<Vec<_>>().join(" ")
}

/// The first day of an activity, by what happened, else by what's calculated, else as planned.
fn starts(t: Line) -> i64 {
    t.date("act_start_date").or(t.date("early_start_date")).or(t.date("target_start_date")).unwrap_or(i64::MAX)
}

type Rows<'a, 'b> = HashMap<&'a str, Vec<Line<'a, 'b>>>;

/// Puts what's right under a WBS element on the stack, the first on top: WBS elements in their
/// order, and activities where their date puts them.
fn under<'a, 'b>(stack: &mut Vec<(Line<'a, 'b>, usize, bool)>, k: &str, level: usize, inside: &Rows<'a, 'b>, kids: &Rows<'a, 'b>, begins: &HashMap<&str, i64>) {
    let mut acts = inside.get(k).into_iter().flatten().peekable();
    let mut all = vec![];
    for w in kids.get(k).into_iter().flatten() {
        let d = begins.get(w.get("wbs_id")).copied().unwrap_or(i64::MAX);
        while let Some(t) = acts.next_if(|t| starts(**t) <= d) {
            all.push((*t, level, false));
        }
        all.push((*w, level, true));
    }
    all.extend(acts.map(|t| (*t, level, false)));
    stack.extend(all.into_iter().rev());
}

pub fn import(src: &str, opt: &Options, stem: &str) -> Result<Imported, String> {
    let x = Tables::read(src);
    let mut notes = vec![];
    // ---------- which project ----------
    let mut count: HashMap<&str, usize> = HashMap::new();
    x.rows("TASK").for_each(|t| *count.entry(t.get("proj_id")).or_default() += 1);
    let root_name: HashMap<&str, &str> = x.rows("PROJWBS").filter(|w| w.get("proj_node_flag") == "Y").map(|w| (w.get("proj_id"), w.get("wbs_name"))).collect();
    let choices: Vec<Choice> = x
        .rows("PROJECT")
        .map(|p| {
            let id = p.get("proj_id");
            let name = root_name.get(id).copied().filter(|n| !n.is_empty()).unwrap_or(p.get("proj_short_name"));
            Choice { id: id.into(), name: clean(name), tasks: count.get(id).copied().unwrap_or(0) }
        })
        .collect();
    if choices.is_empty() {
        return Err("this XER file has no project in it: in P6, open the project and export it again".into());
    }
    let short = |id: &str| x.rows("PROJECT").find(|p| p.get("proj_id") == id).map_or("", |p| p.get("proj_short_name"));
    let pick = match &opt.project {
        Some(w) => choices.iter().find(|c| c.id == *w || c.name.eq_ignore_ascii_case(w) || short(&c.id).eq_ignore_ascii_case(w)).ok_or_else(|| format!("there's no project “{w}” in this file (it has {})", choices.iter().map(|c| c.name.as_str()).collect::<Vec<_>>().join(", ")))?,
        None => choices.iter().rev().max_by_key(|c| c.tasks).unwrap_or(&choices[0]),
    };
    let pid = pick.id.as_str();
    if choices.len() > 1 {
        let others: Vec<String> = choices.iter().filter(|c| c.id != pid).map(|c| format!("{} ({})", c.name, plural(c.tasks, "task", "tasks"))).collect();
        notes.push(Note::new(if opt.project.is_none() { "xer-largest" } else { "xer-picked" }, vec![choices.len().into(), pick.name.as_str().into(), sample(&others)]));
    }
    let row = x.rows("PROJECT").find(|p| p.get("proj_id") == pid).ok_or("this XER file has no project in it")?;
    let mut p = Project { name: if pick.name.is_empty() { stem.into() } else { pick.name.clone() }, ..Default::default() };
    if let Some(c) = x.rows("CURRTYPE").find(|c| c.get("base_exch_rate") == "1" || c.get("curr_id") == "1") {
        let sign = clean(c.get("curr_symbol"));
        if !sign.is_empty() {
            p.currency = sign;
        }
    }
    let mut rows: Vec<Line> = x.rows("TASK").filter(|t| t.get("proj_id") == pid).collect();

    // ---------- calendars ----------
    let mut cals: HashMap<&str, Cal> = x.rows("CALENDAR").map(|c| (c.get("clndr_id"), calendar(c))).collect();
    let bases: Vec<(&str, &str)> = x.rows("CALENDAR").map(|c| (c.get("clndr_id"), c.get("base_clndr_id"))).filter(|(a, b)| !b.is_empty() && a != b).collect();
    for (c, b) in bases {
        // A calendar also has the holidays of the one it's based on.
        let from = cals.get(b).map(|b| b.exceptions.clone()).unwrap_or_default();
        if let Some(c) = cals.get_mut(c) {
            for (d, h) in from {
                c.exceptions.entry(d).or_insert(h);
            }
        }
    }
    let mut used: BTreeMap<&str, usize> = BTreeMap::new();
    rows.iter().for_each(|t| *used.entry(t.get("clndr_id")).or_default() += 1);
    let main = used.iter().filter(|(k, _)| cals.contains_key(*k)).max_by_key(|(_, n)| **n).map(|(k, _)| *k).unwrap_or(row.get("clndr_id"));
    let mut named: HashMap<&str, String> = HashMap::new();
    if let Some(c) = cals.get(main) {
        p.week = c.week.clone();
        p.day_minutes = c.day;
        p.exceptions = runs(&c.exceptions);
        let mut other_days = vec![];
        for (k, o) in used.keys().filter(|k| **k != main).filter_map(|k| Some((*k, cals.get(k)?))) {
            if o.exceptions != c.exceptions {
                other_days.push(o.name.clone());
            }
            if o.week != c.week {
                let mut name = if o.name.is_empty() { "Calendar".into() } else { o.name.clone() };
                while p.calendars.iter().any(|n| n.name == name) {
                    name.push_str(" (2)");
                }
                p.calendars.push(NamedCal { name: name.clone(), week: o.week.clone() });
                named.insert(k, name);
            }
        }
        if !other_days.is_empty() {
            notes.push(Note::new("xer-holidays", vec![c.name.as_str().into(), sample(&other_days)]));
        }
    }

    // ---------- WBS and activities ----------
    let mut kids: HashMap<&str, Vec<Line>> = HashMap::new();
    let mut root = "";
    for w in x.rows("PROJWBS").filter(|w| w.get("proj_id") == pid) {
        if w.get("proj_node_flag") == "Y" {
            root = w.get("wbs_id");
        } else {
            kids.entry(w.get("parent_wbs_id")).or_default().push(w);
        }
    }
    kids.values_mut().for_each(|v| v.sort_by(|a, b| a.num("seq_num").partial_cmp(&b.num("seq_num")).unwrap_or(std::cmp::Ordering::Equal)));
    // As P6 lists them by default: by start, then by activity id.
    rows.sort_by(|a, b| (starts(*a), a.get("task_code")).cmp(&(starts(*b), b.get("task_code"))));
    let mut inside: HashMap<&str, Vec<Line>> = HashMap::new();
    rows.iter().for_each(|t| inside.entry(t.get("wbs_id")).or_default().push(*t));
    let known: std::collections::HashSet<&str> = kids.values().flatten().map(|w| w.get("wbs_id")).chain([root]).collect();
    let mut id = 0;
    let mut at: HashMap<&str, usize> = HashMap::new();
    let mut taken = std::collections::HashSet::new();
    let has_codes = rows.iter().any(|t| !t.get("task_code").is_empty());
    let (mut loe, mut odd_calendar) = (0, false);
    let mut put = |p: &mut Project, t: Line<'_, '_>, level: usize| -> usize {
        id += 1;
        let stone = matches!(t.get("task_type"), "TT_Mile" | "TT_FinMile");
        loe += matches!(t.get("task_type"), "TT_LOE" | "TT_WBS") as usize;
        let full = t.hours("target_drtn_hr_cnt").unwrap_or(p.day_minutes).max(0);
        let left = t.hours("remain_drtn_hr_cnt").unwrap_or(full).max(0);
        let mut k = Task::new(id, &clean(t.get("task_name")), if stone { 0 } else { full });
        k.level = level;
        k.actual_start = t.date("act_start_date");
        k.actual_finish = t.date("act_end_date");
        let pct = match t.get("status_code") {
            "TK_Complete" => 100.0,
            "TK_Active" => match t.get("complete_pct_type") {
                "CP_Phys" => t.num("phys_complete_pct").unwrap_or(0.0),
                "CP_Units" => {
                    let (a, b) = (t.num("act_work_qty").unwrap_or(0.0) + t.num("act_equip_qty").unwrap_or(0.0), t.num("remain_work_qty").unwrap_or(0.0) + t.num("remain_equip_qty").unwrap_or(0.0));
                    if a + b > 0.0 { a / (a + b) * 100.0 } else { 0.0 }
                }
                _ if full > 0 => (full - left) as f64 / full as f64 * 100.0,
                _ => 0.0,
            },
            _ => 0.0,
        };
        k.pct = pct.clamp(0.0, 100.0).round() as u8;
        if k.pct < 100 && left > full {
            k.dur = left;
        }
        let limit = |kind: &str, d: Option<i64>| -> (Option<Constraint>, Option<i64>) {
            match (kind, d) {
                ("CS_ALAP", _) => (Some(Constraint::Alap), None),
                ("CS_MSO" | "CS_MANDSTART", Some(d)) => (Some(Constraint::Mso(d)), None),
                ("CS_MEO" | "CS_MANDFIN", Some(d)) => (Some(Constraint::Mfo(d)), None),
                ("CS_MSOA", Some(d)) => (Some(Constraint::Snet(d)), None),
                ("CS_MSOB", Some(d)) => (Some(Constraint::Snlt(d)), None),
                ("CS_MEOA", Some(d)) => (Some(Constraint::Fnet(d)), None),
                // "Finish on or before" doesn't move anything in P6: it's a deadline.
                ("CS_MEOB", Some(d)) => (None, Some((d - 1).div_euclid(DAY))),
                _ => (None, None),
            }
        };
        let a = limit(t.get("cstr_type"), t.date("cstr_date"));
        let b = limit(t.get("cstr_type2"), t.date("cstr_date2"));
        k.constraint = a.0.or(b.0).unwrap_or(Constraint::Asap);
        k.deadline = a.1.or(b.1);
        if let Some(n) = named.get(t.get("clndr_id")) {
            k.cal = Some(n.clone());
        }
        odd_calendar |= t.get("task_type") == "TT_Rsrc";
        if has_codes && !t.get("task_code").is_empty() {
            k.fields.push(("Activity ID".into(), clean(t.get("task_code"))));
        }
        if let (Some(s), Some(f)) = (t.date("target_start_date"), t.date("target_end_date")) {
            // Planned dates only say something once work has moved away from them.
            let end = k.actual_finish.or(t.date("early_end_date"));
            if k.actual_start.is_some_and(|a| a != s || end.is_some_and(|e| e != f)) && f >= s {
                k.baselines[0] = Some(Baseline { start: s, finish: f, cost: 0.0, work: 0 });
            }
        }
        p.tasks.push(k);
        p.tasks.len() - 1
    };
    // When each WBS element starts, with everything under it.
    let up: HashMap<&str, &str> = kids.values().flatten().map(|w| (w.get("wbs_id"), w.get("parent_wbs_id"))).collect();
    let mut begins: HashMap<&str, i64> = HashMap::new();
    for t in &rows {
        let (mut k, d) = (t.get("wbs_id"), starts(*t));
        while begins.get(k).is_none_or(|b| d < *b) {
            begins.insert(k, d);
            k = up.get(k).copied().unwrap_or("");
        }
    }
    let stray: Vec<Line> = rows.iter().filter(|t| t.get("wbs_id") != root && !known.contains(t.get("wbs_id"))).copied().collect();
    let mut stack: Vec<(Line, usize, bool)> = vec![];
    under(&mut stack, root, 0, &inside, &kids, &begins);
    stack.extend(stray.into_iter().rev().map(|t| (t, 0, false)));
    let mut phases = vec![];
    while let Some((w, level, is_wbs)) = stack.pop() {
        if !is_wbs {
            let i = put(&mut p, w, level);
            at.insert(w.get("task_id"), i);
            continue;
        }
        let k = w.get("wbs_id");
        if !taken.insert(k) || level > 100 {
            continue;
        }
        phases.push(p.tasks.len());
        let mut s = Task::new(0, &clean(if w.get("wbs_name").is_empty() { w.get("wbs_short_name") } else { w.get("wbs_name") }), 0);
        s.level = level;
        p.tasks.push(s);
        under(&mut stack, k, level + 1, &inside, &kids, &begins);
    }
    // WBS elements without activities would turn into tasks. Drop them, from the bottom up.
    let mut keep = vec![true; p.tasks.len()];
    let mut empty = 0;
    for &i in phases.iter().rev() {
        let l = p.tasks[i].level;
        let any = (i + 1..p.tasks.len()).take_while(|&j| p.tasks[j].level > l).any(|j| keep[j]);
        keep[i] = any;
        empty += !any as usize;
    }
    if empty > 0 {
        notes.push(Note::new("xer-empty-wbs", vec![empty.into()]));
    }
    let mut place = vec![0usize; keep.len()];
    let mut n = 0;
    for (i, k) in keep.iter().enumerate() {
        place[i] = n;
        n += *k as usize;
    }
    let mut it = keep.iter();
    p.tasks.retain(|_| *it.next().unwrap_or(&true));
    at.values_mut().for_each(|i| *i = place[*i]);
    // Number everything from top to bottom.
    p.tasks.iter_mut().enumerate().for_each(|(i, t)| t.id = i as u32 + 1);
    if p.tasks.is_empty() {
        notes.push(Note::plain("xer-no-activities"));
    }
    if loe > 0 {
        notes.push(Note::new("xer-loe", vec![loe.into()]));
    }

    // ---------- relationships ----------
    let mut outside = 0;
    for l in x.rows("TASKPRED") {
        let (a, b) = (at.get(l.get("task_id")), at.get(l.get("pred_task_id")));
        match (a, b) {
            (Some(&i), Some(&j)) => {
                let kind = match l.get("pred_type") {
                    "PR_SS" => Link::SS,
                    "PR_FF" => Link::FF,
                    "PR_SF" => Link::SF,
                    _ => Link::FS,
                };
                let id = p.tasks[j].id;
                if p.tasks[i].deps.iter().any(|d| d.id == id) {
                    // P6 allows SS and FF between the same two; keep the first.
                    notes.push(Note::new("xer-two-links", vec![p.tasks[i].name.as_str().into(), p.tasks[j].name.as_str().into(), kind.as_str().into()]));
                } else {
                    p.tasks[i].deps.push(Dep { id, kind, lag: l.hours("lag_hr_cnt").unwrap_or(0), elapsed: false, pct: None });
                }
            }
            (Some(_), None) => outside += 1,
            _ => {}
        }
    }
    if outside > 0 {
        notes.push(Note::new("xer-outside", vec![outside.into()]));
    }

    // ---------- people ----------
    let mut who: HashMap<String, String> = HashMap::new();
    let mut used_res: std::collections::HashSet<String> = Default::default();
    let on: Vec<Line> = x.rows("TASKRSRC").filter(|a| at.contains_key(a.get("task_id"))).collect();
    for a in &on {
        used_res.insert(format!("r{}", a.get("rsrc_id")));
        if a.get("rsrc_id").is_empty() {
            used_res.insert(format!("o{}", a.get("role_id")));
        }
    }
    let rates: HashMap<&str, Vec<Line>> = x.rows("RSRCRATE").fold(HashMap::new(), |mut m, r| {
        m.entry(r.get("rsrc_id")).or_insert_with(Vec::new).push(r);
        m
    });
    let staff = x.rows("RSRC").map(|r| ('r', r, r.get("rsrc_id"), r.get("rsrc_name"), r.get("rsrc_short_name")));
    let roles = x.rows("ROLES").map(|r| ('o', r, r.get("role_id"), r.get("role_name"), r.get("role_short_name")));
    let mut names = std::collections::HashSet::new();
    for (k, r, id, name, short) in staff.chain(roles) {
        let key = format!("{k}{id}");
        if id.is_empty() || !used_res.contains(&key) {
            continue;
        }
        let mut name = person(if name.is_empty() { short } else { name });
        if name.is_empty() {
            name = format!("Resource {id}");
        }
        while !names.insert(name.clone()) {
            name = format!("{name} ({})", person(short));
            if names.contains(&name) {
                name.push('+');
            }
        }
        let mut q = Resource::new(&name);
        q.kind = if r.get("rsrc_type") == "RT_Mat" { ResKind::Material } else { ResKind::Work };
        q.initials = if clean(short) == name { String::new() } else { clean(short) };
        q.email = clean(r.get("email_addr"));
        q.note = plain(r.get("rsrc_notes"));
        if r.get("rsrc_type") == "RT_Equip" {
            q.group = "Equipment".into();
        }
        let mut v: Vec<(i64, Line)> = rates.get(id).filter(|_| k == 'r').into_iter().flatten().map(|l| (l.date("start_date").unwrap_or(0).div_euclid(DAY), *l)).collect();
        v.sort_by_key(|x| x.0);
        for (i, (d, l)) in v.iter().enumerate() {
            let rate = l.num("cost_per_qty").filter(|r| *r >= 0.0).unwrap_or(0.0);
            let cap = l.num("max_qty_per_hr").map(|m| (m * 100.0).round()).filter(|m| *m >= 1.0 && *m < 1e6).unwrap_or(100.0) as u32;
            if i == 0 {
                (q.rate, q.capacity) = (rate, if q.kind == ResKind::Work { cap } else { 100 });
            } else {
                q.rates.push((*d, rate));
                if q.kind == ResKind::Work && q.caps.last().map_or(q.capacity, |c| c.1) != cap {
                    q.caps.push((*d, cap));
                }
            }
        }
        who.insert(key, name);
        p.resources.push(q);
    }
    for a in &on {
        let key = if a.get("rsrc_id").is_empty() { format!("o{}", a.get("role_id")) } else { format!("r{}", a.get("rsrc_id")) };
        let (Some(name), Some(&i)) = (who.get(&key), at.get(a.get("task_id"))) else { continue };
        let t = &mut p.tasks[i];
        if t.who.iter().any(|w| w.name == *name) {
            continue;
        }
        let qty = a.num("target_qty").unwrap_or(0.0).max(0.0);
        let material = p.resources.iter().any(|r| r.name == *name && r.kind == ResKind::Material);
        t.who.push(if material {
            Assign { amount: (qty * 1e4).round() / 1e4, form: Form::Qty, ..Assign::person(name, 100) }
        } else {
            let per = a.num("target_qty_per_hr").filter(|q| *q > 0.0).unwrap_or(if t.dur > 0 && qty > 0.0 { qty * 60.0 / t.dur as f64 } else { 1.0 });
            Assign { delay: a.hours("target_lag_drtn_hr_cnt").unwrap_or(0).max(0), ..Assign::person(name, ((per * 100.0).round() as u32).clamp(1, 1000)) }
        });
    }
    if odd_calendar && x.rows("RSRC").any(|r| r.get("clndr_id") != main && used_res.contains(&format!("r{}", r.get("rsrc_id")))) {
        notes.push(Note::plain("xer-resource-calendars"));
    }
    for c in x.rows("PROJCOST") {
        if let Some(&i) = at.get(c.get("task_id")) {
            p.tasks[i].cost += c.num("target_cost").filter(|c| *c > 0.0).unwrap_or(0.0);
        }
    }

    // ---------- codes, user fields and notes ----------
    let mut fields: Vec<(String, String)> = if has_codes { vec![("Activity ID".into(), "text".into())] } else { vec![] };
    let mut types: HashMap<&str, String> = HashMap::new();
    let mut add_field = |name: &str, kind: &str| -> String {
        let mut n = clean_field(name);
        if n.is_empty() {
            n = "Code".into();
        }
        while fields.iter().any(|f| f.0 == n) {
            n.push_str(" 2");
        }
        fields.push((n.clone(), kind.into()));
        n
    };
    let coded: std::collections::HashSet<&str> = x.rows("TASKACTV").filter(|a| at.contains_key(a.get("task_id"))).map(|a| a.get("actv_code_type_id")).collect();
    for t in x.rows("ACTVTYPE").filter(|t| coded.contains(t.get("actv_code_type_id"))) {
        types.insert(t.get("actv_code_type_id"), add_field(t.get("actv_code_type"), "text"));
    }
    let codes: HashMap<&str, &str> = x.rows("ACTVCODE").map(|c| (c.get("actv_code_id"), if c.get("actv_code_name").is_empty() { c.get("short_name") } else { c.get("actv_code_name") })).collect();
    for a in x.rows("TASKACTV") {
        if let (Some(&i), Some(f), Some(v)) = (at.get(a.get("task_id")), types.get(a.get("actv_code_type_id")), codes.get(a.get("actv_code_id"))) {
            p.tasks[i].fields.push((f.clone(), clean(v)));
        }
    }
    let valued: std::collections::HashSet<&str> = x.rows("UDFVALUE").filter(|v| at.contains_key(v.get("fk_id"))).map(|v| v.get("udf_type_id")).collect();
    let mut udf: HashMap<&str, String> = HashMap::new();
    for t in x.rows("UDFTYPE").filter(|t| t.get("table_name") == "TASK" && valued.contains(t.get("udf_type_id"))) {
        let kind = match t.get("logical_data_type") {
            "FT_FLOAT_2_DECIMALS" | "FT_INT" | "FT_MONEY" => "number",
            "FT_START_DATE" | "FT_END_DATE" => "date",
            _ => "text",
        };
        udf.insert(t.get("udf_type_id"), add_field(t.get("udf_type_label"), kind));
    }
    for v in x.rows("UDFVALUE") {
        if let (Some(&i), Some(f)) = (at.get(v.get("fk_id")), udf.get(v.get("udf_type_id"))) {
            let text = if !v.get("udf_text").is_empty() { clean(v.get("udf_text")) } else if let Some(d) = v.date("udf_date") { fmt_date(d.div_euclid(DAY)) } else { v.num("udf_number").map(fmt_num).unwrap_or_default() };
            if !text.is_empty() {
                p.tasks[i].fields.push((f.clone(), text));
            }
        }
    }
    p.fields = fields.into_iter().map(|(name, kind)| FieldDef { name, kind, values: vec![] }).collect();
    for m in x.rows("TASKMEMO") {
        if let Some(&i) = at.get(m.get("task_id")) {
            let n = &mut p.tasks[i].note;
            if !n.is_empty() {
                n.push_str(" · ");
            }
            n.push_str(&plain(m.get("task_memo")));
        }
    }

    // ---------- dates ----------
    let begun = p.tasks.iter().filter_map(|t| t.actual_start).min();
    let plan = row.date("plan_start_date");
    let data = row.date("last_recalc_date");
    p.start = match (plan, begun) {
        (Some(a), Some(b)) => a.min(b),
        (Some(a), None) => a.max(data.unwrap_or(a)),
        (None, b) => b.or(data).or(rows.iter().map(|t| starts(*t)).min().filter(|t| *t < i64::MAX)).unwrap_or(crate::today() * DAY),
    }
    .div_euclid(DAY);
    // P6's data date is the first moment not yet reported; rplan's status date is the last day reported.
    if begun.is_some() {
        p.status = data.map(|d| if d.rem_euclid(DAY) < 720 { d.div_euclid(DAY) - 1 } else { d.div_euclid(DAY) }).filter(|d| *d >= p.start);
    }
    let last = rows.iter().filter_map(|t| t.date("act_end_date").or(t.date("early_end_date")).or(t.date("target_end_date"))).max();
    let s = finish(&mut p, &mut notes)?;
    if let Some(l) = last.filter(|_| !rows.is_empty()) {
        let (a, b) = ((l - 1).div_euclid(DAY), (s.finish - 1).div_euclid(DAY));
        if a != b {
            notes.push(Note::new("xer-other-finish", vec![fmt_date(a).into(), fmt_date(b).into()]));
        }
    }
    Ok(Imported { project: p, notes, format: "xer", table: None, choices })
}

// ---------- writing ----------

struct Out(String);

impl Out {
    fn table(&mut self, name: &str, fields: &str) {
        self.0.push_str(&format!("%T\t{name}\r\n%F\t{}\r\n", fields.replace(' ', "\t")));
    }
    /// The values given by name, in the order of `fields`; the rest stay empty.
    fn row(&mut self, fields: &str, v: &[(&str, String)]) {
        self.0.push_str("%R");
        for f in fields.split(' ') {
            self.0.push('\t');
            if let Some((_, x)) = v.iter().find(|(k, _)| *k == f) {
                self.0.extend(x.chars().map(|c| if c.is_control() && c != '\u{7f}' { ' ' } else { c }));
            }
        }
        debug_assert!(v.iter().all(|(k, _)| fields.split(' ').any(|f| f == *k)), "unknown field for {fields}");
        self.0.push_str("\r\n");
    }
}

const CURRTYPE: &str = "curr_id decimal_digit_cnt curr_symbol decimal_symbol digit_group_symbol pos_curr_fmt_type neg_curr_fmt_type curr_type curr_short_name group_digit_cnt base_exch_rate";
const OBS: &str = "obs_id parent_obs_id guid seq_num obs_name obs_descr";
const PROJECT: &str = "proj_id fy_start_month_num rsrc_self_add_flag allow_complete_flag rsrc_multi_assign_flag checkout_flag project_flag step_complete_flag cost_qty_recalc_flag batch_sum_flag name_sep_char def_complete_pct_type proj_short_name acct_id orig_proj_id source_proj_id base_type_id clndr_id sum_base_proj_id task_code_base task_code_step priority_num wbs_max_sum_level strgy_priority_num last_checksum critical_drtn_hr_cnt def_cost_per_qty last_recalc_date plan_start_date plan_end_date scd_end_date add_date last_tasksum_date fcst_start_date def_duration_type task_code_prefix guid def_qty_type add_by_name web_local_root_path proj_url def_rate_type add_act_remain_flag act_this_per_link_flag def_task_type act_pct_link_flag critical_path_type task_code_prefix_flag def_rollup_dates_flag use_project_baseline_flag rem_target_link_flag reset_planned_flag allow_neg_act_flag sum_assign_level";
const CALENDAR: &str = "clndr_id default_flag clndr_name proj_id base_clndr_id last_chng_date clndr_type day_hr_cnt week_hr_cnt month_hr_cnt year_hr_cnt rsrc_private clndr_data";
const PROJWBS: &str = "wbs_id proj_id obs_id seq_num proj_node_flag sum_data_flag status_code wbs_short_name wbs_name phase_id parent_wbs_id ev_user_pct ev_etc_user_value orig_cost indep_remain_total_cost ann_dscnt_rate_pct dscnt_period_type indep_remain_work_qty anticip_start_date anticip_end_date ev_compute_type ev_etc_compute_type guid tmpl_guid plan_open_state";
const RSRC: &str = "rsrc_id parent_rsrc_id clndr_id role_id shift_id user_id pobs_id guid rsrc_seq_num email_addr employee_code office_phone other_phone rsrc_name rsrc_short_name rsrc_title_name def_qty_per_hr cost_qty_type ot_factor active_flag auto_compute_act_flag def_cost_qty_link_flag ot_flag curr_id unit_id rsrc_type location_id rsrc_notes load_tasks_flag level_flag last_checksum";
const RSRCRATE: &str = "rsrc_rate_id rsrc_id max_qty_per_hr cost_per_qty start_date shift_period_id cost_per_qty2 cost_per_qty3 cost_per_qty4 cost_per_qty5";
const TASK: &str = "task_id proj_id wbs_id clndr_id phys_complete_pct rev_fdbk_flag lock_plan_flag auto_compute_act_flag complete_pct_type task_type duration_type status_code task_code task_name rsrc_id total_float_hr_cnt free_float_hr_cnt remain_drtn_hr_cnt act_work_qty remain_work_qty target_work_qty target_drtn_hr_cnt target_equip_qty act_equip_qty remain_equip_qty cstr_date act_start_date act_end_date late_start_date late_end_date expect_end_date early_start_date early_end_date restart_date reend_date target_start_date target_end_date rem_late_start_date rem_late_end_date cstr_type priority_type suspend_date resume_date float_path float_path_order guid tmpl_guid cstr_date2 cstr_type2 driving_path_flag act_this_per_work_qty act_this_per_equip_qty external_early_start_date external_late_end_date create_date update_date create_user update_user location_id";
const TASKPRED: &str = "task_pred_id task_id pred_task_id proj_id pred_proj_id pred_type lag_hr_cnt float_path aref arls";
const TASKRSRC: &str = "taskrsrc_id task_id proj_id cost_qty_link_flag role_id acct_id rsrc_id pobs_id skill_level remain_qty target_qty remain_qty_per_hr target_lag_drtn_hr_cnt target_qty_per_hr act_ot_qty act_reg_qty relag_drtn_hr_cnt ot_factor cost_per_qty target_cost act_reg_cost act_ot_cost remain_cost act_start_date act_end_date restart_date reend_date target_start_date target_end_date rem_late_start_date rem_late_end_date rollup_dates_flag target_crv remain_crv actual_crv ts_pend_act_end_flag guid rate_type act_this_per_cost act_this_per_qty curv_id rsrc_type cost_per_qty_source_type create_user create_date has_rsrchours taskrsrc_sum_id";
const PROJCOST: &str = "cost_item_id acct_id pobs_id cost_type_id proj_id task_id cost_name po_number vendor_name act_cost cost_per_qty remain_cost target_cost cost_load_type auto_compute_act_flag target_qty qty_name cost_descr contract_manager_import";
const ACTVTYPE: &str = "actv_code_type_id actv_short_len seq_num actv_code_type proj_id wbs_id actv_code_type_scope";
const ACTVCODE: &str = "actv_code_id parent_actv_code_id actv_code_type_id actv_code_name short_name seq_num color total_assignments";
const TASKACTV: &str = "task_id actv_code_type_id actv_code_id proj_id";
const MEMOTYPE: &str = "memo_type_id seq_num eps_flag proj_flag wbs_flag task_flag memo_type";
const TASKMEMO: &str = "memo_id task_id memo_type_id proj_id task_memo";

/// Hours and days off as P6 writes them.
fn clndr_data(week: &[Hours; 7], ex: &BTreeMap<i64, Hours>) -> String {
    let shifts = |h: &Hours| h.iter().enumerate().map(|(i, (a, b))| format!("(0||{i}(s|{}|f|{})())", fmt_hm(*a), fmt_hm(b % 1440))).collect::<String>();
    let days: String = week.iter().enumerate().map(|(i, h)| format!("(0||{}()({}))", i + 1, shifts(h))).collect();
    let off: String = ex.iter().enumerate().map(|(i, (d, h))| format!("(0||{i}(d|{})({}))", d + 25_569, shifts(h))).collect();
    format!("(0||CalendarData()((0||DaysOfWeek()({days}))(0||VIEW(ShowTotal|N)())(0||Exceptions()({off}))))")
}

pub fn export(p: &Project, s: &Schedule) -> Result<(Vec<u8>, Vec<Note>), String> {
    let mut o = Out(String::new());
    let mut notes = vec![];
    let time = |t: i64| fmt_datetime(t).replace('T', " ");
    let hours = |m: i64| fmt_num(m as f64 / 60.0);
    let y = |b: bool| if b { "Y" } else { "N" }.to_string();
    let (pid, dm) = ("1000".to_string(), p.day_minutes);
    let flags = p.summary_flags();
    let parents = p.parents();
    let started = p.tasks.iter().zip(&s.tasks).any(|(_, x)| x.started || x.done);
    let data = match p.status {
        Some(d) if started => (d + 1) * DAY,
        _ => s.start,
    };
    o.0.push_str(&format!("ERMHDR\t8.2.0\t{}\tProject\tadmin\tadmin\tdbxDatabaseNoName\tProject Management\tUSD\r\n", fmt_date(data.div_euclid(DAY))));
    let money = |x: f64| format!("{x:.4}");
    let sign = if p.currency.trim().is_empty() { "$".into() } else { clean(&p.currency) };
    o.table("CURRTYPE", CURRTYPE);
    o.row(CURRTYPE, &[("curr_id", "1".into()), ("decimal_digit_cnt", "2".into()), ("curr_symbol", sign), ("decimal_symbol", ".".into()), ("digit_group_symbol", ",".into()), ("pos_curr_fmt_type", "#1.1".into()), ("neg_curr_fmt_type", "(#1.1)".into()), ("curr_type", "Project currency".into()), ("curr_short_name", "USD".into()), ("group_digit_cnt", "3".into()), ("base_exch_rate", "1".into())]);
    o.table("OBS", OBS);
    o.row(OBS, &[("obs_id", "1".into()), ("seq_num", "0".into()), ("obs_name", "Enterprise".into())]);

    let short: String = p.name.chars().filter(|c| c.is_alphanumeric() || *c == '-' || *c == ' ').take(20).collect::<String>().trim().replace(' ', "-");
    let short = if short.is_empty() { "RPLAN".to_string() } else { short };
    o.table("PROJECT", PROJECT);
    let mut v: Vec<(&str, String)> = vec![("proj_id", pid.clone()), ("fy_start_month_num", "1".into()), ("name_sep_char", ".".into()), ("def_complete_pct_type", "CP_Drtn".into()), ("proj_short_name", short.clone()), ("clndr_id", "1".into()), ("task_code_base", "1000".into()), ("task_code_step", "10".into()), ("priority_num", "10".into()), ("critical_drtn_hr_cnt", "0".into()), ("def_cost_per_qty", "0.0000".into())];
    v.extend([("last_recalc_date", time(data)), ("plan_start_date", time(s.start)), ("scd_end_date", time(s.finish)), ("def_duration_type", "DT_FixedDrtn".into()), ("task_code_prefix", "A".into()), ("def_qty_type", "QT_Hour".into()), ("def_rate_type", "COST_PER_QTY".into()), ("def_task_type", "TT_Task".into()), ("critical_path_type", "CT_TotFloat".into()), ("sum_assign_level", "SL_Taskrsrc".into())]);
    for k in ["rsrc_self_add_flag", "allow_complete_flag", "rsrc_multi_assign_flag", "project_flag", "act_this_per_link_flag", "act_pct_link_flag", "task_code_prefix_flag", "def_rollup_dates_flag", "use_project_baseline_flag", "rem_target_link_flag"] {
        v.push((k, "Y".into()));
    }
    for k in ["checkout_flag", "step_complete_flag", "cost_qty_recalc_flag", "batch_sum_flag", "add_act_remain_flag", "reset_planned_flag", "allow_neg_act_flag"] {
        v.push((k, "N".into()));
    }
    o.row(PROJECT, &v);

    // ---------- calendars ----------
    let years = civil_from_days(p.start).0 - 1..=civil_from_days(s.finish.div_euclid(DAY)).0 + 2;
    let mut ex: BTreeMap<i64, Hours> = BTreeMap::new();
    for e in expand_recurring(&p.recurring, years).iter().chain(&p.exceptions) {
        for d in e.from..=e.to.min(e.from + 4000) {
            ex.insert(d, e.hours.clone());
        }
    }
    let elapsed = p.tasks.iter().any(|t| t.elapsed);
    let mut cals = vec![("Standard".to_string(), p.week.clone(), ex.clone(), dm)];
    cals.extend(p.calendars.iter().map(|c| (c.name.clone(), c.week.clone(), ex.clone(), dm)));
    if elapsed {
        cals.push(("Calendar time (24 hours)".into(), std::array::from_fn(|_| vec![(0, 1440)]), BTreeMap::new(), 1440));
    }
    o.table("CALENDAR", CALENDAR);
    for (i, (name, week, ex, day)) in cals.iter().enumerate() {
        let wk = week.iter().flatten().map(|(a, b)| (b - a) as i64).sum::<i64>();
        o.row(CALENDAR, &[("clndr_id", (i + 1).to_string()), ("default_flag", y(i == 0)), ("clndr_name", clean(name)), ("proj_id", pid.clone()), ("clndr_type", "CA_Project".into()), ("day_hr_cnt", hours(*day)), ("week_hr_cnt", hours(wk)), ("month_hr_cnt", hours(wk * 43 / 10)), ("year_hr_cnt", hours(wk * 50)), ("rsrc_private", "N".into()), ("clndr_data", clndr_data(week, ex))]);
    }

    // ---------- WBS: summaries; the project is the root ----------
    o.table("PROJWBS", PROJWBS);
    let wbs_id = |i: Option<usize>| i.map_or(1, |i| 100 + i).to_string();
    let mut seq: HashMap<Option<usize>, usize> = HashMap::new();
    for i in std::iter::once(None).chain((0..p.tasks.len()).filter(|i| flags[*i]).map(Some)) {
        let up = i.and_then(|i| parents[i]);
        let n = seq.entry(up).or_default();
        *n += i.is_some() as usize;
        let mut v = vec![("wbs_id", wbs_id(i)), ("proj_id", pid.clone()), ("obs_id", "1".into()), ("seq_num", (*n * 10).to_string()), ("proj_node_flag", y(i.is_none())), ("sum_data_flag", "N".into()), ("status_code", "WS_Open".into()), ("ev_compute_type", "EC_Cmp_pct".into()), ("ev_etc_compute_type", "EE_Rem_hr".into())];
        v.extend([("wbs_short_name", i.map_or(short.clone(), |_| n.to_string())), ("wbs_name", i.map_or(p.name.clone(), |i| p.tasks[i].name.clone()))]);
        if i.is_some() {
            v.push(("parent_wbs_id", wbs_id(up)));
        }
        o.row(PROJWBS, &v);
    }

    // ---------- people ----------
    let all = p.all_resources();
    let folk: HashMap<&str, usize> = all.iter().enumerate().filter(|(_, r)| r.kind != ResKind::Cost).map(|(i, r)| (r.name.as_str(), i)).collect();
    if !folk.is_empty() {
        o.table("RSRC", RSRC);
        let mut shorts = std::collections::HashSet::new();
        for (i, r) in all.iter().enumerate().filter(|(_, r)| r.kind != ResKind::Cost) {
            let mut code: String = if r.initials.is_empty() { r.name.chars().filter(|c| c.is_alphanumeric()).take(8).collect() } else { r.initials.clone() };
            if code.is_empty() || !shorts.insert(code.clone()) {
                code = format!("{code}{}", i + 1);
                shorts.insert(code.clone());
            }
            o.row(RSRC, &[("rsrc_id", (i + 1).to_string()), ("clndr_id", "1".into()), ("rsrc_seq_num", (i * 10).to_string()), ("email_addr", r.email.clone()), ("rsrc_name", r.name.clone()), ("rsrc_short_name", code), ("def_qty_per_hr", fmt_num(r.capacity.min(100) as f64 / 100.0)), ("cost_qty_type", "QT_Hour".into()), ("active_flag", "Y".into()), ("auto_compute_act_flag", "Y".into()), ("def_cost_qty_link_flag", "Y".into()), ("ot_flag", "N".into()), ("curr_id", "1".into()), ("rsrc_type", if r.kind == ResKind::Material { "RT_Mat" } else { "RT_Labor" }.into()), ("rsrc_notes", r.note.clone())]);
        }
        o.table("RSRCRATE", RSRCRATE);
        let mut n = 0;
        for (i, r) in all.iter().enumerate().filter(|(_, r)| r.kind != ResKind::Cost) {
            let mut days: Vec<i64> = std::iter::once(p.start.min(r.rates.first().map_or(p.start, |x| x.0 - 1))).chain(r.rates.iter().map(|x| x.0)).chain(r.caps.iter().map(|x| x.0)).collect();
            days.sort();
            days.dedup();
            for d in days {
                n += 1;
                o.row(RSRCRATE, &[("rsrc_rate_id", n.to_string()), ("rsrc_id", (i + 1).to_string()), ("max_qty_per_hr", fmt_num(r.capacity_on(d) as f64 / 100.0)), ("cost_per_qty", money(r.rate_on(d))), ("start_date", time(d * DAY))]);
            }
        }
    }

    // ---------- activities ----------
    let codes: Vec<Option<&str>> = p.tasks.iter().map(|t| t.field("Activity ID").filter(|c| !c.is_empty() && c.len() <= 40)).collect();
    let mut seen = std::collections::HashSet::new();
    let own = p.tasks.iter().enumerate().all(|(i, _)| flags[i] || codes[i].is_some_and(|c| seen.insert(c)));
    let cal_p = p.calendar()?;
    o.table("TASK", TASK);
    for (i, t) in p.tasks.iter().enumerate().filter(|(i, _)| !flags[*i]) {
        let sc = &s.tasks[i];
        let stone = sc.ef == sc.es;
        let len = if t.elapsed { sc.ef - sc.es } else { sc.dur };
        let left = if sc.done { 0 } else { (len as f64 * (1.0 - sc.pct / 100.0)).round() as i64 };
        let work = sc.work;
        let work_left = if len > 0 { work * left / len } else { 0 };
        let cal = if t.elapsed { cals.len() } else { t.cal.as_ref().and_then(|c| p.calendars.iter().position(|n| n.name == *c)).map_or(1, |k| k + 2) };
        let begun = sc.started || sc.done || sc.pct > 0.0;
        let mut v: Vec<(&str, String)> = vec![("task_id", t.id.to_string()), ("proj_id", pid.clone()), ("wbs_id", wbs_id(parents[i])), ("clndr_id", cal.to_string()), ("phys_complete_pct", fmt_num(sc.pct.round())), ("rev_fdbk_flag", "N".into()), ("lock_plan_flag", "N".into()), ("auto_compute_act_flag", "N".into()), ("complete_pct_type", "CP_Drtn".into())];
        v.extend([
            ("task_type", if stone && cal_p.next_work(sc.es) == sc.es { "TT_Mile" } else if stone { "TT_FinMile" } else { "TT_Task" }.into()),
            ("duration_type", "DT_FixedDrtn".into()),
            ("status_code", if sc.done { "TK_Complete" } else if begun { "TK_Active" } else { "TK_NotStart" }.into()),
            ("task_code", if own { codes[i].unwrap_or("").into() } else { format!("A{:04}", t.id as u64 * 10) }),
            ("task_name", t.name.clone()),
            ("remain_drtn_hr_cnt", hours(left)),
            ("target_drtn_hr_cnt", hours(len)),
            ("act_work_qty", hours(work - work_left)),
            ("remain_work_qty", hours(work_left)),
            ("target_work_qty", hours(work)),
            ("target_equip_qty", "0".into()),
            ("act_equip_qty", "0".into()),
            ("remain_equip_qty", "0".into()),
            ("priority_type", match t.priority { 0..=199 => "PT_Lowest", 200..=399 => "PT_Low", 400..=600 => "PT_Normal", 601..=800 => "PT_High", _ => "PT_Top" }.into()),
            ("driving_path_flag", "N".into()),
        ]);
        let planned = t.baseline().map_or((sc.es, sc.ef), |b| (b.start, b.finish));
        v.extend([("target_start_date", time(planned.0)), ("target_end_date", time(planned.1)), ("early_start_date", time(sc.es)), ("early_end_date", time(sc.ef)), ("late_start_date", time(sc.ls)), ("late_end_date", time(sc.lf))]);
        if !sc.done {
            v.extend([("total_float_hr_cnt", hours(sc.slack)), ("free_float_hr_cnt", hours(sc.free_slack)), ("restart_date", time(if begun { sc.es.max(data) } else { sc.es })), ("reend_date", time(sc.ef))]);
        }
        if begun {
            v.push(("act_start_date", time(t.actual_start.unwrap_or(sc.es))));
        }
        if sc.done {
            v.push(("act_end_date", time(t.actual_finish.unwrap_or(sc.ef))));
        }
        let rule = match (t.manual, t.constraint) {
            (Some(m), _) => Some(("CS_MANDSTART", Some(m))),
            (_, Constraint::Asap) => None,
            (_, Constraint::Alap) => Some(("CS_ALAP", None)),
            (_, Constraint::Snet(d)) => Some(("CS_MSOA", Some(d))),
            (_, Constraint::Snlt(d)) => Some(("CS_MSOB", Some(d))),
            (_, Constraint::Fnet(d)) => Some(("CS_MEOA", Some(d))),
            (_, Constraint::Fnlt(d)) => Some(("CS_MEOB", Some(d))),
            (_, Constraint::Mso(d)) => Some(("CS_MSO", Some(d))),
            (_, Constraint::Mfo(d)) => Some(("CS_MEO", Some(d))),
        };
        // What leveling moved stays moved.
        let rule = rule.or((t.delay > 0 && !begun).then_some(("CS_MSOA", Some(sc.es))));
        let due = t.deadline.map(|d| ("CS_MEOB", Some(d * DAY + p.week[weekday(d)].last().map_or(1020, |h| h.1 as i64).min(1439))));
        let (a, b) = if rule.is_some() { (rule, due) } else { (due, None) };
        if let Some((k, d)) = a {
            v.push(("cstr_type", k.into()));
            v.extend(d.map(|d| ("cstr_date", time(d))));
        }
        if let Some((k, d)) = b {
            v.push(("cstr_type2", k.into()));
            v.extend(d.map(|d| ("cstr_date2", time(d))));
        }
        o.row(TASK, &v);
    }

    // ---------- relationships: P6 has none for WBS elements, so their activities get them ----------
    let leaves = |i: usize| -> Vec<usize> {
        if !flags[i] {
            return vec![i];
        }
        (i + 1..p.tasks.len()).take_while(|&j| p.tasks[j].level > p.tasks[i].level).filter(|&j| !flags[j]).collect()
    };
    let at: HashMap<u32, usize> = p.tasks.iter().enumerate().map(|(i, t)| (t.id, i)).collect();
    let mut links: BTreeMap<(usize, usize), (Link, i64)> = BTreeMap::new();
    let (mut spread, mut too_many) = (false, 0);
    for (i, t) in p.tasks.iter().enumerate() {
        for d in &t.deps {
            let Some(&j) = at.get(&d.id) else { continue };
            spread |= flags[i] || flags[j];
            let mut from = leaves(j);
            if matches!(d.kind, Link::SS | Link::SF) && flags[j] {
                // A phase starts with its first activity.
                from = from.into_iter().min_by_key(|&k| s.tasks[k].es).into_iter().collect();
            }
            let to = leaves(i);
            if from.len() * to.len() > 400 {
                // Then only the activity that finishes last holds the rest.
                too_many += 1;
                from = from.into_iter().max_by_key(|&k| s.tasks[k].ef).into_iter().collect();
            }
            let lag = d.pct.map_or(d.lag, |x| s.tasks[j].span * x as i64 / 100);
            for &a in &to {
                for &b in &from {
                    links.entry((a, b)).or_insert((d.kind, lag));
                }
            }
        }
    }
    if !links.is_empty() {
        o.table("TASKPRED", TASKPRED);
        for (n, ((a, b), (kind, lag))) in links.iter().enumerate() {
            o.row(TASKPRED, &[("task_pred_id", (n + 1).to_string()), ("task_id", p.tasks[*a].id.to_string()), ("pred_task_id", p.tasks[*b].id.to_string()), ("proj_id", pid.clone()), ("pred_proj_id", pid.clone()), ("pred_type", format!("PR_{}", kind.as_str())), ("lag_hr_cnt", hours(*lag))]);
        }
    }
    if spread {
        notes.push(Note::plain(if too_many > 0 { "xer-phase-links-last" } else { "xer-phase-links" }));
    }

    // ---------- assignments and expenses ----------
    if p.tasks.iter().any(|t| t.who.iter().any(|a| folk.contains_key(a.name.as_str()))) {
        o.table("TASKRSRC", TASKRSRC);
        let mut n = 0;
        for (i, t) in p.tasks.iter().enumerate().filter(|(i, _)| !flags[*i]) {
            let sc = &s.tasks[i];
            for a in &t.who {
                let Some(&k) = folk.get(a.name.as_str()) else { continue };
                n += 1;
                let mat = all[k].kind == ResKind::Material;
                let per = a.units as f64 / 100.0;
                let qty = if mat { a.amount } else { a.work.map_or(sc.dur as f64 * per, |w| w as f64) / 60.0 };
                let left = if sc.done { 0.0 } else { qty * (1.0 - sc.pct / 100.0) };
                let rate = all[k].rate_on(sc.es.div_euclid(DAY));
                let per_hour = if mat { if sc.dur > 0 { qty * 60.0 / sc.dur as f64 } else { 0.0 } } else { per };
                let mut v: Vec<(&str, String)> = vec![("taskrsrc_id", n.to_string()), ("task_id", t.id.to_string()), ("proj_id", pid.clone()), ("cost_qty_link_flag", "Y".into()), ("rsrc_id", (k + 1).to_string()), ("remain_qty", fmt_num(left)), ("target_qty", fmt_num(qty)), ("remain_qty_per_hr", fmt_num(per_hour)), ("target_qty_per_hr", fmt_num(per_hour)), ("target_lag_drtn_hr_cnt", hours(a.delay)), ("relag_drtn_hr_cnt", "0".into()), ("act_ot_qty", "0".into()), ("act_reg_qty", fmt_num(qty - left))];
                v.extend([("cost_per_qty", money(rate)), ("target_cost", money(qty * rate)), ("act_reg_cost", money((qty - left) * rate)), ("act_ot_cost", money(0.0)), ("remain_cost", money(left * rate)), ("target_start_date", time(sc.es)), ("target_end_date", time(sc.ef)), ("rollup_dates_flag", "Y".into()), ("ts_pend_act_end_flag", "N".into()), ("rate_type", "COST_PER_QTY".into()), ("rsrc_type", if mat { "RT_Mat" } else { "RT_Labor" }.into()), ("cost_per_qty_source_type", "ST_Rsrc".into())]);
                o.row(TASKRSRC, &v);
            }
        }
    }
    let mut costs: Vec<(u32, String, f64, f64)> = vec![];
    let mut phase_cost = false;
    for (i, t) in p.tasks.iter().enumerate() {
        phase_cost |= flags[i] && t.cost > 0.0;
        if !flags[i] {
            costs.extend((t.cost > 0.0).then(|| (t.id, "Fixed cost".to_string(), t.cost, s.tasks[i].pct)));
            costs.extend(t.who.iter().filter(|a| a.form == Form::Money && a.amount > 0.0).map(|a| (t.id, a.name.clone(), a.amount, s.tasks[i].pct)));
        }
    }
    if !costs.is_empty() {
        o.table("PROJCOST", PROJCOST);
        for (n, (id, name, c, pct)) in costs.iter().enumerate() {
            let act = c * pct / 100.0;
            o.row(PROJCOST, &[("cost_item_id", (n + 1).to_string()), ("proj_id", pid.clone()), ("task_id", id.to_string()), ("cost_name", name.clone()), ("act_cost", money(act)), ("cost_per_qty", money(*c)), ("remain_cost", money(c - act)), ("target_cost", money(*c)), ("cost_load_type", "CL_Uniform".into()), ("auto_compute_act_flag", "Y".into()), ("target_qty", "1".into())]);
        }
    }

    // ---------- custom fields as activity codes ----------
    let fields: Vec<&FieldDef> = p.fields.iter().filter(|f| !(own && f.name == "Activity ID") && p.tasks.iter().enumerate().any(|(i, t)| !flags[i] && t.field(&f.name).is_some_and(|v| !v.is_empty()))).collect();
    if !fields.is_empty() {
        let mut values: Vec<(usize, &str)> = vec![];
        let mut place: HashMap<(usize, &str), usize> = HashMap::new();
        for (k, f) in fields.iter().enumerate() {
            for t in p.tasks.iter().enumerate().filter(|(i, _)| !flags[*i]).map(|x| x.1) {
                if let Some(v) = t.field(&f.name).filter(|v| !v.is_empty()) {
                    place.entry((k, v)).or_insert_with(|| {
                        values.push((k, v));
                        values.len()
                    });
                }
            }
        }
        o.table("ACTVTYPE", ACTVTYPE);
        for (k, f) in fields.iter().enumerate() {
            o.row(ACTVTYPE, &[("actv_code_type_id", (k + 1).to_string()), ("actv_short_len", "60".into()), ("seq_num", (k * 10).to_string()), ("actv_code_type", f.name.chars().take(40).collect()), ("proj_id", pid.clone()), ("actv_code_type_scope", "AS_Project".into())]);
        }
        o.table("ACTVCODE", ACTVCODE);
        for (n, (k, v)) in values.iter().enumerate() {
            o.row(ACTVCODE, &[("actv_code_id", (n + 1).to_string()), ("actv_code_type_id", (k + 1).to_string()), ("actv_code_name", v.chars().take(120).collect()), ("short_name", v.chars().take(60).collect()), ("seq_num", (n * 10).to_string())]);
        }
        o.table("TASKACTV", TASKACTV);
        for t in p.tasks.iter().enumerate().filter(|(i, _)| !flags[*i]).map(|x| x.1) {
            for (k, f) in fields.iter().enumerate() {
                if let Some(n) = t.field(&f.name).and_then(|v| place.get(&(k, v))) {
                    o.row(TASKACTV, &[("task_id", t.id.to_string()), ("actv_code_type_id", (k + 1).to_string()), ("actv_code_id", n.to_string()), ("proj_id", pid.clone())]);
                }
            }
        }
    }
    let noted: Vec<&Task> = p.tasks.iter().enumerate().filter(|(i, t)| !flags[*i] && !t.note.is_empty()).map(|x| x.1).collect();
    if !noted.is_empty() {
        o.table("MEMOTYPE", MEMOTYPE);
        o.row(MEMOTYPE, &[("memo_type_id", "1".into()), ("seq_num", "0".into()), ("eps_flag", "N".into()), ("proj_flag", "N".into()), ("wbs_flag", "N".into()), ("task_flag", "Y".into()), ("memo_type", "Notes".into())]);
        o.table("TASKMEMO", TASKMEMO);
        for (n, t) in noted.iter().enumerate() {
            o.row(TASKMEMO, &[("memo_id", (n + 1).to_string()), ("task_id", t.id.to_string()), ("memo_type_id", "1".into()), ("proj_id", pid.clone()), ("task_memo", super::xml::esc(&t.note))]);
        }
    }
    o.0.push_str("%E\r\n");

    let mut gone: Vec<(&'static str, bool)> = ALWAYS.iter().filter(|k| !matches!(**k, "task-calendars" | "dated-rates")).map(|k| (*k, false)).collect();
    gone.push(("people-calendars", false));
    gone.push(("phase-details", phase_cost || p.tasks.iter().enumerate().any(|(i, t)| flags[i] && (!t.note.is_empty() || t.deadline.is_some() || !t.fields.is_empty()))));
    gone.push(("inactive", p.tasks.iter().any(|t| t.inactive)));
    notes.extend(lost(p, &gone));
    // P6 reads the Windows code page; names it can't write need UTF-8.
    let bytes = encode_1252(&o.0).unwrap_or_else(|| {
        notes.push(Note::plain("xer-utf8"));
        o.0.clone().into_bytes()
    });
    Ok((bytes, notes))
}
