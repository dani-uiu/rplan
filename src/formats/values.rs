//! What people type into cells: dates, durations, numbers and links, in English and Spanish.

use crate::calendar::*;
use crate::model::Link;

/// Lower case, without accents, and single spaces between words; `%` and `#` are kept.
pub fn norm(s: &str) -> String {
    let mut out = String::with_capacity(s.len());
    for c in s.chars().flat_map(char::to_lowercase) {
        let c = match c {
            'á' | 'à' | 'ã' | 'â' | 'ä' => 'a',
            'é' | 'è' | 'ê' | 'ë' => 'e',
            'í' | 'ì' | 'î' | 'ï' => 'i',
            'ó' | 'ò' | 'õ' | 'ô' | 'ö' => 'o',
            'ú' | 'ù' | 'û' | 'ü' => 'u',
            'ñ' => 'n',
            'ç' => 'c',
            c if ('\u{300}'..='\u{36F}').contains(&c) => continue,
            c => c,
        };
        if c.is_alphanumeric() || c == '%' || c == '#' {
            out.push(c);
        } else if !out.ends_with(' ') && !out.is_empty() {
            out.push(' ');
        }
    }
    out.truncate(out.trim_end().len());
    out
}

/// `1,234.50`, `1.234,50`, `$ 1 200`, `(35)`, `€99`. Letters other than a currency code are refused.
pub fn number(s: &str) -> Option<f64> {
    let s = s.trim();
    let mut t = String::new();
    let mut letters = 0;
    for c in s.chars() {
        match c {
            '0'..='9' | '.' | ',' | '-' => t.push(c),
            '−' => t.push('-'),
            c if c.is_alphabetic() => letters += 1,
            _ => {}
        }
    }
    if letters > 3 || !t.contains(|c: char| c.is_ascii_digit()) || t.rfind('-').is_some_and(|i| i > 0) {
        return None;
    }
    let (dots, commas) = (t.matches('.').count(), t.matches(',').count());
    let decimal = match (dots, commas) {
        (0, 0) => None,
        (0, 1) => {
            // "1,234" is a thousand; "1,5" and "0,125" are decimals.
            let (a, b) = t.split_once(',').unwrap();
            (b.len() != 3 || a.trim_start_matches('-') == "0").then_some(',')
        }
        (1, 0) => Some('.'),
        (_, 0) | (0, _) => None,
        _ => Some(if t.rfind('.') > t.rfind(',') { '.' } else { ',' }),
    };
    let clean: String = t.chars().filter(|c| c.is_ascii_digit() || *c == '-' || Some(*c) == decimal).map(|c| if c == ',' { '.' } else { c }).collect();
    let v: f64 = clean.parse().ok()?;
    let v = if s.starts_with('(') && s.ends_with(')') { -v } else { v };
    v.is_finite().then_some(v)
}

pub fn yes(s: &str) -> Option<bool> {
    match norm(s).as_str() {
        "yes" | "y" | "true" | "si" | "verdadero" | "x" | "1" | "✓" | "checked" => Some(true),
        "no" | "n" | "false" | "falso" | "0" | "unchecked" => Some(false),
        _ if matches!(s.trim(), "✓" | "✔" | "☑" | "✅") => Some(true),
        _ => None,
    }
}

