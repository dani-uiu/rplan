//! Critical Path Method over working time.
//!
//! Handles summary tasks, FS/SS/FF/SF links with working or elapsed lags, all eight
//! constraint types, deadlines, effort-driven tasks, per-person and per-task
//! calendars, splits, manual and inactive tasks, actual progress against a status
//! date, costs (work, material and cost resources, overtime, per use), earned value,
//! free slack, resource leveling and up to 11 baselines.

use crate::calendar::*;
use crate::model::*;
use std::collections::{BTreeMap, BinaryHeap, HashMap, HashSet};
use std::rc::Rc;

#[derive(Clone, Copy, Debug, Default)]
pub struct Sched {
    pub es: i64,
    pub ef: i64,
    pub ls: i64,
    pub lf: i64,
    /// Total slack in working minutes (negative = behind a deadline/constraint).
    pub slack: i64,
    /// How far it can slip without delaying any successor.
    pub free_slack: i64,
    pub crit: bool,
    pub summary: bool,
    /// Finishes after its deadline.
    pub late: bool,
    /// A date constraint can't be met (or conflicts with predecessors).
    pub conflict: bool,
    pub cost: f64,
    /// Working minutes between start and finish (summaries) or the effective duration.
    pub span: i64,
    /// Effective duration (effort-driven tasks compute it from work and people).
    pub dur: i64,
    /// Work minutes of the people on it.
    pub work: i64,
    /// Percent complete (summaries: weighted by duration).
    pub pct: f64,
    pub done: bool,
    pub started: bool,
    pub inactive: bool,
    /// Earned value: budget at completion, planned value, earned value, actual cost.
    pub bac: f64,
    pub pv: f64,
    pub ev: f64,
    pub ac: f64,
}

#[derive(Clone, Copy, Debug, Default)]
pub struct Ev {
    pub bac: f64,
    pub pv: f64,
    pub ev: f64,
    pub ac: f64,
}

#[derive(Clone, Debug, Default)]
pub struct Schedule {
    pub tasks: Vec<Sched>,
    pub start: i64,
    pub finish: i64,
    pub cost: f64,
    pub work: i64,
    pub progress: f64,
    /// Critical leaf tasks in start order.
    pub critical: Vec<u32>,
    pub ev: Ev,
}

fn end_of_day(t: i64) -> i64 {
    if t.rem_euclid(DAY) == 0 {
        t + DAY
    } else {
        t
    }
}

// ---------- calendars ----------

/// A calendar with a running total of working minutes, so walks over it are lookups instead
/// of day-by-day loops. Outside the days it covers it falls back to walking.
pub struct Cal {
    cal: Calendar,
    d0: i64,
    /// Working minutes from `d0` to the start of each day.
    sum: Vec<i32>,
}

/// Days a running total covers (about seven years), and how many calendars get one.
const INDEX_DAYS: i64 = 2600;
const INDEXED: usize = 200;

impl std::ops::Deref for Cal {
    type Target = Calendar;
    fn deref(&self) -> &Calendar {
        &self.cal
    }
}

impl Cal {
    pub fn new(cal: Calendar, from: i64, days: i64) -> Cal {
        let mins = |h: &Hours| h.iter().map(|&(a, b)| (b - a) as i32).sum::<i32>();
        let mut per: Vec<i32> = (0..days).map(|k| mins(&cal.week[weekday(from + k)])).collect();
        for &d in cal.exception_days() {
            if d >= from && d < from + days {
                per[(d - from) as usize] = mins(cal.hours(d));
            }
        }
        let mut sum = Vec::with_capacity(per.len() + 1);
        let mut n = 0;
        sum.push(0);
        for m in per {
            n += m;
            sum.push(n);
        }
        Cal { cal, d0: from, sum }
    }
    /// Working minutes from `d0` to `t`, if the total covers it.
    fn pos(&self, t: i64) -> Option<i64> {
        let k = t.div_euclid(DAY) - self.d0;
        if k < 0 || k as usize + 1 >= self.sum.len() {
            return None;
        }
        let m = t.rem_euclid(DAY);
        let (a, b) = (self.sum[k as usize], self.sum[k as usize + 1]);
        if a == b || m == 0 {
            return Some(a as i64);
        }
        Some(a as i64 + self.cal.hours(self.d0 + k).iter().map(|&(x, y)| (m.min(y as i64) - x as i64).max(0)).sum::<i64>())
    }
    /// The earliest instant by which `p` working minutes have passed (an end of work).
    fn end_at(&self, p: i64) -> Option<i64> {
        if p <= 0 || p > *self.sum.last()? as i64 {
            return None;
        }
        let k = self.sum.partition_point(|&x| (x as i64) < p) - 1;
        let mut left = p - self.sum[k] as i64;
        let day = self.d0 + k as i64;
        for &(a, b) in self.cal.hours(day) {
            let n = (b - a) as i64;
            if n >= left {
                return Some(day * DAY + a as i64 + left);
            }
            left -= n;
        }
        None
    }
    /// The latest instant at which `p` working minutes have passed (a start of work).
    fn start_at(&self, p: i64) -> Option<i64> {
        if p < 0 || p >= *self.sum.last()? as i64 {
            return None;
        }
        let k = self.sum.partition_point(|&x| (x as i64) <= p) - 1;
        let mut left = p - self.sum[k] as i64;
        let day = self.d0 + k as i64;
        for &(a, b) in self.cal.hours(day) {
            let n = (b - a) as i64;
            if n > left {
                return Some(day * DAY + a as i64 + left);
            }
            left -= n;
        }
        None
    }
    pub fn next_work(&self, t: i64) -> i64 {
        self.pos(t).and_then(|p| self.start_at(p)).unwrap_or_else(|| self.cal.next_work(t))
    }
    pub fn prev_work(&self, t: i64) -> i64 {
        self.pos(t).and_then(|p| self.end_at(p)).unwrap_or_else(|| self.cal.prev_work(t))
    }
    pub fn add(&self, t: i64, mins: i64) -> i64 {
        match mins {
            0 => t,
            m if m < 0 => self.sub(t, -m),
            _ => self.pos(t).and_then(|p| self.end_at(p + mins)).unwrap_or_else(|| self.cal.add(t, mins)),
        }
    }
    pub fn sub(&self, t: i64, mins: i64) -> i64 {
        match mins {
            0 => t,
            m if m < 0 => self.add(t, -m),
            _ => self.pos(t).and_then(|p| self.start_at(p - mins)).unwrap_or_else(|| self.cal.sub(t, mins)),
        }
    }
    pub fn work_between(&self, a: i64, b: i64) -> i64 {
        match (self.pos(a), self.pos(b)) {
            (Some(x), Some(y)) => y - x,
            _ => self.cal.work_between(a, b),
        }
    }
}

/// Every calendar a schedule needs, shared between tasks.
#[derive(Clone)]
pub struct Cals {
    pub base: Rc<Cal>,
    pub task: Vec<Rc<Cal>>,
}

/// A person's own working time: their week and days off on top of `start`.
pub(crate) fn personal(start: &Calendar, r: &Resource) -> Calendar {
    let mut c = match &r.week {
        Some(w) => start.with_week(w),
        None => start.clone(),
    };
    for &(a, b) in &r.off {
        c.block_days(a, b);
    }
    c
}

fn is_work(p: &Project, a: &Assign) -> bool {
    p.resources.iter().find(|r| r.name == a.name).is_none_or(|r| r.kind == ResKind::Work)
}

/// The people of a task whose own calendar matters: they have a week or days off of their own.
pub(crate) fn own_time<'a>(p: &'a Project, t: &Task) -> Vec<&'a Resource> {
    let mut who: Vec<&Resource> =
        t.who.iter().filter_map(|a| p.resources.iter().find(|r| r.name == a.name)).filter(|r| r.kind == ResKind::Work && (r.week.is_some() || !r.off.is_empty())).collect();
    who.sort_by(|a, b| a.name.cmp(&b.name));
    who
}

pub fn calendars(p: &Project) -> Result<Cals, String> {
    let from = p.start - 40;
    let base = Rc::new(Cal::new(p.calendar()?, from, INDEX_DAYS));
    let mut named: HashMap<String, Rc<Cal>> = HashMap::new();
    for c in &p.calendars {
        named.insert(c.name.clone(), Rc::new(Cal::new(p.named_calendar(&base, &c.name)?, from, INDEX_DAYS)));
    }
    let mut cache: HashMap<String, Rc<Cal>> = HashMap::new();
    let mut task = Vec::with_capacity(p.tasks.len());
    for t in &p.tasks {
        let start = match &t.cal {
            Some(n) => named.get(n).ok_or(format!("task {} uses calendar '{n}', which doesn't exist", t.id))?,
            None => &base,
        };
        let who = own_time(p, t);
        if who.is_empty() && t.splits.is_empty() && t.lsplits.is_empty() {
            task.push(start.clone());
            continue;
        }
        let key = format!("{}|{}|{:?}|{:?}", t.cal.as_deref().unwrap_or(""), who.iter().map(|r| r.name.as_str()).collect::<Vec<_>>().join("\u{1}"), t.splits, t.lsplits);
        if let Some(c) = cache.get(&key) {
            task.push(c.clone());
            continue;
        }
        let mut c = if who.is_empty() {
            (**start).clone()
        } else {
            // Work happens when everyone is there and, with a calendar of its own, when the
            // task allows it too.
            let mut each: Vec<Calendar> = who.iter().map(|r| personal(&base, r)).collect();
            if t.cal.is_some() {
                each.insert(0, (**start).clone());
            }
            let refs: Vec<&Calendar> = each.iter().collect();
            Calendar::intersect(&refs).unwrap_or_else(|| {
                // No hours in common: the task's own calendar (or the first person's) decides,
                // and days off still count.
                let mut c = each[0].clone();
                for &(a, b) in who.iter().flat_map(|r| &r.off) {
                    c.block_days(a, b);
                }
                c
            })
        };
        for &(a, b) in t.splits.iter().chain(&t.lsplits) {
            c.block_days(a, b);
        }
        let c = Rc::new(Cal::new(c, from, if cache.len() < INDEXED { INDEX_DAYS } else { 0 }));
        cache.insert(key, c.clone());
        task.push(c);
    }
    Ok(Cals { base, task })
}

// ---------- the graph ----------

/// A link between a task or summary and a leaf (links into a summary reach all its leaves).
pub(crate) struct LinkE {
    pub from: usize,
    pub to: usize,
    pub kind: Link,
    pub lag: i64,
    pub elapsed: bool,
    /// Lag as a percent of the predecessor's duration.
    pub pct: Option<i32>,
    /// The task the link is written on: `to`, or a summary above it.
    pub on: usize,
}

pub(crate) struct Graph {
    pub links: Vec<LinkE>,
    pub incoming: Vec<Vec<usize>>,
    /// Links that can hold something up (not those into inactive tasks).
    pub outgoing: Vec<Vec<usize>>,
    pub order: Vec<usize>,
    pub parents: Vec<Option<usize>>,
    pub children: Vec<Vec<usize>>,
    pub summary: Vec<bool>,
    /// Inactive itself, inside something inactive, or a summary with nothing active in it.
    pub inactive: Vec<bool>,
}

