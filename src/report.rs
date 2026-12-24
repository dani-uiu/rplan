//! Terminal reports. The web page to send to somebody is in `page`.

use crate::calendar::*;
use crate::insight::{self, Check, Plan, Report, Totals};
use crate::model::*;
use crate::risk::{end_day, percentile, Opts, Risk, PERCENTILES};
use crate::schedule::*;
use std::fmt::Write as _;

pub const RED: &str = "\x1b[31m";
pub const GRN: &str = "\x1b[32m";
pub const YEL: &str = "\x1b[33m";
pub const DIM: &str = "\x1b[2m";
pub const BLD: &str = "\x1b[1m";
pub const RST: &str = "\x1b[0m";

pub fn finish_day(sc: &Sched) -> i64 {
    if sc.ef > sc.es {
        (sc.ef - 1).div_euclid(DAY)
    } else {
        sc.es.div_euclid(DAY)
    }
}

pub fn days_str(mins: i64, dm: i64) -> String {
    let d = mins as f64 / dm as f64;
    if (d - d.round()).abs() < 0.01 {
        format!("{}d", d.round() as i64)
    } else {
        format!("{d:.1}d")
    }
}

pub fn money(x: f64, cur: &str) -> String {
    let whole = x.round() as i64;
    let s = whole.abs().to_string();
    let mut out = String::new();
    for (i, c) in s.chars().enumerate() {
        if i > 0 && (s.len() - i).is_multiple_of(3) {
            out.push(',');
        }
        out.push(c);
    }
    format!("{}{cur}{out}", if whole < 0 { "-" } else { "" })
}

fn pad(s: &str, w: usize) -> String {
    let n = s.chars().count();
    if n >= w {
        s.chars().take(w).collect()
    } else {
        format!("{s}{}", " ".repeat(w - n))
    }
}

pub fn summary_line(p: &Project, s: &Schedule) -> String {
    let cal = p.calendar().unwrap();
    let crit: Vec<String> = s.critical.iter().map(u32::to_string).collect();
    format!(
        "{BLD}Finish:{RST} {}   {BLD}Duration:{RST} {}   {BLD}Progress:{RST} {:.0}%   {BLD}Cost:{RST} {}   {BLD}Critical path:{RST} {RED}{}{RST}",
        fmt_date((s.finish - 1).div_euclid(DAY).max(p.start)),
        days_str(cal.work_between(s.start, s.finish), p.day_minutes),
        s.progress,
        money(s.cost, &p.currency),
        crit.join(" → ")
    )
}

pub fn show(p: &Project) -> Result<String, String> {
    let s = schedule(p)?;
    let dm = p.day_minutes;
    let wbs = p.wbs();
    let w = p.tasks.iter().map(|t| t.name.chars().count() + t.level * 2).max().unwrap_or(4).clamp(4, 40);
    let mut o = String::new();
    let _ = writeln!(o, "{BLD}{}{RST}", p.name);
    let _ = writeln!(
        o,
        "{BLD}{:<6} {:>4}  {}  {:>6}  {:<16}  {:<16}  {:>6}  {:<12} {:>4}  After{RST}",
        "WBS", "ID", pad("Task", w), "Dur", "Start", "Finish", "Slack", "Who", "Done"
    );
    for (i, t) in p.tasks.iter().enumerate() {
        let sc = s.tasks[i];
        let col = if sc.summary { BLD } else if sc.crit { RED } else { "" };
        let name = format!("{}{}", "  ".repeat(t.level), t.name);
        let dur = if sc.summary { days_str(sc.span, dm) } else if t.dur == 0 { "◆".into() } else { fmt_dur(t.dur, dm) };
        let mut flags = String::new();
        if sc.late {
            flags.push_str(&format!(" {YEL}⚠ late{RST}"));
        }
        if sc.conflict {
            flags.push_str(&format!(" {YEL}⚠ constraint{RST}"));
        }
        if t.delay > 0 {
            flags.push_str(&format!(" {DIM}(leveled +{}){RST}", fmt_dur(t.delay, dm)));
        }
        let _ = writeln!(
            o,
            "{col}{:<6} {:>4}  {}  {:>6}  {:<16}  {:<16}  {:>6}  {} {:>3.0}%  {}{RST}{flags}",
            wbs[i],
            t.id,
            pad(&name, w),
            dur,
            fmt_datetime(sc.es).replace('T', " "),
            fmt_datetime(sc.ef).replace('T', " "),
            days_str(sc.slack, dm),
            pad(&fmt_who(&t.who), 12),
            sc.pct,
            fmt_deps(&t.deps, dm)
        );
    }
    let _ = writeln!(o, "\n{}", summary_line(p, &s));
    Ok(o)
}