/// `3 days`, `1w 2d`, `4 hrs`, `1,5 días`, `2 edays`, `3 días?`, or a bare number in
/// `unit` minutes. Gives minutes, and whether they are calendar time.
pub fn duration(s: &str, day: i64, unit: f64) -> Option<(i64, bool)> {
    let s = s.trim().trim_end_matches('?').trim();
    let mut total = 0.0;
    let mut elapsed = false;
    let mut found = false;
    let mut rest = s;
    while !rest.is_empty() {
        let n = rest.find(|c: char| !(c.is_ascii_digit() || c == '.' || c == ',')).unwrap_or(rest.len());
        if n == 0 {
            return None;
        }
        let v: f64 = rest[..n].replace(',', ".").parse().ok()?;
        rest = rest[n..].trim_start();
        let k = rest.find(|c: char| c.is_ascii_digit()).unwrap_or(rest.len());
        let words = norm(&rest[..k]);
        rest = &rest[k..];
        let mut words = words.split(' ');
        let u = words.next().unwrap_or("");
        let (d, e) = (day as f64, 1440.0);
        let per = match u {
            "" if !found && rest.is_empty() => unit,
            "m" | "min" | "mins" | "minute" | "minutes" | "minuto" | "minutos" => 1.0,
            "h" | "hr" | "hrs" | "hour" | "hours" | "hora" | "horas" => 60.0,
            "d" | "dy" | "day" | "days" | "dia" | "dias" => d,
            "w" | "wk" | "wks" | "week" | "weeks" | "s" | "sem" | "sems" | "semana" | "semanas" => d * 5.0,
            "mo" | "mon" | "mons" | "month" | "months" | "mes" | "meses" => d * 20.0,
            "y" | "yr" | "yrs" | "year" | "years" | "ano" | "anos" => d * 260.0,
            "em" | "emin" | "emins" => 1.0,
            "eh" | "ehr" | "ehrs" | "ehour" | "ehours" => 60.0,
            "ed" | "eday" | "edays" => e,
            "ew" | "ewk" | "ewks" | "eweek" | "eweeks" => e * 7.0,
            "emo" | "emon" | "emons" | "emonth" | "emonths" => e * 30.0,
            _ => return None,
        };
        let mut per = per;
        elapsed |= u.starts_with('e');
        for w in words {
            match w {
                "transcurrido" | "transcurridos" | "transcurrida" | "transcurridas" | "elapsed" | "calendar" | "naturales" | "calendario" => {
                    elapsed = true;
                    per = if per == d { e } else if per == d * 5.0 { e * 7.0 } else if per == d * 20.0 { e * 30.0 } else { per };
                }
                "working" | "business" | "habiles" | "laborables" | "and" | "y" | "de" | "trabajo" => {}
                _ => return None,
            }
        }
        total += v * per;
        found = true;
    }
    let t = total.round();
    (found && t.is_finite() && t <= (1440 * 365 * 50) as f64).then_some((t as i64, elapsed))
}

// ---------- dates ----------

/// A date as written: maybe two readings (3/4 is 3 April or 4 March).
#[derive(Clone, Copy, Debug, PartialEq)]
pub struct RawDate {
    /// Day number, if day is first and if month is first; both the same when it's clear.
    pub dmy: Option<i64>,
    pub mdy: Option<i64>,
    /// Minutes after midnight.
    pub time: Option<i64>,
    pub weekday: Option<usize>,
    pub ampm: bool,
}

impl RawDate {
    pub fn day(&self, day_first: bool) -> Option<i64> {
        if day_first { self.dmy.or(self.mdy) } else { self.mdy.or(self.dmy) }
    }
    pub fn unclear(&self) -> bool {
        matches!((self.dmy, self.mdy), (Some(a), Some(b)) if a != b)
    }
}

const MONTH_NAMES: [[&str; 2]; 12] = [
    ["january", "enero"],
    ["february", "febrero"],
    ["march", "marzo"],
    ["april", "abril"],
    ["may", "mayo"],
    ["june", "junio"],
    ["july", "julio"],
    ["august", "agosto"],
    ["september", "septiembre"],
    ["october", "octubre"],
    ["november", "noviembre"],
    ["december", "diciembre"],
];
const DAY_NAMES: [[&str; 2]; 7] =
    [["sunday", "domingo"], ["monday", "lunes"], ["tuesday", "martes"], ["wednesday", "miercoles"], ["thursday", "jueves"], ["friday", "viernes"], ["saturday", "sabado"]];