pub(crate) fn graph(p: &Project) -> Result<Graph, String> {
    let n = p.tasks.len();
    let mut idx: HashMap<u32, usize> = HashMap::new();
    for (i, t) in p.tasks.iter().enumerate() {
        if idx.insert(t.id, i).is_some() {
            return Err(format!("two tasks share the id {}", t.id));
        }
    }
    let parents = p.parents();
    let summary = p.summary_flags();
    let mut children: Vec<Vec<usize>> = vec![vec![]; n];
    for (i, par) in parents.iter().enumerate() {
        if let Some(j) = par {
            children[*j].push(i);
        }
    }
    let mut inactive: Vec<bool> = p.tasks.iter().map(|t| t.inactive).collect();
    for i in 0..n {
        inactive[i] |= parents[i].is_some_and(|j| inactive[j]);
    }
    for i in (0..n).rev() {
        inactive[i] |= summary[i] && children[i].iter().all(|&c| inactive[c]);
    }
    let is_ancestor = |a: usize, mut b: usize| {
        while let Some(x) = parents[b] {
            if x == a {
                return true;
            }
            b = x;
        }
        false
    };
    fn leaves(i: usize, ch: &[Vec<usize>], out: &mut Vec<usize>) {
        if ch[i].is_empty() {
            out.push(i);
        }
        for &c in &ch[i] {
            leaves(c, ch, out);
        }
    }
    let mut links: Vec<LinkE> = vec![];
    for (ti, t) in p.tasks.iter().enumerate() {
        for d in &t.deps {
            let pi = *idx.get(&d.id).ok_or(format!("task {} depends on task {}, which doesn't exist", t.id, d.id))?;
            if pi == ti {
                return Err(format!("task {} can't depend on itself", t.id));
            }
            if is_ancestor(pi, ti) || is_ancestor(ti, pi) {
                return Err(format!("task {} can't be linked to its own summary or subtask ({})", t.id, d.id));
            }
            // Inactive tasks don't hold anything up.
            if inactive[pi] {
                continue;
            }
            let mut targets = vec![];
            leaves(ti, &children, &mut targets);
            for to in targets {
                links.push(LinkE { from: pi, to, kind: d.kind, lag: d.lag, elapsed: d.elapsed, pct: d.pct, on: ti });
            }
        }
    }
    let mut incoming: Vec<Vec<usize>> = vec![vec![]; n];
    let mut outgoing: Vec<Vec<usize>> = vec![vec![]; n];
    let mut succ: Vec<Vec<usize>> = vec![vec![]; n];
    let mut indeg = vec![0usize; n];
    for (k, l) in links.iter().enumerate() {
        incoming[l.to].push(k);
        if !inactive[l.to] {
            outgoing[l.from].push(k);
        }
        succ[l.from].push(l.to);
        indeg[l.to] += 1;
    }
    for (i, par) in parents.iter().enumerate() {
        if let Some(j) = par {
            succ[i].push(*j);
            indeg[*j] += 1;
        }
    }
    let mut order = Vec::with_capacity(n);
    let mut ready: Vec<usize> = (0..n).rev().filter(|&i| indeg[i] == 0).collect();
    while let Some(i) = ready.pop() {
        order.push(i);
        for &s in succ[i].iter().rev() {
            indeg[s] -= 1;
            if indeg[s] == 0 {
                ready.push(s);
            }
        }
    }
    if order.len() != n {
        let ids: Vec<String> = (0..n).filter(|&i| indeg[i] > 0 && !summary[i]).map(|i| p.tasks[i].id.to_string()).collect();
        return Err(format!("these tasks wait on each other in a loop: {}", ids.join(", ")));
    }
    Ok(Graph { links, incoming, outgoing, order, parents, children, summary, inactive })
}

// ---------- durations and costs ----------

/// Effective duration: effort-driven tasks divide their work among the people on them,
/// and a person who starts late or has their own amount of work can make it longer.
pub fn effective_duration(p: &Project, t: &Task) -> i64 {
    let base = base_duration(p, t);
    if t.sub_info.is_some() {
        return base;
    }
    t.who.iter().filter(|a| is_work(p, a) && a.detailed()).map(|a| a.delay + assignment_span(a, base)).fold(base, i64::max)
}

/// How long one person's part lasts (not counting their delay).
pub fn assignment_span(a: &Assign, base: i64) -> i64 {
    match a.work {
        Some(w) if a.units > 0 => w * 100 / a.units as i64,
        _ => base,
    }
}

/// Does this person do their own part, rather than work for as long as the task lasts?
/// On effort-driven work where someone has their own hours, the others share what's left.
pub fn own_part(t: &Task, a: &Assign) -> bool {
    a.detailed() || (t.work.is_some() && t.who.iter().any(|b| b.work.is_some()))
}

/// The duration before per-person details. A fixed duration stays as it is, whatever hours
/// people have. Effort-driven tasks divide their work: people's own hours are part of it and
/// the others share the rest, so if everyone has their own, those add up to the task's work.
pub fn base_duration(p: &Project, t: &Task) -> i64 {
    if let Some(s) = &t.sub_info {
        return s.span;
    }
    let Some(work) = t.work else { return t.dur };
    let (mut count, mut own, mut units) = (0, 0, 0);
    for a in t.who.iter().filter(|a| is_work(p, a)) {
        count += 1;
        match a.work {
            Some(w) => own += w,
            None => units += a.units as i64,
        }
    }
    let rest = (work - t.overtime * count - own).max(0);
    if units > 0 {
        (rest as f64 * 100.0 / units as f64).round() as i64
    } else if count > 0 {
        0
    } else {
        work
    }
}

/// One assignment's work by day: (day, work minutes, units that day, from, to).
/// The total is the person's work; contours shape it, delays and own work move it.
pub fn assignment_days(tc: &Cal, t: &Task, sc: &Sched, base: i64, a: &Assign) -> Vec<(i64, i64, u32, i64, i64)> {
    if sc.ef <= sc.es {
        return vec![];
    }
    let elapsed = t.elapsed;
    let adv = |x: i64, m: i64| if elapsed { x + m } else { tc.add(x, m) };
    let (w0, w1, total) = if own_part(t, a) {
        let start = if a.delay > 0 { adv(sc.es, a.delay) } else { sc.es };
        let span = assignment_span(a, base);
        let end = adv(start, span).min(sc.ef);
        (start, end, a.work.unwrap_or(span * a.units as i64 / 100))
    } else {
        (sc.es, sc.ef, sc.dur * a.units as i64 / 100)
    };
    if w1 <= w0 {
        return vec![];
    }
    let mut slices = vec![];
    for day in w0.div_euclid(DAY)..=(w1 - 1).div_euclid(DAY) {
        let (x0, x1) = (w0.max(day * DAY), w1.min((day + 1) * DAY));
        let m = if x1 <= x0 { 0 } else if elapsed { x1 - x0 } else { tc.work_between(x0, x1) };
        if m > 0 {
            // The hours actually worked that day, so a day job and a night job don't collide.
            let (x0, x1) = if elapsed { (x0, x1) } else { (tc.next_work(x0), tc.prev_work(x1)) };
            slices.push((day, m, x0, x1));
        }
    }
    let all: i64 = slices.iter().map(|s| s.1).sum();
    if all == 0 {
        return vec![];
    }
    let mut done = 0i64;
    let raw: Vec<f64> = slices
        .iter()
        .map(|&(_, m, _, _)| {
            let x = (done as f64 + m as f64 / 2.0) / all as f64;
            done += m;
            m as f64 * a.contour.weight(x)
        })
        .collect();
    let sum: f64 = raw.iter().sum::<f64>().max(1e-9);
    let mut out = Vec::with_capacity(slices.len());
    let mut given = 0i64;
    for (k, &(day, m, x0, x1)) in slices.iter().enumerate() {
        // Round so the days add up exactly to the total.
        let upto = (raw[..=k].iter().sum::<f64>() / sum * total as f64).round() as i64;
        let mins = upto - given;
        given = upto;
        let units = (mins as f64 / m as f64 * 100.0).round().max(0.0) as u32;
        out.push((day, mins, if a.contour == Contour::Flat && a.work.is_none() { a.units } else { units }, x0, x1));
    }
    out
}

/// The cost of one person's work, priced at the rate in force on each day.
fn work_cost(r: &Resource, days: &[(i64, i64, u32, i64, i64)], overtime: i64) -> f64 {
    let regular: f64 = if r.rates.is_empty() { r.rate * days.iter().map(|d| d.1).sum::<i64>() as f64 / 60.0 } else { days.iter().map(|d| r.rate_on(d.0) * d.1 as f64 / 60.0).sum() };
    regular + r.overtime * overtime as f64 / 60.0 + r.per_use
}

/// (cost, work minutes) of a leaf task with the given effective duration.
pub fn task_cost(p: &Project, t: &Task, dur: i64) -> (f64, i64) {
    if let Some(s) = &t.sub_info {
        return (t.cost + s.cost, 0);
    }
    let mut cost = t.cost;
    let mut work = 0;
    for a in &t.who {
        let r = p.resource(&a.name);
        match r.kind {
            ResKind::Work => {
                let w = dur * a.units as i64 / 100;
                work += w + t.overtime;
                cost += r.rate * w as f64 / 60.0 + r.overtime * t.overtime as f64 / 60.0 + r.per_use;
            }
            ResKind::Material => cost += r.rate * a.amount + r.per_use,
            ResKind::Cost => cost += a.amount,
        }
    }
    (cost, work)
}

// ---------- the passes ----------

/// What keeps a task from starting earlier.
#[derive(Clone, Copy, Debug, PartialEq)]
pub(crate) enum Src {
    ProjectStart,
    /// Index into `Graph::links`.
    Link(usize),
    /// Index into the task's `ext`.
    Ext(usize),
    /// A "no earlier than" date, on this task or on a summary above it.
    Constraint(usize),
    /// Unstarted work can't be in the past.
    Status,
}

pub(crate) struct Run {
    pub s: Vec<Sched>,
    pub finish: i64,
    /// Where the "as late as possible" tasks were put.
    pins: HashMap<usize, i64>,
}

/// A project ready to be scheduled again and again: links, calendars and durations are worked
/// out once. Changing `eff`, `delay` or a calendar and calling `passes` gives the new dates.
pub(crate) struct Prep<'a> {
    pub p: &'a Project,
    pub cals: Cals,
    pub g: Graph,
    /// Effective durations.
    pub eff: Vec<i64>,
    /// Leveling delays.
    pub delay: Vec<i64>,
    /// Minutes already done of tasks under way.
    pub part: Vec<i64>,
    /// Deadlines, "no later than" and "must" dates limit the late dates. Without them, slack
    /// only says what moves the finish.
    pub limits: bool,
    pub t0: i64,
    pub status_t: Option<i64>,
}