fn at(t: i64) -> String {
    fmt_datetime(t).replace('T', " ")
}

/// Why a task starts when it does, as sentences.
pub fn why(pl: &Plan, i: usize) -> String {
    let (t, sc) = (&pl.p.tasks[i], &pl.s.tasks[i]);
    let mut o = format!("{BLD}#{} {}{RST} starts {} and finishes {}\n", t.id, t.name, at(sc.es), at(sc.ef));
    for d in pl.steps(i).0 {
        let _ = writeln!(o, "  because {}  {DIM}→ {}{RST}", d.words, at(d.at));
    }
    match pl.earlier(i) {
        Some((_, start, gain, next)) => {
            let _ = writeln!(o, "Without that it could start {} ({} earlier); then: {}", at(start), days_str(gain, pl.p.day_minutes), next.words);
        }
        None if sc.started => o.push_str("It has already started.\n"),
        None => {}
    }
    let chain = pl.chain(i);
    if chain.len() > 1 {
        let _ = writeln!(o, "\n{BLD}Back to the start{RST}");
        for (k, d) in chain {
            let (t, sc) = (&pl.p.tasks[k], &pl.s.tasks[k]);
            let _ = writeln!(o, "  {}  #{} {}  {DIM}{}{RST}", at(sc.es), t.id, t.name, d.words);
        }
    }
    o
}

pub fn risk(p: &Project, r: &Risk, o: &Opts) -> String {
    let day = |t: i64| fmt_date(end_day(t).max(p.start));
    let met = r.ends.iter().filter(|&&e| e <= r.plan.finish).count() as f64 / r.runs as f64 * 100.0;
    if r.tasks.is_empty() {
        return format!("Nothing is uncertain yet, so the finish is always {}.\nGive tasks an estimate (est=2d/3d/6d), add a line like “risk default 90%-130%”, or try --range 90%-130%.\n", day(r.plan.finish));
    }
    let mut s = format!("{BLD}80% sure by {}{RST}  (the plan says {}; {met:.0}% sure)\n\n", day(percentile(&r.ends, 80)), day(r.plan.finish));
    for pc in PERCENTILES {
        let _ = writeln!(s, "  {pc:>3}%  {}  {}", day(percentile(&r.ends, pc)), money(percentile(&r.costs, pc), &p.currency));
    }
    if let Some(d) = o.by {
        let n = r.ends.iter().filter(|&&e| end_day(e) <= d).count() as f64 / r.runs as f64 * 100.0;
        let _ = writeln!(s, "\nBy {}: {n:.0}%", fmt_date(d));
    }
    for m in r.marks.iter().filter(|m| m.met.is_some()) {
        let t = &p.tasks[m.i];
        let _ = writeln!(s, "Deadline of #{} {} ({}): {:.0}%", t.id, t.name, fmt_date(t.deadline.unwrap_or(0)), m.met.unwrap_or(0.0) * 100.0);
    }
    let _ = writeln!(s, "\n{BLD}What to watch{RST}  {DIM}how often it sets the finish · how much the finish follows it{RST}");
    for x in r.tasks.iter().take(8).filter(|x| x.criticality > 0.0) {
        let t = &p.tasks[x.i];
        let _ = writeln!(s, "  {:>3.0}%  {:>5.2}  #{} {}", x.criticality * 100.0, x.sensitivity, t.id, t.name);
    }
    let _ = writeln!(s, "\n{DIM}{} runs, seed {}{RST}", r.runs, o.seed);
    s
}