fn named(w: &str, list: &[[&str; 2]]) -> Option<usize> {
    if w == "sept" || w == "set" {
        return (list.len() == 12).then_some(8);
    }
    (w.len() >= 3).then(|| list.iter().position(|n| n.iter().any(|x| x.starts_with(w)))).flatten()
}

fn civil(y: i64, m: i64, d: i64) -> Option<i64> {
    let y = if (0..70).contains(&y) { y + 2000 } else if (70..100).contains(&y) { y + 1900 } else { y };
    if !(1950..=2200).contains(&y) || !(1..=12).contains(&m) || !(1..=31).contains(&d) {
        return None;
    }
    let z = days_from_civil(y, m, d);
    (civil_from_days(z) == (y, m, d)).then_some(z)
}

pub fn date(s: &str) -> Option<RawDate> {
    let s = s.trim();
    if s.is_empty() || s.len() > 60 || !s.contains(|c: char| c.is_ascii_digit()) {
        return None;
    }
    let mut low: String = s.to_lowercase().replace('á', "a").replace('é', "e").replace([',', '\u{a0}', '\u{202f}'], " ");
    // 2026-11-09T08:00:00Z
    if low.as_bytes().get(10) == Some(&b't') && low.as_bytes()[4] == b'-' {
        low.replace_range(10..11, " ");
    }
    let mut r = RawDate { dmy: None, mdy: None, time: None, weekday: None, ampm: false };
    let mut nums: Vec<i64> = vec![];
    let mut month: Option<i64> = None;
    let whole = std::cell::Cell::new(false);
    let set = |r: &mut RawDate, a: Option<i64>, b: Option<i64>| {
        (r.dmy, r.mdy) = (a, b);
        !whole.replace(true) && (a.is_some() || b.is_some())
    };
    for tok in low.split_whitespace() {
        if tok.contains(':') {
            let (digits, half) = match tok.find(['a', 'p']) {
                Some(i) => (&tok[..i], &tok[i..]),
                None => (tok, ""),
            };
            let mut it = digits.trim_end_matches('z').split(['+', '-']).next()?.split(':');
            let h: i64 = it.next()?.parse().ok()?;
            let m: i64 = it.next()?.parse().ok()?;
            if h > 24 || m > 59 || r.time.is_some() {
                return None;
            }
            r.time = Some((h * 60 + m).min(1440));
            if !half.is_empty() {
                r.ampm = true;
                r.time = Some(h % 12 * 60 + m + if half.starts_with('p') { 720 } else { 0 });
            }
            continue;
        }
        if let (Some(t), true) = (r.time, matches!(tok, "am" | "pm" | "a.m." | "p.m." | "a." | "p." | "a" | "p" | "m.")) {
            if tok != "m." && !r.ampm {
                r.ampm = true;
                r.time = Some(t % 720 + if tok.starts_with('p') { 720 } else { 0 });
            }
            continue;
        }
        let tok = tok.trim_end_matches('.');
        let parts: Vec<&str> = tok.split(['/', '-', '.']).collect();
        if parts.len() == 3 {
            let n = |i: usize| parts[i].parse::<i64>().ok().filter(|v| *v >= 0);
            let (a, y) = (n(0)?, n(2)?);
            let ok = match n(1) {
                Some(b) if parts[0].len() == 4 => {
                    let d = civil(a, b, y);
                    set(&mut r, d, d)
                }
                Some(b) => set(&mut r, civil(y, b, a), civil(y, a, b)),
                None => {
                    let d = civil(y, named(parts[1], &MONTH_NAMES)? as i64 + 1, a);
                    set(&mut r, d, d)
                }
            };
            if !ok {
                return None;
            }
            continue;
        }
        if tok.contains(|c: char| c.is_ascii_digit()) {
            let t = ["st", "nd", "rd", "th", "º", "°"].iter().find_map(|x| tok.strip_suffix(x)).unwrap_or(tok);
            nums.push(t.parse().ok().filter(|v| *v >= 0)?);
            continue;
        }
        if matches!(tok, "de" | "del" | "of" | "the" | "el" | "at" | "utc" | "gmt" | "z") {
            continue;
        }
        // "mar" is March or martes: a weekday only next to a date in figures.
        match (named(tok, &MONTH_NAMES), named(tok, &DAY_NAMES)) {
            (Some(m), None) if month.is_none() => month = Some(m as i64 + 1),
            (Some(m), Some(d)) => {
                if low.contains(['/', '-']) || month.is_some() {
                    r.weekday = Some(d);
                } else {
                    month = Some(m as i64 + 1);
                }
            }
            (None, Some(d)) => r.weekday = Some(d),
            _ => return None,
        }
    }
    if let Some(m) = month {
        let (y, d) = match nums[..] {
            [a, b] if a > 31 => (a, b),
            [a, b] => (b, a),
            _ => return None,
        };
        let z = civil(y, m, d);
        if !set(&mut r, z, z) {
            return None;
        }
    } else if !whole.get() {
        // 20261109
        let [n] = nums[..] else { return None };
        if !(19_500_101..=22_001_231).contains(&n) {
            return None;
        }
        let z = civil(n / 10000, n / 100 % 100, n % 100);
        if !set(&mut r, z, z) {
            return None;
        }
    } else if !nums.is_empty() {
        return None;
    }
    Some(r)
}