impl<'a> Prep<'a> {
    pub fn new(p: &'a Project) -> Result<Prep<'a>, String> {
        let cals = calendars(p)?;
        let g = graph(p)?;
        let eff: Vec<i64> = p.tasks.iter().map(|t| effective_duration(p, t)).collect();
        Ok(Prep {
            t0: cals.base.next_work(p.start * DAY),
            status_t: p.status.map(|d| (d + 1) * DAY),
            delay: p.tasks.iter().map(|t| t.delay).collect(),
            part: p.tasks.iter().zip(&eff).map(|(t, d)| d * t.pct as i64 / 100).collect(),
            limits: true,
            p,
            cals,
            g,
            eff,
        })
    }

    fn shift(&self, t: i64, lag: i64, elapsed: bool) -> i64 {
        if elapsed {
            t + lag
        } else {
            self.cals.base.add(t, lag)
        }
    }

    /// (lag, elapsed). A percent lag is that share of the predecessor's own time.
    fn lag_of(&self, l: &LinkE, s: &[Sched]) -> (i64, bool) {
        match l.pct {
            Some(pc) => {
                let q = &s[l.from];
                let sum = self.g.summary[l.from];
                let len = if sum { self.cals.base.work_between(q.es, q.ef) } else { self.eff[l.from] };
                (len * pc as i64 / 100, !sum && self.p.tasks[l.from].elapsed)
            }
            None => (l.lag, l.elapsed),
        }
    }

    /// Where a link puts the start (FS, SS) or the finish (FF, SF) of its successor, for a
    /// predecessor that runs from `es` to `ef`.
    pub fn link_at(&self, l: &LinkE, s: &[Sched], es: i64, ef: i64) -> i64 {
        let (lag, el) = self.lag_of(l, s);
        self.shift(if matches!(l.kind, Link::FS | Link::FF) { ef } else { es }, lag, el)
    }

    /// Working time task `by` (the predecessor of a link, or what starts or ends that summary)
    /// has before it moves the successor. `None` if the successor no longer waits for it.
    pub fn gap(&self, l: &LinkE, s: &[Sched], by: usize) -> Option<i64> {
        if self.released(l) {
            return None;
        }
        let (i, q) = (l.to, &s[l.to]);
        let start = self.undelayed(i, q.started, q.es);
        // Work that waits for the status date can't take its finish as the measure.
        let at = if matches!(l.kind, Link::FS | Link::SS) { start } else { self.last_end(i, start) };
        let (first, last) = self.latest(l, s, at);
        let own = !self.g.summary[by] && !self.p.tasks[by].elapsed;
        let c = if own { &self.cals.task[by] } else { &self.cals.base };
        // A start can't fall outside its hours: the next ones would be too late.
        let late = (own && self.eff[by] > 0 && first < i64::MAX && c.next_work(first) > first) as i64;
        let starts = (first < i64::MAX).then(|| c.work_between(s[by].es, first) - late);
        let ends = (last < i64::MAX).then(|| c.work_between(s[by].ef, last));
        starts.into_iter().chain(ends).min()
    }

    /// Has the successor stopped waiting for its predecessors? Once it has dates of its own
    /// (really started or finished, or set by hand) links don't move it. Neither do they move a
    /// "must" date: there they set a limit, unless limits don't count. Progress alone, without
    /// a recorded start, isn't a date: the task still moves with what comes before it.
    pub fn released(&self, l: &LinkE) -> bool {
        let t = &self.p.tasks[l.to];
        dated(t) || (!self.limits && must(t))
    }

    /// A start without the task's leveling delay: what its links have to allow.
    fn undelayed(&self, i: usize, started: bool, es: i64) -> i64 {
        match self.delay[i] {
            d if d <= 0 || started => es,
            d if self.p.tasks[i].elapsed => es - d,
            d => self.cals.task[i].sub(es, d),
        }
    }

    /// The last moment that still counts as the finish of work started at `es`: with nothing to
    /// do until the next working hours, those are the same.
    fn last_end(&self, i: usize, es: i64) -> i64 {
        let end = self.adv(i, es, self.eff[i]);
        if self.p.tasks[i].elapsed || self.eff[i] == 0 {
            end
        } else {
            self.cals.task[i].next_work(end)
        }
    }

    /// The latest start and finish of the predecessor with which a link still allows its
    /// successor to start (FS, SS) or finish (FF, SF) at `at`.
    fn latest(&self, l: &LinkE, s: &[Sched], at: i64) -> (i64, i64) {
        let base = &self.cals.base;
        let (lag, el) = self.lag_of(l, s);
        let by_end = matches!(l.kind, Link::FS | Link::FF);
        // A lead goes back to the start of some working minute, so that one has to be in time;
        // finishing right before the next minute of work is as good.
        let back = if lag < 0 && !el { base.next_work(base.add(at, -lag - (base.next_work(at) > at) as i64)) } else { self.shift(at, -lag, el) };
        let plain = if by_end { (i64::MAX, back) } else { (back, i64::MAX) };
        match l.pct {
            // A percent lag after a summary grows with the summary.
            Some(pc) if pc > 0 && self.g.summary[l.from] => {
                let (pc, es) = (pc as i64, s[l.from].es);
                let room = base.work_between(es, at);
                let len = if by_end { (room * 100 + 99).div_euclid(100 + pc) } else { (room * 100 + 99).div_euclid(pc) };
                (plain.0, base.next_work(base.add(es, len)))
            }
            _ => plain,
        }
    }

    /// The first working moment of a date (or that exact time, if it has one, for milestones).
    pub fn date_start(&self, i: usize, x: i64) -> i64 {
        if self.p.tasks[i].elapsed || (self.eff[i] == 0 && x.rem_euclid(DAY) != 0) {
            x
        } else {
            self.cals.task[i].next_work(x)
        }
    }

    /// The last working moment of a date.
    pub fn date_end(&self, i: usize, x: i64) -> i64 {
        if self.p.tasks[i].elapsed {
            end_of_day(x)
        } else {
            self.cals.task[i].prev_work(end_of_day(x))
        }
    }

    /// Everything that sets a limit on how early leaf `i` can start: calls `f` with what it is,
    /// whether it limits the finish instead of the start, and the moment.
    pub fn bounds(&self, i: usize, s: &[Sched], mut f: impl FnMut(Src, bool, i64)) {
        let t = &self.p.tasks[i];
        f(Src::ProjectStart, false, self.t0);
        for &k in &self.g.incoming[i] {
            let l = &self.g.links[k];
            let q = &s[l.from];
            f(Src::Link(k), matches!(l.kind, Link::FF | Link::SF), self.link_at(l, s, q.es, q.ef));
        }
        for (k, x) in t.ext.iter().enumerate() {
            let at = if matches!(x.kind, Link::FS | Link::FF) { x.ef } else { x.es };
            f(Src::Ext(k), matches!(x.kind, Link::FF | Link::SF), self.shift(at, x.lag, false));
        }
        let mut chain = Some(i);
        while let Some(c) = chain {
            match self.p.tasks[c].constraint {
                Constraint::Snet(x) => f(Src::Constraint(c), false, self.date_start(i, x)),
                Constraint::Mso(x) if c != i => f(Src::Constraint(c), false, self.date_start(i, x)),
                Constraint::Fnet(x) if c == i => f(Src::Constraint(c), true, if self.eff[i] == 0 { self.date_end(i, x) } else { end_of_day(x) }),
                _ => {}
            }
            chain = self.g.parents[c];
        }
        if let Some(st) = self.status_t {
            if !started(t) {
                f(Src::Status, false, self.date_start(i, st));
            }
        }
    }

    /// The start that makes leaf `i` finish at `fin`.
    pub fn start_for(&self, i: usize, fin: i64) -> i64 {
        let dur = self.eff[i];
        if self.p.tasks[i].elapsed {
            fin - dur
        } else if dur == 0 {
            fin
        } else {
            let tc = &self.cals.task[i];
            tc.sub(tc.prev_work(fin), dur)
        }
    }

    /// `m` minutes of leaf `i`'s own time after `a`.
    pub fn adv(&self, i: usize, a: i64, m: i64) -> i64 {
        if self.p.tasks[i].elapsed {
            a + m
        } else {
            self.cals.task[i].add(a, m)
        }
    }

    /// The first moment from `a` on at which leaf `i` can be worked on.
    pub fn snap(&self, i: usize, a: i64) -> i64 {
        if self.p.tasks[i].elapsed || self.eff[i] == 0 {
            a
        } else {
            self.cals.task[i].next_work(a)
        }
    }

    /// Dates of leaf `i`, given those of everything before it.
    fn place(&self, i: usize, s: &[Sched], delay: i64, pin: Option<i64>) -> Sched {
        let t = &self.p.tasks[i];
        let dur = self.eff[i];
        let done = t.actual_finish.is_some() || t.pct >= 100;
        let started = started(t);
        let mut o = Sched { done, started, inactive: self.g.inactive[i], dur, ..Default::default() };
        if let Some(af) = t.actual_finish {
            o.es = t.actual_start.unwrap_or_else(|| if t.elapsed { af - dur } else { self.cals.task[i].sub(af, dur) }).min(af);
            o.ef = af;
            return o;
        }
        let es = if let Some(a) = t.actual_start {
            a
        } else if let Some(m) = t.manual {
            o.es = m;
            o.ef = self.adv(i, m, dur);
            return o;
        } else {
            let (mut start_b, mut finish_b) = (i64::MIN, i64::MIN);
            self.bounds(i, s, |_, fin, at| if fin { finish_b = finish_b.max(at) } else { start_b = start_b.max(at) });
            if finish_b > i64::MIN {
                start_b = start_b.max(self.start_for(i, finish_b));
            }
            let mut es = self.snap(i, start_b);
            if let Some(pin) = pin {
                es = es.max(pin);
            } else {
                let forced = match t.constraint {
                    Constraint::Mso(x) => Some(self.date_start(i, x)),
                    Constraint::Mfo(x) => Some(self.start_for(i, self.date_end(i, x))),
                    _ => None,
                };
                if let Some(x) = forced {
                    o.conflict = es > x;
                    es = x;
                }
                if delay > 0 && !started {
                    es = self.snap(i, self.adv(i, es, delay));
                }
            }
            es
        };
        o.es = es;
        o.ef = if started && !done {
            // Remaining work resumes after the status date if it's behind.
            let mut resume = self.adv(i, es, self.part[i]);
            if let Some(st) = self.status_t {
                if resume < st {
                    resume = self.snap(i, st);
                }
            }
            self.adv(i, resume, dur - self.part[i])
        } else {
            self.adv(i, es, dur)
        };
        if dur == 0 {
            o.ef = es;
        }
        o
    }

    /// Dates of a summary: from its first active child to its last.
    fn wrap(&self, i: usize, s: &[Sched]) -> Sched {
        let g = &self.g;
        let mut o = Sched { summary: true, inactive: g.inactive[i], es: i64::MAX, ef: i64::MIN, ..Default::default() };
        for &c in g.children[i].iter().filter(|&&c| g.inactive[i] || !g.inactive[c]) {
            o.es = o.es.min(s[c].es);
            o.ef = o.ef.max(s[c].ef);
        }
        o
    }

    fn forward(&self, pins: HashMap<usize, i64>) -> Run {
        let n = self.p.tasks.len();
        let mut s = vec![Sched::default(); n];
        for &i in &self.g.order {
            s[i] = if self.g.summary[i] { self.wrap(i, &s) } else { self.place(i, &s, self.delay[i], pins.get(&i).copied()) };
        }
        let finish = self.finish(&s);
        Run { s, finish, pins }
    }

    fn finish(&self, s: &[Sched]) -> i64 {
        (0..s.len()).filter(|&i| !self.g.summary[i] && !self.g.inactive[i]).map(|i| s[i].ef).max().unwrap_or(self.t0)
    }

    /// Late dates and slack: how much later each task can be without moving the finish or
    /// breaking a limit (deadline, "no later than", "must" date). It undoes `place` step by step,
    /// so a link counts here exactly when it counts there.
    ///
    /// Summaries pass their successors' limits down to their children; start limits only reach
    /// the children that start the summary.
    pub fn backward(&self, r: &mut Run) {
        let (p, g, s, finish, pins) = (self.p, &self.g, &mut r.s, r.finish, &r.pins);
        let base = &*self.cals.base;
        let mut limits: Vec<(i64, i64)> = vec![(i64::MAX, i64::MAX); s.len()];
        // What each leaf asks of its links: its latest start and finish, before any delay.
        let mut asks: Vec<(i64, i64)> = vec![(i64::MAX, i64::MAX); s.len()];
        for &i in g.order.iter().rev() {
            let t = &p.tasks[i];
            let (mut lf_b, mut ls_b) = match g.parents[i] {
                Some(j) => (limits[j].0, if s[i].es == s[j].es { limits[j].1 } else { i64::MAX }),
                None => (i64::MAX, i64::MAX),
            };
            for &k in &g.outgoing[i] {
                let l = &g.links[k];
                if self.released(l) {
                    continue;
                }
                let q = asks[l.to];
                let (first, last) = self.latest(l, s, if matches!(l.kind, Link::FS | Link::SS) { q.0 } else { q.1 });
                (ls_b, lf_b) = (ls_b.min(first), lf_b.min(last));
            }
            let sum = g.summary[i];
            if self.limits {
                if let Some(d) = t.deadline {
                    lf_b = lf_b.min((d + 1) * DAY);
                }
                match t.constraint {
                    Constraint::Snlt(x) => {
                        let x = if sum { base.next_work(x) } else { self.date_start(i, x) };
                        ls_b = ls_b.min(x);
                        s[i].conflict |= s[i].es > x;
                    }
                    Constraint::Fnlt(x) => {
                        lf_b = lf_b.min(end_of_day(x));
                        s[i].conflict |= s[i].ef > end_of_day(x);
                    }
                    // "Must" dates on a summary can't hold its children in place, but they show.
                    Constraint::Mso(x) if sum => {
                        ls_b = ls_b.min(base.next_work(x));
                        s[i].conflict |= s[i].es != base.next_work(x);
                    }
                    Constraint::Mfo(x) if sum => {
                        lf_b = lf_b.min(end_of_day(x));
                        s[i].conflict |= s[i].ef > end_of_day(x);
                    }
                    _ => {}
                }
            }
            if sum {
                limits[i] = (lf_b, ls_b);
                continue;
            }
            let tc = &*self.cals.task[i];
            let dur = self.eff[i];
            let el = t.elapsed;
            lf_b = lf_b.min(finish);
            let room = |a: i64, b: i64| if el { base.work_between(a, b) } else { tc.work_between(a, b) };
            let back = |lf: i64| if el { lf - dur } else { tc.sub(lf, dur) };
            // The latest finish that also keeps to the limit on the start.
            let lf = |lf_b: i64| {
                if ls_b == i64::MAX {
                    lf_b
                } else if dur == 0 {
                    lf_b.min(ls_b)
                } else {
                    // The next working hours come too late if the limit falls outside them.
                    let late = (tc.next_work(ls_b) > ls_b) as i64;
                    lf_b.min(if el { ls_b + dur } else { tc.add(ls_b, dur - late) })
                }
            };
            let pin = pins.contains_key(&i);
            if dated(t) || must(t) || pin {
                // It can't move by itself, but it shows how much room it has before its limits.
                // A start that already happened can't be too late for anyone any more.
                let happened = t.actual_start.is_some() || t.actual_finish.is_some();
                let lim = if happened { lf_b } else { lf(lf_b) };
                let mut left = room(s[i].ef, lim);
                // A date it must keep leaves no room.
                let keeps = !dated(t) && (pin || self.limits);
                if keeps {
                    left = left.min(0);
                }
                s[i].ls = if left <= 0 && !keeps { s[i].es } else { self.adv(i, s[i].es, left) };
                s[i].lf = s[i].ef;
                s[i].slack = left;
                // What comes before a "must" date only has to respect that date.
                let start = self.undelayed(i, s[i].started || pin, if pin { s[i].ls } else { s[i].es });
                asks[i] = (start, self.last_end(i, start));
            } else {
                let lf_b = if el || dur == 0 { lf_b } else { tc.prev_work(lf_b) };
                let lf1 = lf(lf_b);
                if s[i].started && !s[i].done {
                    // What's left waits for the status date: until then an earlier start wins
                    // nothing, and a later one loses nothing.
                    let resumes = self.status_t.map_or(i64::MIN, |st| self.adv(i, self.snap(i, st), dur - self.part[i]));
                    s[i].ls = back(lf(lf_b.max(resumes)));
                    s[i].lf = lf_b;
                    s[i].slack = room(s[i].es, s[i].ls).min(room(s[i].ef, lf_b));
                } else {
                    s[i].lf = lf1;
                    s[i].ls = if dur == 0 { lf1 } else { back(lf1) };
                    // Calendar time still counts its slack in working time: a night isn't room.
                    s[i].slack = if el { room(s[i].es, s[i].ls).min(room(s[i].ef, lf1)) } else { room(s[i].es, s[i].ls) };
                }
                let start = self.undelayed(i, s[i].started, s[i].ls);
                asks[i] = (start, self.last_end(i, start));
            }
            if s[i].done {
                (s[i].ls, s[i].lf, s[i].slack) = (s[i].es, s[i].ef, 0);
            }
            s[i].crit = s[i].slack <= 0 && !s[i].done && !s[i].inactive;
        }
    }

    /// The forward and backward passes, run twice when there are "as late as possible" tasks.
    pub fn passes(&self) -> Run {
        let mut r = self.forward(HashMap::new());
        self.backward(&mut r);
        // "As late as possible": pin those tasks at their late start and schedule again.
        let alap: HashMap<usize, i64> = (0..self.p.tasks.len())
            .filter(|&i| self.p.tasks[i].constraint == Constraint::Alap && !self.g.summary[i] && !r.s[i].started)
            .map(|i| (i, r.s[i].ls.max(r.s[i].es)))
            .collect();
        if !alap.is_empty() {
            r = self.forward(alap);
            self.backward(&mut r);
        }
        r
    }
}

/// Its start is a fact or was set by hand: nothing before it moves it.
pub(crate) fn dated(t: &Task) -> bool {
    t.actual_start.is_some() || t.actual_finish.is_some() || t.manual.is_some()
}

fn must(t: &Task) -> bool {
    matches!(t.constraint, Constraint::Mso(_) | Constraint::Mfo(_))
}

fn started(t: &Task) -> bool {
    t.pct > 0 || t.actual_start.is_some() || t.actual_finish.is_some()
}

pub fn schedule(p: &Project) -> Result<Schedule, String> {
    Ok(schedule_prep(&Prep::new(p)?))
}

/// The dates of a prepared plan with everything that follows from them: free slack, costs,
/// earned value and the totals of the summaries.
pub(crate) fn schedule_prep(pr: &Prep) -> Schedule {
    let (p, cals, g, eff) = (pr.p, &pr.cals, &pr.g, &pr.eff);
    let n = p.tasks.len();
    let cal = &*cals.base;
    let Run { mut s, finish, .. } = pr.passes();

    // Free slack, costs and earned value for leaves.
    let status_t = p.status.map(|d| (d + 1) * DAY);
    for i in 0..n {
        if g.summary[i] {
            continue;
        }
        let t = &p.tasks[i];
        let mut free = i64::MAX;
        // Links from the summaries above count too: this task may be what ends (or starts) them.
        let mut from = Some(i);
        while let Some(f) = from {
            for &k in &g.outgoing[f] {
                let l = &g.links[k];
                // A start that happened doesn't move, nor does that of a summary others start.
                if matches!(l.kind, Link::SS | Link::SF) && (t.actual_start.is_some() || s[f].es != s[i].es) {
                    continue;
                }
                if let Some(gap) = pr.gap(l, &s, i) {
                    free = free.min(gap);
                }
            }
            from = g.parents[f];
        }
        if free == i64::MAX {
            free = if t.elapsed { cal.work_between(s[i].ef, finish) } else { cals.task[i].work_between(s[i].ef, finish) };
        }
        s[i].free_slack = free.clamp(0, s[i].slack.max(0));
        let (cost, work) = if t.sub_info.is_none() && t.who.iter().any(|a| a.detailed() || p.resources.iter().any(|r| r.name == a.name && !(r.rates.is_empty() && r.caps.is_empty()))) {
            spread_cost(p, t, &cals.task[i], &s[i], base_duration(p, t))
        } else {
            task_cost(p, t, eff[i])
        };
        s[i].span = eff[i];
        s[i].pct = if s[i].done { 100.0 } else { t.sub_info.as_ref().map_or(t.pct as f64, |x| x.pct) };
        if s[i].inactive {
            continue;
        }
        s[i].cost = cost;
        s[i].work = work;
        let base = t.baseline();
        s[i].bac = base.map(|b| b.cost).filter(|c| *c > 0.0).unwrap_or(cost);
        s[i].ev = s[i].bac * s[i].pct / 100.0;
        s[i].ac = t.actual_cost.unwrap_or(cost * s[i].pct / 100.0);
        if let Some(st) = status_t {
            let (bs, bf) = base.map(|b| (b.start, b.finish)).unwrap_or((s[i].es, s[i].ef));
            let frac = if st <= bs {
                0.0
            } else if st >= bf {
                1.0
            } else {
                let total = cal.work_between(bs, bf).max(1) as f64;
                cal.work_between(bs, st) as f64 / total
            };
            s[i].pv = s[i].bac * frac;
        }
    }

    // Roll up summaries (children come first in `order`).
    let mut weight = vec![0f64; n];
    for &i in &g.order {
        if !g.summary[i] {
            weight[i] = if s[i].inactive { 0.0 } else { eff[i].max(1) as f64 };
            continue;
        }
        let ch: Vec<usize> = g.children[i].iter().copied().filter(|&c| !s[c].inactive).collect();
        s[i].ls = ch.iter().map(|&c| s[c].ls).min().unwrap_or(s[i].es);
        s[i].lf = ch.iter().map(|&c| s[c].lf).max().unwrap_or(s[i].ef);
        s[i].slack = ch.iter().map(|&c| s[c].slack).min().unwrap_or(0);
        s[i].free_slack = ch.iter().map(|&c| s[c].free_slack).min().unwrap_or(0);
        s[i].crit = ch.iter().any(|&c| s[c].crit);
        s[i].span = cal.work_between(s[i].es, s[i].ef);
        s[i].dur = s[i].span;
        let sum = |s: &[Sched], f: fn(&Sched) -> f64| ch.iter().map(|&c| f(&s[c])).sum::<f64>();
        let (cost, bac, pv, ev, ac) = (sum(&s, |x| x.cost), sum(&s, |x| x.bac), sum(&s, |x| x.pv), sum(&s, |x| x.ev), sum(&s, |x| x.ac));
        s[i].cost = p.tasks[i].cost + cost;
        s[i].bac = p.tasks[i].cost + bac;
        s[i].pv = pv;
        s[i].ev = ev;
        s[i].ac = p.tasks[i].cost + ac;
        s[i].work = ch.iter().map(|&c| s[c].work).sum();
        weight[i] = ch.iter().map(|&c| weight[c]).sum();
        let done: f64 = ch.iter().map(|&c| weight[c] * s[c].pct).sum();
        s[i].pct = if weight[i] > 0.0 { done / weight[i] } else { 0.0 };
        s[i].done = !ch.is_empty() && ch.iter().all(|&c| s[c].done);
        s[i].started = ch.iter().any(|&c| s[c].started);
    }
    for (i, t) in p.tasks.iter().enumerate() {
        s[i].late = !s[i].inactive && t.deadline.is_some_and(|d| s[i].ef > (d + 1) * DAY);
    }

    let leaves_all: Vec<usize> = (0..n).filter(|&i| !g.summary[i] && !s[i].inactive).collect();
    let total: f64 = leaves_all.iter().map(|&i| weight[i]).sum();
    let progress = if total > 0.0 { leaves_all.iter().map(|&i| weight[i] * s[i].pct).sum::<f64>() / total } else { 0.0 };
    let mut crit: Vec<usize> = leaves_all.iter().copied().filter(|&i| s[i].crit).collect();
    crit.sort_by_key(|&i| (s[i].es, s[i].ef, i));
    let top: Vec<usize> = (0..n).filter(|&i| g.parents[i].is_none() && !s[i].inactive).collect();
    let ev = Ev {
        bac: top.iter().map(|&i| s[i].bac).sum(),
        pv: top.iter().map(|&i| s[i].pv).sum(),
        ev: top.iter().map(|&i| s[i].ev).sum(),
        ac: top.iter().map(|&i| s[i].ac).sum(),
    };
    Schedule {
        start: cal.next_work(p.start * DAY),
        finish,
        cost: top.iter().map(|&i| s[i].cost).sum(),
        work: top.iter().map(|&i| s[i].work).sum(),
        progress,
        critical: crit.iter().map(|&i| p.tasks[i].id).collect(),
        ev,
        tasks: s,
    }
}

// ---------- resources ----------

#[derive(Clone, Debug, Default)]
pub struct Load {
    pub name: String,
    pub capacity: u32,
    /// Day number → (peak units that day, work minutes that day, task ids).
    pub days: BTreeMap<i64, (u32, i64, Vec<u32>)>,
    pub over_days: usize,
    /// Work in minutes (duration × units).
    pub work: i64,
    pub cost: f64,
    pub tasks: usize,
    /// Days whose capacity differs from `capacity` (it changes by date).
    pub caps: BTreeMap<i64, u32>,
}

impl Load {
    pub fn cap_on(&self, day: i64) -> u32 {
        self.caps.get(&day).copied().unwrap_or(self.capacity)
    }
}

fn task_minutes_on(cal: &Cal, sc: &Sched, elapsed: bool, day: i64) -> i64 {
    let (a, b) = (sc.es.max(day * DAY), sc.ef.min((day + 1) * DAY));
    if b <= a {
        0
    } else if elapsed {
        b - a
    } else {
        cal.work_between(a, b)
    }
}

/// Per-person workload by day: peak simultaneous units, and minutes of work.
pub fn loads(p: &Project, s: &Schedule) -> Vec<Load> {
    calendars(p).map(|c| loads_with(p, s, &c)).unwrap_or_default()
}

pub(crate) fn loads_with(p: &Project, s: &Schedule, cals: &Cals) -> Vec<Load> {
    let summary = p.summary_flags();
    let mut out = vec![];
    for r in p.all_resources() {
        if r.kind != ResKind::Work {
            continue;
        }
        let mut l = Load { name: r.name.clone(), capacity: r.capacity, ..Default::default() };
        let mut per_day: BTreeMap<i64, Vec<(i64, i64, u32, u32, i64)>> = BTreeMap::new();
        for (i, t) in p.tasks.iter().enumerate() {
            let Some(a) = t.who.iter().find(|a| a.name == r.name) else { continue };
            let sc = s.tasks[i];
            if summary[i] || sc.inactive {
                continue;
            }
            l.tasks += 1;
            let tc = &*cals.task[i];
            let days = if sc.dur == 0 { vec![] } else { assignment_days(tc, t, &sc, base_duration(p, t), a) };
            if own_part(t, a) {
                l.work += days.iter().map(|d| d.1).sum::<i64>() + t.overtime;
            } else {
                l.work += sc.dur * a.units as i64 / 100 + t.overtime;
            }
            l.cost += if r.rates.is_empty() && !own_part(t, a) {
                r.rate * (sc.dur * a.units as i64 / 100) as f64 / 60.0 + r.overtime * t.overtime as f64 / 60.0 + r.per_use
            } else {
                work_cost(&r, &days, t.overtime)
            };
            for (day, mins, units, a0, b0) in days {
                if mins > 0 {
                    per_day.entry(day).or_default().push((a0, b0, units, t.id, mins));
                }
            }
        }
        for (day, iv) in per_day {
            let mut peak = 0;
            for &(a, _, _, _, _) in &iv {
                let u: u32 = iv.iter().filter(|(x, y, _, _, _)| *x <= a && a < *y).map(|v| v.2).sum();
                peak = peak.max(u);
            }
            let cap = r.capacity_on(day);
            if cap != r.capacity {
                l.caps.insert(day, cap);
            }
            if peak > cap {
                l.over_days += 1;
            }
            let mut ids: Vec<u32> = iv.iter().map(|v| v.3).collect();
            ids.dedup();
            l.days.insert(day, (peak, iv.iter().map(|v| v.4).sum(), ids));
        }
        out.push(l);
    }
    out
}

/// Work minutes per day for each task (people's work, or the duration if nobody is assigned).
pub fn task_usage(p: &Project, s: &Schedule) -> Result<Vec<Vec<(i64, i64)>>, String> {
    let cals = calendars(p)?;
    let summary = p.summary_flags();
    Ok(p.tasks
        .iter()
        .enumerate()
        .map(|(i, t)| {
            let sc = s.tasks[i];
            if summary[i] || sc.inactive || sc.ef <= sc.es {
                return vec![];
            }
            let tc = &*cals.task[i];
            let people: Vec<&Assign> = t.who.iter().filter(|a| is_work(p, a)).collect();
            if people.is_empty() {
                return (sc.es.div_euclid(DAY)..=(sc.ef - 1).div_euclid(DAY))
                    .filter_map(|d| {
                        let m = task_minutes_on(tc, &sc, t.elapsed, d);
                        (m > 0).then_some((d, m))
                    })
                    .collect();
            }
            let base = base_duration(p, t);
            let mut by_day: BTreeMap<i64, i64> = BTreeMap::new();
            for a in people {
                for (d, m, ..) in assignment_days(tc, t, &sc, base, a) {
                    *by_day.entry(d).or_default() += m;
                }
            }
            by_day.into_iter().filter(|x| x.1 > 0).collect()
        })
        .collect())
}

/// Each person's work by day on each task: [task][assignment] → (day, minutes).
pub fn assignment_usage(p: &Project, s: &Schedule) -> Result<Vec<Vec<(String, Vec<(i64, i64)>)>>, String> {
    let cals = calendars(p)?;
    let summary = p.summary_flags();
    Ok(p.tasks
        .iter()
        .enumerate()
        .map(|(i, t)| {
            let sc = s.tasks[i];
            if summary[i] || sc.inactive || sc.ef <= sc.es {
                return vec![];
            }
            let base = base_duration(p, t);
            t.who
                .iter()
                .filter(|a| is_work(p, a))
                .map(|a| (a.name.clone(), assignment_days(&cals.task[i], t, &sc, base, a).into_iter().filter(|d| d.1 > 0).map(|d| (d.0, d.1)).collect()))
                .collect()
        })
        .collect())
}

/// (cost, work) of a task from each person's daily work, at the rate of each day.
fn spread_cost(p: &Project, t: &Task, tc: &Cal, sc: &Sched, base: i64) -> (f64, i64) {
    let mut cost = t.cost;
    let mut work = 0;
    for a in &t.who {
        let r = p.resource(&a.name);
        match r.kind {
            ResKind::Work => {
                let days = assignment_days(tc, t, sc, base, a);
                work += days.iter().map(|d| d.1).sum::<i64>() + t.overtime;
                cost += work_cost(&r, &days, t.overtime);
            }
            ResKind::Material => cost += r.rate_on(sc.es.div_euclid(DAY)) * a.amount + r.per_use,
            ResKind::Cost => cost += a.amount,
        }
    }
    (cost, work)
}

/// When each task's cost is spent, day by day: work as it's done (or all at the start or
/// end, as each person's `accrue` says), per-use costs at the start, fixed costs spread.
pub fn cost_days(p: &Project, s: &Schedule) -> Result<Vec<Vec<(i64, f64)>>, String> {
    let cals = calendars(p)?;
    let summary = p.summary_flags();
    let mut out = vec![];
    for (i, t) in p.tasks.iter().enumerate() {
        let sc = s.tasks[i];
        let mut m: BTreeMap<i64, f64> = BTreeMap::new();
        if summary[i] || sc.inactive {
            if summary[i] && t.cost != 0.0 {
                *m.entry(sc.es.div_euclid(DAY)).or_default() += t.cost;
            }
            out.push(m.into_iter().collect());
            continue;
        }
        let tc = &*cals.task[i];
        let (d0, d1) = (sc.es.div_euclid(DAY), (sc.ef - 1).max(sc.es).div_euclid(DAY));
        let work_days: Vec<i64> = (d0..=d1).filter(|&d| sc.ef <= sc.es || task_minutes_on(tc, &sc, t.elapsed, d) > 0).collect();
        let work_days = if work_days.is_empty() { vec![d0] } else { work_days };
        let spread = |m: &mut BTreeMap<i64, f64>, v: f64| {
            for d in &work_days {
                *m.entry(*d).or_default() += v / work_days.len() as f64;
            }
        };
        spread(&mut m, t.cost);
        if let Some(info) = &t.sub_info {
            spread(&mut m, info.cost);
        }
        let base = base_duration(p, t);
        for a in &t.who {
            let r = p.resource(&a.name);
            let (total, days): (f64, Vec<(i64, f64)>) = match r.kind {
                ResKind::Work => {
                    let days = assignment_days(tc, t, &sc, base, a);
                    *m.entry(days.first().map_or(d0, |d| d.0)).or_default() += r.per_use;
                    let ot = r.overtime * t.overtime as f64 / 60.0;
                    let per: Vec<(i64, f64)> = days.iter().map(|d| (d.0, r.rate_on(d.0) * d.1 as f64 / 60.0)).collect();
                    let tot = per.iter().map(|x| x.1).sum::<f64>() + ot;
                    if let Some(last) = per.last().map(|x| x.0) {
                        *m.entry(last).or_default() += ot;
                    }
                    (tot, per)
                }
                ResKind::Material => {
                    *m.entry(d0).or_default() += r.per_use;
                    let v = r.rate_on(d0) * a.amount;
                    (v, work_days.iter().map(|d| (*d, v / work_days.len() as f64)).collect())
                }
                ResKind::Cost => (a.amount, work_days.iter().map(|d| (*d, a.amount / work_days.len() as f64)).collect()),
            };
            match r.accrue {
                Accrue::Prorated => {
                    for (d, v) in days {
                        *m.entry(d).or_default() += v;
                    }
                }
                Accrue::Start => *m.entry(days.first().map_or(d0, |x| x.0)).or_default() += total,
                Accrue::End => *m.entry(days.last().map_or(d1, |x| x.0)).or_default() += total,
            }
        }
        out.push(m.into_iter().filter(|x| x.1.abs() > 1e-9).collect());
    }
    Ok(out)
}

/// Sets progress as if work went to plan up to the status date: tasks that should be
/// finished get their actual start and finish, tasks under way get their actual start
/// and the share of their work that falls before the status date. Returns how many changed.
pub fn update_progress(p: &mut Project) -> Result<usize, String> {
    let st = p.status.ok_or("set a status date first")?;
    let st_t = (st + 1) * DAY;
    // The plan as it was meant to go: without pushing unstarted work past the status date.
    let plan = Project { status: None, ..p.clone() };
    let pr = Prep::new(&plan)?;
    let (s, cals) = (schedule_prep(&pr), &pr.cals);
    let summary = p.summary_flags();
    let mut n = 0;
    for (i, t) in p.tasks.iter_mut().enumerate() {
        let sc = s.tasks[i];
        if summary[i] || sc.inactive || sc.done || t.sub.is_some() || sc.es >= st_t {
            continue;
        }
        let before = (t.actual_start, t.actual_finish, t.pct);
        if sc.ef <= st_t {
            t.actual_start.get_or_insert(sc.es);
            t.actual_finish = Some(sc.ef);
            t.pct = 100;
        } else {
            t.actual_start.get_or_insert(sc.es);
            let tc = &*cals.task[i];
            let (done, all) = if t.elapsed { (st_t - sc.es, sc.ef - sc.es) } else { (tc.work_between(sc.es, st_t), tc.work_between(sc.es, sc.ef)) };
            let pct = (done * 100 / all.max(1)).clamp(1, 99) as u8;
            t.pct = t.pct.max(pct);
        }
        if before != (t.actual_start, t.actual_finish, t.pct) {
            n += 1;
        }
    }
    Ok(n)
}

/// Delays tasks until nobody is booked beyond their capacity. Lower-priority work
/// moves first; among equals, whatever moves the finish least (see `LevelOpts` for the
/// other orders, for staying within slack, and for pausing work that's under way).
///
/// Two methods compete and the better plan wins: settling clashes one by one in time order,
/// and rebuilding the plan task by task in several orders, each task going where its people are
/// free. Work is counted in steps, never in seconds, so the same plan always gives the same answer.
/// Returns (task id, delay).
pub fn level(p: &mut Project) -> Result<Vec<(u32, i64)>, String> {
    level_within(p, 1.0)
}

/// `level` with a share of the usual effort, for a quick answer.
pub(crate) fn level_within(p: &mut Project, effort: f64) -> Result<Vec<(u32, i64)>, String> {
    clear_leveling(p);
    let found = {
        let q = &*p;
        let mut pr = Prep::new(q)?;
        let people = Booked::people(&pr);
        let finish0 = pr.passes().finish;
        let mut best: Option<((usize, i64, i64), Vec<i64>, Vec<Vec<(i64, i64)>>)> = None;
        let mut offer = |pr: &Prep, pauses: Vec<Vec<(i64, i64)>>| -> bool {
            let r = pr.passes();
            if q.leveling.slack_only && r.finish > finish0 {
                return false;
            }
            let key = (clashes(pr, &people, &r.s), r.finish, pr.delay.iter().sum::<i64>());
            let better = best.as_ref().is_none_or(|b| key < b.0);
            if better {
                best = Some((key, pr.delay.clone(), pauses));
            }
            better
        };
        let n = q.tasks.len().max(1);
        let none = vec![vec![]; q.tasks.len()];
        if let Some(pauses) = level_steps(&mut pr, &people, finish0, (3_000_000.0 * effort) as usize / n)? {
            offer(&pr, pauses);
        }
        pr = Prep::new(q)?;
        let start = pr.passes();
        // Orders to try: the tightest first, the earliest first, and variations on the best so far.
        let tries = if q.leveling.order == LevelOrder::Standard { ((60_000.0 * effort) as usize / n).clamp(4, 120) } else { 1 };
        let mut rank: Vec<i64> = start.s.iter().map(|x| x.ls).collect();
        let mut keep = rank.clone();
        for k in 0..tries {
            match k {
                0 => {}
                1 => rank = start.s.iter().map(|x| x.lf).collect(),
                2 => rank = start.s.iter().map(|x| x.es).collect(),
                3 => rank = start.s.iter().map(|x| x.slack).collect(),
                _ => {
                    let spread = [2, 5, 10, 20][k % 4] * q.day_minutes;
                    rank = keep.iter().enumerate().map(|(i, r)| r + (mix(k as u64, i as u64) % spread as u64) as i64).collect();
                }
            }
            level_build(&mut pr, &people, &start, &rank);
            if offer(&pr, none.clone()) {
                keep = rank.clone();
            }
        }
        best
    };
    if let Some((_, delay, pauses)) = found {
        for ((t, d), l) in p.tasks.iter_mut().zip(delay).zip(pauses) {
            t.delay = d;
            t.lsplits = l;
        }
    }
    Ok(p.tasks.iter().filter(|t| t.delay > 0 || !t.lsplits.is_empty()).map(|t| (t.id, t.delay)).collect())
}

/// A well-mixed number from two others (SplitMix64).
pub(crate) fn mix(a: u64, b: u64) -> u64 {
    let mut z = a.wrapping_mul(0x9E37_79B9_7F4A_7C15).wrapping_add(b).wrapping_add(0x9E37_79B9_7F4A_7C15);
    z = (z ^ (z >> 30)).wrapping_mul(0xBF58_476D_1CE4_E5B9);
    z = (z ^ (z >> 27)).wrapping_mul(0x94D0_49BB_1331_11EB);
    z ^ (z >> 31)
}

/// Unstarted "as late as possible" tasks are left out of leveling: they follow the finish, so
/// making room around them only pushes the finish and the clash along with it, for ever.
fn floats(t: &Task) -> bool {
    t.constraint == Constraint::Alap && !started(t)
}

/// Leveling can't move these.
fn fixed(t: &Task) -> bool {
    must(t) || t.manual.is_some() || started(t)
}

/// A person and their tasks, as (task, position among the people of that task).
pub(crate) struct Booked {
    r: Resource,
    on: Vec<(usize, usize)>,
}

impl Booked {
    pub(crate) fn people(pr: &Prep) -> Vec<Booked> {
        let mut out: Vec<Booked> = pr.p.all_resources().into_iter().filter(|r| r.kind == ResKind::Work).map(|r| Booked { r, on: vec![] }).collect();
        let at: HashMap<String, usize> = out.iter().enumerate().map(|(k, b)| (b.r.name.clone(), k)).collect();
        for (i, t) in pr.p.tasks.iter().enumerate() {
            if pr.g.summary[i] || pr.g.inactive[i] || pr.eff[i] == 0 {
                continue;
            }
            for (k, a) in t.who.iter().enumerate() {
                if let Some(&b) = at.get(&a.name) {
                    out[b].on.push((i, k));
                }
            }
        }
        out
    }
}

/// Person-days on which someone has more than one task and is over their capacity, not
/// counting finished work.
fn clashes(pr: &Prep, people: &[Booked], s: &[Sched]) -> usize {
    let mut n = 0;
    for b in people {
        let mut days: HashMap<i64, Vec<(i64, i64, u32)>> = HashMap::new();
        for &(i, k) in b.on.iter().filter(|x| !s[x.0].done) {
            let t = &pr.p.tasks[i];
            for (d, m, u, x0, x1) in assignment_days(&pr.cals.task[i], t, &s[i], base_duration(pr.p, t), &t.who[k]) {
                if m > 0 {
                    days.entry(d).or_default().push((x0, x1, u));
                }
            }
        }
        n += days
            .iter()
            .filter(|(d, v)| {
                let cap = b.r.capacity_on(**d);
                v.len() > 1
                    && v.iter().any(|x| {
                        let here: Vec<u32> = v.iter().filter(|y| y.0 <= x.0 && x.0 < y.1).map(|y| y.2).collect();
                        here.len() > 1 && here.iter().sum::<u32>() > cap
                    })
            })
            .count();
    }
    n
}

/// Rebuilds the plan: takes the tasks in order of priority and `rank` (after what they wait
/// for) and puts each at the first moment its people are free. Sets the delays in `pr`.
fn level_build(pr: &mut Prep, people: &[Booked], start: &Run, rank: &[i64]) {
    let p = pr.p;
    let n = p.tasks.len();
    let opts = p.leveling;
    let mut on: Vec<Vec<(usize, usize)>> = vec![vec![]; n];
    for (b, x) in people.iter().enumerate() {
        for &(i, k) in &x.on {
            on[i].push((b, k));
        }
    }
    // Who goes first among the tasks of one person: a class each, lowest first.
    let class = |i: usize| -> (i64, i64) {
        let t = &p.tasks[i];
        match opts.order {
            LevelOrder::Standard => (-(t.priority as i64), 0),
            LevelOrder::Priority => (-(t.priority as i64), t.id as i64),
            LevelOrder::Id => (0, t.id as i64),
        }
    };
    // Real links are obeyed. Between classes there are soft ones, given up when they'd make a loop.
    let mut hard = vec![0usize; n];
    let mut next: Vec<Vec<usize>> = vec![vec![]; n];
    for l in &pr.g.links {
        next[l.from].push(l.to);
        hard[l.to] += 1;
    }
    for i in 0..n {
        if let Some(j) = pr.g.parents[i] {
            next[i].push(j);
            hard[j] += 1;
        }
    }
    // Each class of each person is a gate that opens when the class before it is placed.
    let mut soft = vec![0usize; n];
    let mut gate_of: Vec<Vec<usize>> = vec![vec![]; n];
    let mut gates: Vec<(usize, Vec<usize>)> = vec![];
    for x in people {
        let mut mine: Vec<usize> = x.on.iter().map(|a| a.0).filter(|&i| !fixed(&p.tasks[i]) && !floats(&p.tasks[i])).collect();
        mine.sort_by_key(|&i| (class(i), i));
        let mut groups: Vec<Vec<usize>> = vec![];
        for i in mine {
            match groups.last_mut() {
                Some(g) if class(g[0]) == class(i) => g.push(i),
                _ => groups.push(vec![i]),
            }
        }
        for w in groups.windows(2) {
            for &i in &w[0] {
                gate_of[i].push(gates.len());
            }
            for &i in &w[1] {
                soft[i] += 1;
            }
            gates.push((w[0].len(), w[1].clone()));
        }
    }
    // What a task holds up counts too: work that a high priority waits for isn't left for last.
    let mut urgent: Vec<(i64, i64)> = (0..n).map(class).collect();
    for &i in pr.g.order.iter().rev() {
        for &k in &next[i] {
            urgent[i] = urgent[i].min(urgent[k]);
        }
    }
    let key = |i: usize| std::cmp::Reverse((class(i), rank[i], p.tasks[i].id, i));
    let stuck_key = |i: usize| std::cmp::Reverse((urgent[i], rank[i], p.tasks[i].id, i));
    let mut ready: BinaryHeap<_> = BinaryHeap::new();
    let mut waiting: BinaryHeap<_> = BinaryHeap::new();
    for i in 0..n {
        if hard[i] == 0 {
            if soft[i] == 0 {
                ready.push(key(i));
            } else {
                waiting.push(stuck_key(i));
            }
        }
    }
    let d0 = pr.t0.div_euclid(DAY) - 60;
    let mut books = Books { d0, days: vec![vec![]; people.len()], late: HashMap::new() };
    let mut s = start.s.clone();
    // What can't move takes its place first.
    for i in 0..n {
        if fixed(&p.tasks[i]) && !s[i].done && !on[i].is_empty() {
            books.add(pr, i, &s[i], &on[i]);
        }
    }
    let mut placed = vec![false; n];
    let mut clear = vec![0i64; n];
    std::mem::swap(&mut pr.delay, &mut clear);
    for _ in 0..n {
        let i = loop {
            if let Some(std::cmp::Reverse((_, _, _, i))) = ready.pop() {
                if !placed[i] {
                    break i;
                }
            } else if let Some(std::cmp::Reverse((_, _, _, i))) = waiting.pop() {
                if !placed[i] {
                    break i;
                }
            } else {
                return;
            }
        };
        placed[i] = true;
        if pr.g.summary[i] {
            s[i] = pr.wrap(i, &s);
        } else {
            let t = &p.tasks[i];
            let mut sc = pr.place(i, &s, 0, None);
            if !on[i].is_empty() && !fixed(t) && !floats(t) {
                let es0 = sc.es;
                let mut es = es0;
                let mut ok = true;
                for _ in 0..100_000 {
                    let Some((from, to)) = books.clash(pr, people, i, &sc, &on[i]) else { break };
                    es = if from <= es { pr.snap(i, to.max(es + 1)) } else { pr.snap(i, pr.adv(i, es, if t.elapsed { to - from } else { pr.cals.task[i].work_between(from, to) }.max(1))) };
                    if opts.slack_only && es > start.s[i].ls {
                        ok = false;
                        break;
                    }
                    (sc.es, sc.ef) = (es, pr.adv(i, es, pr.eff[i]));
                }
                if ok && es > es0 {
                    pr.delay[i] = if t.elapsed { es - es0 } else { pr.cals.task[i].work_between(es0, es) };
                }
                sc = pr.place(i, &s, pr.delay[i], None);
                books.add(pr, i, &sc, &on[i]);
            }
            // Work under way was booked where it was; what comes before it may have moved it.
            if fixed(t) && !sc.done && !on[i].is_empty() && (sc.es, sc.ef) != (start.s[i].es, start.s[i].ef) {
                books.remove(pr, i, &start.s[i], &on[i]);
                books.add(pr, i, &sc, &on[i]);
            }
            s[i] = sc;
        }
        for &k in &next[i] {
            hard[k] -= 1;
            if hard[k] == 0 {
                if soft[k] == 0 {
                    ready.push(key(k));
                } else {
                    waiting.push(stuck_key(k));
                }
            }
        }
        for &g in &gate_of[i] {
            gates[g].0 -= 1;
            if gates[g].0 == 0 {
                for &k in &gates[g].1 {
                    soft[k] -= 1;
                    if soft[k] == 0 && hard[k] == 0 && !placed[k] {
                        ready.push(key(k));
                    }
                }
            }
        }
    }
}

/// Everyone's bookings by day: (from, to, units).
struct Books {
    d0: i64,
    days: Vec<Vec<Vec<(i64, i64, u32)>>>,
    /// Days outside the usual range.
    late: HashMap<(usize, i64), Vec<(i64, i64, u32)>>,
}

impl Books {
    fn on(&self, b: usize, day: i64) -> &[(i64, i64, u32)] {
        let k = day - self.d0;
        if (0..20_000).contains(&k) {
            self.days[b].get(k as usize).map_or(&[], |v| v)
        } else {
            self.late.get(&(b, day)).map_or(&[], |v| v)
        }
    }
    fn add(&mut self, pr: &Prep, i: usize, sc: &Sched, on: &[(usize, usize)]) {
        let t = &pr.p.tasks[i];
        for &(b, a) in on {
            for (day, m, u, x0, x1) in assignment_days(&pr.cals.task[i], t, sc, base_duration(pr.p, t), &t.who[a]) {
                if m == 0 {
                    continue;
                }
                let k = day - self.d0;
                if (0..20_000).contains(&k) {
                    let v = &mut self.days[b];
                    if v.len() <= k as usize {
                        v.resize(k as usize + 1, vec![]);
                    }
                    v[k as usize].push((x0, x1, u));
                } else {
                    self.late.entry((b, day)).or_default().push((x0, x1, u));
                }
            }
        }
    }
    fn remove(&mut self, pr: &Prep, i: usize, sc: &Sched, on: &[(usize, usize)]) {
        let t = &pr.p.tasks[i];
        for &(b, a) in on {
            for (day, m, u, x0, x1) in assignment_days(&pr.cals.task[i], t, sc, base_duration(pr.p, t), &t.who[a]) {
                let k = day - self.d0;
                let held = if (0..20_000).contains(&k) { self.days[b].get_mut(k as usize) } else { self.late.get_mut(&(b, day)) };
                if let Some(v) = held.filter(|_| m > 0) {
                    if let Some(at) = v.iter().position(|x| *x == (x0, x1, u)) {
                        v.remove(at);
                    }
                }
            }
        }
    }
    /// The first moment at which these dates would over-book someone, and when that lets up.
    fn clash(&self, pr: &Prep, people: &[Booked], i: usize, sc: &Sched, on: &[(usize, usize)]) -> Option<(i64, i64)> {
        let t = &pr.p.tasks[i];
        let mut first: Option<(i64, i64)> = None;
        for &(b, a) in on {
            for (day, m, u, x0, x1) in assignment_days(&pr.cals.task[i], t, sc, base_duration(pr.p, t), &t.who[a]) {
                if first.is_some_and(|f| f.0 <= x0) {
                    break;
                }
                let held = self.on(b, day);
                if m == 0 || held.is_empty() {
                    continue;
                }
                let cap = people[b].r.capacity_on(day);
                for at in held.iter().map(|h| h.0.max(x0)).filter(|&at| at < x1) {
                    let here = held.iter().filter(|h| h.0 <= at && at < h.1);
                    let (used, end) = here.fold((0, i64::MAX), |(n, e), h| (n + h.2, e.min(h.1)));
                    if used > 0 && used + u > cap && first.is_none_or(|f| at < f.0) {
                        first = Some((at, end));
                    }
                }
            }
        }
        first
    }
}

/// Settles clashes one at a time, the earliest first, by delaying (or pausing) one of the tasks.
/// Gives up (`None`) after about `budget` passes over the plan; with pauses allowed it keeps
/// what it has, because only this method can pause work. Returns the pauses.
fn level_steps(pr: &mut Prep, people: &[Booked], finish0: i64, budget: usize) -> Result<Option<Vec<Vec<(i64, i64)>>>, String> {
    let p = pr.p;
    let opts = p.leveling;
    let mut pauses: Vec<Vec<(i64, i64)>> = vec![vec![]; p.tasks.len()];
    let mut ignored: HashSet<(i64, usize)> = HashSet::new();
    let paused = |i: usize, extra: &[(i64, i64)], cals: &Cals| -> Rc<Cal> {
        let mut c = (**cals.task[i]).clone();
        for &(a, b) in extra {
            c.block_days(a, b);
        }
        Rc::new(Cal::new(c, p.start - 40, INDEX_DAYS))
    };
    let mut passes = 0;
    loop {
        if passes > budget {
            return Ok(opts.split.then_some(pauses));
        }
        passes += 1;
        let Run { s, finish: finish_now, .. } = pr.passes();
        let mut found: Option<(i64, usize, Vec<(usize, u32)>)> = None;
        for (ri, b) in people.iter().enumerate() {
            let mine: Vec<(usize, u32)> = b.on.iter().filter(|x| !s[x.0].done && !floats(&p.tasks[x.0])).map(|&(i, k)| (i, p.tasks[i].who[k].units)).collect();
            let mut times: Vec<i64> = mine.iter().map(|(i, _)| s[*i].es).collect();
            times.sort();
            times.dedup();
            for at in times {
                if found.as_ref().is_some_and(|f| f.0 <= at) {
                    break;
                }
                if ignored.contains(&(at, ri)) {
                    continue;
                }
                // Only tasks actually working at that moment (not paused around it).
                let active: Vec<(usize, u32)> = mine.iter().copied().filter(|(i, _)| s[*i].es <= at && at < s[*i].ef && (p.tasks[*i].elapsed || pr.cals.task[*i].next_work(at) == at)).collect();
                let used: u32 = active.iter().map(|a| a.1).sum();
                if active.len() >= 2 && used > b.r.capacity_on(at.div_euclid(DAY)) {
                    found = Some((at, ri, active));
                    break;
                }
            }
        }
        let Some((at, who, mut active)) = found else { break };
        active.retain(|&(i, _)| !fixed(&p.tasks[i]) || (s[i].started && opts.split));
        if opts.order != LevelOrder::Id {
            let min_priority = active.iter().map(|&(i, _)| p.tasks[i].priority).min();
            active.retain(|&(i, _)| Some(p.tasks[i].priority) == min_priority);
        }
        match opts.order {
            LevelOrder::Standard => active.sort_by_key(|&(i, _)| (std::cmp::Reverse(s[i].slack), std::cmp::Reverse(s[i].es), std::cmp::Reverse(p.tasks[i].id))),
            // Priority / id order: the later task (by id) is the one that moves.
            LevelOrder::Priority | LevelOrder::Id => {
                active.sort_by_key(|&(i, _)| std::cmp::Reverse(p.tasks[i].id));
                active.truncate(1);
            }
        }
        // Candidates: delay the task, or (if allowed) pause it while the clash lasts.
        let mut best: Option<(i64, usize, i64, Option<(i64, i64)>)> = None;
        let all_now: Vec<usize> = people[who].on.iter().map(|&(i, _)| i).filter(|&i| s[i].es <= at && at < s[i].ef && !floats(&p.tasks[i])).collect();
        for &(v, _) in &active {
            let target = all_now.iter().filter(|&&k| k != v).map(|&k| s[k].ef).filter(|&e| e > s[v].es).min();
            let Some(target) = target else { continue };
            if !s[v].started {
                let add = if p.tasks[v].elapsed { target - s[v].es } else { pr.cals.task[v].work_between(s[v].es, target) }.max(1);
                // Within its slack the finish can't move, and no later candidate can beat that.
                if s[v].slack >= add {
                    if best.is_none_or(|b| finish_now < b.0) {
                        best = Some((finish_now, v, add, None));
                    }
                    break;
                }
                pr.delay[v] += add;
                passes += 1;
                let finish = pr.passes().finish;
                pr.delay[v] -= add;
                if best.is_none_or(|b| finish < b.0) {
                    best = Some((finish, v, add, None));
                }
            }
            if opts.split && s[v].es < at && at.div_euclid(DAY) > s[v].es.div_euclid(DAY) {
                let pause = (at.div_euclid(DAY), ((target - 1).div_euclid(DAY)).max(at.div_euclid(DAY)));
                if pauses[v].contains(&pause) {
                    continue;
                }
                let new = paused(v, &[pause], &pr.cals);
                let old = std::mem::replace(&mut pr.cals.task[v], new);
                passes += 1;
                let finish = pr.passes().finish;
                pr.cals.task[v] = old;
                if best.is_none_or(|b| finish < b.0) {
                    best = Some((finish, v, 0, Some(pause)));
                }
            }
        }
        if opts.slack_only && best.is_some_and(|b| b.0 > finish0) {
            best = None;
        }
        match best {
            Some((_, v, _, Some(pause))) => {
                pauses[v].push(pause);
                pr.cals.task[v] = paused(v, &[pause], &pr.cals);
            }
            Some((_, v, add, None)) => pr.delay[v] += add,
            None => {
                ignored.insert((at, who));
            }
        }
    }
    Ok(Some(pauses))
}

pub fn clear_leveling(p: &mut Project) -> usize {
    let n = p.tasks.iter().filter(|t| t.delay > 0 || !t.lsplits.is_empty()).count();
    for t in &mut p.tasks {
        t.delay = 0;
        t.lsplits.clear();
    }
    n
}

/// Saves the current dates, costs and work into baseline `n` (0–10).
pub fn set_baseline(p: &mut Project, n: usize) -> Result<(), String> {
    let s = schedule(p)?;
    for (t, sc) in p.tasks.iter_mut().zip(&s.tasks) {
        t.baselines[n.min(BASELINES - 1)] = Some(Baseline { start: sc.es, finish: sc.ef, cost: sc.cost, work: sc.work });
    }
    Ok(())
}

pub fn clear_baseline(p: &mut Project, n: usize) {
    for t in &mut p.tasks {
        t.baselines[n.min(BASELINES - 1)] = None;
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn sched(text: &str) -> (Project, Schedule) {
        let p = Project::parse(text).unwrap();
        let s = schedule(&p).unwrap();
        (p, s)
    }
    fn at(p: &Project, s: &Schedule, id: u32) -> Sched {
        s.tasks[p.tasks.iter().position(|t| t.id == id).unwrap()]
    }
    fn dt(t: i64) -> String {
        fmt_datetime(t)
    }
    const D: i64 = 480;

    #[test]
    fn critical_path_with_slack() {
        let (p, s) = sched(crate::DEMO);
        assert_eq!(at(&p, &s, 4).slack, 3 * D);
        assert!(at(&p, &s, 5).crit);
        assert_eq!(s.critical, vec![3, 5, 7, 8, 9], "done tasks (1, 2) aren't critical");
        assert_eq!(dt(at(&p, &s, 9).es), "2026-12-08T17:00");
        assert_eq!(dt(at(&p, &s, 1).es), "2026-11-09T08:00");
        // Content writing can slip 9 days before it delays QA (its only successor).
        assert_eq!(at(&p, &s, 6).free_slack, 9 * D);
        assert_eq!(at(&p, &s, 4).free_slack, 3 * D);
    }

    #[test]
    fn link_types_and_lags() {
        let base = "start 2026-11-09\ntask 1 | A | 2d\n";
        let (p, s) = sched(&format!("{base}task 2 | B | 1d | 1SS+4h"));
        assert_eq!(dt(at(&p, &s, 2).es), "2026-11-09T13:00");
        let (p, s) = sched(&format!("{base}task 2 | B | 1d | 1FF"));
        assert_eq!(dt(at(&p, &s, 2).es), "2026-11-10T08:00");
        let (p, s) = sched(&format!("{base}task 2 | B | 1d | 1-1d"));
        assert_eq!(dt(at(&p, &s, 2).es), "2026-11-10T08:00");
        let (p, s) = sched(&format!("{base}task 2 | B | 4h | 1SF+1d"));
        assert_eq!(dt(at(&p, &s, 2).ef), "2026-11-09T17:00");
        // An elapsed lag runs through the night: A ends Tue 17:00, +16eh → Wed 09:00.
        let (p, s) = sched(&format!("{base}task 2 | B | 1d | 1+16eh"));
        assert_eq!(dt(at(&p, &s, 2).es), "2026-11-11T09:00");
    }

    #[test]
    fn summaries_roll_up_and_pass_links() {
        let (p, s) = sched("start 2026-11-09\ntask 1 | Phase |\n  task 2 | A | 2d | | Ana | 100\n  task 3 | B | 3d | | Bo | 0\ntask 4 | After | 1d | 1");
        let ph = at(&p, &s, 1);
        assert!(ph.summary);
        assert_eq!((dt(ph.es), dt(ph.ef)), ("2026-11-09T08:00".into(), "2026-11-11T17:00".into()));
        assert_eq!(dt(at(&p, &s, 4).es), "2026-11-12T08:00");
        assert!((ph.pct - 40.0).abs() < 0.01);
        let (p, s) = sched("start 2026-11-09\ntask 1 | First | 1d\ntask 2 | Phase | | 1\n  task 3 | A | 1d\n  task 4 | B | 1d");
        assert_eq!(dt(at(&p, &s, 3).es), "2026-11-10T08:00");
        assert_eq!(dt(at(&p, &s, 4).es), "2026-11-10T08:00");
    }

    #[test]
    fn start_links_from_summaries_only_bind_the_first_child() {
        // X must start with the phase (SS). Only A starts the phase, so B keeps its slack.
        let (p, s) = sched("start 2026-11-09\ntask 1 | Phase |\n  task 2 | A | 1d\n  task 3 | B | 1d | 2\ntask 4 | X | 5d | 1SS\ntask 5 | End | 0 | 4,1");
        assert_eq!(at(&p, &s, 3).slack, 3 * D, "B was wrongly pinned by the SS link");
    }

    #[test]
    fn constraints_deadlines_and_errors() {
        let (p, s) = sched("start 2026-11-09\ntask 1 | A | 1d | | | | snet=2026-11-11");
        assert_eq!(dt(at(&p, &s, 1).es), "2026-11-11T08:00");
        let (p, s) = sched("start 2026-11-09\ntask 1 | A | 1d | | | | fnet=2026-11-12");
        assert_eq!(dt(at(&p, &s, 1).ef), "2026-11-12T17:00");
        let (p, s) = sched("start 2026-11-09\ntask 1 | A | 3d\ntask 2 | B | 1d | 1 | | | mso=2026-11-10");
        assert!(at(&p, &s, 2).conflict);
        let (p, s) = sched("start 2026-11-09\ntask 1 | A | 2d | | | | mfo=2026-11-13");
        assert_eq!((dt(at(&p, &s, 1).es), dt(at(&p, &s, 1).ef)), ("2026-11-12T08:00".into(), "2026-11-13T17:00".into()));
        let (p, s) = sched("start 2026-11-09\ntask 1 | A | 3d\ntask 2 | B | 1d | 1 | | | snlt=2026-11-10");
        assert!(at(&p, &s, 2).conflict && at(&p, &s, 2).slack < 0);
        let (p, s) = sched("start 2026-11-09\ntask 1 | A | 3d | | | | fnlt=2026-11-10");
        assert!(at(&p, &s, 1).conflict);
        let (p, s) = sched("start 2026-11-09\ntask 1 | A | 5d | | | | deadline=2026-11-11");
        assert!(at(&p, &s, 1).late);
        assert_eq!(at(&p, &s, 1).slack, -2 * D);
        for bad in [
            "start 2026-11-09\ntask 1 | A | 1d | 2\ntask 2 | B | 1d | 1",
            "start 2026-11-09\ntask 1 | A | 1d | 9",
            "start 2026-11-09\ntask 1 | P |\n  task 2 | A | 1d | 1",
            "start 2026-11-09\ntask 1 | A | 1d\ntask 1 | B | 1d",
            "start 2026-11-09\ntask 1 | A | 1d | | | | cal=Nope",
        ] {
            assert!(schedule(&Project::parse(bad).unwrap()).is_err(), "{bad}");
        }
    }

    #[test]
    fn as_late_as_possible() {
        // B has 3 days of slack; ALAP pushes it to the end without moving the finish.
        let (p, s) = sched("start 2026-11-09\ntask 1 | A | 5d\ntask 2 | B | 2d | | | | alap\ntask 3 | End | 0 | 1,2");
        assert_eq!(dt(at(&p, &s, 2).es), "2026-11-12T08:00");
        assert_eq!(dt(at(&p, &s, 3).es), "2026-11-13T17:00");
    }

    #[test]
    fn effort_driven_tasks_and_costs() {
        let text = "start 2026-11-09
resource Ana | rate 50 | peruse 10 | overtime 75
resource Bo | rate 40
resource Cement | type material | rate 9.5
resource Travel | type cost
task 1 | Pour | 1d | | Ana, Bo, Cement[20], Travel[$400] | | work=32h
task 2 | Solo | 1d | | Ana[50%] | | work=8h
task 3 | Rush | 1d | | Ana | | ot=2h";
        let (p, s) = sched(text);
        assert_eq!(at(&p, &s, 1).dur, 2 * D, "32h of work with 2 people = 2 days");
        assert_eq!(at(&p, &s, 2).dur, 2 * D, "8h at 50% = 2 days");
        // Pour: Ana 16h×50 + 10 per use, Bo 16h×40, 20 bags×9.5, travel 400
        assert!((at(&p, &s, 1).cost - (800.0 + 10.0 + 640.0 + 190.0 + 400.0)).abs() < 0.01, "{}", at(&p, &s, 1).cost);
        // Rush: 8h×50 + 2h overtime×75 + 10
        assert!((at(&p, &s, 3).cost - (400.0 + 150.0 + 10.0)).abs() < 0.01);
        assert_eq!(at(&p, &s, 3).work, 600);
    }

    #[test]
    fn actual_progress_and_status_date() {
        let text = "start 2026-11-09
status 2026-11-12
task 1 | Done | 2d | | | | as=2026-11-09T08:00; af=2026-11-12T17:00
task 2 | Half | 4d | 1 | | 25 | as=2026-11-10T08:00
task 3 | Later | 1d | 2
task 4 | Free | 1d";
        let (p, s) = sched(text);
        let t1 = at(&p, &s, 1);
        assert_eq!(dt(t1.ef), "2026-11-12T17:00", "actual finish wins");
        assert!(t1.done && !t1.crit);
        // Half: 1 of 4 days done (Tue); the rest resumes after the status date (Fri 13th).
        assert_eq!(dt(at(&p, &s, 2).es), "2026-11-10T08:00");
        assert_eq!(dt(at(&p, &s, 2).ef), "2026-11-17T17:00");
        assert_eq!(dt(at(&p, &s, 3).es), "2026-11-18T08:00");
        assert_eq!(dt(at(&p, &s, 4).es), "2026-11-13T08:00", "unstarted work can't be in the past");
    }

    #[test]
    fn earned_value() {
        let mut p = Project::parse("start 2026-11-09\nresource Ana | rate 100\ntask 1 | A | 4d | | Ana").unwrap();
        set_baseline(&mut p, 0).unwrap();
        p.status = Some(parse_date("2026-11-10").unwrap());
        p.tasks[0].pct = 25;
        p.tasks[0].actual_cost = Some(1000.0);
        let s = schedule(&p).unwrap();
        assert!((s.ev.bac - 3200.0).abs() < 0.01);
        assert!((s.ev.pv - 1600.0).abs() < 0.01, "half the baseline time has passed: {}", s.ev.pv);
        assert!((s.ev.ev - 800.0).abs() < 0.01);
        assert!((s.ev.ac - 1000.0).abs() < 0.01);
    }

    #[test]
    fn elapsed_split_manual_and_inactive() {
        // Concrete cures 3 calendar days, weekend included.
        let (p, s) = sched("start 2026-11-09\ntask 1 | Pour | 4d\ntask 2 | Cure | 3ed | 1\ntask 3 | Build | 1d | 2");
        assert_eq!(dt(at(&p, &s, 2).ef), "2026-11-15T17:00");
        assert_eq!(dt(at(&p, &s, 3).es), "2026-11-16T08:00");
        // A 3-day task paused Tue–Wed.
        let (p, s) = sched("start 2026-11-09\ntask 1 | A | 3d | | | | split=2026-11-10..2026-11-11");
        assert_eq!(dt(at(&p, &s, 1).ef), "2026-11-13T17:00");
        // Manual task ignores its predecessor.
        let (p, s) = sched("start 2026-11-09\ntask 1 | A | 5d\ntask 2 | B | 1d | 1 | | | manual=2026-11-10T08:00");
        assert_eq!(dt(at(&p, &s, 2).es), "2026-11-10T08:00");
        // Inactive tasks hold nothing up and cost nothing.
        let (p, s) = sched("start 2026-11-09\nresource Ana | rate 10\ntask 1 | A | 5d | | Ana | | inactive\ntask 2 | B | 1d | 1");
        assert_eq!(dt(at(&p, &s, 2).es), "2026-11-09T08:00");
        assert_eq!(s.cost, 0.0);
        assert!(!at(&p, &s, 1).crit);
    }

    #[test]
    fn personal_and_task_calendars() {
        // Ana only works Mon–Wed: 5 days of her time take Mon, Tue, Wed, Mon, Tue.
        let (p, s) = sched("start 2026-11-09\nresource Ana | week Thu-Fri off\ntask 1 | A | 5d | | Ana");
        assert_eq!(dt(at(&p, &s, 1).ef), "2026-11-17T17:00");
        // Two people work only when both are available.
        let (p, s) = sched("start 2026-11-09\nresource Ana | week Mon-Fri 08:00-12:00\nresource Bo | week Mon-Fri 10:00-17:00\ntask 1 | Meet | 4h | | Ana, Bo");
        assert_eq!((dt(at(&p, &s, 1).es), dt(at(&p, &s, 1).ef)), ("2026-11-09T10:00".into(), "2026-11-10T12:00".into()));
        let (p, s) = sched("start 2026-11-09\ncalendar Night | week Mon-Fri 22:00-24:00\ntask 1 | Paint | 4h | | | | cal=Night");
        assert_eq!(dt(at(&p, &s, 1).ef), "2026-11-10T24:00".replace("24:00", "00:00").replace("2026-11-10", "2026-11-11"));
        // Repeating holidays are skipped.
        let (p, s) = sched("start 2026-12-23\nholiday every 12-25 Christmas\ntask 1 | A | 3d");
        assert_eq!(dt(at(&p, &s, 1).ef), "2026-12-28T17:00");
    }

    #[test]
    fn leveling_delays_instead_of_linking() {
        let mut p = Project::parse(crate::DEMO).unwrap();
        let before = schedule(&p).unwrap().finish;
        assert!(loads(&p, &schedule(&p).unwrap()).iter().find(|x| x.name == "Ana").unwrap().over_days > 0);
        let changed = level(&mut p).unwrap();
        assert!(!changed.is_empty());
        let s = schedule(&p).unwrap();
        assert!(loads(&p, &s).iter().all(|x| x.over_days == 0), "still over-allocated");
        let slip = p.calendar().unwrap().work_between(before, s.finish);
        assert!(slip <= D, "leveling pushed the finish {slip} minutes");
        assert_eq!(clear_leveling(&mut p), changed.len());
        let mut q = Project::parse("start 2026-11-09\ntask 1 | A | 1d | | Ana[50%]\ntask 2 | B | 1d | | Ana[50%]").unwrap();
        assert!(level(&mut q).unwrap().is_empty());
        // Priority decides who waits.
        let mut q = Project::parse("start 2026-11-09\ntask 1 | A | 1d | | Ana | | priority=900\ntask 2 | B | 1d | | Ana | | priority=100").unwrap();
        level(&mut q).unwrap();
        assert!(q.tasks[1].delay > 0 && q.tasks[0].delay == 0);
    }

    #[test]
    fn loads_count_minutes() {
        let (p, s) = sched("start 2026-11-09\ntask 1 | A | 2d | | Ana[50%]");
        let l = &loads(&p, &s)[0];
        assert_eq!(l.days.values().map(|v| v.1).sum::<i64>(), 480);
        assert_eq!(task_usage(&p, &s).unwrap()[0].len(), 2);
    }

    #[test]
    fn baselines_roundtrip() {
        let mut p = Project::parse(crate::DEMO).unwrap();
        set_baseline(&mut p, 0).unwrap();
        set_baseline(&mut p, 4).unwrap();
        let q = Project::parse(&p.serialize()).unwrap();
        assert_eq!(p.tasks[3].baseline(), q.tasks[3].baseline());
        assert!(q.tasks[3].baselines[4].is_some() && q.tasks[3].baseline().unwrap().cost > 0.0);
        clear_baseline(&mut p, 0);
        assert!(p.tasks.iter().all(|t| t.baseline().is_none()));
    }

    #[test]
    fn percent_lags_and_months() {
        // B starts when half of A is done; C waits half of A's length after it.
        let (p, s) = sched("project L\nstart 2026-11-09\ntask 1 | A | 4d\ntask 2 | B | 1d | 1SS+50%\ntask 3 | C | 1d | 1FS+50%\ntask 4 | D | 1mo\n");
        assert_eq!(dt(at(&p, &s, 2).es), "2026-11-11T08:00");
        assert_eq!(dt(at(&p, &s, 3).es), "2026-11-17T08:00");
        assert_eq!(at(&p, &s, 4).dur, 20 * D);
        assert!(p.serialize().contains("task 2 | B | 1d | 1SS+50%"), "{}", p.serialize());
        assert!(p.serialize().contains("task 3 | C | 1d | 1FS+50%"));
    }

    #[test]
    fn people_with_their_own_delay_work_and_contour() {
        let text = "project A\nstart 2026-11-09\nresource Ana | rate 100\nresource Bo | rate 50\ntask 1 | Build | 4d | | Ana[100% delay=1d], Bo[50% work=8h contour=back] | 0\n";
        let (p, s) = sched(text);
        let t = at(&p, &s, 1);
        // Ana starts a day late and still does 4 days: the task takes 5.
        assert_eq!(t.dur, 5 * D);
        assert_eq!(dt(t.ef), "2026-11-13T17:00");
        let ls = loads(&p, &s);
        let ana = ls.iter().find(|l| l.name == "Ana").unwrap();
        assert!(!ana.days.contains_key(&parse_date("2026-11-09").unwrap()), "Ana doesn't work on day 1");
        assert_eq!(ana.work, 4 * D);
        let bo = ls.iter().find(|l| l.name == "Bo").unwrap();
        assert_eq!(bo.work, 8 * 60, "Bo's own 8h");
        let days: Vec<i64> = bo.days.values().map(|v| v.1).collect();
        assert_eq!(days.iter().sum::<i64>(), 480);
        assert!(days.first() < days.last(), "back-loaded: {days:?}");
        // Cost: Ana 32h × 100 + Bo 8h × 50.
        assert_eq!(t.cost, 3200.0 + 400.0);
        // Written back the same way.
        assert!(p.serialize().contains("Ana[100% delay=8h],Bo[50% work=8h contour=back]"), "{}", p.serialize());
        let again = Project::parse(&p.serialize()).unwrap();
        assert_eq!(again.tasks[0].who, p.tasks[0].who);
    }

    #[test]
    fn rates_and_capacity_change_by_date_and_costs_accrue() {
        let text = "project R\nstart 2026-11-09\nresource Ana | rate 100 | rate 200 from 2026-11-11 | capacity 100 | capacity 50 from 2026-11-12 | accrue end\ntask 1 | A | 4d | | Ana | 0\n";
        let (p, s) = sched(text);
        // Mon–Tue at 100, Wed–Thu at 200.
        assert_eq!(at(&p, &s, 1).cost, 16.0 * 100.0 + 16.0 * 200.0);
        let l = &loads(&p, &s)[0];
        assert_eq!(l.over_days, 1, "full time on Thursday is over the 50% she has from then");
        let c = &cost_days(&p, &s).unwrap()[0];
        assert_eq!(c.len(), 1, "accrued at the end: {c:?}");
        assert_eq!(c[0], (parse_date("2026-11-12").unwrap(), 4800.0));
        let r = Project::parse(&p.serialize()).unwrap().resources[0].clone();
        assert_eq!(r, p.resources[0]);
    }

    #[test]
    fn update_progress_to_the_status_date() {
        let mut p = Project::parse("project U\nstart 2026-11-09\nstatus 2026-11-11\ntask 1 | A | 2d\ntask 2 | B | 4d | 1\ntask 3 | C | 2d | 2\n").unwrap();
        assert_eq!(update_progress(&mut p).unwrap(), 2);
        assert_eq!((p.tasks[0].pct, p.tasks[0].actual_finish.map(fmt_datetime)), (100, Some("2026-11-10T17:00".into())));
        assert_eq!(p.tasks[1].pct, 25, "one of B's four days is before the status date");
        assert_eq!(p.tasks[1].actual_start.map(fmt_datetime), Some("2026-11-11T08:00".into()));
        assert_eq!(p.tasks[2].pct, 0);
        assert_eq!(update_progress(&mut p).unwrap(), 0, "nothing more to do");
    }

    #[test]
    fn leveling_leaves_as_late_as_possible_tasks_alone() {
        // They follow the finish, so making room around them used to run away (delays of years).
        for other in ["| 0 | alap", ""] {
            let mut p = Project::parse(&format!("start 2026-11-09
task 1 | A | 3d | | Ana | 0 | alap
task 2 | B | 3d | | Ana {other}
task 3 | C | 3d
task 4 | D | 2d | | Ana
task 5 | E | 1d | | Ana")).unwrap();
            let changed = level(&mut p).unwrap();
            assert!(changed.iter().all(|&(_, d)| d <= 5 * D), "{changed:?}");
            assert!(p.tasks[0].delay == 0 && !changed.is_empty(), "the other clashes are still settled: {changed:?}");
        }
    }

    #[test]
    fn leveling_options() {
        let text = "project V\nstart 2026-11-09\ntask 1 | A | 2d | | Ana | 0\ntask 2 | B | 2d | | Ana | 0\ntask 3 | Long | 6d\n";
        // By id: the later task (2) moves.
        let mut p = Project::parse(&format!("{text}leveling order=id\n")).unwrap();
        level(&mut p).unwrap();
        assert!(p.tasks[1].delay > 0 && p.tasks[0].delay == 0);
        assert!(p.serialize().contains("leveling order=id"));
        // Within slack only: there's room (Long takes 6 days), so it still levels.
        let mut p = Project::parse(&format!("{text}leveling slack\n")).unwrap();
        let f0 = schedule(&p).unwrap().finish;
        level(&mut p).unwrap();
        assert!(p.tasks.iter().any(|t| t.delay > 0));
        assert_eq!(schedule(&p).unwrap().finish, f0);
        // No room at all: nothing moves.
        let mut p = Project::parse("project V\nstart 2026-11-09\nleveling slack\ntask 1 | A | 2d | | Ana | 0\ntask 2 | B | 2d | | Ana | 0\n").unwrap();
        level(&mut p).unwrap();
        assert!(p.tasks.iter().all(|t| t.delay == 0));
        // Splitting: a long task under way pauses for a short urgent one.
        let mut p = Project::parse("project S\nstart 2026-11-09\nleveling split\ntask 1 | Long | 5d | | Ana | 0\ntask 2 | Urgent | 1d | | Ana | 0 | snet=2026-11-11; priority=900\n").unwrap();
        level(&mut p).unwrap();
        assert_eq!(p.tasks[0].lsplits, vec![(parse_date("2026-11-11").unwrap(), parse_date("2026-11-11").unwrap())], "{:?}", p.tasks[0]);
        assert!(p.serialize().contains("lsplit=2026-11-11"));
        clear_leveling(&mut p);
        assert!(p.tasks[0].lsplits.is_empty());
    }

    #[test]
    fn custom_fields_people_details_and_fixed_units_round_trip() {
        let text = "project F\nstart 2026-11-09\nresource Ana | rate 10 | group Eng/Backend | initials AG | email ana@example.com | note Lead\nfield Region | text\nfield Dept | code | Eng, Eng.Backend, Sales\ntask 1 | A | 2d | | Ana | 0 | work=16h; type=units; x:Region=North; x:Dept=Eng.Backend\n";
        let p = Project::parse(text).unwrap();
        assert_eq!(p.fields.len(), 2);
        assert_eq!(p.fields[1].values, vec!["Eng", "Eng.Backend", "Sales"]);
        assert_eq!(p.tasks[0].field("Dept"), Some("Eng.Backend"));
        assert!(p.tasks[0].fixed_units);
        assert_eq!(p.resources[0].group, "Eng/Backend");
        let again = Project::parse(&p.serialize()).unwrap();
        assert_eq!(again.serialize(), p.serialize());
        assert_eq!(again.tasks[0], p.tasks[0]);
    }
}

#[cfg(test)]
#[path = "schedule_audit.rs"]
mod audit;
#[cfg(test)]
pub(crate) use audit::plan;