pub fn check(p: &Project, r: &Report, health: &[Check]) -> String {
    let dm = p.day_minutes;
    let cal = p.calendar().ok();
    let mut s = String::new();
    let late = r.before.late.len();
    let _ = match late {
        0 => writeln!(s, "{GRN}✓ No deadline is missed{RST}  finish {}", fmt_date(end_day(r.before.finish).max(p.start))),
        n => writeln!(s, "{RED}✗ {n} deadline(s) missed{RST}  finish {}", fmt_date(end_day(r.before.finish))),
    };
    for (pb, fixes) in &r.problems {
        let _ = writeln!(s, "{}{}{RST} {}", if pb.sev == 2 { RED } else if pb.sev == 1 { YEL } else { DIM }, if pb.sev == 2 { "✗" } else { "•" }, pb.words);
        for f in fixes.iter().take(2) {
            let mut q = p.clone();
            let Ok(what) = insight::apply(&mut q, &f.key) else { continue };
            let moved = cal.as_ref().map_or(0, |c| c.work_between(r.before.finish, f.after.finish));
            let effect = if moved == 0 { "same finish".to_string() } else { format!("finish {}{}", if moved > 0 { "+" } else { "-" }, days_str(moved.abs(), dm)) };
            let _ = writeln!(s, "    {DIM}try: {what} ({effect}{}){RST}", if f.solves { "" } else { ", helps in part" });
        }
    }
    for (code, n) in r.counts.iter() {
        let shown = r.problems.iter().filter(|x| x.0.code == *code).count();
        if *n > shown {
            let _ = writeln!(s, "{DIM}  … and {} more of “{}”{RST}", n - shown, code.replace('_', " "));
        }
    }
    let _ = writeln!(s, "\n{BLD}Schedule health{RST}");
    for c in health {
        let mark = match c.pass {
            Some(true) => format!("{GRN}✓"),
            Some(false) => format!("{RED}✗"),
            None => format!("{DIM}–"),
        };
        let unit = if c.unit == "pct" { "%" } else { "" };
        let value = if c.pass.is_some() { format!("{:.2}", c.value).trim_end_matches('0').trim_end_matches('.').to_string() + unit } else { "n/a".into() };
        let ids: Vec<String> = c.tasks.iter().take(8).map(|x| format!("#{x}")).collect();
        let _ = writeln!(s, "{mark}{RST} {:<17} {value:>8}  {DIM}({} {}{unit}){RST} {}", c.code.replace('_', " "), if c.op == "<=" { "at most" } else { "at least" }, c.limit, if c.pass == Some(false) { ids.join(" ") } else { String::new() });
    }
    s
}

/// What moved from plan `a` to plan `b`.
pub fn compare(a: &Project, b: &Project) -> Result<String, String> {
    let (sa, sb) = (schedule(a)?, schedule(b)?);
    let (ta, tb) = (Totals::measure(a)?, Totals::measure(b)?);
    let cal = a.calendar()?;
    let shift = |x: i64, y: i64| match cal.work_between(x, y) {
        0 => "same".to_string(),
        d => format!("{}{}", if d > 0 { "+" } else { "-" }, days_str(d.abs(), a.day_minutes)),
    };
    let day = |t: i64| fmt_date(end_day(t).max(a.start));
    let mut o = String::new();
    let _ = writeln!(o, "{BLD}Finish{RST}       {} → {}  ({})", day(ta.finish), day(tb.finish), shift(ta.finish, tb.finish));
    let _ = writeln!(o, "{BLD}Cost{RST}         {} → {}", money(ta.cost, &a.currency), money(tb.cost, &b.currency));
    let _ = writeln!(o, "{BLD}Over-booked{RST}  {} → {} day(s)\n", ta.over, tb.over);
    for (t, y) in b.tasks.iter().zip(&sb.tasks) {
        match a.tasks.iter().position(|x| x.id == t.id) {
            None => {
                let _ = writeln!(o, "  {GRN}added{RST}    #{} {}  {} – {}", t.id, t.name, day(y.es + 1), day(y.ef));
            }
            Some(i) if (sa.tasks[i].es, sa.tasks[i].ef) != (y.es, y.ef) => {
                let x = &sa.tasks[i];
                let _ = writeln!(o, "  moved    #{} {}  start {}, finish {} ({})", t.id, t.name, shift(x.es, y.es), shift(x.ef, y.ef), day(y.ef));
            }
            _ => {}
        }
    }
    for t in a.tasks.iter().filter(|t| !b.tasks.iter().any(|x| x.id == t.id)) {
        let _ = writeln!(o, "  {RED}removed{RST}  #{} {}", t.id, t.name);
    }
    Ok(o)
}