/// Which way round these dates are written. The second value says if the file proves it.
pub fn day_first(dates: &[RawDate], pairs: &[(RawDate, RawDate)], spanish: bool) -> (bool, bool) {
    let (mut dmy, mut mdy) = (0usize, 0usize);
    for d in dates {
        match (d.dmy, d.mdy) {
            (Some(_), None) => dmy += 3,
            (None, Some(_)) => mdy += 3,
            (Some(a), Some(b)) if a != b => {
                if let Some(w) = d.weekday {
                    dmy += 3 * (weekday(a) == w) as usize;
                    mdy += 3 * (weekday(b) == w) as usize;
                }
            }
            _ => {}
        }
    }
    if dmy != mdy {
        return (dmy > mdy, true);
    }
    // No date settles it alone: a plan where finishes come before starts was read the wrong way.
    let wrong = |first: bool| pairs.iter().filter(|(a, b)| matches!((a.day(first), b.day(first)), (Some(a), Some(b)) if b < a)).count();
    let (wd, wm) = (wrong(true), wrong(false));
    if wd != wm {
        return (wd < wm, true);
    }
    // The right reading usually gives tasks of days, not of months.
    let len = |first: bool| pairs.iter().filter_map(|(a, b)| Some((b.day(first)? - a.day(first)?).abs())).sum::<i64>();
    let (ld, lm) = (len(true), len(false));
    if ld * 3 < lm || lm * 3 < ld {
        return (ld < lm, true);
    }
    (spanish || !dates.iter().any(|d| d.ampm) && dates.iter().any(|d| d.time.is_some()), !dates.iter().any(RawDate::unclear))
}

// ---------- links ----------

#[derive(Clone, Debug, PartialEq)]
pub struct RawLink {
    pub target: String,
    pub kind: Link,
    pub lag: i64,
    pub elapsed: bool,
    pub pct: Option<i32>,
}

fn link_kind(s: &str) -> Option<Link> {
    // Spanish: FC (fin-comienzo), CC, FF, CF.
    Some(match s.to_ascii_uppercase().as_str() {
        "FS" | "FC" => Link::FS,
        "SS" | "CC" => Link::SS,
        "FF" => Link::FF,
        "SF" | "CF" => Link::SF,
        _ => return None,
    })
}

