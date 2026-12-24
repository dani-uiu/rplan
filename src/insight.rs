//! Answers about a schedule: why a date is what it is, what lies between two tasks, what is
//! wrong and which change would fix it, how healthy the plan is, and what differs between two.
//!
//! Answers are codes with their figures, never sentences: the interface puts them into words
//! in the reader's language. `docs/API.md` lists every code.

use crate::calendar::*;
use crate::model::*;
use crate::schedule::*;
use crate::server::{js, load, mutate, num, parse_resolved, project_json, reply, Ctx, Req, Resp};
use std::collections::{HashMap, HashSet};
use std::fmt::Write as _;

/// A scheduled plan with what's needed to ask questions about it.
pub struct Plan<'a> {
    pub p: &'a Project,
    pub(crate) pr: Prep<'a>,
    pub(crate) run: Run,
    pub s: Schedule,
    t0: i64,
}

/// What set a start: the code, its figures as JSON members, and the task it leads back to.
#[derive(Clone, Debug)]
pub struct Driver {
    pub code: &'static str,
    /// Where it puts the start.
    pub at: i64,
    pub args: String,
    pub from: Option<usize>,
    /// For the terminal.
    pub words: String,
}

fn list(v: &[String]) -> String {
    v.join(",")
}

impl<'a> Plan<'a> {
    pub fn new(p: &'a Project) -> Result<Plan<'a>, String> {
        let pr = Prep::new(p)?;
        Ok(Plan { run: pr.passes(), s: schedule_prep(&pr), t0: p.start * DAY, p, pr })
    }

    pub fn index(&self, id: u32) -> Result<usize, String> {
        self.p.tasks.iter().position(|t| t.id == id).ok_or(format!("there's no task {id}"))
    }

    fn id(&self, i: usize) -> u32 {
        self.p.tasks[i].id
    }

    fn label(&self, i: usize) -> String {
        format!("#{} {}", self.id(i), self.p.tasks[i].name)
    }

    /// Every limit on the start of leaf `i`, as the start it allows, the latest first.
    fn starts(&self, i: usize) -> Vec<(Src, i64, i64)> {
        let mut v = vec![];
        self.pr.bounds(i, &self.run.s, |src, fin, at| {
            let raw = if fin { self.pr.start_for(i, at) } else { at };
            v.push((src, raw, self.pr.snap(i, raw)));
        });
        // The project start explains nothing when something else says the same.
        v.sort_by_key(|x| (std::cmp::Reverse(x.2), x.0 == Src::ProjectStart, x.0 == Src::Status));
        v
    }

    fn bound(&self, i: usize, src: Src, at: i64) -> Driver {
        let t = &self.p.tasks[i];
        let lag_words = |lag: i64, el: bool| if lag == 0 { String::new() } else { format!(" {} {}", if lag > 0 { "plus" } else { "minus" }, fmt_dur_e(lag.abs(), el, self.p.day_minutes)) };
        match src {
            Src::ProjectStart => Driver { code: "project_start", at, args: String::new(), from: None, words: "the project starts then".into() },
            Src::Status => Driver { code: "status", at, args: format!(r#","date":"{}""#, fmt_date(self.p.status.unwrap_or(0))), from: None, words: "unstarted work can't be before the status date".into() },
            Src::Constraint(c) => {
                let k = self.p.tasks[c].constraint;
                let args = format!(r#","type":"{}","date":{},"on":{}"#, k.code(), k.date().map_or(0, |x| x - self.t0), self.id(c));
                Driver { code: "constraint", at, args, from: None, words: format!("constraint {} {}", k.code(), k.date().map_or(String::new(), fmt_datetime)) }
            }
            Src::Ext(k) => {
                let x = &t.ext[k];
                let args = format!(r#","label":{},"kind":"{}","lag":{}"#, js(&x.label), x.kind.as_str(), x.lag);
                Driver { code: "external", at, args, from: None, words: format!("waits for {} in another project{}", x.label, lag_words(x.lag, false)) }
            }
            Src::Link(k) => {
                let l = &self.pr.g.links[k];
                let args = format!(r#","id":{},"name":{},"on":{}{}"#, self.id(l.from), js(&self.p.tasks[l.from].name), self.id(l.on), link_args(l));
                let lag = l.pct.map_or_else(|| lag_words(l.lag, l.elapsed), |x| format!(" plus {x}% of it"));
                Driver { code: "link", at, args, from: Some(l.from), words: format!("waits for {} ({}{lag})", self.label(l.from), l.kind.as_str()) }
            }
        }
    }

    /// Who has to end before a leveled task can start: tasks of the same people that end
    /// right where it starts.
    fn blockers(&self, i: usize) -> Vec<(usize, String)> {
        let (t, sc) = (&self.p.tasks[i], &self.run.s[i]);
        let mut out = vec![];
        for (k, o) in self.p.tasks.iter().enumerate() {
            let q = &self.run.s[k];
            if k == i || self.pr.g.summary[k] || q.inactive || q.ef > sc.es || q.ef <= q.es || self.pr.cals.task[i].work_between(q.ef, sc.es) != 0 {
                continue;
            }
            if let Some(a) = o.who.iter().find(|a| t.who.iter().any(|b| b.name == a.name) && self.p.resource(&a.name).kind == ResKind::Work) {
                out.push((k, a.name.clone()));
            }
        }
        out
    }

    /// What moved the start past the moment `raw` the limits allow: someone's time off, the
    /// task's own calendar, a pause, or only nights, weekends and holidays.
    fn wait(&self, i: usize, raw: i64, es: i64) -> Option<Driver> {
        let t = &self.p.tasks[i];
        let base = &self.pr.cals.base;
        if t.elapsed || self.pr.eff[i] == 0 || es <= raw {
            return None;
        }
        let open = base.next_work(raw);
        let span = |a: i64| format!(r#","from":{},"to":{}"#, a - self.t0, es - self.t0);
        if es > open {
            let own = own_time(self.p, t);
            let mut who: Vec<&Resource> = own.iter().copied().filter(|r| personal(base, r).next_work(open) > open).collect();
            let shift = t.cal.as_ref().filter(|n| self.p.named_calendar(base, n).is_ok_and(|c| c.next_work(open) > open));
            let paused = t.splits.iter().chain(&t.lsplits).any(|&(a, b)| (a..=b).contains(&open.div_euclid(DAY)));
            if who.is_empty() && shift.is_none() && !paused {
                who = own;
            }
            if !who.is_empty() {
                let off = who.iter().any(|r| r.off.iter().any(|&(a, b)| (a..=b).contains(&open.div_euclid(DAY))));
                let names: Vec<String> = who.iter().map(|r| js(&r.name)).collect();
                let words = format!("{} {} until then", who.iter().map(|r| r.name.as_str()).collect::<Vec<_>>().join(", "), if off { "is off" } else { "doesn't work" });
                return Some(Driver { code: "person", at: es, args: format!(r#","who":[{}],"off":{off}{}"#, list(&names), span(open)), from: None, words });
            }
            if let Some(n) = shift {
                return Some(Driver { code: "task_calendar", at: es, args: format!(r#","calendar":{}{}"#, js(n), span(open)), from: None, words: format!("the calendar “{n}” has no hours before then") });
            }
            return Some(Driver { code: "pause", at: es, args: span(open), from: None, words: "the task is paused until then".into() });
        }
        // An ordinary night needs no explanation; whole days off do.
        let off: Vec<i64> = (raw.div_euclid(DAY)..es.div_euclid(DAY)).filter(|&d| !base.is_working_day(d)).collect();
        if off.is_empty() {
            return None;
        }
        let y = civil_from_days(off[0]).0;
        let mut names: Vec<String> = vec![];
        for e in self.p.exceptions.iter().chain(&expand_recurring(&self.p.recurring, y..=y + 1)) {
            if e.hours.is_empty() && !e.name.is_empty() && off.iter().any(|d| (e.from..=e.to).contains(d)) && !names.contains(&e.name) {
                names.push(e.name.clone());
            }
        }
        let args = format!(r#","days":{},"holidays":[{}]{}"#, off.len(), list(&names.iter().map(|x| js(x)).collect::<Vec<_>>()), span(raw));
        let words = format!("{} day(s) without work before it{}", off.len(), if names.is_empty() { String::new() } else { format!(" ({})", names.join(", ")) });
        Some(Driver { code: "calendar", at: es, args, from: None, words })
    }

    /// The steps that put the start of `i` where it is, first to last; the last one that isn't
    /// just the project calendar is the answer (its index comes second).
    pub fn steps(&self, i: usize) -> (Vec<Driver>, usize) {
        let (t, sc, pr) = (&self.p.tasks[i], &self.run.s[i], &self.pr);
        let at = sc.es;
        let one = |code, args, words: &str| (vec![Driver { code, at, args, from: None, words: words.to_string() }], 0);
        if sc.summary {
            let c = pr.g.children[i].iter().copied().filter(|&c| sc.inactive || !pr.g.inactive[c]).min_by_key(|&c| self.run.s[c].es);
            let Some(c) = c else { return one("project_start", String::new(), "the project starts then") };
            let args = format!(r#","id":{},"name":{}"#, self.id(c), js(&self.p.tasks[c].name));
            return (vec![Driver { code: "summary", at, args, from: Some(c), words: format!("its first task is {}", self.label(c)) }], 0);
        }
        if t.actual_start.is_some() || t.actual_finish.is_some() {
            return one("actual", format!(r#","finished":{}"#, t.actual_finish.is_some()), "it really started then");
        }
        if t.manual.is_some() {
            return one("manual", String::new(), "its start was set by hand");
        }
        let v = self.starts(i);
        let (src, raw, es0) = v[0];
        let mut steps = vec![self.bound(i, src, es0)];
        if let Constraint::Mso(x) | Constraint::Mfo(x) = t.constraint {
            let args = format!(r#","type":"{}","date":{},"on":{}"#, t.constraint.code(), x - self.t0, t.id);
            steps.push(Driver { code: "constraint", at, args, from: None, words: format!("it must {} on {}", if t.constraint.code() == "mso" { "start" } else { "finish" }, fmt_datetime(x)) });
            return (steps, 1);
        }
        steps.extend(self.wait(i, raw, es0));
        if es0 < at && t.constraint == Constraint::Alap {
            steps.push(Driver { code: "alap", at, args: String::new(), from: None, words: "it's scheduled as late as possible".into() });
        } else if pr.delay[i] > 0 && !sc.started {
            let by = self.blockers(i);
            let args = format!(
                r#","delay":{},"waitsFor":[{}]"#,
                pr.delay[i],
                list(&by.iter().map(|(k, who)| format!(r#"{{"id":{},"name":{},"who":{}}}"#, self.id(*k), js(&self.p.tasks[*k].name), js(who))).collect::<Vec<_>>())
            );
            let words = match by.first() {
                Some((k, who)) => format!("{who} is busy with {} until then", self.label(*k)),
                None => format!("leveling delays it by {}", fmt_dur(pr.delay[i], self.p.day_minutes)),
            };
            steps.push(Driver { code: "leveling", at, args, from: by.first().map(|b| b.0).or(steps[0].from), words });
        }
        let main = steps.iter().rposition(|d| d.code != "calendar").unwrap_or(0);
        (steps, main)
    }

    pub fn driver(&self, i: usize) -> Driver {
        let (mut v, k) = self.steps(i);
        let mut d = v.swap_remove(k);
        if d.from.is_none() && !matches!(d.code, "constraint" | "project_start" | "status" | "external") {
            // Someone's day off explains the last step; the chain goes on through the link before it.
            d.from = v.first().and_then(|x| x.from).filter(|_| d.code != "actual" && d.code != "manual");
        }
        d
    }

    /// Task `i` and what drives it, all the way back.
    pub fn chain(&self, i: usize) -> Vec<(usize, Driver)> {
        let mut out: Vec<(usize, Driver)> = vec![];
        let mut seen = HashSet::new();
        let mut at = Some(i);
        while let Some(k) = at.filter(|k| seen.insert(*k)) {
            let mut d = self.driver(k);
            // A summary reached through its finish is there because of its last task.
            let by_end = out.last().is_some_and(|(j, _)| self.pr.g.incoming[*j].iter().any(|&l| self.pr.g.links[l].from == k && matches!(self.pr.g.links[l].kind, Link::FS | Link::FF)))
                || out.last().is_some_and(|(j, prev)| prev.code == "summary_end" && self.pr.g.parents[k] == Some(*j));
            if self.pr.g.summary[k] && by_end {
                if let Some(c) = self.pr.g.children[k].iter().copied().filter(|&c| !self.pr.g.inactive[c]).max_by_key(|&c| self.run.s[c].ef) {
                    let args = format!(r#","id":{},"name":{}"#, self.id(c), js(&self.p.tasks[c].name));
                    d = Driver { code: "summary_end", at: self.run.s[k].ef, args, from: Some(c), words: format!("its last task is {}", self.label(c)) };
                }
            }
            at = d.from;
            out.push((k, d));
        }
        out
    }

    fn driver_json(&self, d: &Driver) -> String {
        format!(r#"{{"code":"{}","at":{}{}}}"#, d.code, d.at - self.t0, d.args)
    }

    /// How much earlier `i` could start without its driver, and what would hold it then:
    /// (what goes away, new start, working minutes gained, the next driver).
    pub fn earlier(&self, i: usize) -> Option<(Vec<Driver>, i64, i64, Driver)> {
        let sc = &self.run.s[i];
        if sc.summary || dated(&self.p.tasks[i]) && self.p.tasks[i].manual.is_none_or(|_| sc.started) {
            return None;
        }
        let v = self.starts(i);
        let (steps, k) = self.steps(i);
        let main = steps[k].clone();
        let (gone, start, next) = match main.code {
            // Without the delay, the date, or the pin, the limits before it decide.
            "leveling" | "alap" | "manual" => (vec![main], v[0].2, self.bound(i, v[0].0, v[0].2)),
            "constraint" if matches!(self.p.tasks[i].constraint, Constraint::Mso(_) | Constraint::Mfo(_)) => (vec![main], v[0].2, self.bound(i, v[0].0, v[0].2)),
            "person" | "task_calendar" | "pause" => {
                let open = self.pr.cals.base.next_work(v[0].1);
                (vec![main], open, self.bound(i, v[0].0, open))
            }
            _ => {
                let tied: Vec<&(Src, i64, i64)> = v.iter().filter(|x| x.2 == v[0].2).collect();
                if tied.iter().any(|x| x.0 == Src::ProjectStart) {
                    return None;
                }
                let next = v.iter().find(|x| x.2 < v[0].2)?;
                (tied.iter().map(|x| self.bound(i, x.0, x.2)).collect(), next.2, self.bound(i, next.0, next.2))
            }
        };
        let gain = self.pr.cals.base.work_between(start, sc.es);
        (gain > 0).then_some((gone, start, gain, next))
    }

    /// Does link `k` decide the start of its successor?
    fn drives(&self, k: usize) -> bool {
        let q = self.pr.g.links[k].to;
        let t = &self.p.tasks[q];
        if dated(t) || matches!(t.constraint, Constraint::Mso(_) | Constraint::Mfo(_)) {
            return false;
        }
        let v = self.starts(q);
        v.iter().any(|x| x.0 == Src::Link(k) && x.2 == v[0].2)
    }

    /// The links by which `i` holds others up, its summaries' included when it's `i` that
    /// ends (or starts) them.
    fn outgoing(&self, i: usize) -> Vec<usize> {
        let (g, s) = (&self.pr.g, &self.run.s);
        let mut out = vec![];
        let mut at = Some(i);
        while let Some(f) = at {
            out.extend(g.outgoing[f].iter().copied().filter(|&k| f == i || if matches!(g.links[k].kind, Link::FS | Link::FF) { s[f].ef == s[i].ef } else { s[f].es == s[i].es }));
            at = g.parents[f];
        }
        out
    }

    pub fn why_json(&self, i: usize) -> String {
        let (t, sc) = (&self.p.tasks[i], &self.run.s[i]);
        let rel = |x: i64| x - self.t0;
        let (steps, _) = self.steps(i);
        let main = self.driver(i);
        // Other limits that say exactly the same.
        let also: Vec<String> = if matches!(main.code, "link" | "constraint" | "external" | "status") && !sc.summary && !dated(t) {
            let v = self.starts(i);
            v.iter().skip(1).filter(|x| x.2 == v[0].2 && x.0 != Src::ProjectStart).map(|x| self.driver_json(&self.bound(i, x.0, x.2))).collect()
        } else {
            vec![]
        };
        let chain: Vec<String> = self
            .chain(i)
            .iter()
            .map(|(k, d)| format!(r#"{{"id":{},"name":{},"start":{},"finish":{},"driver":{}}}"#, self.id(*k), js(&self.p.tasks[*k].name), rel(self.run.s[*k].es), rel(self.run.s[*k].ef), self.driver_json(d)))
            .collect();
        let earlier = self.earlier(i).map_or("null".into(), |(gone, start, gain, next)| {
            format!(
                r#"{{"without":[{}],"start":{},"gain":{gain},"gainDays":{},"next":{}}}"#,
                list(&gone.iter().map(|d| self.driver_json(d)).collect::<Vec<_>>()),
                rel(start),
                num(gain as f64 / self.p.day_minutes as f64),
                self.driver_json(&next)
            )
        });
        let mut pushes: Vec<String> = self
            .outgoing(i)
            .into_iter()
            .map(|k| {
                let l = &self.pr.g.links[k];
                let q = &self.p.tasks[l.to];
                let gap = self.pr.gap(l, &self.run.s, i);
                format!(r#"{{"code":"link","id":{},"name":{},"on":{},"drives":{},"gap":{}{}}}"#, q.id, js(&q.name), self.id(l.on), self.drives(k), gap.map_or("null".into(), |g| g.to_string()), link_args(l))
            })
            .collect();
        if !sc.summary {
            for (k, q) in self.p.tasks.iter().enumerate() {
                if self.pr.delay[k] > 0 && !self.run.s[k].started && !self.pr.g.summary[k] && !self.pr.g.inactive[k] && self.run.s[k].es >= sc.ef {
                    if let Some((_, who)) = self.blockers(k).iter().find(|b| b.0 == i) {
                        pushes.push(format!(r#"{{"code":"leveling","id":{},"name":{},"who":{},"drives":true,"gap":0}}"#, q.id, js(&q.name), js(who)));
                    }
                }
            }
        }
        let end = if t.actual_finish.is_some() {
            r#"{"code":"actual"}"#.to_string()
        } else if sc.summary {
            r#"{"code":"summary"}"#.to_string()
        } else {
            match self.pr.status_t {
                Some(st) if sc.started && !sc.done && t.manual.is_none() && self.pr.adv(i, sc.es, self.pr.part[i]) < st => {
                    format!(r#"{{"code":"status","resumes":{}}}"#, rel(self.pr.snap(i, st)))
                }
                _ => r#"{"code":"duration"}"#.to_string(),
            }
        };
        format!(
            r#"{{"ok":true,"id":{},"name":{},"start":{},"finish":{},"slack":{},"crit":{},"driver":{},"steps":[{}],"also":[{}],"end":{end},"earlier":{earlier},"chain":[{}],"pushes":[{}]}}"#,
            t.id,
            js(&t.name),
            rel(sc.es),
            rel(sc.ef),
            sc.slack,
            sc.crit,
            self.driver_json(&main),
            list(&steps.iter().map(|d| self.driver_json(d)).collect::<Vec<_>>()),
            list(&also),
            list(&chain),
            list(&pushes)
        )
    }

    /// All the tasks and links on any way from `a` to `b`: (tasks in schedule order, link numbers).
    /// Going into a summary reaches everything in it; leaving it happens through what's in it.
    pub fn between(&self, a: usize, b: usize) -> (Vec<usize>, Vec<usize>) {
        let g = &self.pr.g;
        let n = self.p.tasks.len();
        // Each task has a way in (i) and a way out (i + n).
        let mut next: Vec<Vec<(usize, Option<usize>)>> = vec![vec![]; 2 * n];
        for i in 0..n {
            if g.summary[i] {
                next[i].extend(g.children[i].iter().map(|&c| (c, None)));
            } else {
                next[i].push((i + n, None));
            }
            if let Some(j) = g.parents[i] {
                next[i + n].push((j + n, None));
            }
        }
        for (k, l) in g.links.iter().enumerate() {
            if !g.inactive[l.to] {
                next[l.from + n].push((l.to, Some(k)));
            }
        }
        let mut prev: Vec<Vec<usize>> = vec![vec![]; 2 * n];
        for (i, v) in next.iter().enumerate() {
            for &(k, _) in v {
                prev[k].push(i);
            }
        }
        let walk = |from: usize, next: &dyn Fn(usize) -> Vec<usize>| {
            let mut seen = vec![false; 2 * n];
            let mut todo = vec![from];
            while let Some(i) = todo.pop() {
                if !std::mem::replace(&mut seen[i], true) {
                    todo.extend(next(i));
                }
            }
            seen
        };
        let ahead = walk(a, &|i| next[i].iter().map(|x| x.0).collect());
        let back = walk(b + n, &|i| prev[i].clone());
        if !ahead[b + n] {
            return (vec![], vec![]);
        }
        let on = |i: usize| ahead[i] && back[i];
        let links: Vec<usize> = (0..n).flat_map(|i| next[i + n].iter().filter(move |x| on(i + n) && on(x.0)).filter_map(|x| x.1)).collect();
        let mut tasks: Vec<usize> = (0..n).filter(|&i| i == a || i == b || (!g.summary[i] && (on(i) || on(i + n))) || links.iter().any(|&k| g.links[k].from == i)).collect();
        tasks.sort_by_key(|&i| (self.run.s[i].es, self.run.s[i].ef, i));
        (tasks, links)
    }

    pub fn path_json(&self, a: usize, b: usize) -> String {
        let (mut tasks, mut links) = self.between(a, b);
        // Asked the other way round: say so instead of "nothing".
        let reversed = tasks.is_empty() && a != b;
        if reversed {
            (tasks, links) = self.between(b, a);
        }
        let found = !tasks.is_empty();
        let l: Vec<String> = links
            .iter()
            .map(|&k| {
                let l = &self.pr.g.links[k];
                format!(r#"{{"from":{},"to":{},"on":{},"drives":{},"gap":{}{}}}"#, self.id(l.from), self.id(l.to), self.id(l.on), self.drives(k), self.pr.gap(l, &self.run.s, l.from).map_or("null".into(), |g| g.to_string()), link_args(l))
            })
            .collect();
        // The chain that decides the date, if it goes all the way.
        let (from, to) = if reversed { (b, a) } else { (a, b) };
        let chain = self.chain(to);
        let driving = match chain.iter().position(|(k, _)| *k == from) {
            Some(n) if found => list(&chain[..=n].iter().rev().map(|(k, _)| self.id(*k).to_string()).collect::<Vec<_>>()),
            _ => String::new(),
        };
        format!(
            r#"{{"ok":true,"from":{},"to":{},"connected":{found},"reversed":{},"tasks":[{}],"links":[{}],"driving":[{driving}]}}"#,
            self.id(a),
            self.id(b),
            reversed && found,
            list(&tasks.iter().map(|&i| self.id(i).to_string()).collect::<Vec<_>>()),
            list(&l)
        )
    }
}

fn link_args(l: &LinkE) -> String {
    format!(r#","kind":"{}","lag":{},"elapsed":{},"pct":{}"#, l.kind.as_str(), l.lag, l.elapsed, l.pct.map_or("null".into(), |x| x.to_string()))
}

// ---------- totals and comparison ----------

/// A plan in a handful of figures.
#[derive(Clone, Debug, Default, PartialEq)]
pub struct Totals {
    pub finish: i64,
    pub cost: f64,
    pub work: i64,
    /// Person-days over capacity, and who.
    pub over: usize,
    pub over_who: Vec<String>,
    /// Tasks past their deadline, and tasks whose constraint can't be met.
    pub late: Vec<u32>,
    pub conflicts: Vec<u32>,
    pub tasks: usize,
}

impl Totals {
    pub fn of(p: &Project, s: &Schedule, loads: &[Load]) -> Totals {
        let ids = |f: fn(&Sched) -> bool| p.tasks.iter().zip(&s.tasks).filter(|(_, x)| !x.inactive && f(x)).map(|(t, _)| t.id).collect();
        let over: Vec<&Load> = loads.iter().filter(|l| l.over_days > 0).collect();
        Totals {
            finish: s.finish,
            cost: s.cost,
            work: s.work,
            over: over.iter().map(|l| l.over_days).sum(),
            over_who: over.iter().map(|l| l.name.clone()).collect(),
            late: ids(|x| x.late),
            conflicts: ids(|x| x.conflict),
            tasks: p.tasks.len(),
        }
    }
    pub fn measure(p: &Project) -> Result<Totals, String> {
        let s = schedule(p)?;
        Ok(Totals::of(p, &s, &loads(p, &s)))
    }
    /// JSON members (without braces). Times count from day `start`.
    pub fn members(&self, start: i64) -> String {
        let ids = |v: &[u32]| v.iter().map(u32::to_string).collect::<Vec<_>>().join(",");
        format!(
            r#""finish":{},"finishDate":"{}","cost":{},"work":{},"over":{},"overWho":[{}],"late":[{}],"conflicts":[{}],"tasks":{}"#,
            self.finish - start * DAY,
            fmt_date(crate::risk::end_day(self.finish).max(start)),
            num(self.cost),
            self.work,
            self.over,
            list(&self.over_who.iter().map(|x| js(x)).collect::<Vec<_>>()),
            ids(&self.late),
            ids(&self.conflicts),
            self.tasks
        )
    }
}

/// What differs between plan `a` and plan `b`. Times count from the start day of `a`.
pub fn compare_json(a: (&str, &Project), b: (&str, &Project)) -> Result<String, String> {
    let ((na, pa), (nb, pb)) = (a, b);
    let (sa, sb) = (schedule(pa)?, schedule(pb)?);
    let (ta, tb) = (Totals::of(pa, &sa, &loads(pa, &sa)), Totals::of(pb, &sb, &loads(pb, &sb)));
    let cal = pa.calendar()?;
    let t0 = pa.start * DAY;
    let days = |m: i64| num(m as f64 / pa.day_minutes as f64);
    let old: HashMap<u32, usize> = pa.tasks.iter().enumerate().map(|(i, t)| (t.id, i)).collect();
    let new: HashSet<u32> = pb.tasks.iter().map(|t| t.id).collect();
    let (mut rows, mut added, mut removed, mut moved, mut edited) = (vec![], 0, 0, 0, 0);
    let one = |t: &Task, x: &Sched, what: &str| {
        let v = |n: String| if what == "added" { format!("[null,{n}]") } else { format!("[{n},null]") };
        format!(
            r#"{{"id":{},"name":{},"change":"{what}","edited":false,"summary":{},"start":{},"finish":{},"startDays":null,"finishDays":null,"dur":{},"cost":{},"work":{},"crit":{}}}"#,
            t.id,
            js(&t.name),
            x.summary,
            v((x.es - t0).to_string()),
            v((x.ef - t0).to_string()),
            v(x.dur.to_string()),
            v(num(x.cost)),
            v(x.work.to_string()),
            v(x.crit.to_string())
        )
    };
    let input = |t: &Task| {
        let mut t = t.clone();
        t.baselines.clear();
        t.ext.clear();
        t.sub_info = None;
        t
    };
    for (t, y) in pb.tasks.iter().zip(&sb.tasks) {
        let Some(&i) = old.get(&t.id) else {
            added += 1;
            rows.push(one(t, y, "added"));
            continue;
        };
        let x = &sa.tasks[i];
        let touched = input(&pa.tasks[i]) != input(t);
        let shifted = (x.es, x.ef) != (y.es, y.ef);
        if !touched && !shifted && x.crit == y.crit && x.dur == y.dur && x.work == y.work && (x.cost - y.cost).abs() < 0.005 {
            continue;
        }
        moved += (shifted && !x.summary) as usize;
        edited += touched as usize;
        rows.push(format!(
            r#"{{"id":{},"name":{},"change":"changed","edited":{touched},"summary":{},"start":[{},{}],"finish":[{},{}],"startDays":{},"finishDays":{},"dur":[{},{}],"cost":[{},{}],"work":[{},{}],"crit":[{},{}]}}"#,
            t.id,
            js(&t.name),
            y.summary,
            x.es - t0,
            y.es - t0,
            x.ef - t0,
            y.ef - t0,
            days(cal.work_between(x.es, y.es)),
            days(cal.work_between(x.ef, y.ef)),
            x.dur,
            y.dur,
            num(x.cost),
            num(y.cost),
            x.work,
            y.work,
            x.crit,
            y.crit
        ));
    }
    for (t, x) in pa.tasks.iter().zip(&sa.tasks).filter(|(t, _)| !new.contains(&t.id)) {
        removed += 1;
        rows.push(one(t, x, "removed"));
    }
    let head = |p: &Project| p.serialize().lines().filter(|l| !l.trim_start().starts_with("task ")).collect::<Vec<_>>().join("\n");
    Ok(format!(
        r#"{{"ok":true,"start":"{}","a":{{"name":{},{}}},"b":{{"name":{},{}}},"delta":{{"finish":{},"finishDays":{},"cost":{},"work":{},"over":{}}},"added":{added},"removed":{removed},"moved":{moved},"edited":{edited},"settings":{},"tasks":[{}]}}"#,
        fmt_date(pa.start),
        js(na),
        ta.members(pa.start),
        js(nb),
        tb.members(pa.start),
        cal.work_between(sa.finish, sb.finish),
        days(cal.work_between(sa.finish, sb.finish)),
        num(sb.cost - sa.cost),
        sb.work - sa.work,
        tb.over as i64 - ta.over as i64,
        head(pa) != head(pb),
        rows.join(",")
    ))
}

// ---------- problems and fixes ----------

/// Something wrong with the plan.
#[derive(Clone, Debug)]
pub struct Problem {
    pub code: &'static str,
    /// 2 = the plan fails, 1 = needs attention, 0 = worth a look.
    pub sev: u8,
    pub task: Option<usize>,
    pub who: Option<String>,
    /// JSON members with the figures.
    pub args: String,
    pub words: String,
    /// Working minutes to win back.
    need: i64,
}

/// A change that would help, tried out on the real scheduler.
pub struct Fix {
    pub code: &'static str,
    /// Says exactly what to do: `POST /api/fix?key=…` does it.
    pub key: String,
    pub args: String,
    /// Makes this problem go away completely.
    pub solves: bool,
    /// Accepts the problem instead of removing its cause.
    pub yields: bool,
    pub after: Totals,
}

pub struct Report {
    pub before: Totals,
    /// Problems of each kind, including those not listed.
    pub counts: Vec<(&'static str, usize)>,
    pub problems: Vec<(Problem, Vec<Fix>)>,
    /// Some fixes weren't tried, to answer quickly.
    pub cut: bool,
}

/// Tasks longer than this many days are too long to follow (DCMA's limit).
const LONG_DAYS: i64 = 44;
/// How many problems of one kind are listed.
const LISTED: usize = 10;

/// How far along a task should be at the status date, against its baseline or its plan (percent).
fn expected(p: &Project, sc: &Sched, t: &Task, cal: &Calendar) -> Option<f64> {
    let st = (p.status? + 1) * DAY;
    if sc.summary || sc.dur == 0 || sc.done || sc.inactive {
        return None;
    }
    let (a, b) = t.baseline().map_or((sc.es, sc.ef), |b| (b.start, b.finish));
    if st <= a {
        return None;
    }
    Some((cal.work_between(a, st.min(b)) as f64 / cal.work_between(a, b).max(1) as f64 * 100.0).min(100.0))
}

/// Everything wrong with a plan, the worst first.
pub fn problems(pl: &Plan, lds: &[Load]) -> Vec<Problem> {
    let (p, g) = (pl.p, &pl.pr.g);
    let cal = &pl.pr.cals.base;
    let dm = p.day_minutes;
    let mut out = vec![];
    let mut add = |code, sev, task: Option<usize>, need, args: String, words: String| out.push(Problem { code, sev, task, who: None, args, words, need });
    let staffed = p.tasks.iter().any(|t| !t.who.is_empty());
    let last = (0..p.tasks.len()).filter(|&i| !g.summary[i] && !g.inactive[i]).max_by_key(|&i| (pl.s.tasks[i].ef, pl.pr.eff[i] == 0, i));
    let first = (0..p.tasks.len()).find(|&i| !g.summary[i] && !g.inactive[i]);
    let mut worst: Option<usize> = None;
    let mut short = vec![];
    for (i, t) in p.tasks.iter().enumerate() {
        let sc = &pl.s.tasks[i];
        if sc.inactive {
            continue;
        }
        let name = pl.label(i);
        if let (true, Some(d)) = (sc.late, t.deadline) {
            let need = cal.work_between((d + 1) * DAY, sc.ef).max(1);
            add("late", 2, Some(i), need, format!(r#","deadline":"{}","finish":{},"by":{need}"#, fmt_date(d), sc.ef - pl.t0), format!("{name} finishes {} after its deadline ({})", fmt_days(need, dm), fmt_date(d)));
        }
        if sc.conflict {
            let need = match t.constraint {
                Constraint::Snlt(x) => cal.work_between(cal.next_work(x), sc.es),
                Constraint::Fnlt(x) => cal.work_between(if x.rem_euclid(DAY) == 0 { x + DAY } else { x }, sc.ef),
                Constraint::Mso(_) | Constraint::Mfo(_) if !sc.summary => cal.work_between(sc.es, pl.starts(i)[0].2),
                _ => 0,
            }
            .max(1);
            add("conflict", 2, Some(i), need, format!(r#","type":"{}","date":{},"by":{need}"#, t.constraint.code(), t.constraint.date().unwrap_or(0) - pl.t0), format!("{name}: its constraint ({}) can't be met", t.constraint.code()));
        }
        if !sc.summary && !sc.done && sc.slack < 0 {
            short.push(t.id);
            if worst.is_none_or(|w| sc.slack < pl.s.tasks[w].slack) {
                worst = Some(i);
            }
        }
        if let Some(e) = expected(p, sc, t, cal).filter(|e| t.pct as f64 + 10.0 < *e) {
            let need = (sc.dur as f64 * (e - t.pct as f64) / 100.0) as i64;
            add("behind", 1, Some(i), need.max(1), format!(r#","done":{},"expected":{}"#, t.pct, e.round()), format!("{name} is behind: {}% done, {:.0}% expected", t.pct, e));
        }
        if sc.summary {
            if !t.deps.is_empty() {
                add("summary_link", 0, Some(i), 0, format!(r#","from":[{}]"#, t.deps.iter().map(|d| d.id.to_string()).collect::<Vec<_>>().join(",")), format!("{name} is a summary with predecessors of its own"));
            }
            continue;
        }
        if sc.done {
            continue;
        }
        if staffed && t.who.is_empty() && sc.dur > 0 && !t.elapsed && t.sub.is_none() {
            add("unassigned", 1, Some(i), 0, String::new(), format!("nobody is assigned to {name}"));
        }
        if sc.dur > LONG_DAYS * dm && !t.elapsed && t.sub.is_none() {
            add("long", 0, Some(i), 0, format!(r#","dur":{}"#, sc.dur), format!("{name} lasts {}", fmt_days(sc.dur, dm)));
        }
        if p.tasks.len() < 2 {
            continue;
        }
        let free = t.manual.is_none() && !matches!(t.constraint, Constraint::Snet(_) | Constraint::Mso(_) | Constraint::Mfo(_)) && t.ext.is_empty() && t.xdeps.is_empty();
        if g.incoming[i].is_empty() && free && !sc.started && Some(i) != first {
            add("no_predecessor", 0, Some(i), 0, String::new(), format!("{name} waits for nothing"));
        }
        let mut up = Some(i);
        let mut holds = false;
        while let Some(k) = up {
            holds |= !g.outgoing[k].is_empty();
            up = g.parents[k];
        }
        if !holds && Some(i) != last {
            add("no_successor", 0, Some(i), 0, String::new(), format!("nothing waits for {name}"));
        }
    }
    if let Some(w) = worst {
        let need = -pl.s.tasks[w].slack;
        let ids = short.iter().map(u32::to_string).collect::<Vec<_>>().join(",");
        add("negative_slack", 2, Some(w), need, format!(r#","by":{need},"tasks":[{ids}]"#), format!("{} task(s) are up to {} short of time", short.len(), fmt_days(need, dm)));
    }
    for l in lds.iter().filter(|l| l.over_days > 0) {
        let over: Vec<i64> = l.days.iter().filter(|(d, v)| v.0 > l.cap_on(**d)).map(|x| *x.0).collect();
        let mut ids: Vec<u32> = over.iter().flat_map(|d| l.days[d].2.clone()).collect();
        ids.sort();
        ids.dedup();
        let args = format!(r#","days":{},"first":"{}","last":"{}","tasks":[{}]"#, over.len(), fmt_date(over[0]), fmt_date(over[over.len() - 1]), ids.iter().map(u32::to_string).collect::<Vec<_>>().join(","));
        out.push(Problem { code: "over_booked", sev: 2, task: None, who: Some(l.name.clone()), args, words: format!("{} is over-booked on {} day(s) from {}", l.name, over.len(), fmt_date(over[0])), need: 0 });
    }
    out.sort_by_key(|x| (std::cmp::Reverse(x.sev), std::cmp::Reverse(x.need)));
    out
}

pub fn fmt_days(m: i64, dm: i64) -> String {
    let d = (m as f64 / dm as f64 * 10.0).round() / 10.0;
    format!("{} day{}", num(d), if d == 1.0 { "" } else { "s" })
}

/// People who could take on `t` while it runs: free on all its days, of the same group as
/// `like` (or, when nobody is in a group, anyone), the least busy first.
fn helpers(p: &Project, sc: &Sched, t: &Task, like: &[&str], units: u32, lds: &[Load], cal: &Calendar) -> Vec<(String, bool)> {
    let groups: Vec<String> = like.iter().map(|n| p.resource(n).group.clone()).filter(|x| !x.is_empty()).collect();
    let (d0, d1) = (sc.es.div_euclid(DAY), (sc.ef - 1).div_euclid(DAY));
    let mut out: Vec<(i64, String, bool)> = vec![];
    for l in lds {
        let r = p.resource(&l.name);
        let grouped = groups.contains(&r.group);
        if t.who.iter().any(|a| a.name == l.name) || (!grouped && !(groups.is_empty() && r.group.is_empty())) {
            continue;
        }
        let own = personal(cal, &r);
        let fits = (d0..=d1).filter(|&d| cal.is_working_day(d)).all(|d| own.is_working_day(d) && l.days.get(&d).map_or(0, |v| v.0) + units <= l.cap_on(d));
        if fits {
            out.push((l.work, l.name.clone(), grouped));
        }
    }
    out.sort();
    out.into_iter().map(|(_, n, g)| (n, g)).collect()
}

/// Carries out the fix called `key` and says what was done.
pub fn apply(p: &mut Project, key: &str) -> Result<String, String> {
    let f: Vec<&str> = key.split('|').collect();
    let bad = || format!("there's no fix called '{key}'");
    let find = |p: &Project, k: usize| -> Result<usize, String> {
        let id: u32 = f.get(k).and_then(|x| x.parse().ok()).ok_or_else(bad)?;
        p.tasks.iter().position(|t| t.id == id).ok_or(format!("there's no task {id}"))
    };
    let arg = |k: usize| f.get(k).copied().filter(|x| !x.is_empty()).ok_or_else(bad);
    let mins = |k: usize| -> Result<i64, String> { f.get(k).and_then(|x| x.parse::<i64>().ok()).filter(|m| (1..=10_000_000).contains(m)).ok_or_else(bad) };
    let dm = p.day_minutes;
    let named = |t: &Task| format!("“{}”", t.name);
    Ok(match f[0] {
        "level" | "level_slack" => {
            let keep = p.leveling;
            p.leveling.slack_only |= f[0] == "level_slack";
            let n = level(p);
            p.leveling = keep;
            format!("Leveled: moved {} task(s)", n?.len())
        }
        "reassign" => {
            let i = find(p, 1)?;
            let (from, to) = (arg(2)?, clean(arg(3)?));
            let t = &mut p.tasks[i];
            if t.who.iter().any(|a| a.name == to) {
                return Err(format!("{to} is already on {}", named(t)));
            }
            let a = t.who.iter_mut().find(|a| a.name == from).ok_or(format!("{from} isn't on that task"))?;
            a.name = to.clone();
            format!("Gave {} to {to}", named(t))
        }
        "assign" | "add_person" => {
            let i = find(p, 1)?;
            let who = clean(arg(2)?);
            let cap = p.resource(&who).capacity.min(100);
            let t = &mut p.tasks[i];
            if t.who.iter().any(|a| a.name == who) {
                return Err(format!("{who} is already on {}", named(t)));
            }
            t.who.push(Assign::person(&who, cap));
            format!("Added {who} to {}", named(t))
        }
        "overlap" => {
            let (i, from, m) = (find(p, 1)?, find(p, 2)?, mins(3)?);
            let (from, name) = (p.tasks[from].id, named(&p.tasks[from]));
            let t = &mut p.tasks[i];
            let d = t.deps.iter_mut().find(|d| d.id == from && d.kind == Link::FS && d.pct.is_none() && !d.elapsed).ok_or_else(bad)?;
            d.lag -= m;
            format!("{} now overlaps {name} by {}", named(t), fmt_dur(m, dm))
        }
        "shorten" => {
            let (i, m) = (find(p, 1)?, mins(2)?);
            let t = &mut p.tasks[i];
            if t.work.is_some() || m >= t.dur {
                return Err(bad());
            }
            t.dur -= m;
            format!("Shortened {} by {}", named(t), fmt_dur(m, dm))
        }
        "drop_constraint" => {
            let i = find(p, 1)?;
            p.tasks[i].constraint = Constraint::Asap;
            format!("Removed the date constraint from {}", named(&p.tasks[i]))
        }
        "relax_constraint" => {
            let i = find(p, 1)?;
            let t = &mut p.tasks[i];
            t.constraint = match t.constraint {
                Constraint::Mso(x) => Constraint::Snet(x),
                Constraint::Mfo(x) => Constraint::Fnet(x),
                _ => return Err(bad()),
            };
            format!("{} may now be later than its date", named(t))
        }
        "move_constraint" => {
            let i = find(p, 1)?;
            // With the date out of the way, where does it really land?
            let mut q = p.clone();
            q.tasks[i].constraint = Constraint::Asap;
            let sc = schedule(&q)?.tasks[i];
            let t = &mut p.tasks[i];
            t.constraint = match t.constraint {
                Constraint::Mso(_) => Constraint::Mso(sc.es),
                Constraint::Snlt(_) => Constraint::Snlt(sc.es),
                Constraint::Mfo(_) => Constraint::Mfo(sc.ef),
                Constraint::Fnlt(_) => Constraint::Fnlt(sc.ef),
                _ => return Err(bad()),
            };
            format!("Moved the date of {}", named(t))
        }
        "move_deadline" => {
            let i = find(p, 1)?;
            let day = crate::risk::end_day(schedule(p)?.tasks[i].ef);
            p.tasks[i].deadline = Some(day);
            format!("Moved the deadline of {} to {}", named(&p.tasks[i]), fmt_date(day))
        }
        "progress" => {
            let i = find(p, 1)?;
            let (s, cal) = (schedule(p)?, p.calendar()?);
            let e = expected(p, &s.tasks[i], &p.tasks[i], &cal).ok_or_else(bad)?;
            let t = &mut p.tasks[i];
            if e >= 100.0 {
                if let Some(b) = t.baseline() {
                    t.actual_start.get_or_insert(b.start);
                    t.actual_finish = Some(b.finish.max(t.actual_start.unwrap_or(b.finish)));
                }
            } else if let Some(b) = t.baseline() {
                t.actual_start.get_or_insert(b.start);
            }
            t.pct = e.round() as u8;
            format!("{} is now {}% done", named(t), t.pct)
        }
        "link" => {
            let (from, i) = (find(p, 1)?, find(p, 2)?);
            let id = p.tasks[from].id;
            if p.tasks[i].deps.iter().any(|d| d.id == id) {
                return Err("those tasks are already linked".into());
            }
            p.tasks[i].deps.push(Dep { id, kind: Link::FS, lag: 0, elapsed: false, pct: None });
            format!("{} now waits for {}", named(&p.tasks[i]), named(&p.tasks[from]))
        }
        "split_task" => {
            let i = find(p, 1)?;
            let n = mins(2)?.clamp(2, 50);
            split_task(p, i, n)?;
            format!("Split it into {n} parts")
        }
        "move_link" => {
            let i = find(p, 1)?;
            let g = graph(p)?;
            if !g.summary[i] {
                return Err(bad());
            }
            let deps = std::mem::take(&mut p.tasks[i].deps);
            let end = (i + 1..p.tasks.len()).find(|&k| p.tasks[k].level <= p.tasks[i].level).unwrap_or(p.tasks.len());
            // The tasks that open the phase: nothing else in it comes before them.
            let inside = |k: usize| k > i && k < end;
            let open: Vec<usize> = (i + 1..end).filter(|&k| !g.summary[k] && !g.incoming[k].iter().any(|&l| inside(g.links[l].from))).collect();
            for k in open {
                for d in &deps {
                    if !p.tasks[k].deps.iter().any(|x| x.id == d.id) {
                        p.tasks[k].deps.push(d.clone());
                    }
                }
            }
            format!("Moved the links of {} to its first tasks", named(&p.tasks[i]))
        }
        _ => return Err(bad()),
    })
}

/// Cuts a long task into `n` tasks one after the other. The first keeps its number, and what
/// waited for the task now waits for the last part.
fn split_task(p: &mut Project, i: usize, n: i64) -> Result<(), String> {
    let t = p.tasks[i].clone();
    if t.elapsed || t.work.is_some() || t.cost != 0.0 || t.pct > 0 || t.sub.is_some() || t.actual_start.is_some() || t.manual.is_some() || t.who.iter().any(|a| a.detailed() || a.form != Form::Pct) || t.dur < n {
        return Err("this task can't be split into parts automatically".into());
    }
    let mut id = p.next_id();
    let part = |k: i64| t.dur * (k + 1) / n - t.dur * k / n;
    let name = |k: i64| format!("{} ({}/{n})", t.name, k + 1);
    let (old, last) = (t.id, id + n as u32 - 2);
    for d in p.tasks.iter_mut().flat_map(|t| &mut t.deps).filter(|d| d.id == old && matches!(d.kind, Link::FS | Link::FF)) {
        d.id = last;
    }
    let first = &mut p.tasks[i];
    (first.name, first.dur, first.deadline, first.est) = (name(0), part(0), None, None);
    let mut prev = old;
    for k in 1..n {
        let mut x = Task::new(id, &name(k), part(k));
        x.level = t.level;
        x.who = t.who.clone();
        x.cal = t.cal.clone();
        x.priority = t.priority;
        x.fields = t.fields.clone();
        x.deps = vec![Dep { id: prev, kind: Link::FS, lag: 0, elapsed: false, pct: None }];
        x.deadline = t.deadline.filter(|_| k == n - 1);
        prev = id;
        id += 1;
        p.tasks.insert(i + k as usize, x);
    }
    Ok(())
}

type Idea = (&'static str, String, String);

/// Changes worth trying for a problem, the most promising first.
fn ideas(pl: &Plan, lds: &[Load], pb: &Problem) -> Vec<Idea> {
    let p = pl.p;
    let dm = p.day_minutes;
    let cal = &pl.pr.cals.base;
    let id = |i: usize| p.tasks[i].id;
    let about = |i: usize| format!(r#","task":{},"name":{}"#, id(i), js(&p.tasks[i].name));
    let mut out: Vec<Idea> = vec![];
    let days_up = |m: i64| (m + dm - 1) / dm * dm;
    // Ways to win time on whatever leads to task `i`.
    let faster = |i: usize, need: i64, out: &mut Vec<Idea>| {
        let chain = pl.chain(i);
        if chain.iter().any(|(_, d)| d.code == "leveling") {
            out.push(("level", "level".into(), String::new()));
        }
        let open: Vec<usize> = chain.iter().map(|x| x.0).filter(|&k| !pl.s.tasks[k].summary && !pl.s.tasks[k].done && pl.pr.eff[k] >= dm).collect();
        let mut byl = open.clone();
        byl.sort_by_key(|&k| (std::cmp::Reverse(pl.pr.eff[k]), k));
        for &k in byl.iter().filter(|&&k| p.tasks[k].work.is_some()).take(2) {
            let like: Vec<&str> = p.tasks[k].who.iter().map(|a| a.name.as_str()).collect();
            for (n, grouped) in helpers(p, &pl.s.tasks[k], &p.tasks[k], &like, 100, lds, cal).into_iter().take(2) {
                out.push(("add_person", format!("add_person|{}|{n}", id(k)), format!(r#"{},"who":{},"sameGroup":{grouped}"#, about(k), js(&n))));
            }
        }
        let mut links: Vec<(i64, usize, usize)> = vec![];
        for (k, d) in &chain {
            if let (true, Some(from)) = (d.code == "link" && !dated(&p.tasks[*k]), d.from) {
                if p.tasks[*k].deps.iter().any(|x| x.id == id(from) && x.kind == Link::FS && x.pct.is_none() && !x.elapsed) {
                    let len = if pl.s.tasks[from].summary { pl.s.tasks[from].span } else { pl.pr.eff[from] };
                    links.push((len, *k, from));
                }
            }
        }
        links.sort_by_key(|x| (std::cmp::Reverse(x.0), x.1));
        for (len, k, from) in links.into_iter().take(3) {
            let m = days_up(need).min(len / 2 / dm * dm);
            if m > 0 {
                out.push(("overlap", format!("overlap|{}|{}|{m}", id(k), id(from)), format!(r#"{},"with":{},"withName":{},"minutes":{m}"#, about(k), id(from), js(&p.tasks[from].name))));
            }
        }
        for &k in byl.iter().filter(|&&k| p.tasks[k].work.is_none() && !p.tasks[k].elapsed && p.tasks[k].sub.is_none()).take(2) {
            let left = pl.pr.eff[k] - pl.pr.part[k];
            let m = days_up(need).min(left / 2 / dm * dm);
            if m > 0 {
                out.push(("shorten", format!("shorten|{}|{m}", id(k)), format!(r#"{},"minutes":{m}"#, about(k))));
            }
        }
    };
    let loosen = |i: usize, out: &mut Vec<Idea>| {
        let c = p.tasks[i].constraint;
        let args = format!(r#"{},"type":"{}""#, about(i), c.code());
        if matches!(c, Constraint::Mso(_) | Constraint::Mfo(_)) && !pl.s.tasks[i].summary {
            out.push(("relax_constraint", format!("relax_constraint|{}", id(i)), args.clone()));
        }
        out.push(("drop_constraint", format!("drop_constraint|{}", id(i)), args.clone()));
        if !pl.s.tasks[i].summary {
            out.push(("move_constraint", format!("move_constraint|{}", id(i)), args));
        }
    };
    let push_deadline = |i: usize, out: &mut Vec<Idea>| {
        let day = crate::risk::end_day(pl.s.tasks[i].ef);
        out.push(("move_deadline", format!("move_deadline|{}", id(i)), format!(r#"{},"date":"{}""#, about(i), fmt_date(day))));
    };
    match (pb.code, pb.task) {
        ("late", Some(i)) => {
            // On a summary, it's the last task that has to come in earlier.
            let mut at = i;
            while pl.s.tasks[at].summary {
                let Some(c) = pl.pr.g.children[at].iter().copied().filter(|&c| !pl.s.tasks[c].inactive).max_by_key(|&c| pl.s.tasks[c].ef) else { break };
                at = c;
            }
            faster(at, pb.need, &mut out);
            push_deadline(i, &mut out);
        }
        ("conflict", Some(i)) => {
            loosen(i, &mut out);
            if !pl.s.tasks[i].summary {
                faster(i, pb.need, &mut out);
            }
        }
        ("negative_slack", Some(i)) => {
            // Its cause is a deadline or a date further on: win time here, or give way there.
            faster(i, pb.need, &mut out);
            for (k, sc) in pl.s.tasks.iter().enumerate() {
                if sc.late {
                    push_deadline(k, &mut out);
                } else if sc.conflict {
                    loosen(k, &mut out);
                }
                if out.len() > 9 {
                    break;
                }
            }
        }
        ("over_booked", None) => {
            out.push(("level", "level".into(), String::new()));
            out.push(("level_slack", "level_slack".into(), String::new()));
            let name = pb.who.clone().unwrap_or_default();
            let mut hits: HashMap<u32, usize> = HashMap::new();
            if let Some(l) = lds.iter().find(|l| l.name == name) {
                for (_, v) in l.days.iter().filter(|(d, v)| v.0 > l.cap_on(**d)) {
                    v.2.iter().for_each(|t| *hits.entry(*t).or_default() += 1);
                }
            }
            let mut hits: Vec<(usize, usize)> = hits.into_iter().filter_map(|(t, n)| Some((pl.index(t).ok()?, n))).filter(|x| !pl.s.tasks[x.0].started).collect();
            hits.sort_by_key(|x| (std::cmp::Reverse(x.1), x.0));
            for (i, _) in hits.into_iter().take(3) {
                let units = p.tasks[i].who.iter().find(|a| a.name == name).map_or(100, |a| a.units);
                for (n, grouped) in helpers(p, &pl.s.tasks[i], &p.tasks[i], &[&name], units, lds, cal).into_iter().take(2) {
                    out.push(("reassign", format!("reassign|{}|{name}|{n}", id(i)), format!(r#"{},"from":{},"to":{},"sameGroup":{grouped}"#, about(i), js(&name), js(&n))));
                }
            }
        }
        ("behind", Some(i)) => {
            faster(i, pb.need, &mut out);
            out.push(("progress", format!("progress|{}", id(i)), about(i)));
        }
        ("unassigned", Some(i)) => {
            // Someone who already works on the same phase, or anyone who's free.
            let near: Vec<&str> = p.tasks.iter().enumerate().filter(|(k, _)| pl.pr.g.parents[*k] == pl.pr.g.parents[i]).flat_map(|(_, t)| t.who.iter().map(|a| a.name.as_str())).collect();
            let mut found = helpers(p, &pl.s.tasks[i], &p.tasks[i], &near, 100, lds, cal);
            found.sort_by_key(|(n, _)| !near.contains(&n.as_str()));
            for (n, grouped) in found.into_iter().take(2) {
                out.push(("assign", format!("assign|{}|{n}", id(i)), format!(r#"{},"who":{},"sameGroup":{grouped}"#, about(i), js(&n))));
            }
        }
        ("no_predecessor", Some(i)) => {
            let sc = &pl.s.tasks[i];
            let before = (0..p.tasks.len()).filter(|&k| k != i && !pl.s.tasks[k].summary && !pl.s.tasks[k].inactive && pl.s.tasks[k].ef <= sc.es);
            if let Some(k) = before.max_by_key(|&k| (pl.s.tasks[k].ef, k)) {
                out.push(("link", format!("link|{}|{}", id(k), id(i)), format!(r#","from":{},"fromName":{},"to":{},"toName":{}"#, id(k), js(&p.tasks[k].name), id(i), js(&p.tasks[i].name))));
            }
        }
        ("no_successor", Some(i)) => {
            let sc = &pl.s.tasks[i];
            let after = (0..p.tasks.len()).filter(|&k| k != i && !pl.s.tasks[k].summary && !pl.s.tasks[k].inactive && !pl.s.tasks[k].started && pl.s.tasks[k].es >= sc.ef);
            // The closing milestone if there is one, otherwise whatever comes next.
            if let Some(k) = after.max_by_key(|&k| (pl.pr.eff[k] == 0, if pl.pr.eff[k] == 0 { pl.s.tasks[k].es } else { -pl.s.tasks[k].es }, k)) {
                out.push(("link", format!("link|{}|{}", id(i), id(k)), format!(r#","from":{},"fromName":{},"to":{},"toName":{}"#, id(i), js(&p.tasks[i].name), id(k), js(&p.tasks[k].name))));
            }
        }
        ("long", Some(i)) => {
            let n = (pl.pr.eff[i] as f64 / (20 * dm) as f64).ceil().clamp(2.0, 50.0) as i64;
            out.push(("split_task", format!("split_task|{}|{n}", id(i)), format!(r#"{},"parts":{n}"#, about(i))));
        }
        ("summary_link", Some(i)) => out.push(("move_link", format!("move_link|{}", id(i)), about(i))),
        _ => {}
    }
    let mut seen = HashSet::new();
    out.retain(|x| seen.insert(x.1.clone()));
    out
}

/// Is the problem still there after a change? `None` = the change does nothing about it.
fn left(pb: &Problem, id: Option<u32>, was: &Schedule, wi: Option<usize>, q: &Project, s: &Schedule, lds: &[Load], prev: &[Load]) -> Option<bool> {
    let now = id.and_then(|id| q.tasks.iter().position(|t| t.id == id)).map(|i| (i, s.tasks[i]));
    let sooner = || now.is_some_and(|(_, x)| wi.is_some_and(|w| x.ef < was.tasks[w].ef));
    let part = |still: bool, better: bool| if still && !better { None } else { Some(still) };
    match pb.code {
        "late" => part(now?.1.late, sooner()),
        "conflict" => part(now?.1.conflict, sooner() || now?.1.slack > was.tasks[wi?].slack),
        "negative_slack" => {
            let worst = |s: &Schedule| s.tasks.iter().filter(|x| !x.summary && !x.done && !x.inactive).map(|x| x.slack).min().unwrap_or(0).min(0);
            part(worst(s) < 0, worst(s) > worst(was))
        }
        "over_booked" => {
            let days = |v: &[Load]| v.iter().find(|l| Some(&l.name) == pb.who.as_ref()).map_or(0, |l| l.over_days);
            part(days(lds) > 0, days(lds) < days(prev))
        }
        "behind" => {
            let (i, x) = now?;
            let cal = q.calendar().ok()?;
            part(expected(q, &x, &q.tasks[i], &cal).is_some_and(|e| q.tasks[i].pct as f64 + 10.0 < e), sooner())
        }
        "unassigned" => Some(q.tasks[now?.0].who.is_empty()),
        _ => Some(false),
    }
}

/// Finds the problems and tries fixes for them on the real scheduler. `only` keeps the
/// problems of one task or person (and then lists them all).
pub fn report(p: &Project, only_task: Option<u32>, only_who: Option<&str>) -> Result<Report, String> {
    let pl = Plan::new(p)?;
    let lds = loads_with(p, &pl.s, &pl.pr.cals);
    let before = Totals::of(p, &pl.s, &lds);
    let mut all = problems(&pl, &lds);
    let filtered = only_task.is_some() || only_who.is_some();
    if filtered {
        all.retain(|x| only_task.is_some_and(|t| x.task.map(|i| pl.id(i)) == Some(t)) || only_who.is_some_and(|w| x.who.as_deref() == Some(w)));
    }
    let mut counts: Vec<(&'static str, usize)> = vec![];
    let mut kept = vec![];
    for pb in all {
        let n = match counts.iter_mut().find(|c| c.0 == pb.code) {
            Some(c) => {
                c.1 += 1;
                c.1
            }
            None => {
                counts.push((pb.code, 1));
                1
            }
        };
        if n <= LISTED || filtered {
            kept.push(pb);
        }
    }
    // Every idea is a whole schedule: big plans get fewer.
    let mut budget = (30_000 / p.tasks.len().max(1)).clamp(8, 90);
    let mut cut = false;
    let mut tried: HashMap<String, Option<(Project, Schedule, Vec<Load>)>> = HashMap::new();
    let mut out = vec![];
    for pb in kept {
        let mut fixes: Vec<Fix> = vec![];
        for (code, key, args) in ideas(&pl, &lds, &pb) {
            if !tried.contains_key(&key) {
                let cost = if code.starts_with("level") { 6 } else { 1 };
                if budget < cost {
                    cut = true;
                    continue;
                }
                budget -= cost;
                let r = attempt(p, &key);
                tried.insert(key.clone(), r);
            }
            let Some(Some((q, s, l))) = tried.get(&key) else { continue };
            let Some(still) = left(&pb, pb.task.map(|i| pl.id(i)), &pl.s, pb.task, q, s, l, &lds) else { continue };
            let yields = matches!(code, "move_deadline" | "move_constraint" | "progress") || (pb.code == "negative_slack" && matches!(code, "drop_constraint" | "relax_constraint"));
            fixes.push(Fix { code, key, args, solves: !still, yields, after: Totals::of(q, s, l) });
        }
        // Real solutions first, then those that hurt nothing else, finish soonest and cost least.
        let hurts = |t: &Totals| t.over > before.over || t.late.len() > before.late.len() || t.conflicts.len() > before.conflicts.len();
        fixes.sort_by(|a, b| (!a.solves, a.yields, hurts(&a.after), a.after.finish, a.after.over).cmp(&(!b.solves, b.yields, hurts(&b.after), b.after.finish, b.after.over)).then(a.after.cost.total_cmp(&b.after.cost)));
        out.push((pb, fixes));
    }
    Ok(Report { before, counts, problems: out, cut })
}

fn attempt(p: &Project, key: &str) -> Option<(Project, Schedule, Vec<Load>)> {
    let mut q = p.clone();
    if let "level" | "level_slack" = key {
        // The full search runs when the fix is applied; this is a close (never better) guess.
        q.leveling.slack_only |= key == "level_slack";
        level_within(&mut q, 0.1).ok()?;
        q.leveling = p.leveling;
    } else {
        apply(&mut q, key).ok()?;
    }
    let pr = Prep::new(&q).ok()?;
    let s = schedule_prep(&pr);
    let l = loads_with(&q, &s, &pr.cals);
    drop(pr);
    Some((q, s, l))
}

pub fn fixes_json(p: &Project, r: &Report) -> Result<String, String> {
    let cal = p.calendar()?;
    let b = &r.before;
    let ps: Vec<String> = r
        .problems
        .iter()
        .map(|(pb, fixes)| {
            let fx: Vec<String> = fixes
                .iter()
                .map(|f| {
                    let gain = cal.work_between(b.finish, f.after.finish);
                    format!(
                        r#"{{"code":"{}","key":{}{},"solves":{},"yields":{},"finishDays":{},"costDelta":{},"overDelta":{},"after":{{{}}}}}"#,
                        f.code,
                        js(&f.key),
                        f.args,
                        f.solves,
                        f.yields,
                        num(gain as f64 / p.day_minutes as f64),
                        num(f.after.cost - b.cost),
                        f.after.over as i64 - b.over as i64,
                        f.after.members(p.start)
                    )
                })
                .collect();
            let task = pb.task.map_or(String::new(), |i| format!(r#","task":{},"name":{}"#, p.tasks[i].id, js(&p.tasks[i].name)));
            let who = pb.who.as_ref().map_or(String::new(), |w| format!(r#","who":{}"#, js(w)));
            format!(r#"{{"code":"{}","sev":{}{task}{who}{},"fixes":[{}]}}"#, pb.code, pb.sev, pb.args, fx.join(","))
        })
        .collect();
    let counts: Vec<String> = r.counts.iter().map(|(c, n)| format!(r#""{c}":{n}"#)).collect();
    Ok(format!(r#"{{"ok":true,"before":{{{}}},"counts":{{{}}},"cut":{},"problems":[{}]}}"#, b.members(p.start), counts.join(","), r.cut, ps.join(",")))
}

// ---------- schedule health ----------

/// One check of the plan's quality.
pub struct Check {
    pub code: &'static str,
    pub value: f64,
    pub limit: f64,
    /// `<=` or `>=`.
    pub op: &'static str,
    /// `pct`, `count` or `ratio`.
    pub unit: &'static str,
    /// `None` = there's nothing to measure (no baseline, no status date…).
    pub pass: Option<bool>,
    pub count: usize,
    pub total: usize,
    pub tasks: Vec<u32>,
}

/// Fourteen checks inspired by the public DCMA 14-point assessment.
pub fn health(p: &Project) -> Result<Vec<Check>, String> {
    let pl = Plan::new(p)?;
    let (g, s, cal) = (&pl.pr.g, &pl.s, &pl.pr.cals.base);
    let dm = p.day_minutes;
    let all: Vec<usize> = (0..p.tasks.len()).filter(|&i| !g.summary[i] && !g.inactive[i]).collect();
    let open: Vec<usize> = all.iter().copied().filter(|&i| !s.tasks[i].done).collect();
    let ids = |v: &[usize]| v.iter().map(|&i| p.tasks[i].id).collect::<Vec<u32>>();
    let mut out = vec![];
    let mut pct = |code, bad: Vec<usize>, total: usize, limit: f64| {
        let value = if total == 0 { 0.0 } else { bad.len() as f64 / total as f64 * 100.0 };
        out.push(Check { code, value, limit, op: "<=", unit: "pct", pass: (total > 0).then_some(value <= limit), count: bad.len(), total, tasks: ids(&bad) });
    };
    let pick = |f: &dyn Fn(usize) -> bool| -> Vec<usize> { open.iter().copied().filter(|&i| f(i)).collect() };
    // 1. Every open task has something before and after it, except the first and the last.
    let holds = |i: usize| {
        let mut up = Some(i);
        while let Some(k) = up {
            if !g.outgoing[k].is_empty() {
                return true;
            }
            up = g.parents[k];
        }
        false
    };
    let first = all.iter().copied().min_by_key(|&i| (s.tasks[i].es, i));
    let last = all.iter().copied().max_by_key(|&i| (s.tasks[i].ef, pl.pr.eff[i] == 0, i));
    pct("logic", pick(&|i| (g.incoming[i].is_empty() && p.tasks[i].xdeps.is_empty() && Some(i) != first) || (!holds(i) && Some(i) != last)), open.len(), 5.0);
    // 2–4. Links as they are written, on tasks that aren't done.
    let deps: Vec<(usize, &Dep)> = p.tasks.iter().enumerate().filter(|(i, _)| !g.inactive[*i] && !s.tasks[*i].done).flat_map(|(i, t)| t.deps.iter().map(move |d| (i, d))).collect();
    let of = |f: &dyn Fn(&Dep) -> bool| -> Vec<usize> { deps.iter().filter(|(_, d)| f(d)).map(|x| x.0).collect() };
    pct("leads", of(&|d| d.lag < 0 || d.pct.is_some_and(|x| x < 0)), deps.len(), 0.0);
    pct("lags", of(&|d| d.lag > 0 || d.pct.is_some_and(|x| x > 0)), deps.len(), 5.0);
    pct("link_types", of(&|d| d.kind != Link::FS), deps.len(), 10.0);
    // 5–8.
    pct("hard_constraints", pick(&|i| matches!(p.tasks[i].constraint, Constraint::Mso(_) | Constraint::Mfo(_) | Constraint::Snlt(_) | Constraint::Fnlt(_))), open.len(), 5.0);
    pct("high_slack", pick(&|i| s.tasks[i].slack > LONG_DAYS * dm), open.len(), 5.0);
    pct("negative_slack", pick(&|i| s.tasks[i].slack < 0), open.len(), 0.0);
    pct("long_tasks", pick(&|i| s.tasks[i].dur > LONG_DAYS * if p.tasks[i].elapsed { DAY } else { dm }), open.len(), 5.0);
    // 9. Nothing "actual" after the status date, nothing planned before it.
    let st = pl.pr.status_t;
    let wrong = |i: usize| {
        let (t, x) = (&p.tasks[i], &s.tasks[i]);
        st.is_some_and(|st| t.actual_start.is_some_and(|a| a > st) || t.actual_finish.is_some_and(|a| a > st) || (!x.started && x.es < st && x.dur > 0))
    };
    let bad: Vec<usize> = all.iter().copied().filter(|&i| wrong(i)).collect();
    pct("invalid_dates", bad, if st.is_some() { all.len() } else { 0 }, 0.0);
    // 10.
    pct("resources", pick(&|i| p.tasks[i].who.is_empty() && p.tasks[i].cost == 0.0 && p.tasks[i].sub.is_none() && s.tasks[i].dur > 0), open.iter().filter(|&&i| s.tasks[i].dur > 0).count(), 0.0);
    // 11. Should be finished by now according to the baseline, and aren't or came in late.
    let based = |i: usize| p.tasks[i].baseline();
    let due: Vec<usize> = all.iter().copied().filter(|&i| st.is_some_and(|st| based(i).is_some_and(|b| b.finish <= st))).collect();
    pct("missed_tasks", due.iter().copied().filter(|&i| based(i).is_some_and(|b| cal.work_between(b.finish, s.tasks[i].ef) > 0)).collect(), due.len(), 5.0);
    // 12. A delay on the critical path has to reach the finish.
    // Deadlines don't make a path, but "must" dates do stop one: keep only those.
    let mut q = p.clone();
    for t in &mut q.tasks {
        t.deadline = None;
        if matches!(t.constraint, Constraint::Snlt(_) | Constraint::Fnlt(_)) {
            t.constraint = Constraint::Asap;
        }
    }
    let mut pr = Prep::new(&q)?;
    let r0 = pr.passes();
    let probe = open.iter().copied().filter(|&i| r0.s[i].crit && pr.eff[i] > 0).min_by_key(|&i| (r0.s[i].es, i));
    let test = probe.map(|i| {
        pr.eff[i] += 100 * if p.tasks[i].elapsed { DAY } else { dm };
        let r1 = pr.passes();
        let reach = cal.work_between(r0.finish, r1.finish) as f64 / cal.work_between(r0.s[i].ef, r1.s[i].ef).max(1) as f64;
        (i, reach, reach >= 0.99)
    });
    out.push(Check {
        code: "critical_path",
        value: test.map_or(0.0, |t| t.1),
        limit: 0.99,
        op: ">=",
        unit: "ratio",
        pass: test.map(|t| t.2),
        count: test.is_some_and(|t| !t.2) as usize,
        total: test.is_some() as usize,
        tasks: test.filter(|t| !t.2).map(|t| p.tasks[t.0].id).into_iter().collect(),
    });
    // 13. Is what's left realistic against the promise (the baseline's finish, or the last deadline)?
    let goal = all.iter().filter_map(|&i| based(i).map(|b| b.finish)).max().or_else(|| p.tasks.iter().filter(|t| !t.inactive).filter_map(|t| t.deadline).max().map(|d| (d + 1) * DAY));
    let len = cal.work_between(st.unwrap_or(s.start).max(s.start), s.finish);
    let cpli = goal.filter(|_| len > 0 && !open.is_empty()).map(|x| (len + cal.work_between(s.finish, x)) as f64 / len as f64);
    out.push(Check { code: "cpli", value: cpli.unwrap_or(0.0), limit: 0.95, op: ">=", unit: "ratio", pass: cpli.map(|x| x >= 0.95), count: 0, total: cpli.is_some() as usize, tasks: vec![] });
    // 14. Finished tasks against those the baseline says should be.
    let done = all.iter().filter(|&&i| s.tasks[i].done && based(i).is_some()).count();
    let bei = (!due.is_empty()).then(|| done as f64 / due.len() as f64);
    let missing: Vec<usize> = due.iter().copied().filter(|&i| !s.tasks[i].done).collect();
    out.push(Check { code: "bei", value: bei.unwrap_or(0.0), limit: 0.95, op: ">=", unit: "ratio", pass: bei.map(|x| x >= 0.95), count: done, total: due.len(), tasks: ids(&missing) });
    Ok(out)
}

pub fn health_json(checks: &[Check]) -> String {
    let c: Vec<String> = checks
        .iter()
        .map(|c| {
            let mut t = c.tasks.clone();
            t.sort();
            t.dedup();
            format!(
                r#"{{"code":"{}","value":{},"limit":{},"op":"{}","unit":"{}","pass":{},"count":{},"total":{},"tasks":[{}]}}"#,
                c.code,
                num(c.value),
                num(c.limit),
                c.op,
                c.unit,
                c.pass.map_or("null".into(), |x| x.to_string()),
                c.count,
                c.total,
                t.iter().map(u32::to_string).collect::<Vec<_>>().join(",")
            )
        })
        .collect();
    let of = |x| checks.iter().filter(|c| c.pass == Some(x)).count();
    format!(r#"{{"ok":true,"passed":{},"failed":{},"skipped":{},"checks":[{}]}}"#, of(true), of(false), checks.iter().filter(|c| c.pass.is_none()).count(), c.join(","))
}

/// `rplan check`: problems and health together. The second value is true when a deadline is missed.
pub fn check_json(p: &Project) -> Result<(String, bool), String> {
    let r = report(p, None, None)?;
    let missed = !r.before.late.is_empty();
    let mut o = String::new();
    let _ = write!(o, r#"{{"ok":{},"deadlinesMissed":{missed},"fixes":{},"health":{}}}"#, !missed, fixes_json(p, &r)?, health_json(&health(p)?));
    Ok((o, missed))
}

// ---------- requests ----------

/// The two texts of a comparison travel in one body with this line between them.
const BETWEEN: &str = "=====";

/// One side of a comparison: `current`, `body`, `scenario:Name`, `history:3`.
fn side(req: &Req, path: &str, which: &str, part: Option<&str>) -> Result<(String, Project), String> {
    if let Some(name) = which.strip_prefix("scenario:") {
        return Ok((name.to_string(), parse_resolved(&crate::scenarios::read(path, name)?, path)?));
    }
    if let Some(n) = which.strip_prefix("history:") {
        let entries = crate::history::entries(path);
        let e = n.parse::<usize>().ok().and_then(|n| entries.get(n)).ok_or("no such version")?;
        return Ok((which.to_string(), parse_resolved(&e.text, path)?));
    }
    match which {
        "current" => Ok(("current".into(), load(path)?)),
        "body" => {
            let text = match part {
                Some(t) => t,
                None => req.text()?,
            };
            Ok(("body".into(), parse_resolved(text, path)?))
        }
        _ => Err(format!("can't compare with '{which}' (current, body, scenario:NAME or history:N)")),
    }
}

fn compare(req: &Req, path: &str) -> Result<String, String> {
    let a = req.param("a").unwrap_or_else(|| "current".into());
    let b = req.param("b").unwrap_or_else(|| "body".into());
    let text = req.text()?;
    let two: Option<(&str, &str)> = if a == "body" && b == "body" {
        let at = text.lines().find(|l| l.trim_end() == BETWEEN).ok_or(format!("put a line with {BETWEEN} between the two plans"))?;
        let k = at.as_ptr() as usize - text.as_ptr() as usize;
        Some((&text[..k], text[k..].split_once('\n').map_or("", |x| x.1)))
    } else {
        None
    };
    let (na, pa) = side(req, path, &a, two.map(|t| t.0))?;
    let (nb, pb) = side(req, path, &b, two.map(|t| t.1))?;
    compare_json((&na, &pa), (&nb, &pb))
}

pub fn route(req: &Req, ctx: &Ctx) -> Option<Resp> {
    let path = ctx.path();
    let id = |k: &str| req.param(k).and_then(|v| v.trim_start_matches('#').parse::<u32>().ok()).ok_or(format!("which task? add {k}=ID"));
    Some(match (req.method.as_str(), req.path.as_str()) {
        ("GET", "/api/why") => reply(id("id").and_then(|id| {
            let p = load(&path)?;
            let pl = Plan::new(&p)?;
            Ok(pl.why_json(pl.index(id)?))
        })),
        ("GET", "/api/path") => reply(id("from").and_then(|a| Ok((a, id("to")?))).and_then(|(a, b)| {
            let p = load(&path)?;
            let pl = Plan::new(&p)?;
            Ok(pl.path_json(pl.index(a)?, pl.index(b)?))
        })),
        ("GET", "/api/fixes") => reply(load(&path).and_then(|p| fixes_json(&p, &report(&p, id("task").ok(), req.param("who").as_deref())?))),
        ("POST", "/api/fix") => {
            let Some(key) = req.param("key") else { return Some(Resp::err(400, "which fix? add key=…")) };
            if req.param("preview").is_some() {
                // A plan in the body is tried instead of the saved one.
                let given = req.text().and_then(|t| if t.trim().is_empty() { load(&path) } else { parse_resolved(t, &path) });
                reply(given.and_then(|mut p| {
                    let note = apply(&mut p, &key)?;
                    let j = project_json(&p, &path)?;
                    Ok(format!(r#"{},"note":{}}}"#, &j[..j.len() - 1], js(&note)))
                }))
            } else {
                mutate(req, &path, |p| apply(p, &key))
            }
        }
        ("GET", "/api/health") => reply(load(&path).and_then(|p| Ok(health_json(&health(&p)?)))),
        ("POST", "/api/whatif") => reply(req.text().and_then(|t| parse_resolved(t, &path)).and_then(|p| project_json(&p, &path))),
        ("POST", "/api/compare") => reply(compare(req, &path)),
        _ => return None,
    })
}

#[cfg(test)]
#[path = "insight_tests.rs"]
pub(crate) mod tests;