pub fn gantt(p: &Project) -> Result<String, String> {
    let s = schedule(p)?;
    let cal = p.calendar()?;
    let first = p.start;
    let last = (s.finish - 1).div_euclid(DAY).max(first);
    let days = (last - first + 1).min(400) as usize;
    let w = p.tasks.iter().map(|t| t.name.chars().count() + t.level * 2).max().unwrap_or(4).clamp(4, 28);
    let mut o = String::new();
    let mut hdr = String::new();
    let mut d = 0usize;
    while d < days {
        let day = first + d as i64;
        let (_, m, dd) = civil_from_days(day);
        if weekday(day) == 1 || d == 0 {
            let lab = format!("|{m:02}/{dd:02}");
            hdr.push_str(&lab);
            d += lab.len();
        } else {
            hdr.push(' ');
            d += 1;
        }
    }
    hdr.truncate(days);
    let _ = writeln!(o, "{BLD}{:>4} {} {DIM}{hdr}{RST}", "", pad(&p.name, w));
    for (i, t) in p.tasks.iter().enumerate() {
        let sc = s.tasks[i];
        let (a, b) = (sc.es.div_euclid(DAY) - first, finish_day(&sc) - first);
        let col = if sc.summary { BLD } else if sc.crit { RED } else { GRN };
        let mut bar = String::new();
        let task_days = (a..=b).filter(|k| cal.is_working_day(first + k)).count() as f64;
        let done_days = (task_days * sc.pct / 100.0).round() as usize;
        let mut wd_idx = 0usize;
        for k in 0..days as i64 {
            let day = first + k;
            let c = if k < a || k > b {
                if !cal.is_working_day(day) {
                    format!("{DIM}·{RST}")
                } else {
                    " ".into()
                }
            } else if t.dur == 0 && !sc.summary {
                "◆".into()
            } else if sc.summary {
                "▀".into()
            } else if !cal.is_working_day(day) {
                format!("{DIM}░{RST}{col}")
            } else {
                wd_idx += 1;
                if wd_idx <= done_days { "█".into() } else { "▒".into() }
            };
            bar.push_str(&c);
        }
        let _ = writeln!(o, "{:>4} {} {col}{}{RST}", t.id, pad(&format!("{}{}", "  ".repeat(t.level), t.name), w), bar.trim_end());
    }
    let _ = writeln!(o, "\n{RED}█ critical{RST}  {GRN}█ has slack{RST}  ▒ remaining  ▀ summary  ◆ milestone  {DIM}· day off{RST}");
    let _ = writeln!(o, "{}", summary_line(p, &s));
    Ok(o)
}

pub fn resources(p: &Project) -> Result<String, String> {
    let s = schedule(p)?;
    let mut o = String::new();
    let ls = loads(p, &s);
    if ls.is_empty() {
        return Ok("No resources assigned yet.\n".into());
    }
    let mut over = 0;
    for l in &ls {
        let _ = writeln!(
            o,
            "{BLD}{}{RST}  {} of work · {} task(s) · capacity {}% · {}",
            l.name,
            days_str(l.work, p.day_minutes),
            l.tasks,
            l.capacity,
            money(l.cost, &p.currency)
        );
        let bad: Vec<(&i64, &(u32, i64, Vec<u32>))> = l.days.iter().filter(|(d, v)| v.0 > l.cap_on(**d)).collect();
        if let (Some(f), Some(e)) = (bad.first(), bad.last()) {
            over += 1;
            let mut ids: Vec<u32> = bad.iter().flat_map(|(_, v)| v.2.iter().copied()).collect();
            ids.sort();
            ids.dedup();
            let _ = writeln!(o, "  {RED}⚠ over-allocated on {} day(s), {} → {}, tasks {ids:?}{RST}", bad.len(), fmt_date(*f.0), fmt_date(*e.0));
        }
    }
    if over == 0 {
        let _ = writeln!(o, "{GRN}✓ Nobody is over-allocated.{RST}");
    } else {
        let _ = writeln!(o, "\nTip: `rplan level <file>` delays flexible tasks to fix this.");
    }
    Ok(o)
}

/// The app icon as an inline `data:` URI, so exported pages work offline.
pub fn favicon_data_uri() -> String {
    let svg = String::from_utf8_lossy(crate::server::ICON_SVG);
    let enc = svg.trim().replace('"', "'").replace('%', "%25").replace('#', "%23").replace('<', "%3C").replace('>', "%3E");
    format!("data:image/svg+xml,{enc}")
}

pub fn esc(s: &str) -> String {
    s.replace('&', "&amp;").replace('<', "&lt;").replace('>', "&gt;").replace('"', "&quot;")
}

/// The plan as one web page, to send to somebody (see `page`).
pub fn html(p: &Project) -> Result<String, String> {
    crate::page::html(p, false)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn reports_render() {
        let p = Project::parse(crate::DEMO).unwrap();
        let s = show(&p).unwrap();
        assert!(s.contains("Backend API") && s.contains("Critical path"));
        assert!(gantt(&p).unwrap().contains("◆"));
        assert!(resources(&p).unwrap().contains("over-allocated"));
        let h = html(&p).unwrap();
        assert!(h.starts_with("<!doctype html>") && h.contains("Website Launch"));
        assert_eq!(money(1234567.4, "$"), "$1,234,567");
        assert_eq!(money(-50.0, "€"), "-€50");
    }
}