/// One predecessor, read in every way that makes sense, the most literal first: a task may be
/// called "Phase 1-2d". The caller takes the first one whose target exists.
fn readings(s: &str, day: i64) -> Vec<RawLink> {
    let plain = |t: &str| RawLink { target: t.trim().trim_start_matches('#').to_string(), kind: Link::FS, lag: 0, elapsed: false, pct: None };
    let typed = |t: &str| -> Option<RawLink> {
        let t = t.trim_end();
        let i = t.len().checked_sub(2).filter(|i| t.is_char_boundary(*i))?;
        let kind = link_kind(&t[i..])?;
        Some(RawLink { kind, ..plain(t[..i].trim_end_matches([' ', ':', '('])) })
    };
    let mut out = vec![plain(s)];
    out.extend(typed(s));
    for (i, c) in s.char_indices().filter(|(i, c)| (*c == '+' || *c == '-') && *i > 0) {
        let tail = s[i + 1..].trim().trim_end_matches(')');
        let sign = if c == '-' { -1 } else { 1 };
        let (lag, elapsed, pct) = if let Some(p) = tail.strip_suffix('%').and_then(|p| p.trim().parse::<i32>().ok()).filter(|p| p.abs() <= 10000) {
            (0, false, Some(p * sign as i32))
        } else if let Some((m, e)) = duration(tail, day, day as f64) {
            (m * sign, e, None)
        } else {
            continue;
        };
        for l in typed(&s[..i]).into_iter().chain([plain(&s[..i])]) {
            out.push(RawLink { lag, elapsed, pct, ..l });
        }
    }
    out.retain(|l| !l.target.is_empty());
    out
}

/// The predecessors in a cell, each as its possible readings.
pub fn links(s: &str, day: i64) -> Vec<Vec<RawLink>> {
    let sep: &[char] = if s.contains([';', '\n']) { &[';', '\n'] } else { &[','] };
    let mut parts: Vec<String> = vec![];
    for p in s.split(sep).map(str::trim).filter(|p| !p.is_empty()) {
        // "3FC+1,5 días": the comma is part of the lag.
        match parts.last_mut() {
            Some(q) if q.contains(['+', '-']) && q.ends_with(|c: char| c.is_ascii_digit()) && p.starts_with(|c: char| c.is_ascii_digit()) && duration(p, day, 0.0).is_some_and(|d| d.0 > 0) => {
                q.push(',');
                q.push_str(p);
            }
            _ => parts.push(p.to_string()),
        }
    }
    parts.iter().map(|p| readings(p, day)).filter(|r| !r.is_empty()).collect()
}

#[cfg(test)]
mod tests {
    use super::*;

    fn d(s: &str) -> i64 {
        parse_date(s).unwrap()
    }

    #[test]
    fn numbers_and_durations() {
        for (s, v) in [("1,234.50", 1234.5), ("1.234,50", 1234.5), ("$ 1 200", 1200.0), ("(35)", -35.0), ("€99", 99.0), ("1,5", 1.5), ("1,234", 1234.0), ("0,125", 0.125), ("1.234.567", 1234567.0), ("COP 5", 5.0), ("-3", -3.0)] {
            assert_eq!(number(s), Some(v), "{s}");
        }
        for s in ["", "abc", "2026-11-09", "Task 4", "-", "nan", "inf"] {
            assert_eq!(number(s), None, "{s}");
        }
        for (s, v) in [("3 days", 1440), ("3", 1440), ("1,5 días", 720), ("4 hrs", 240), ("1w 2d", 3360), ("2 sem.", 4800), ("3 days?", 1440), ("0 days", 0), ("1 mes", 9600), ("30 mins", 30), ("5 días hábiles", 2400)] {
            assert_eq!(duration(s, 480, 480.0), Some((v, false)), "{s}");
        }
        assert_eq!(duration("2 edays", 480, 480.0), Some((2880, true)));
        assert_eq!(duration("2 días transcurridos", 480, 480.0), Some((2880, true)));
        for s in ["", "soon", "3 bananas", "9999999999999 days", "-1d"] {
            assert_eq!(duration(s, 480, 480.0), None, "{s}");
        }
    }

    #[test]
    fn dates() {
        let n = d("2026-11-09");
        for s in ["2026-11-09", "2026/11/9", "9 Nov 2026", "Nov 9, 2026", "09-Nov-26", "9 de noviembre de 2026", "Monday, November 9th 2026", "20261109", "lun 9 nov 2026", "2026-11-09T08:00:00.000Z"] {
            let r = date(s).unwrap_or_else(|| panic!("{s}"));
            assert_eq!((r.dmy, r.mdy), (Some(n), Some(n)), "{s}");
        }
        let r = date("Mon 11/9/26").unwrap();
        assert_eq!((r.mdy, r.weekday), (Some(n), Some(1)));
        assert_eq!(date("mar 10/11/26").unwrap().weekday, Some(2), "martes");
        assert_eq!(date("10 mar 2026").unwrap().dmy, Some(d("2026-03-10")));
        assert_eq!(date("9/11/2026 5:30 p. m.").unwrap().time, Some(1050));
        assert_eq!(date("November 9, 2026 12:00 AM").unwrap().time, Some(0));
        assert_eq!(date("11/9/26 8:00 AM").unwrap().time, Some(480));
        assert_eq!(date("25.12.2026").unwrap().mdy, None);
        for s in ["", "soon", "3", "31/02/2026", "13/13/2026", "9 Nov", "Task 9 Nov 2026", "8:00", "2026-11-09-3", "1/2/2026 3/4/2026", "é9/1/2026"] {
            assert_eq!(date(s), None, "{s}");
        }
    }

    #[test]
    fn day_or_month_first() {
        let v = |l: &[&str]| l.iter().map(|s| date(s).unwrap()).collect::<Vec<_>>();
        assert_eq!(day_first(&v(&["3/4/2026", "25/4/2026"]), &[], false), (true, true));
        assert_eq!(day_first(&v(&["3/4/2026", "4/25/2026"]), &[], true), (false, true));
        assert_eq!(day_first(&v(&["Mon 11/9/26"]), &[], true), (false, true), "9 Nov 2026 is a Monday");
        let p = v(&["2/11/2026", "5/11/2026"]);
        assert_eq!(day_first(&p, &[(p[0], p[1])], false), (true, true), "three days, not three months");
        assert_eq!(day_first(&v(&["3/4/2026"]), &[], false), (false, false));
        assert_eq!(day_first(&v(&["3/4/2026"]), &[], true), (true, false));
    }

    #[test]
    fn predecessors() {
        let l = |s: &str| links(s, 480).into_iter().map(|r| r.last().unwrap().clone()).map(|l| format!("{} {} {}{}{}", l.target, l.kind.as_str(), l.lag, if l.elapsed { "e" } else { "" }, l.pct.map_or(String::new(), |p| format!(" {p}%")))).collect::<Vec<_>>();
        assert_eq!(l("2,3SS"), ["2 FS 0", "3 SS 0"]);
        assert_eq!(links("2FC+3 días;4CC-1 sem.", 480).iter().map(|r| r.iter().find(|x| x.target.len() == 1).unwrap().lag).collect::<Vec<_>>(), [1440, -2400]);
        assert_eq!(links("3FC+1,5 días", 480).len(), 1);
        assert_eq!(links("3FC+1,5", 480).len(), 2, "without a unit it's a list");
        assert!(links("3FS+50%", 480)[0].iter().any(|x| x.target == "3" && x.pct == Some(50)));
        assert!(links("A-100FS + 2 edays", 480)[0].iter().any(|x| x.target == "A-100" && x.lag == 2880 && x.elapsed));
        assert_eq!(links("Phase 1-2d", 480)[0][0].target, "Phase 1-2d");
    }
}
