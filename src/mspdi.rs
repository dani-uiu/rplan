//! Microsoft Project XML (MSPDI) import and export.
//! ProjectLibre, MS Project, GanttProject and others read and write this format.
//!
//! Everything the format can express is written the way MS Project writes it (element order,
//! units and enumerations follow the published schema, "Project XML Data Interchange Schema").
//! What it can't express (a holiday two days before Easter, leveling options, the exact text of
//! a line) travels in a *carried copy*: see "the carried copy" below.
//!
//! Units that are easy to get wrong: money is in hundredths (`Cost`, `FixedCost`, `CostPerUse`)
//! but rates are plain amounts per hour; lags and delays are tenths of a minute, except percent
//! lags, which are the plain percentage.

use crate::calendar::*;
use crate::formats::notes::{names, Arg, Note};
use crate::model::*;
use crate::schedule::*;
use std::borrow::Cow;
use std::collections::{HashMap, HashSet};
use std::fmt::Write;

// ---------- a tiny XML reader (elements + text; attributes ignored) ----------

/// Borrows from the source: a big project has hundreds of thousands of these.
#[derive(Debug, Default, Clone)]
pub struct El<'s> {
    pub name: &'s str,
    pub text: Cow<'s, str>,
    pub children: Vec<El<'s>>,
}

impl<'s> El<'s> {
    fn add_text(&mut self, t: Cow<'s, str>) {
        if self.text.is_empty() {
            self.text = t;
        } else {
            self.text.to_mut().push_str(&t);
        }
    }
    pub fn child(&self, n: &str) -> Option<&El<'s>> {
        self.children.iter().find(|c| c.name == n)
    }
    pub fn all<'a>(&'a self, n: &'a str) -> impl Iterator<Item = &'a El<'s>> + 'a {
        self.children.iter().filter(move |c| c.name == n)
    }
    pub fn get(&self, n: &str) -> Option<&str> {
        self.child(n).map(|c| c.text.trim()).filter(|t| !t.is_empty())
    }
}

fn unescape(s: &str) -> Cow<'_, str> {
    if !s.contains('&') {
        return Cow::Borrowed(s);
    }
    let mut out = String::with_capacity(s.len());
    let mut rest = s;
    while let Some(i) = rest.find('&') {
        out.push_str(&rest[..i]);
        rest = &rest[i..];
        // The longest entity is `&#x10FFFF;`: looking further would make long texts slow.
        let Some(j) = rest.bytes().take(12).position(|b| b == b';') else {
            out.push('&');
            rest = &rest[1..];
            continue;
        };
        let ent = &rest[1..j];
        let c = match ent {
            "lt" => Some('<'),
            "gt" => Some('>'),
            "amp" => Some('&'),
            "quot" => Some('"'),
            "apos" => Some('\''),
            _ if ent.starts_with("#x") => u32::from_str_radix(&ent[2..], 16).ok().and_then(char::from_u32),
            _ if ent.starts_with('#') => ent[1..].parse().ok().and_then(char::from_u32),
            _ => None,
        };
        match c {
            Some(c) => {
                out.push(c);
                rest = &rest[j + 1..];
            }
            None => {
                out.push('&');
                rest = &rest[1..];
            }
        }
    }
    out.push_str(rest);
    Cow::Owned(out)
}

/// Deeper than any real file; dropping a deeper tree could overflow the stack.
const MAX_DEPTH: usize = 200;

pub fn parse_xml(src: &str) -> Result<El<'_>, String> {
    let src = src.trim_start_matches('\u{feff}');
    let mut stack = vec![El { name: "#doc", ..Default::default() }];
    let mut i = 0;
    let b = src.as_bytes();
    while i < b.len() {
        if b[i] != b'<' {
            let end = src[i..].find('<').map_or(src.len(), |k| i + k);
            stack.last_mut().unwrap().add_text(unescape(&src[i..end]));
            i = end;
            continue;
        }
        let rest = &src[i..];
        if rest.starts_with("<?") {
            let k = rest.find("?>").ok_or("unterminated <?")?;
            if let Some(body) = rest[..k].strip_prefix("<?rplan ") {
                stack.last_mut().unwrap().children.push(El { name: "?rplan", text: body.into(), ..Default::default() });
            }
            i += k + 2;
        } else if rest.starts_with("<!--") {
            i += rest.find("-->").ok_or("unterminated comment")? + 3;
        } else if rest.starts_with("<![CDATA[") {
            let k = rest.find("]]>").ok_or("unterminated CDATA")?;
            stack.last_mut().unwrap().add_text(rest[9..k].into());
            i += k + 3;
        } else if rest.starts_with("<!") {
            // A DOCTYPE may hold its own declarations in brackets.
            let gt = rest.find('>').ok_or("unterminated <!")?;
            i += match rest.find('[') {
                Some(b) if b < gt => rest.find("]>").ok_or("unterminated <!")? + 2,
                _ => gt + 1,
            };
        } else if rest.starts_with("</") {
            let k = rest.find('>').ok_or("unterminated closing tag")?;
            let name = local(rest[2..k].trim());
            let mut el = stack.pop().ok_or("unbalanced XML")?;
            // MS Project 2007 forgets to close <WeekDay> inside <WorkWeek> (documented in its schema).
            while el.name == "WeekDay" && name != "WeekDay" && stack.len() > 1 {
                stack.last_mut().unwrap().children.push(el);
                el = stack.pop().unwrap();
            }
            if el.name != name || stack.is_empty() {
                return Err(format!("XML: expected </{}> but found </{}>", el.name, name));
            }
            stack.last_mut().unwrap().children.push(el);
            i += k + 1;
        } else {
            let k = find_tag_end(rest).ok_or("unterminated tag")?;
            let inner = &rest[1..k];
            let self_closing = inner.ends_with('/');
            let inner = inner.trim_end_matches('/');
            let name = local(inner.split(|c: char| c.is_whitespace()).next().unwrap_or(""));
            let el = El { name, ..Default::default() };
            if self_closing {
                stack.last_mut().unwrap().children.push(el);
            } else {
                if stack.len() > MAX_DEPTH {
                    return Err("XML: elements are nested too deeply".into());
                }
                stack.push(el);
            }
            i += k + 1;
        }
    }
    if stack.len() != 1 {
        return Err(format!("XML ended inside <{}>", stack.last().unwrap().name));
    }
    let doc = stack.pop().unwrap();
    doc.children.into_iter().find(|c| c.name != "?rplan").ok_or_else(|| "empty XML document".into())
}

fn find_tag_end(s: &str) -> Option<usize> {
    let mut quote: Option<char> = None;
    for (i, c) in s.char_indices() {
        match (quote, c) {
            (Some(q), c) if c == q => quote = None,
            (None, '"' | '\'') => quote = Some(c),
            (None, '>') => return Some(i),
            _ => {}
        }
    }
    None
}

fn local(n: &str) -> &str {
    n.rsplit(':').next().unwrap_or(n)
}

fn xml_esc(s: &str) -> String {
    let mut out = String::with_capacity(s.len());
    for c in s.chars() {
        match c {
            '&' => out.push_str("&amp;"),
            '<' => out.push_str("&lt;"),
            '>' => out.push_str("&gt;"),
            '"' => out.push_str("&quot;"),
            // XML 1.0 has no way to write these.
            '\u{0}'..='\u{8}' | '\u{b}' | '\u{c}' | '\u{e}'..='\u{1f}' | '\u{fffe}' | '\u{ffff}' => out.push(' '),
            c => out.push(c),
        }
    }
    out
}

/// The text of an XML file, whatever its encoding: UTF-8, UTF-16 (with or without a mark) or
/// the old Windows/Latin ones.
pub fn decode(b: &[u8]) -> Result<String, String> {
    let utf16 = |b: &[u8], big: bool| -> String {
        let units = b.chunks_exact(2).map(|c| if big { u16::from_be_bytes([c[0], c[1]]) } else { u16::from_le_bytes([c[0], c[1]]) });
        char::decode_utf16(units).map(|c| c.unwrap_or('\u{fffd}')).collect()
    };
    match b {
        [] => return Err("the file is empty".into()),
        [0xff, 0xfe, rest @ ..] => return Ok(utf16(rest, false)),
        [0xfe, 0xff, rest @ ..] => return Ok(utf16(rest, true)),
        [b'<', 0, ..] => return Ok(utf16(b, false)),
        [0, b'<', ..] => return Ok(utf16(b, true)),
        _ => {}
    }
    let head = String::from_utf8_lossy(&b[..b.len().min(200)]).to_ascii_lowercase();
    let latin = head.split("?>").next().is_some_and(|h| h.contains("encoding") && (h.contains("8859-1") || h.contains("windows-125") || h.contains("latin")));
    if !latin {
        if let Ok(s) = std::str::from_utf8(b) {
            return Ok(s.trim_start_matches('\u{feff}').to_string());
        }
    }
    // Windows-1252: like Latin-1, with signs such as € and curly quotes in 0x80–0x9F.
    const HIGH: [char; 32] = [
        '€', '\u{81}', '‚', 'ƒ', '„', '…', '†', '‡', 'ˆ', '‰', 'Š', '‹', 'Œ', '\u{8d}', 'Ž', '\u{8f}', '\u{90}', '‘', '’', '“', '”', '•', '–', '—', '˜', '™', 'š', '›', 'œ', '\u{9d}', 'ž', 'Ÿ',
    ];
    Ok(b.iter().map(|&c| if (0x80..0xa0).contains(&c) { HIGH[c as usize - 0x80] } else { c as char }).collect())
}

// ---------- MSPDI values ----------

/// The longest duration the `.plan` format accepts.
const MAX_MINS: i64 = 1440 * 365 * 50;

/// `PT8H30M0S`, `P1DT2H`, `PT1.5H`, `-PT4H` → minutes.
fn parse_iso_dur(s: &str, day_minutes: i64) -> i64 {
    let s = s.trim();
    let (sign, body) = s.strip_prefix('-').map_or((1.0, s), |r| (-1.0, r));
    let mut total = 0f64;
    let mut num = String::new();
    let mut in_time = false;
    for c in body.chars() {
        match c {
            'P' => {}
            'T' => in_time = true,
            '0'..='9' | '.' | '-' => num.push(c),
            u => {
                let n: f64 = num.parse().unwrap_or(0.0);
                num.clear();
                total += n * match (u, in_time) {
                    ('W', false) => day_minutes as f64 * 5.0,
                    ('D', false) => day_minutes as f64,
                    ('M', false) => day_minutes as f64 * 20.0,
                    ('Y', false) => day_minutes as f64 * 260.0,
                    ('H', true) => 60.0,
                    ('M', true) => 1.0,
                    ('S', true) => 1.0 / 60.0,
                    _ => 0.0,
                };
            }
        }
    }
    ((sign * total).round() as i64).clamp(-MAX_MINS, MAX_MINS)
}

fn iso_dur(mins: i64) -> String {
    let (sign, m) = (if mins < 0 { "-" } else { "" }, mins.unsigned_abs());
    format!("{sign}PT{}H{}M0S", m / 60, m % 60)
}

fn iso_dt(t: i64) -> String {
    format!("{}:00", fmt_datetime(t))
}

/// Dates as other programs write them: seconds, fractions and time zones are ignored, and
/// so are placeholders such as `NA` or years no plan can mean.
fn when(s: &str) -> Option<i64> {
    let s = s.trim();
    let year: i64 = s.get(..4)?.parse().ok()?;
    if !(1900..=2200).contains(&year) {
        return None;
    }
    let (d, t) = s.split_once(['T', ' ']).unwrap_or((s.trim_end_matches('Z'), "00:00"));
    let hm: String = t.chars().take_while(|c| c.is_ascii_digit() || *c == ':').collect();
    Some(parse_date(d).ok()? * DAY + parse_hm(&hm).ok()? as i64)
}

fn day_of(s: &str) -> Option<i64> {
    when(s).map(|t| t.div_euclid(DAY))
}

fn hhmm(m: u16) -> String {
    if m >= 1440 {
        "00:00:00".into()
    } else {
        format!("{}:00", fmt_hm(m))
    }
}

/// Money is written in hundredths.
fn cents(v: f64) -> String {
    fmt_num(v * 100.0)
}

fn num(el: &El, k: &str) -> Option<f64> {
    el.get(k).and_then(parse_num)
}

fn int(el: &El, k: &str) -> Option<i64> {
    el.get(k).and_then(|x| x.parse().ok().or_else(|| parse_num(x).map(|f| f as i64)))
}

/// `xsd:boolean` is 1/0 or true/false.
fn yes(el: &El, k: &str) -> bool {
    matches!(el.get(k), Some("1" | "true" | "True"))
}

fn no(el: &El, k: &str) -> bool {
    matches!(el.get(k), Some("0" | "false" | "False"))
}

/// Tenths of a minute → minutes.
fn tenths(el: &El, k: &str) -> i64 {
    num(el, k).map_or(0, |x| (x / 10.0).round() as i64).clamp(-MAX_MINS, MAX_MINS)
}

/// The unit a duration is shown in: 3=m, 4=em, 5=h, 6=eh, 7=d, 8=ed.
fn dur_format(mins: i64, elapsed: bool, dm: i64) -> u8 {
    match (elapsed, if elapsed { 1440 } else { dm.max(1) }) {
        (true, d) if mins % d == 0 => 8,
        (true, _) if mins % 60 == 0 => 6,
        (true, _) => 4,
        (false, d) if mins % d == 0 => 7,
        (false, _) if mins % 60 == 0 => 5,
        _ => 3,
    }
}

/// Formats 4–12 even are elapsed units; 32 more is the same unit with a "?" (estimated).
fn elapsed_format(f: Option<i64>) -> bool {
    matches!(f, Some(4 | 6 | 8 | 10 | 12 | 36 | 38 | 40 | 42 | 44))
}

fn estimated_format(f: Option<i64>) -> bool {
    matches!(f, Some(35..=44))
}

/// MS Project's contour number and the average of its curve: its units are the peak, while
/// rplan's are the average, so the hours and the length agree in both.
fn contour_code(c: Contour) -> (u8, f64) {
    match c {
        Contour::Flat => (0, 1.0),
        Contour::Back => (1, 0.6),
        Contour::Front => (2, 0.6),
        Contour::Early => (4, 0.5),
        Contour::Late => (5, 0.5),
        Contour::Bell => (6, 0.5),
        Contour::Turtle => (7, 0.7),
    }
}

/// Constraint number and date.
fn constraint_code(c: Constraint) -> (u8, Option<i64>) {
    match c {
        Constraint::Asap => (0, None),
        Constraint::Alap => (1, None),
        Constraint::Mso(d) => (2, Some(d)),
        Constraint::Mfo(d) => (3, Some(d)),
        Constraint::Snet(d) => (4, Some(d)),
        Constraint::Snlt(d) => (5, Some(d)),
        Constraint::Fnet(d) => (6, Some(d)),
        Constraint::Fnlt(d) => (7, Some(d)),
    }
}

/// First and last working minute of a day (or of an ordinary day, if it's a day off).
fn day_edges(cal: &Calendar, day: i64) -> (i64, i64) {
    let h = Some(cal.hours(day)).filter(|h| !h.is_empty()).or_else(|| cal.week.iter().cycle().skip(1).take(7).find(|h| !h.is_empty()));
    h.map_or((480, 1020), |h| (h[0].0 as i64, (h[h.len() - 1].1 as i64).min(1439)))
}

/// rplan keeps "start no earlier than the 10th" as a day; MS Project always has an hour too.
/// Whether the first hour of the day means the same as the day for this task.
fn plain_hours(p: &Project, t: &Task) -> bool {
    !t.elapsed && t.dur > 0 && t.cal.is_none() && t.who.iter().all(|a| p.resource(&a.name).week.is_none())
}

// ---------- custom field numbers ----------

/// MS Project's own columns for custom fields (`PjField` values): kind, value type, numbers.
fn columns(kind: &str) -> Vec<u32> {
    let run = |a: u32, n: u32| a..a + n;
    let every3 = |a: u32| (0..5).map(move |k| a + 3 * k);
    match kind {
        "Text" => every3(188743731).chain(run(188743746, 5)).chain(run(188743997, 20)).collect(),
        "Number" => run(188743767, 5).chain(run(188743982, 15)).collect(),
        "Date" => run(188743945, 10).collect(),
        "Flag" => run(188743752, 10).chain(run(188743972, 10)).collect(),
        "Cost" => run(188743786, 3).chain(run(188743938, 7)).collect(),
        "Duration" => run(188743783, 3).chain(run(188743955, 7)).collect(),
        "Start" => every3(188743732).chain((0..5).map(|k| 188743962 + 2 * k)).collect(),
        "Finish" => every3(188743733).chain((0..5).map(|k| 188743963 + 2 * k)).collect(),
        "Outline Code" => (0..10).map(|k| 188744096 + 2 * k).collect(),
        // Resource columns; only Text21–30 are used, for the carried copy.
        "Resource Text" => run(205520904, 2).chain(run(205520926, 3)).chain(run(205520993, 5)).chain(run(205521121, 20)).collect(),
        _ => vec![],
    }
}

fn column_kind(kind: &str) -> &'static str {
    match kind {
        "number" => "Number",
        "date" => "Date",
        "flag" => "Flag",
        "code" => "Outline Code",
        _ => "Text",
    }
}

/// Text21–Text30 are left for the carried copy.
const OWN_TEXTS: usize = 20;

/// The MS Project column for each of the project's custom fields, while there are any left.
fn assign_columns(p: &Project) -> Vec<Option<(&'static str, usize, u32)>> {
    let mut used: HashMap<&str, usize> = HashMap::new();
    p.fields
        .iter()
        .map(|f| {
            let kind = column_kind(&f.kind);
            let n = used.entry(kind).or_default();
            let id = columns(kind).get(*n).copied().filter(|_| kind != "Text" || *n < OWN_TEXTS)?;
            *n += 1;
            Some((kind, *n, id))
        })
        .collect()
}

/// A field's value as MS Project writes it, if it's a proper value of its type.
fn column_value(kind: &str, v: &str) -> Option<String> {
    match kind {
        "number" => parse_num(v).map(fmt_num),
        "date" => when(v).map(iso_dt),
        "flag" => (v == "yes").then(|| "1".to_string()),
        _ => Some(v.chars().take(255).collect()),
    }
}

// ---------- the carried copy ----------
//
// Some of what a plan says has no place in this format. Those parts, and only those, travel as
// text next to the standard elements, each with a fingerprint of what the standard elements say
// about the same thing. When the file comes back:
//  - the standard part is unchanged: the carried text is used, and nothing was lost;
//  - somebody changed it in MS Project: the fingerprint doesn't match and the standard part wins.
//
// They are stored in custom text columns (Text21–Text30 of the task or resource, and of the
// project summary task for the project itself), because MS Project keeps custom columns when it
// saves a file; elements it doesn't know wouldn't survive that. A column holds 255 characters.
// What doesn't fit goes into `<?rplan …?>` processing instructions: every XML reader must accept
// them, and no schema can object to them.

type Cells = Vec<(String, String)>;

/// A `.plan` text in named pieces, so two texts can be compared piece by piece.
#[derive(Default)]
struct Parts {
    head: Cells,
    res: Vec<Cells>,
    tasks: Vec<(usize, Cells)>,
}

const COLS: [&str; 6] = ["id", "name", "dur", "deps", "who", "pct"];

fn put(cells: &mut Cells, key: &str, text: &str, sep: &str) {
    match cells.iter_mut().find(|(k, _)| k == key) {
        Some((_, v)) => {
            v.push_str(sep);
            v.push_str(text);
        }
        None => cells.push((key.into(), text.into())),
    }
}

impl Parts {
    fn new(text: &str) -> Parts {
        let mut out = Parts::default();
        for line in text.lines().filter(|l| !l.starts_with('#')) {
            let indent = line.len() - line.trim_start().len();
            let (kw, rest) = line.trim().split_once(' ').unwrap_or((line.trim(), ""));
            match kw {
                "task" => {
                    let mut f = rest.split('|').map(str::trim);
                    let mut c: Cells = COLS.iter().map(|k| (k.to_string(), f.next().unwrap_or("").to_string())).collect();
                    for a in f.next().unwrap_or("").split(';').map(str::trim).filter(|a| !a.is_empty()) {
                        let key = match a.split('=').next().unwrap_or("") {
                            "snet" | "snlt" | "fnet" | "fnlt" | "mso" | "mfo" | "alap" => "limit",
                            k if k.starts_with("x:") => "x",
                            k => k,
                        };
                        put(&mut c, key, a, "; ");
                    }
                    out.tasks.push((indent, c));
                }
                "resource" => {
                    let mut f = rest.split('|').map(str::trim);
                    let mut c: Cells = vec![("name".into(), f.next().unwrap_or("").into())];
                    for a in f {
                        put(&mut c, a.split(' ').next().unwrap_or(""), a, " | ");
                    }
                    out.res.push(c);
                }
                "workday" => put(&mut out.head, "holiday", line, "\n"),
                _ => put(&mut out.head, kw, line, "\n"),
            }
        }
        out
    }

    fn text(&self) -> String {
        let mut s = String::new();
        for (_, v) in self.head.iter().filter(|(_, v)| !v.is_empty()) {
            let _ = writeln!(s, "{v}");
        }
        for c in &self.res {
            let _ = writeln!(s, "resource {}", res_text(c));
        }
        for (indent, c) in &self.tasks {
            let cols: Vec<&str> = COLS.iter().map(|k| cell(c, k)).collect();
            let attrs: Vec<&str> = c.iter().filter(|(k, v)| !COLS.contains(&k.as_str()) && !v.is_empty()).map(|(_, v)| v.as_str()).collect();
            let _ = writeln!(s, "{}task {} | {}", " ".repeat(*indent), cols.join(" | "), attrs.join("; "));
        }
        s
    }
}

fn cell<'a>(c: &'a Cells, key: &str) -> &'a str {
    c.iter().find(|(k, _)| k == key).map_or("", |(_, v)| v)
}

fn res_text(c: &Cells) -> String {
    c.iter().filter(|(_, v)| !v.is_empty()).map(|(_, v)| v.as_str()).collect::<Vec<_>>().join(" | ")
}

fn fingerprint(s: &str) -> String {
    format!("{:08x}", s.bytes().fold(0x811c9dc5u32, |h, b| (h ^ b as u32).wrapping_mul(0x01000193)))
}

fn entry(key: &str, plain: &str, exact: &str) -> String {
    let mut out = format!("{key}~{}=", fingerprint(plain));
    for c in exact.chars() {
        if matches!(c, '%' | '^' | '{' | '}' | '?' | '\u{fffe}' | '\u{ffff}') || c.is_control() {
            let mut b = [0; 4];
            for x in c.encode_utf8(&mut b).bytes() {
                let _ = write!(out, "%{x:02x}");
            }
        } else {
            out.push(c);
        }
    }
    out
}

/// The entries that turn `plain` cells into the `exact` ones.
fn entries(exact: &Cells, plain: &Cells) -> String {
    let mut keys: Vec<&str> = exact.iter().map(|c| c.0.as_str()).collect();
    keys.extend(plain.iter().map(|c| c.0.as_str()).filter(|k| !exact.iter().any(|e| e.0 == *k)));
    keys.into_iter().filter(|k| cell(exact, k) != cell(plain, k)).map(|k| entry(k, cell(plain, k), cell(exact, k))).collect::<Vec<_>>().join("^")
}

/// (key, fingerprint, exact text)
fn read_entries(s: &str) -> Vec<(&str, &str, String)> {
    s.split('^')
        .filter_map(|e| {
            let (head, v) = e.split_once('=')?;
            let (key, print) = head.split_once('~')?;
            let mut b: Vec<u8> = Vec::with_capacity(v.len());
            let raw = v.as_bytes();
            let mut i = 0;
            while i < raw.len() {
                match raw.get(i + 1..i + 3).filter(|_| raw[i] == b'%').and_then(|h| std::str::from_utf8(h).ok()).and_then(|h| u8::from_str_radix(h, 16).ok()) {
                    Some(x) => {
                        b.push(x);
                        i += 3;
                    }
                    None => {
                        b.push(raw[i]);
                        i += 1;
                    }
                }
            }
            Some((key, print, String::from_utf8(b).ok()?))
        })
        .collect()
}

/// Uses the carried text where the standard part is what it was. True if all of it was.
fn restore(cells: &mut Cells, carried: &str) -> bool {
    let mut all = true;
    for (key, print, exact) in read_entries(carried) {
        if fingerprint(cell(cells, key)) != print {
            all = false;
            continue;
        }
        match cells.iter_mut().find(|(k, _)| k == key) {
            Some(c) => c.1 = exact,
            None => cells.push((key.to_string(), exact)),
        }
    }
    all
}

#[derive(Default, Clone)]
struct Carry {
    head: String,
    /// By position, as the elements are in the file.
    res: Vec<String>,
    tasks: Vec<String>,
    /// The whole plan, for the day the pieces aren't enough.
    whole: String,
}

impl Carry {
    fn is_empty(&self) -> bool {
        self.head.is_empty() && self.whole.is_empty() && self.res.iter().chain(&self.tasks).all(String::is_empty)
    }

    /// What `plain` (the standard elements read back) is missing to say `exact`.
    fn between(exact: &str, plain: &str, people: &[Resource]) -> Carry {
        let (e, q) = (Parts::new(exact), Parts::new(plain));
        let res = people
            .iter()
            .zip(&q.res)
            .map(|(r, q)| match e.res.iter().find(|c| cell(c, "name") == clean(&r.name)).filter(|_| !r.pooled) {
                Some(c) => entries(c, q),
                // Only used on tasks, or from the shared team file: the plan has no line for them.
                None => entry("-", &res_text(q), ""),
            })
            .collect();
        let carry = Carry { head: entries(&e.head, &q.head), res, tasks: e.tasks.iter().zip(&q.tasks).map(|(a, b)| entries(&a.1, &b.1)).collect(), whole: String::new() };
        match carry.apply(plain) {
            Some((text, true)) if text == exact => carry,
            _ => Carry { whole: entry("*", plain, exact), ..Default::default() },
        }
    }

    /// The plan with the carried text put back, and whether all of it still applied.
    fn apply(&self, plain: &str) -> Option<(String, bool)> {
        if let Some((_, print, exact)) = read_entries(&self.whole).into_iter().next() {
            return (print == fingerprint(plain)).then_some((exact, true));
        }
        let mut q = Parts::new(plain);
        let mut all = restore(&mut q.head, &self.head);
        for (t, c) in q.tasks.iter_mut().zip(&self.tasks) {
            all &= restore(&mut t.1, c);
        }
        let mut res = vec![];
        for (i, mut r) in q.res.into_iter().enumerate() {
            let c = self.res.get(i).map_or("", String::as_str);
            if c.starts_with("-~") {
                if c == entry("-", &res_text(&r), "") {
                    continue;
                }
                all = false;
            } else {
                all &= restore(&mut r, c);
            }
            res.push(r);
        }
        q.res = res;
        Some((Project::parse(&q.text()).ok()?.serialize(), all))
    }
}

/// Splits a carried text into column values: at most 255 characters each, in braces because
/// spaces at the ends of a column get trimmed.
fn chunks(s: &str) -> Vec<String> {
    let mut out: Vec<String> = vec![];
    let mut size = usize::MAX;
    for c in s.chars() {
        if size > 250 {
            if let Some(last) = out.last_mut() {
                last.push('}');
            }
            out.push("{".into());
            size = 0;
        }
        out.last_mut().unwrap().push(c);
        size += c.len_utf16();
    }
    if let Some(last) = out.last_mut() {
        last.push('}');
    }
    out
}

const CARRY_ALIAS: &str = "rplan data";

// ---------- export ----------

/// Project XML that MS Project and ProjectLibre open, and that `import` turns back into
/// exactly the same plan.
pub fn export(p: &Project) -> Result<String, String> {
    let pr = Prep::new(p)?;
    let (s, cals) = (schedule_prep(&pr), &pr.cals);
    let people = p.all_resources();
    let plain = write_xml(p, &s, cals, &people, &Carry::default());
    let exact = p.serialize();
    // Read our own file back: whatever is missing from it has to be carried.
    let back = parse_xml(&plain).and_then(|r| read_project(&r)).map(|r| r.0.serialize()).unwrap_or_default();
    if back == exact {
        return Ok(plain);
    }
    Ok(write_xml(p, &s, cals, &people, &Carry::between(&exact, &back, &people)))
}

struct Out(String);

impl Out {
    fn tag(&mut self, n: &str, v: impl std::fmt::Display) {
        let _ = write!(self.0, "<{n}>{v}</{n}>");
    }
    fn text(&mut self, n: &str, v: &str) {
        let _ = write!(self.0, "<{n}>{}</{n}>", xml_esc(v));
    }
    fn some(&mut self, n: &str, v: &str) {
        if !v.is_empty() {
            self.text(n, v);
        }
    }
    fn flag(&mut self, n: &str, v: bool) {
        self.tag(n, v as u8);
    }
    fn raw(&mut self, s: &str) {
        self.0.push_str(s);
    }
    fn times(&mut self, h: &Hours) {
        if h.is_empty() {
            return;
        }
        self.raw("<WorkingTimes>");
        // The format allows five ranges a day.
        for (a, b) in h.iter().take(5) {
            let _ = write!(self.0, "<WorkingTime><FromTime>{}</FromTime><ToTime>{}</ToTime></WorkingTime>", hhmm(*a), hhmm(*b));
        }
        self.raw("</WorkingTimes>");
    }
    fn period(&mut self, from: i64, to: i64) {
        let _ = write!(self.0, "<TimePeriod><FromDate>{}T00:00:00</FromDate><ToDate>{}T23:59:00</ToDate></TimePeriod>", fmt_date(from), fmt_date(to));
    }

    /// The weekly hours (if the calendar has its own) and the dated days, which MS Project
    /// writes twice: as `DayType 0` for older readers (ProjectLibre too) and as `Exceptions`.
    /// It ignores exceptions that aren't sorted by date.
    fn calendar(&mut self, uid: usize, name: &str, base: bool, week: Option<&[Hours; 7]>, dated: &[Exception], yearly: &[Yearly]) {
        self.raw("<Calendar>");
        self.tag("UID", uid);
        self.text("Name", name);
        self.flag("IsBaseCalendar", base);
        self.tag("BaseCalendarUID", if base { -1 } else { 1 });
        let mut old: Vec<Exception> = dated.to_vec();
        for y in yearly {
            old.extend(y.days.iter().map(|&d| Exception { from: d, to: d, name: String::new(), hours: vec![] }));
        }
        old.sort_by_key(|e| e.from);
        if week.is_some() || !old.is_empty() {
            self.raw("<WeekDays>");
            for (i, h) in week.into_iter().flatten().enumerate() {
                self.raw("<WeekDay>");
                self.tag("DayType", i + 1);
                self.flag("DayWorking", !h.is_empty());
                self.times(h);
                self.raw("</WeekDay>");
            }
            for e in &old {
                self.raw("<WeekDay><DayType>0</DayType>");
                self.flag("DayWorking", !e.hours.is_empty());
                self.period(e.from, e.to);
                self.times(&e.hours);
                self.raw("</WeekDay>");
            }
            self.raw("</WeekDays>");
        }
        if !old.is_empty() {
            let mut all: Vec<(i64, i64, usize, &str, String, &Hours)> = dated.iter().map(|e| (e.from, e.to, 1, e.name.as_str(), "<Type>1</Type>".to_string(), &e.hours)).collect();
            static OFF: Hours = vec![];
            all.extend(yearly.iter().map(|y| (y.days[0], y.days[y.days.len() - 1], y.days.len(), y.name.as_str(), y.rule.clone(), &OFF)));
            all.sort_by_key(|e| e.0);
            self.raw("<Exceptions>");
            for (from, to, count, name, rule, hours) in all {
                self.raw("<Exception><EnteredByOccurrences>0</EnteredByOccurrences>");
                self.period(from, to);
                self.tag("Occurrences", count);
                self.text("Name", name);
                self.raw(&rule);
                self.flag("DayWorking", !hours.is_empty());
                self.times(hours);
                self.raw("</Exception>");
            }
            self.raw("</Exceptions>");
        }
        self.raw("</Calendar>");
    }

    /// Carried text in the columns Text21–Text30 of an element.
    fn columns(&mut self, ids: &[u32], carried: &str) {
        let c = chunks(carried);
        if c.len() <= ids.len() - OWN_TEXTS {
            for (id, v) in ids[OWN_TEXTS..].iter().zip(&c) {
                self.attribute(*id, v);
            }
        }
    }
    fn attribute(&mut self, id: u32, v: &str) {
        self.raw("<ExtendedAttribute>");
        self.tag("FieldID", id);
        self.text("Value", v);
        self.raw("</ExtendedAttribute>");
    }
}

/// A repeating holiday this format can express.
struct Yearly {
    name: String,
    rule: String,
    days: Vec<i64>,
}

/// How many years after the project's end repeating holidays are written for.
const YEARS_AFTER: i64 = 10;

/// Repeating holidays: the ones with a rule of their own, and the rest (relative to Easter,
/// moved off weekends, "5th Monday") as dated days for the project's years.
fn split_recurring(p: &Project, y0: i64, y1: i64) -> (Vec<Yearly>, Vec<Exception>) {
    let mut yearly = vec![];
    let mut rest = vec![];
    for r in &p.recurring {
        let rule = match r.rule {
            Rule::Fixed { month, day } if (month, day) != (2, 29) => format!("<Type>2</Type><Month>{}</Month><MonthDay>{day}</MonthDay>", month - 1),
            Rule::Nth { n, weekday, month } if n < 5 => format!("<Type>3</Type><MonthItem>{}</MonthItem><MonthPosition>{}</MonthPosition><Month>{}</Month>", weekday + 3, if n < 0 { 4 } else { n - 1 }, month - 1),
            _ => String::new(),
        };
        let days: Vec<i64> = (y0..=y1 + YEARS_AFTER).filter_map(|y| rule_date(&r.rule, y)).collect();
        if r.shift != Shift::None || rule.is_empty() || days.is_empty() {
            rest.push(r.clone());
        } else {
            yearly.push(Yearly { name: r.name.clone(), rule, days });
        }
    }
    (yearly, expand_recurring(&rest, y0..=y1))
}

/// One assignment, in the file's terms.
struct Asg<'a> {
    uid: usize,
    task: usize,
    /// None: nobody ("Unassigned").
    who: Option<(usize, &'a Resource, &'a Assign)>,
    /// Without overtime.
    regular: i64,
    overtime: i64,
    start: i64,
    finish: i64,
    /// Hours by day, only where they don't simply follow from the dates.
    days: Vec<(i64, i64, u32, i64, i64)>,
}

/// The time a task itself runs, by day, whoever is on it.
fn task_days(tc: &crate::schedule::Cal, t: &Task, sc: &Sched) -> Vec<(i64, i64, u32, i64, i64)> {
    let bare = Task { who: vec![], ..t.clone() };
    assignment_days(tc, &bare, sc, sc.dur, &Assign::person("", 100))
}

fn assignments<'a>(p: &'a Project, s: &Schedule, cals: &Cals, people: &'a [Resource], summary: &[bool]) -> Vec<Asg<'a>> {
    let index: HashMap<&str, usize> = people.iter().enumerate().map(|(k, r)| (r.name.as_str(), k)).collect();
    let mut out: Vec<Asg> = vec![];
    for (i, t) in p.tasks.iter().enumerate() {
        if summary[i] {
            continue;
        }
        let (sc, tc) = (&s.tasks[i], &*cals.task[i]);
        let base = base_duration(p, t);
        let adv = |x: i64, m: i64| if t.elapsed { x + m } else { tc.add(x, m) };
        let split = !t.splits.is_empty() || !t.lsplits.is_empty();
        for a in &t.who {
            let k = index[a.name.as_str()];
            let r = &people[k];
            let mut g = Asg { uid: out.len() + 1, task: i, who: Some((k, r, a)), regular: 0, overtime: 0, start: sc.es, finish: sc.ef, days: vec![] };
            if r.kind == ResKind::Work {
                g.overtime = t.overtime;
                if own_part(t, a) {
                    let span = assignment_span(a, base);
                    g.start = if a.delay > 0 { adv(sc.es, a.delay) } else { sc.es };
                    g.finish = if span > 0 { adv(g.start, span) } else { g.start };
                    g.regular = a.work.unwrap_or(span * a.units as i64 / 100);
                } else {
                    g.regular = sc.dur * a.units as i64 / 100;
                }
                if split || a.contour != Contour::Flat {
                    g.days = assignment_days(tc, t, sc, base, a);
                }
            } else if r.kind == ResKind::Material && split {
                // Used evenly over the days the task runs, so its pauses show here too.
                g.regular = (a.amount * 60.0).round() as i64;
                let span = task_days(tc, t, sc);
                let all: i64 = span.iter().map(|d| d.1).sum();
                let (mut sum, mut given) = (0, 0);
                for (day, m, units, from, to) in span {
                    sum += m;
                    let upto = g.regular * sum / all.max(1);
                    g.days.push((day, upto - given, units, from, to));
                    given = upto;
                }
            }
            out.push(g);
        }
        if t.who.is_empty() {
            // MS Project gives every task without people an "Unassigned" assignment. Without it
            // the percent complete and the pauses would be lost.
            let days = if split { task_days(tc, t, sc) } else { vec![] };
            out.push(Asg { uid: out.len() + 1, task: i, who: None, regular: sc.dur, overtime: 0, start: sc.es, finish: sc.ef, days });
        }
    }
    out
}

fn write_xml(p: &Project, s: &Schedule, cals: &Cals, people: &[Resource], carry: &Carry) -> String {
    let summary = p.summary_flags();
    let parents = p.parents();
    let wbs = p.wbs();
    let dm = p.day_minutes;
    let base = &*cals.base;
    let asg = assignments(p, s, cals, people, &summary);
    let cols = assign_columns(p);
    let (task_cols, res_cols) = (columns("Text"), columns("Resource Text"));
    // UID 0 is the project itself, and UIDs are 32-bit.
    let ok = |id: u32| id > 0 && id <= i32::MAX as u32;
    let mut next = p.tasks.iter().map(|t| t.id).filter(|&i| ok(i) && i < i32::MAX as u32 / 2).max().unwrap_or(0);
    let mut uid: HashMap<u32, u32> = HashMap::new();
    for t in &p.tasks {
        let u = if ok(t.id) {
            t.id
        } else {
            next += 1;
            next
        };
        uid.insert(t.id, u);
    }

    let mut x = Out(String::with_capacity(2000 * p.tasks.len() + 10_000));
    x.raw("<?xml version=\"1.0\" encoding=\"UTF-8\" standalone=\"yes\"?>\n<Project xmlns=\"http://schemas.microsoft.com/project\">");
    x.tag("SaveVersion", 14);
    x.text("Name", &format!("{}.xml", p.name));
    x.some("Title", &p.name);
    x.flag("ScheduleFromStart", true);
    let (open, close) = day_edges(base, p.start);
    x.tag("StartDate", iso_dt(p.start * DAY + open));
    x.tag("FinishDate", iso_dt(s.finish));
    x.tag("CurrencyDigits", 2);
    x.text("CurrencySymbol", &p.currency.chars().take(20).collect::<String>());
    if let Some(code) = [("€", "EUR"), ("£", "GBP"), ("US$", "USD"), ("₹", "INR"), ("R$", "BRL")].iter().find(|c| c.0 == p.currency) {
        x.tag("CurrencyCode", code.1);
    }
    x.tag("CurrencySymbolPosition", 0);
    x.tag("CalendarUID", 1);
    x.tag("DefaultStartTime", hhmm(open as u16));
    x.tag("DefaultFinishTime", hhmm(close as u16));
    x.tag("MinutesPerDay", dm);
    x.tag("MinutesPerWeek", dm * 5);
    x.tag("DaysPerMonth", 20);
    x.tag("DefaultTaskType", 1);
    x.tag("DurationFormat", 7);
    x.tag("WorkFormat", 2);
    x.flag("NewTasksEffortDriven", false);
    x.flag("NewTasksEstimated", false);
    x.flag("SplitsInProgressTasks", true);
    if let Some(st) = p.status {
        x.tag("StatusDate", iso_dt(st * DAY + day_edges(base, st).1));
    }

    // ---- custom fields ----
    let guid = |a: u32, b: usize| format!("{a:08X}-0000-4000-8000-{b:012X}");
    // For each outline code, the ids of its values by path (`Eng.Backend`).
    let mut codes: Vec<HashMap<String, usize>> = vec![HashMap::new(); p.fields.len()];
    let mut value_id = 0;
    if cols.iter().flatten().any(|c| c.0 == "Outline Code") {
        x.raw("<OutlineCodes>");
        for (k, f) in p.fields.iter().enumerate() {
            let Some((kind @ "Outline Code", n, id)) = cols[k] else { continue };
            x.raw("<OutlineCode>");
            x.tag("Guid", guid(id, 0));
            x.tag("FieldID", id);
            x.text("FieldName", &format!("{kind}{n}"));
            x.text("Alias", &f.name.chars().take(50).collect::<String>());
            x.raw("<Values>");
            for v in f.values.iter().map(String::as_str).chain(p.tasks.iter().filter_map(|t| t.field(&f.name))) {
                let mut path = String::new();
                let mut parent = 0;
                for part in v.split('.') {
                    if !path.is_empty() {
                        path.push('.');
                    }
                    path.push_str(part);
                    parent = *codes[k].entry(path.clone()).or_insert_with(|| {
                        value_id += 1;
                        x.raw("<Value>");
                        x.tag("ValueID", value_id);
                        x.tag("FieldGUID", guid(id, value_id));
                        x.tag("Type", 21);
                        x.tag("ParentValueID", parent);
                        x.text("Value", part);
                        x.raw("</Value>");
                        value_id
                    });
                }
            }
            x.raw("</Values>");
            for flag in ["Enterprise", "ResourceSubstitutionEnabled", "LeafOnly", "AllLevelsRequired", "OnlyTableValuesAllowed"] {
                x.flag(flag, false);
            }
            let depth = codes[k].keys().map(|v| v.split('.').count()).max().unwrap_or(1);
            x.raw("<Masks>");
            for level in 1..=depth {
                let _ = write!(x.0, "<Mask><Level>{level}</Level><Type>3</Type><Length>0</Length><Separator>.</Separator></Mask>");
            }
            x.raw("</Masks></OutlineCode>");
        }
        x.raw("</OutlineCodes>");
    }
    let room = task_cols.len() - OWN_TEXTS;
    let need = |texts: &mut dyn Iterator<Item = &String>| texts.map(|t| chunks(t).len()).filter(|n| *n <= room).max().unwrap_or(0);
    let (task_need, res_need) = (need(&mut carry.tasks.iter().chain([&carry.head])), need(&mut carry.res.iter()));
    if cols.iter().flatten().any(|c| c.0 != "Outline Code") || task_need + res_need > 0 {
        x.raw("<ExtendedAttributes>");
        let mut define = |id: u32, name: String, cf: u8, elem: u8, alias: &str, values: &[String]| {
            x.raw("<ExtendedAttribute>");
            x.tag("FieldID", id);
            x.tag("FieldName", name);
            x.tag("CFType", cf);
            x.tag("ElemType", elem);
            x.tag("MaxMultiValues", 1);
            x.flag("UserDef", true);
            x.text("Alias", &alias.chars().take(50).collect::<String>());
            if !values.is_empty() {
                x.flag("RestrictValues", true);
                x.raw("<ValueList>");
                for v in values {
                    value_id += 1;
                    x.raw("<Value>");
                    x.tag("ID", value_id);
                    x.text("Value", v);
                    x.raw("</Value>");
                }
                x.raw("</ValueList>");
            }
            x.raw("</ExtendedAttribute>");
        };
        for (f, c) in p.fields.iter().zip(&cols) {
            let Some((kind, n, id)) = *c else { continue };
            let cf = match kind {
                "Date" => 1,
                "Flag" => 4,
                "Number" => 5,
                "Text" => 7,
                _ => continue,
            };
            define(id, format!("{kind}{n}"), cf, 20, &f.name, &f.values);
        }
        for (ids, n, elem) in [(&task_cols, task_need, 20), (&res_cols, res_need, 21)] {
            for k in 0..n {
                define(ids[OWN_TEXTS + k], format!("Text{}", OWN_TEXTS + k + 1), 7, elem, &format!("{CARRY_ALIAS} {}", k + 1), &[]);
            }
        }
        x.raw("</ExtendedAttributes>");
    }

    // ---- calendars ----
    // 1 is the project's; then the named ones; then one per person.
    let (y0, y1) = (civil_from_days(p.start).0, civil_from_days(s.finish.div_euclid(DAY)).0 + 1);
    let (yearly, mut dated) = split_recurring(p, y0, y1);
    dated.extend(p.exceptions.iter().cloned());
    dated.sort_by_key(|e| e.from);
    x.raw("<Calendars>");
    let own_name = if p.calendars.iter().any(|c| c.name == "Standard") { "Project calendar" } else { "Standard" };
    x.calendar(1, own_name, true, Some(&p.week), &dated, &yearly);
    for (k, c) in p.calendars.iter().enumerate() {
        x.calendar(k + 2, &c.name, true, Some(&c.week), &dated, &yearly);
    }
    let first_person = p.calendars.len() + 2;
    for (k, r) in people.iter().enumerate().filter(|(_, r)| r.kind == ResKind::Work) {
        let mut off: Vec<Exception> = r.off.iter().map(|&(from, to)| Exception { from, to, name: "Day off".into(), hours: vec![] }).collect();
        off.sort_by_key(|e| e.from);
        x.calendar(first_person + k, &r.name, false, r.week.as_ref(), &off, &[]);
    }
    x.raw("</Calendars>");

    // ---- tasks ----
    x.raw("<Tasks><Task><UID>0</UID><ID>0</ID>");
    x.text("Name", &p.name);
    x.raw("<Type>1</Type><IsNull>0</IsNull><OutlineNumber>0</OutlineNumber><OutlineLevel>0</OutlineLevel>");
    x.tag("Start", iso_dt(s.start));
    x.tag("Finish", iso_dt(s.finish));
    x.raw("<Summary>1</Summary>");
    x.columns(&task_cols, &carry.head);
    x.raw("</Task>");
    let mut k = 0;
    for (i, t) in p.tasks.iter().enumerate() {
        let sc = &s.tasks[i];
        let tc = &*cals.task[i];
        let adv = |a: i64, m: i64| if t.elapsed { a + m } else { tc.add(a, m) };
        let leaf = !summary[i];
        let dur = if leaf { sc.dur } else { sc.span };
        let elapsed = leaf && t.elapsed;
        let from = k;
        while k < asg.len() && asg[k].task == i {
            k += 1;
        }
        let mine: Vec<&Asg> = asg[from..k].iter().filter(|a| a.who.is_some_and(|w| w.1.kind == ResKind::Work)).collect();
        let work = if !leaf {
            sc.work
        } else if mine.is_empty() {
            t.work.unwrap_or(0)
        } else {
            mine.iter().map(|a| a.regular + a.overtime).sum()
        };
        let overtime: i64 = mine.iter().map(|a| a.overtime).sum();
        let pct = sc.pct.round() as i64;
        let part = |v: i64| v * pct / 100;
        let inactive = t.inactive || std::iter::successors(parents[i], |&j| parents[j]).any(|j| p.tasks[j].inactive);
        x.raw("<Task>");
        x.tag("UID", uid[&t.id]);
        x.tag("ID", i + 1);
        x.text("Name", &t.name);
        x.flag("Active", !inactive);
        x.flag("Manual", leaf && t.manual.is_some());
        x.tag("Type", if leaf && t.work.is_some() { if t.fixed_units { 0 } else { 2 } } else { 1 });
        x.flag("IsNull", false);
        x.text("WBS", &wbs[i]);
        x.tag("OutlineNumber", &wbs[i]);
        x.tag("OutlineLevel", t.level + 1);
        x.tag("Priority", t.priority);
        x.tag("Start", iso_dt(sc.es));
        x.tag("Finish", iso_dt(sc.ef));
        x.tag("Duration", iso_dur(dur));
        if let Some(m) = t.manual.filter(|_| leaf) {
            x.tag("ManualStart", iso_dt(m));
            x.tag("ManualFinish", iso_dt(sc.ef));
            x.tag("ManualDuration", iso_dur(dur));
        }
        x.tag("DurationFormat", dur_format(dur, elapsed, dm));
        x.tag("Work", iso_dur(work));
        if leaf && sc.started && !sc.done && pct > 0 {
            let stop = adv(sc.es, part(dur));
            let after = p.status.map_or(stop, |d| (d + 1) * DAY);
            x.tag("Stop", iso_dt(stop));
            x.tag("Resume", iso_dt(if stop < after && !t.elapsed { tc.next_work(after) } else { stop.max(after) }));
        }
        x.flag("EffortDriven", leaf && t.work.is_some());
        x.flag("Estimated", false);
        x.flag("Milestone", leaf && dur == 0);
        x.flag("Summary", !leaf);
        x.flag("Critical", sc.crit);
        if let Some(f) = &t.sub {
            x.flag("IsSubproject", true);
            x.text("SubprojectName", f);
        }
        x.tag("EarlyStart", iso_dt(sc.es));
        x.tag("EarlyFinish", iso_dt(sc.ef));
        x.tag("LateStart", iso_dt(sc.ls));
        x.tag("LateFinish", iso_dt(sc.lf));
        x.tag("FreeSlack", sc.free_slack * 10);
        x.tag("TotalSlack", sc.slack * 10);
        x.tag("FixedCost", cents(t.cost));
        x.tag("PercentComplete", pct);
        x.tag("PercentWorkComplete", pct);
        x.tag("Cost", cents(sc.cost));
        if overtime > 0 {
            x.tag("OvertimeWork", iso_dur(overtime));
        }
        let done = t.actual_finish.or((leaf && sc.done).then_some(sc.ef));
        if let Some(a) = t.actual_start.or((leaf && sc.started).then_some(sc.es)) {
            x.tag("ActualStart", iso_dt(a));
        }
        if let Some(a) = done {
            x.tag("ActualFinish", iso_dt(a));
        }
        if leaf {
            x.tag("ActualDuration", iso_dur(part(dur)));
        }
        if t.actual_cost.is_some() || sc.ac != 0.0 {
            x.tag("ActualCost", cents(t.actual_cost.unwrap_or(sc.ac)));
        }
        if leaf {
            x.tag("ActualWork", iso_dur(part(work)));
            x.tag("RegularWork", iso_dur(work - overtime));
            x.tag("RemainingDuration", iso_dur(dur - part(dur)));
            x.tag("RemainingWork", iso_dur(work - part(work)));
        }
        let (kind, date) = constraint_code(t.constraint);
        x.tag("ConstraintType", kind);
        x.tag("CalendarUID", t.cal.as_ref().and_then(|n| p.calendars.iter().position(|c| c.name == *n)).map_or(-1, |k| k as i64 + 2));
        if let Some(d) = date {
            let day = d.div_euclid(DAY);
            let (open, close) = day_edges(base, day);
            let at = match kind {
                _ if d.rem_euclid(DAY) != 0 => d,
                3 | 6 | 7 => day * DAY + close,
                _ if plain_hours(p, t) => day * DAY + open,
                _ => d,
            };
            x.tag("ConstraintDate", iso_dt(at));
        }
        if let Some(d) = t.deadline {
            x.tag("Deadline", iso_dt(d * DAY + day_edges(base, d).1));
        }
        if t.delay > 0 {
            // A leveling delay counts nights and weekends in this format.
            let gone = if t.elapsed { t.delay } else { sc.es - tc.sub(sc.es, t.delay) };
            x.tag("LevelingDelay", gone * 10);
            x.tag("LevelingDelayFormat", 8);
        }
        if t.cal.is_some() {
            // In rplan a task's calendar replaces the project's for people without their own hours.
            x.flag("IgnoreResourceCalendar", !t.who.iter().any(|a| p.resource(&a.name).week.is_some() || !p.resource(&a.name).off.is_empty()));
        }
        x.some("Notes", &t.note);
        for d in &t.deps {
            let lag = d.pct.map_or(d.lag * 10, |x| x as i64);
            let format = if d.pct.is_some() { 19 } else { dur_format(d.lag, d.elapsed, dm) };
            x.link(uid.get(&d.id).copied().unwrap_or(d.id), d.kind, None, lag, format);
        }
        for d in &t.xdeps {
            x.link(d.id, d.kind, Some(&format!("{}\\{}", d.file, d.id)), d.lag * 10, dur_format(d.lag, false, dm));
        }
        for (f, c) in p.fields.iter().zip(&cols) {
            let Some((kind, _, id)) = *c else { continue };
            if kind != "Outline Code" {
                if let Some(v) = t.field(&f.name).and_then(|v| column_value(&f.kind, v)) {
                    x.attribute(id, &v);
                }
            }
        }
        x.columns(&task_cols, carry.tasks.get(i).map_or("", String::as_str));
        for (n, b) in t.baselines.iter().enumerate() {
            if let Some(b) = b {
                let span = if elapsed { b.finish - b.start } else { base.work_between(b.start, b.finish) };
                x.raw("<Baseline>");
                x.tag("Number", n);
                x.tag("Start", iso_dt(b.start));
                x.tag("Finish", iso_dt(b.finish));
                x.tag("Duration", iso_dur(span));
                x.tag("DurationFormat", dur_format(span, elapsed, dm));
                x.tag("Work", iso_dur(b.work));
                x.tag("Cost", cents(b.cost));
                x.raw("</Baseline>");
            }
        }
        for (k, f) in p.fields.iter().enumerate() {
            let Some(id) = t.field(&f.name).and_then(|v| codes[k].get(v)) else { continue };
            let Some((_, _, col)) = cols[k] else { continue };
            let _ = write!(x.0, "<OutlineCode><FieldID>{col}</FieldID><ValueID>{id}</ValueID><ValueGUID>{}</ValueGUID></OutlineCode>", guid(col, *id));
        }
        x.raw("</Task>");
    }
    x.raw("</Tasks><Resources>");

    // ---- resources ----
    for (k, r) in people.iter().enumerate() {
        x.raw("<Resource>");
        x.tag("UID", k + 1);
        x.tag("ID", k + 1);
        x.text("Name", &r.name);
        x.flag("Type", r.kind == ResKind::Work);
        x.flag("IsNull", false);
        x.some("Initials", &r.initials);
        x.some("MaterialLabel", &r.unit);
        x.some("Group", &r.group);
        x.some("EmailAddress", &r.email);
        x.tag("MaxUnits", fmt_num(r.capacity as f64 / 100.0));
        x.tag("AccrueAt", match r.accrue {
            Accrue::Start => 1,
            Accrue::End => 2,
            Accrue::Prorated => 3,
        });
        let format = if r.kind == ResKind::Material { 8 } else { 2 };
        x.tag("StandardRate", fmt_num(r.rate));
        x.tag("StandardRateFormat", format);
        x.tag("OvertimeRate", fmt_num(r.overtime));
        x.tag("OvertimeRateFormat", 2);
        x.tag("CostPerUse", cents(r.per_use));
        if r.kind == ResKind::Work {
            x.tag("CalendarUID", first_person + k);
        }
        x.some("Notes", &r.note);
        x.columns(&res_cols, carry.res.get(k).map_or("", String::as_str));
        x.flag("IsCostResource", r.kind == ResKind::Cost);
        // The first and last dates are how MS Project says "always".
        let first = "1984-01-01T00:00:00".to_string();
        if !r.caps.is_empty() {
            x.raw("<AvailabilityPeriods>");
            for n in 0..=r.caps.len() {
                x.raw("<AvailabilityPeriod>");
                x.tag("AvailableFrom", if n == 0 { first.clone() } else { iso_dt(r.caps[n - 1].0 * DAY) });
                x.tag("AvailableTo", r.caps.get(n).map_or("2049-12-31T23:59:00".into(), |c| iso_dt(c.0 * DAY - 1)));
                x.tag("AvailableUnits", fmt_num(if n == 0 { r.capacity } else { r.caps[n - 1].1 } as f64 / 100.0));
                x.raw("</AvailabilityPeriod>");
            }
            x.raw("</AvailabilityPeriods>");
        }
        if !r.rates.is_empty() {
            x.raw("<Rates>");
            for n in 0..=r.rates.len() {
                x.raw("<Rate>");
                x.tag("RatesFrom", if n == 0 { first.clone() } else { iso_dt(r.rates[n - 1].0 * DAY) });
                x.tag("RatesTo", r.rates.get(n).map_or("2049-12-31T23:59:00".into(), |c| iso_dt(c.0 * DAY)));
                x.tag("RateTable", 0);
                x.tag("StandardRate", fmt_num(if n == 0 { r.rate } else { r.rates[n - 1].1 }));
                x.tag("StandardRateFormat", format);
                x.tag("OvertimeRate", fmt_num(r.overtime));
                x.tag("OvertimeRateFormat", 2);
                x.tag("CostPerUse", cents(r.per_use));
                x.raw("</Rate>");
            }
            x.raw("</Rates>");
        }
        x.raw("</Resource>");
    }
    x.raw("</Resources><Assignments>");

    // ---- assignments ----
    for a in &asg {
        let (t, sc) = (&p.tasks[a.task], &s.tasks[a.task]);
        let pct = sc.pct.round() as i64;
        let total = a.regular + a.overtime;
        let done = total * pct / 100;
        x.raw("<Assignment>");
        x.tag("UID", a.uid);
        x.tag("TaskUID", uid[&t.id]);
        x.tag("ResourceUID", a.who.map_or(-65535, |w| w.0 as i64 + 1));
        x.tag("PercentWorkComplete", pct);
        let kind = a.who.map(|w| w.1.kind);
        let person = kind.is_none() || kind == Some(ResKind::Work);
        if person {
            x.tag("ActualWork", iso_dur(done));
        }
        let cost = match a.who {
            Some((_, r, w)) => match r.kind {
                ResKind::Work if r.rates.is_empty() => Some((r.rate * a.regular as f64 + r.overtime * a.overtime as f64) / 60.0 + r.per_use),
                ResKind::Material => Some(r.rate_on(sc.es.div_euclid(DAY)) * w.amount + r.per_use),
                ResKind::Cost => Some(w.amount),
                _ => None,
            },
            None => None,
        };
        if let Some(c) = cost {
            x.tag("Cost", cents(c));
        }
        let delay = a.who.map_or(0, |w| w.2.delay);
        if person && delay > 0 {
            x.tag("Delay", delay * 10);
        }
        x.tag("Finish", iso_dt(a.finish));
        if kind == Some(ResKind::Material) {
            x.flag("HasFixedRateUnits", true);
            x.flag("FixedMaterial", true);
        }
        if a.overtime > 0 {
            x.tag("OvertimeWork", iso_dur(a.overtime));
        }
        if person {
            x.tag("RegularWork", iso_dur(a.regular));
            x.tag("RemainingWork", iso_dur(total - done));
        }
        x.tag("Start", iso_dt(a.start));
        let (contour, average) = a.who.map_or((0, 1.0), |w| contour_code(w.2.contour));
        let (units, work) = match a.who {
            Some((_, r, w)) => match r.kind {
                ResKind::Work => (w.units as f64 / 100.0 / average, total),
                ResKind::Material => (w.amount, (w.amount * 60.0).round() as i64),
                ResKind::Cost => (1.0, 0),
            },
            None => (1.0, total),
        };
        x.tag("Units", fmt_num(units));
        x.tag("Work", iso_dur(work));
        if person {
            x.tag("WorkContour", contour);
        }
        // Hours day by day: this is where MS Project looks for pauses and uneven work.
        let mut left = a.regular * pct / 100;
        let mut before: Option<i64> = None;
        let paused = !t.splits.is_empty() || !t.lsplits.is_empty();
        for &(_, mins, _, from, to) in &a.days {
            let mut span = |kind: u8, a0: i64, a1: i64, m: i64| {
                let _ = write!(x.0, "<TimephasedData><Type>{kind}</Type><UID>{}</UID><Start>{}</Start><Finish>{}</Finish><Unit>2</Unit><Value>{}</Value></TimephasedData>", a.uid, iso_dt(a0), iso_dt(a1), iso_dur(m));
            };
            if let Some(b) = before.filter(|b| paused && from - b > DAY) {
                span(1, b, from, 0);
            }
            before = Some(to);
            let part = left.min(mins);
            left -= part;
            let cut = if part == 0 {
                from
            } else if part == mins {
                to
            } else {
                let long = if t.elapsed { to - from } else { cals.task[a.task].work_between(from, to) };
                let m = long * part / mins;
                if t.elapsed { from + m } else { cals.task[a.task].add(from, m) }
            };
            if part > 0 {
                span(2, from, cut, part);
            }
            if part < mins {
                span(1, cut, to, mins - part);
            }
        }
        x.raw("</Assignment>");
    }
    x.raw("</Assignments>");
    let long = |s: &String| chunks(s).len() > room;
    let mut spill = |key: String, v: &String| {
        // `entry` leaves no "?" in the text, so it can't end the instruction early.
        if long(v) || (key == "*" && !v.is_empty()) {
            let _ = write!(x.0, "<?rplan {key} {}?>", v);
        }
    };
    spill("p".into(), &carry.head);
    for (i, c) in carry.tasks.iter().enumerate() {
        spill(format!("t{}", uid[&p.tasks[i].id]), c);
    }
    for (k, c) in carry.res.iter().enumerate() {
        spill(format!("r{}", k + 1), c);
    }
    spill("*".into(), &carry.whole);
    x.raw("</Project>\n");
    x.0
}

impl Out {
    fn link(&mut self, uid: u32, kind: Link, other: Option<&str>, lag: i64, format: u8) {
        self.raw("<PredecessorLink>");
        self.tag("PredecessorUID", uid);
        self.tag("Type", match kind {
            Link::FF => 0,
            Link::FS => 1,
            Link::SF => 2,
            Link::SS => 3,
        });
        self.flag("CrossProject", other.is_some());
        if let Some(o) = other {
            self.text("CrossProjectName", o);
        }
        self.tag("LinkLag", lag);
        self.tag("LagFormat", format);
        self.raw("</PredecessorLink>");
    }
}

// ---------- import ----------

/// Reads a project, leaving out what rplan can't hold.
pub fn import(xml: &str) -> Result<Project, String> {
    import_with_notes(xml).map(|r| r.0)
}

/// Reads a project from a file's bytes, in any of the encodings these files come in.
pub fn import_bytes(bytes: &[u8]) -> Result<(Project, Vec<Note>), String> {
    import_with_notes(&decode(bytes)?)
}

/// Reads a project, and says in plain words what couldn't be represented.
pub fn import_with_notes(xml: &str) -> Result<(Project, Vec<Note>), String> {
    let root = parse_xml(xml)?;
    let plain = read_project(&root);
    if let Ok((p, notes, carry)) = &plain {
        if carry.is_empty() {
            return plain.map(|r| (r.0, r.1));
        }
        if let Some((text, whole)) = carry.apply(&p.serialize()) {
            if let Ok(q) = Project::parse(&text) {
                if schedule(&q).is_ok() {
                    if whole {
                        // With every carried piece in place it is the plan that was exported.
                        return Ok((q, vec![]));
                    }
                    let mut all = vec![Note::plain("ms-edited")];
                    all.extend(notes.iter().cloned());
                    return Ok((q, all));
                }
            }
        }
    }
    plain.map(|(p, mut notes, _)| {
        notes.insert(0, Note::plain("ms-edited-lost"));
        (p, notes)
    })
}

/// What the reader has to say, with the things each remark is about.
#[derive(Default)]
struct Notes(Vec<(Note, Vec<String>)>);

impl Notes {
    fn add(&mut self, code: &'static str, what: impl Into<String>) {
        let what = what.into();
        match self.0.iter_mut().find(|n| n.0.code == code) {
            Some(n) if n.1.contains(&what) => {}
            Some(n) => n.1.push(what),
            None => self.0.push((Note::plain(code), vec![what])),
        }
    }
    fn say(&mut self, code: &'static str) {
        self.once(code, vec![]);
    }
    fn once(&mut self, code: &'static str, args: Vec<Arg>) {
        if !self.0.iter().any(|n| n.0.code == code) {
            self.0.push((Note::new(code, args), vec![]));
        }
    }
    fn list(self) -> Vec<Note> {
        self.0.into_iter().map(|(n, who)| if who.is_empty() { n } else { Note::new(n.code, vec![names(&who, 8)]) }).collect()
    }
}

fn working_times(el: &El, notes: &mut Notes) -> (Hours, Hours) {
    let mut h: Hours = vec![];
    // Hours past midnight, which belong to the next day.
    let mut spill: Hours = vec![];
    for w in el.child("WorkingTimes").into_iter().flat_map(|w| w.all("WorkingTime")) {
        // Some files put a whole date there; the time is what counts.
        let time = |k: &str| w.get(k).and_then(|x| parse_hm(x.rsplit('T').next().unwrap_or(x)).ok());
        if let (Some(a), Some(b)) = (time("FromTime"), time("ToTime")) {
            if b > a {
                h.push((a, b));
            } else if a < 1440 {
                h.push((a, 1440));
                if b > 0 && b < a {
                    spill.push((0, b));
                }
            }
        }
    }
    let sorted = merge_hours(h.clone());
    if h.len() > sorted.len() && h.iter().map(|x| (x.1 - x.0) as i64).sum::<i64>() != sorted.iter().map(|x| (x.1 - x.0) as i64).sum::<i64>() {
        notes.say("ms-hours-joined");
    }
    (sorted, spill)
}

/// Sorted, without overlaps.
fn merge_hours(mut h: Hours) -> Hours {
    h.sort();
    let mut out: Hours = vec![];
    for (a, b) in h {
        match out.last_mut() {
            Some(l) if a < l.1 => l.1 = l.1.max(b),
            _ => out.push((a, b)),
        }
    }
    out
}

/// The weekly hours a calendar (or a work week) defines itself, over `base`.
fn read_week(days: &[&El], base: &[Hours; 7], notes: &mut Notes) -> Option<[Hours; 7]> {
    let mut week = base.clone();
    let mut spills: Vec<(usize, Hours)> = vec![];
    let mut any = false;
    for d in days {
        let Some(t) = int(d, "DayType").filter(|t| (1..=7).contains(t)) else { continue };
        // A day without DayWorking keeps the hours of the calendar below.
        if d.get("DayWorking").is_none() && d.child("WorkingTimes").is_none() {
            continue;
        }
        any = true;
        let t = t as usize - 1;
        let (h, spill) = if no(d, "DayWorking") { (vec![], vec![]) } else { working_times(d, notes) };
        week[t] = if h.is_empty() && yes(d, "DayWorking") { if base[t].is_empty() { default_week()[1].clone() } else { base[t].clone() } } else { h };
        if !spill.is_empty() {
            spills.push(((t + 1) % 7, spill));
        }
    }
    for (t, h) in spills {
        week[t].extend(h);
        week[t] = merge_hours(std::mem::take(&mut week[t]));
    }
    any.then_some(week)
}

fn week_days<'a>(c: &'a El<'a>) -> Vec<&'a El<'a>> {
    c.child("WeekDays").map(|w| w.all("WeekDay").collect()).unwrap_or_default()
}

/// The project's years: repeating dates are only worked out in there.
#[derive(Clone, Copy)]
struct Span {
    first: i64,
    last: i64,
}

/// Which day of the month a "second Tuesday" or "last weekday" rule means.
fn month_position(day: i64, item: i64, pos: i64) -> bool {
    let fits = |d: i64| match item {
        0 => true,
        1 => (1..=5).contains(&weekday(d)),
        2 => matches!(weekday(d), 0 | 6),
        n => weekday(d) as i64 == n - 3,
    };
    if !fits(day) {
        return false;
    }
    let (y, m, dom) = civil_from_days(day);
    let first = day - dom + 1;
    let next = if m == 12 { days_from_civil(y + 1, 1, 1) } else { days_from_civil(y, m + 1, 1) };
    if pos >= 4 { !(day + 1..next).any(fits) } else { (first..day).filter(|&d| fits(d)).count() as i64 == pos }
}

/// The dated days, working or not, and the yearly holidays of a calendar.
fn read_exceptions(c: &El, span: Span, week: &[Hours; 7], notes: &mut Notes) -> (Vec<Exception>, Vec<Recurring>) {
    let mut out: Vec<Exception> = vec![];
    let mut every: Vec<Recurring> = vec![];
    let cal_name = c.get("Name").unwrap_or("Standard");
    // Work weeks: other weekly hours for a while. The dated exceptions below win over them.
    for w in c.child("WorkWeeks").into_iter().flat_map(|w| w.children.iter()).filter(|w| w.name == "WorkWeek") {
        let Some(tp) = w.child("TimePeriod") else { continue };
        let (Some(from), Some(to)) = (tp.get("FromDate").and_then(day_of), tp.get("ToDate").and_then(day_of)) else { continue };
        let mut days = week_days(w);
        days.extend(w.all("WeekDay"));
        let Some(own) = read_week(&days, week, notes) else { continue };
        let name = clean(w.get("Name").unwrap_or(""));
        notes.add("ms-weeks", if name.is_empty() { cal_name.to_string() } else { name.clone() });
        for d in from.max(span.first)..=to.min(span.last) {
            let h = &own[weekday(d)];
            if *h != week[weekday(d)] {
                match out.last_mut() {
                    Some(e) if e.to + 1 == d && e.hours == *h && e.name == name => e.to = d,
                    _ => out.push(Exception { from: d, to: d, name: name.clone(), hours: h.clone() }),
                }
            }
        }
    }
    let list: Vec<&El> = c.child("Exceptions").map(|e| e.all("Exception").collect()).unwrap_or_default();
    // Files hold the same days twice, as exceptions and in the older `DayType 0` form.
    let old: Vec<&El> = if list.is_empty() { week_days(c).into_iter().filter(|d| d.get("DayType") == Some("0")).collect() } else { vec![] };
    for e in list.into_iter().chain(old) {
        let Some(tp) = e.child("TimePeriod") else { continue };
        // One known program writes the dates as FromTime and ToTime.
        let Some(from) = tp.get("FromDate").or(tp.get("FromTime")).and_then(day_of) else { continue };
        let to = tp.get("ToDate").or(tp.get("ToTime")).and_then(day_of);
        let name = clean(e.get("Name").unwrap_or(""));
        let shown = if name.is_empty() { fmt_date(from) } else { name.clone() };
        let working = yes(e, "DayWorking") || (e.get("DayWorking").is_none() && e.child("WorkingTimes").is_some());
        let (mut hours, spill) = if working { working_times(e, notes) } else { (vec![], vec![]) };
        if working && hours.is_empty() {
            hours = week.iter().find(|h| !h.is_empty()).cloned().unwrap_or_else(|| default_week()[1].clone());
        }
        if !spill.is_empty() {
            notes.add("ms-midnight", &shown);
        }
        let kind = int(e, "Type").unwrap_or(1);
        let period = int(e, "Period").unwrap_or(1).max(1);
        if !(2..=6).contains(&kind) && (kind != 1 || period == 1) {
            if !matches!(kind, 1 | 9) {
                notes.add("ms-exceptions", &shown);
            }
            out.push(Exception { from, to: to.unwrap_or(from).max(from), name, hours });
            continue;
        }
        let to = to.unwrap_or(from + 366 * int(e, "Occurrences").unwrap_or(1).clamp(1, 200));
        let (month, mday) = (int(e, "Month").unwrap_or(0) + 1, int(e, "MonthDay").unwrap_or(1));
        let (item, pos) = (int(e, "MonthItem").unwrap_or(0), int(e, "MonthPosition").unwrap_or(0));
        // Once a year through the whole project: the same as rplan's own yearly holidays.
        let rule = match kind {
            2 if (1..=12).contains(&month) && (1..=31).contains(&mday) => Some(Rule::Fixed { month: month as u8, day: mday as u8 }),
            3 if (1..=12).contains(&month) && (3..=9).contains(&item) && (0..=4).contains(&pos) => Some(Rule::Nth { n: if pos == 4 { -1 } else { pos as i8 + 1 }, weekday: item as u8 - 3, month: month as u8 }),
            _ => None,
        };
        if let Some(rule) = rule.filter(|_| hours.is_empty()) {
            let covers = |d: i64, before: bool| rule_date(&rule, civil_from_days(d).0).is_none_or(|x| if before { x < d || from <= x } else { x > d || to >= x });
            if covers(span.start(), true) && covers(span.end(), false) && from <= span.end() {
                every.push(Recurring { rule, shift: Shift::None, name });
                continue;
            }
        }
        let bits = int(e, "DaysOfWeek").unwrap_or(0);
        let from_month = civil_from_days(from);
        let mut n = 0;
        for d in from.max(span.first)..=to.min(span.last) {
            let (y, m, dom) = civil_from_days(d);
            let months = (y - from_month.0) * 12 + m - from_month.1;
            let hit = match kind {
                1 => (d - from) % period == 0,
                2 => m == month && dom == mday,
                3 => m == month && month_position(d, item, pos),
                4 => months % period == 0 && dom == mday,
                5 => months % period == 0 && month_position(d, item, pos),
                _ => bits >> weekday(d) & 1 == 1 && ((d + 4).div_euclid(7) - (from + 4).div_euclid(7)) % period == 0,
            };
            if hit {
                n += 1;
                out.push(Exception { from: d, to: d, name: name.clone(), hours: hours.clone() });
            }
        }
        notes.add("ms-repeating", format!("{shown} ×{n}"));
    }
    (out, every)
}

/// Room around the project's dates for repeating days, in case it grows.
const MARGIN: i64 = 3 * 366;

impl Span {
    fn start(self) -> i64 {
        self.first + 366
    }
    fn end(self) -> i64 {
        self.last - MARGIN
    }
}

struct Cal {
    week: [Hours; 7],
    dated: Vec<Exception>,
    every: Vec<Recurring>,
    /// The rplan calendar it became (None: the project's).
    name: Option<String>,
}

/// One person, material or cost on a task, as the file has it.
struct RawAsg {
    res: usize,
    units: f64,
    work: Option<i64>,
    overtime: i64,
    delay: i64,
    contour: i64,
    cost: f64,
    fixed_material: bool,
}

/// What the file says about a task that needs the whole project to be understood.
#[derive(Default)]
struct RawTask {
    summary: bool,
    start: Option<i64>,
    finish: Option<i64>,
    dur: i64,
    work: i64,
    effort: bool,
    /// Fixed units, not fixed work.
    units: bool,
    actual_cost: Option<f64>,
    /// Counting nights and weekends.
    leveling: i64,
}

fn unique(name: String, taken: &mut HashSet<String>) -> String {
    let mut out = name.clone();
    let mut n = 2;
    while !taken.insert(out.clone()) {
        out = format!("{name} ({n})");
        n += 1;
    }
    out
}

/// The `.plan` file next to this one that another project's file will be.
fn plan_file(path: &str) -> String {
    let path = path.trim().trim_start_matches("<>\\");
    if path.to_ascii_lowercase().ends_with(".plan") {
        return clean(path);
    }
    let file = path.rsplit(['\\', '/']).next().unwrap_or(path);
    let stem = file.rsplit_once('.').map_or(file, |x| x.0);
    clean(&format!("{}.plan", stem)).replace([',', '#'], " ")
}

/// `C:\plans\Other.mpp\5` → (file, 5)
fn cross_project(s: &str) -> Option<(&str, u32)> {
    let (file, id) = s.trim().rsplit_once(['\\', '/'])?;
    Some((file, id.trim().parse().ok()?)).filter(|x| !x.0.trim().is_empty())
}

fn read_project(root: &El) -> Result<(Project, Vec<Note>, Carry), String> {
    if root.name != "Project" {
        return Err(format!("this isn't a Microsoft Project XML file (root element is <{}>)", root.name));
    }
    let mut notes = Notes::default();
    // rplan 0.1 wrote money without the hundredths, percent lags ×10 and leveling delays in
    // working time. Its files start with exactly these elements.
    let first: Vec<&str> = root.children.iter().take(8).map(|c| c.name).collect();
    let old = first == ["SaveVersion", "Name", "Title", "ScheduleFromStart", "StartDate", "FinishDate", "CurrencySymbol", "CalendarUID"] && root.get("MinutesPerDay").is_some() && root.get("DefaultTaskType").is_none();
    let money = |el: &El, k: &str| num(el, k).map(|v| if old { v } else { v / 100.0 });

    let task_els: Vec<&El> = root.child("Tasks").map(|t| t.all("Task").collect()).unwrap_or_default();
    let is_project = |t: &El| int(t, "UID") == Some(0) && int(t, "OutlineLevel").unwrap_or(0) == 0;
    let own_name = root.get("Name").map(|n| ["xml", "mpp", "pod", "mpt"].iter().find_map(|e| n.strip_suffix(&format!(".{e}"))).unwrap_or(n));
    let name = root.get("Title").or(own_name).or(task_els.iter().find(|t| is_project(t)).and_then(|t| t.get("Name")));
    let mut p = Project { name: clean(name.unwrap_or("Imported project")), ..Default::default() };
    if let Some(m) = int(root, "MinutesPerDay") {
        // The .plan format allows 15 minutes to 24 hours per day.
        if (15..=1440).contains(&m) {
            p.day_minutes = m;
        }
    }
    let dm = p.day_minutes;
    if int(root, "MinutesPerWeek").is_some_and(|w| w != dm * 5) || int(root, "DaysPerMonth").is_some_and(|d| d != 20) {
        notes.say("ms-week-length");
    }
    // An empty symbol is a choice too; without one, the currency's code is better than "$".
    match (root.get("CurrencySymbol"), root.get("CurrencyCode")) {
        (Some(c), _) => p.currency = clean(c),
        (None, Some(c)) if !matches!(c, "USD" | "XXX") => p.currency = clean(c),
        _ => {}
    }
    if no(root, "ScheduleFromStart") {
        notes.say("ms-backwards");
    }
    let lost: Vec<&'static str> = [("Subject", "subject"), ("Category", "category"), ("Company", "company"), ("Manager", "manager"), ("Author", "author")].iter().filter(|(k, _)| root.get(k).is_some()).map(|x| x.1).collect();
    if !lost.is_empty() {
        notes.once("ms-document", vec![Arg::Things(lost)]);
    }
    let starts = || task_els.iter().filter(|t| !is_project(t));
    p.start = root
        .get("StartDate")
        .and_then(day_of)
        .or_else(|| starts().filter_map(|t| t.get("Start").and_then(day_of)).min())
        .or_else(|| starts().flat_map(|t| t.all("Baseline")).filter_map(|b| b.get("Start").and_then(day_of)).min())
        .unwrap_or_else(local_today);
    p.status = root.get("StatusDate").and_then(day_of);
    let finish = root.get("FinishDate").and_then(day_of).or_else(|| starts().filter_map(|t| t.get("Finish").and_then(day_of)).max()).unwrap_or(p.start).clamp(p.start, p.start + 366 * 40);
    let span = Span { first: p.start - 366, last: finish + MARGIN };

    // ---- calendars ----
    let cal_els: Vec<&El> = root.child("Calendars").map(|c| c.all("Calendar").collect()).unwrap_or_default();
    let is_base = |c: &El| yes(c, "IsBaseCalendar");
    let by_uid: HashMap<i64, usize> = cal_els.iter().enumerate().rev().filter_map(|(k, c)| int(c, "UID").map(|u| (u, k))).collect();
    let main = int(root, "CalendarUID").and_then(|u| by_uid.get(&u).copied()).or_else(|| cal_els.iter().position(|c| is_base(c)));
    let mut cals: Vec<Option<Cal>> = cal_els.iter().map(|_| None).collect();
    if let Some(m) = main {
        let c = cal_els[m];
        p.week = read_week(&week_days(c), &default_week(), &mut notes).unwrap_or_else(default_week);
        if p.week.iter().all(|h| h.is_empty()) {
            notes.say("ms-no-hours");
            p.week = default_week();
        }
        let (dated, every) = read_exceptions(c, span, &p.week, &mut notes);
        p.exceptions = dated.clone();
        p.recurring = every.clone();
        cals[m] = Some(Cal { week: p.week.clone(), dated, every, name: None });
    }
    let mut taken = HashSet::new();
    for (k, c) in cal_els.iter().enumerate().filter(|(k, c)| Some(*k) != main && is_base(c)) {
        let name = Some(clean(c.get("Name").unwrap_or(""))).filter(|n| !n.is_empty()).unwrap_or_else(|| format!("Calendar {}", c.get("UID").unwrap_or("?")));
        let week = read_week(&week_days(c), &default_week(), &mut notes).unwrap_or_else(default_week);
        if week.iter().all(|h| h.is_empty()) {
            notes.add("ms-calendar-empty", name);
            continue;
        }
        let (dated, every) = read_exceptions(c, span, &week, &mut notes);
        if (&dated, &every) != (&p.exceptions, &p.recurring) {
            let own = !dated.is_empty() || !every.is_empty();
            notes.add(if own { "ms-calendar-holidays" } else { "ms-calendar-shared" }, &name);
        }
        let name = unique(name, &mut taken);
        p.calendars.push(NamedCal { name: name.clone(), week: week.clone() });
        cals[k] = Some(Cal { week, dated, every, name: Some(name) });
    }

    // ---- custom fields ----
    let mut col_of: HashMap<u32, (&'static str, usize)> = HashMap::new();
    for kind in ["Text", "Number", "Date", "Flag", "Cost", "Duration", "Start", "Finish", "Outline Code"] {
        for (n, id) in columns(kind).into_iter().enumerate() {
            col_of.insert(id, (kind, n + 1));
        }
    }
    let field_kind = |kind: &str| match kind {
        "Number" | "Cost" => "number",
        "Date" | "Start" | "Finish" => "date",
        "Flag" => "flag",
        "Outline Code" => "code",
        _ => "text",
    };
    // Field number → (its name here, its column), and the texts of its list by id.
    let mut fields: HashMap<u32, (String, &'static str)> = HashMap::new();
    let mut lists: HashMap<(u32, String), String> = HashMap::new();
    let mut carry_cols: HashMap<u32, usize> = HashMap::new();
    let mut names = HashSet::new();
    for f in root.child("ExtendedAttributes").into_iter().flat_map(|e| e.all("ExtendedAttribute")) {
        let Some(id) = f.get("FieldID").and_then(|x| x.parse::<u32>().ok()) else { continue };
        let alias = f.get("Alias").unwrap_or("");
        if let Some(n) = alias.strip_prefix(CARRY_ALIAS) {
            carry_cols.insert(id, n.trim().parse().unwrap_or(0));
            continue;
        }
        let label = clean_field(if alias.is_empty() { f.get("FieldName").unwrap_or("Field") } else { alias });
        if id >> 20 != 188743680 >> 20 {
            notes.add("ms-people-fields", label);
            continue;
        }
        let kind = col_of.get(&id).map(|c| c.0).unwrap_or(match int(f, "CFType") {
            Some(0) => "Cost",
            Some(1 | 3 | 6) => "Date",
            Some(2) => "Duration",
            Some(4) => "Flag",
            Some(5) => "Number",
            _ => "Text",
        });
        if f.get("Formula").is_some() {
            notes.add("ms-formulas", &label);
        }
        let mut values = vec![];
        for v in f.child("ValueList").into_iter().flat_map(|v| v.all("Value")) {
            let text = clean(v.get("Value").unwrap_or("")).replace(',', " ");
            if !text.is_empty() {
                for key in [v.get("ID"), v.get("ValueGUID"), v.get("FieldGUID")].into_iter().flatten() {
                    lists.insert((id, key.to_string()), text.clone());
                }
                values.push(text);
            }
        }
        if matches!(field_kind(kind), "flag" | "date") {
            values.clear();
        }
        let name = unique(if label.is_empty() { format!("Field {id}") } else { label }, &mut names);
        p.fields.push(FieldDef { name: name.clone(), kind: field_kind(kind).into(), values });
        fields.insert(id, (name, kind));
    }
    for c in root.child("OutlineCodes").into_iter().flat_map(|o| o.all("OutlineCode")) {
        let Some(id) = c.get("FieldID").and_then(|x| x.parse::<u32>().ok()) else { continue };
        let sep = c.child("Masks").and_then(|m| m.child("Mask")).and_then(|m| m.get("Separator")).unwrap_or(".").to_string();
        let vals: Vec<&El> = c.child("Values").map(|v| v.all("Value").collect()).unwrap_or_default();
        let at: HashMap<&str, usize> = vals.iter().enumerate().filter_map(|(k, v)| v.get("ValueID").map(|i| (i, k))).collect();
        let mut values: Vec<String> = vec![];
        for v in &vals {
            let mut path = vec![];
            let mut cur = Some(*v);
            while let Some(e) = cur.filter(|_| path.len() < 20) {
                path.push(e.get("Value").unwrap_or("").to_string());
                cur = e.get("ParentValueID").and_then(|i| at.get(i)).map(|&k| vals[k]);
            }
            path.reverse();
            let text = clean(&path.join(".")).replace(',', " ");
            for key in [v.get("ValueID"), v.get("FieldGUID")].into_iter().flatten() {
                lists.insert((id, key.to_string()), text.clone());
            }
            values.push(text);
        }
        if fields.contains_key(&id) {
            // The list of a text column: MS Project keeps those here too.
            if let Some(f) = p.fields.iter_mut().find(|f| f.name == fields[&id].0) {
                if f.values.is_empty() && matches!(f.kind.as_str(), "text" | "number") {
                    f.values = values;
                }
            }
            continue;
        }
        let label = clean_field(c.get("Alias").or(c.get("FieldName")).unwrap_or("Code"));
        if id >> 20 != 188743680 >> 20 {
            notes.add("ms-people-fields", label);
            continue;
        }
        if sep != "." {
            notes.add("ms-outline-codes", &label);
        }
        let name = unique(if label.is_empty() { format!("Code {id}") } else { label }, &mut names);
        p.fields.push(FieldDef { name: name.clone(), kind: "code".into(), values });
        fields.insert(id, (name, "Outline Code"));
    }
    let mut carry = Carry::default();
    let carried = |el: &El, carry_cols: &HashMap<u32, usize>| -> String {
        let mut parts: Vec<(usize, &str)> = el
            .all("ExtendedAttribute")
            .filter_map(|a| {
                let n = a.get("FieldID").and_then(|x| x.parse().ok()).and_then(|id: u32| carry_cols.get(&id))?;
                Some((*n, a.get("Value")?.strip_prefix('{')?.strip_suffix('}')?))
            })
            .collect();
        parts.sort_by_key(|x| x.0);
        parts.iter().map(|x| x.1).collect()
    };
    // What didn't fit in the columns.
    let mut spilled: HashMap<&str, &str> = root.all("?rplan").filter_map(|e| e.text.trim_end().split_once(' ')).collect();
    carry.whole = spilled.remove("*").unwrap_or("").to_string();
    carry.head = spilled.remove("p").unwrap_or("").to_string();

    // ---- people, materials and costs ----
    let mut res_at: HashMap<i64, usize> = HashMap::new();
    let mut res_names = HashSet::new();
    for r in root.child("Resources").into_iter().flat_map(|r| r.all("Resource")) {
        let Some(uid) = int(r, "UID") else { continue };
        let unassigned = uid == -65535 || (uid == 0 && matches!(r.get("Name"), None | Some("Unassigned")));
        if yes(r, "IsNull") || unassigned || res_at.contains_key(&uid) {
            continue;
        }
        let raw = r.get("Name").unwrap_or("");
        let mut label = clean(raw).replace([',', '[', ']'], " ").trim().to_string();
        if label != raw.trim() {
            notes.add("ms-characters", raw.trim());
        }
        if label.is_empty() {
            label = format!("Resource {uid}");
        }
        let name = unique(label.clone(), &mut res_names);
        if name != label {
            notes.add("ms-same-name", &name);
        }
        let mut res = Resource::new(&name);
        res.kind = match int(r, "Type") {
            _ if yes(r, "IsCostResource") => ResKind::Cost,
            Some(0) => ResKind::Material,
            Some(2) => ResKind::Cost,
            _ => ResKind::Work,
        };
        res.rate = num(r, "StandardRate").unwrap_or(0.0);
        res.overtime = num(r, "OvertimeRate").unwrap_or(0.0);
        res.per_use = money(r, "CostPerUse").unwrap_or(0.0);
        for (to, k) in [(&mut res.unit, "MaterialLabel"), (&mut res.group, "Group"), (&mut res.initials, "Initials"), (&mut res.email, "EmailAddress"), (&mut res.note, "Notes")] {
            let text = r.get(k).unwrap_or("");
            if k == "Notes" && text.contains('\n') {
                notes.say("ms-note-lines");
            }
            *to = clean(&text.replace("\r\n", " "));
        }
        for k in ["Code", "HyperlinkAddress"] {
            if let Some(v) = r.get(k) {
                notes.add("ms-people-details", format!("{name} ({v})"));
            }
        }
        res.accrue = match int(r, "AccrueAt") {
            Some(1) => Accrue::Start,
            Some(2) => Accrue::End,
            _ => Accrue::Prorated,
        };
        let percent = |u: f64| (u * 100.0).round().clamp(0.0, 1e6) as u32;
        res.capacity = num(r, "MaxUnits").map(percent).filter(|&u| u > 0).unwrap_or(100);

        // Availability by date. Times when somebody isn't available at all are days off.
        let mut periods: Vec<(i64, i64, u32)> = r
            .child("AvailabilityPeriods")
            .into_iter()
            .flat_map(|a| a.all("AvailabilityPeriod"))
            .map(|a| (a.get("AvailableFrom").and_then(day_of).unwrap_or(i64::MIN), a.get("AvailableTo").and_then(day_of).unwrap_or(i64::MAX), num(a, "AvailableUnits").map_or(100, percent)))
            .collect();
        periods.sort();
        if !periods.is_empty() {
            let mut away: Vec<(i64, i64)> = vec![];
            let mut next = i64::MIN;
            let mut base: Option<u32> = None;
            for &(from, to, units) in &periods {
                // 1984 and 2049 are how these files say "always".
                if from > next && from > span.first {
                    away.push((next.max(span.first), from - 1));
                }
                if units == 0 {
                    away.push((from.max(span.first), to.min(span.last)));
                } else if base.is_none() {
                    base = Some(units);
                    res.capacity = units;
                } else if res.capacity_on(from) != units {
                    res.caps.push((from, units));
                }
                next = next.max(to.saturating_add(1));
            }
            if next < span.last {
                away.push((next.max(span.first), span.last));
            }
            away.retain(|(a, b)| a <= b);
            if !away.is_empty() {
                notes.add("ms-not-available", &name);
                res.off.extend(away);
            }
        }
        // Rates by date: only the first table (A) has a place here.
        let mut rates: Vec<(i64, &El)> = vec![];
        for x in r.child("Rates").into_iter().flat_map(|x| x.all("Rate")) {
            if int(x, "RateTable").unwrap_or(0) == 0 {
                rates.push((x.get("RatesFrom").and_then(day_of).unwrap_or(i64::MIN), x));
            } else if num(x, "StandardRate").unwrap_or(0.0) != 0.0 {
                notes.add("ms-rate-table", &name);
            }
        }
        rates.sort_by_key(|x| x.0);
        if let Some((_, x)) = rates.first() {
            res.rate = num(x, "StandardRate").unwrap_or(res.rate);
            for (day, y) in &rates[1..] {
                res.rates.push((*day, num(y, "StandardRate").unwrap_or(0.0)));
                if num(y, "OvertimeRate") != num(x, "OvertimeRate") || num(y, "CostPerUse") != num(x, "CostPerUse") {
                    notes.add("ms-rate-one", &name);
                }
            }
            res.overtime = num(x, "OvertimeRate").unwrap_or(res.overtime);
            res.per_use = money(x, "CostPerUse").unwrap_or(res.per_use);
        }

        // Their own calendar, over the one it is based on.
        if let Some(&k) = int(r, "CalendarUID").and_then(|u| by_uid.get(&u)).filter(|k| Some(**k) != main) {
            let c = cal_els[k];
            let below = if is_base(c) { Some(k) } else { int(c, "BaseCalendarUID").and_then(|u| by_uid.get(&u).copied()) };
            let below = below.and_then(|k| cals[k].as_ref());
            let mut week = below.map_or(&p.week, |b| &b.week).clone();
            if let Some(b) = below.filter(|b| b.name.is_some()) {
                let mut far: Vec<Exception> = b.dated.clone();
                far.extend(expand_recurring(&b.every, civil_from_days(span.first).0..=civil_from_days(span.last).0));
                res.off.extend(far.iter().filter(|e| e.hours.is_empty() && !p.exceptions.contains(e) && !p.recurring.iter().any(|r| r.name == e.name)).map(|e| (e.from, e.to)));
            }
            if !is_base(c) {
                week = read_week(&week_days(c), &week, &mut notes).unwrap_or(week);
                let (dated, every) = read_exceptions(c, span, &week, &mut notes);
                let all: Vec<Exception> = expand_recurring(&every, civil_from_days(span.first).0..=civil_from_days(span.last).0).into_iter().chain(dated).collect();
                if all.iter().any(|e| !e.hours.is_empty()) {
                    notes.add("ms-extra-days", &name);
                }
                res.off.extend(all.iter().filter(|e| e.hours.is_empty()).map(|e| (e.from, e.to)));
            }
            if week.iter().all(|h| h.is_empty()) {
                notes.add("ms-person-no-hours", &name);
            } else if week != p.week {
                res.week = Some(week);
            }
        }
        res_at.insert(uid, p.resources.len());
        let own = carried(r, &carry_cols);
        carry.res.push(if own.is_empty() { spilled.get(format!("r{uid}").as_str()).unwrap_or(&"").to_string() } else { own });
        p.resources.push(res);
    }

    // ---- who works on what ----
    let mut on_task: HashMap<i64, Vec<RawAsg>> = HashMap::new();
    // When work is done on each task, from the hours day by day.
    let mut worked: HashMap<i64, Vec<(i64, i64)>> = HashMap::new();
    for a in root.child("Assignments").into_iter().flat_map(|a| a.all("Assignment")) {
        let Some(tu) = int(a, "TaskUID") else { continue };
        for d in a.all("TimephasedData").filter(|d| matches!(int(d, "Type"), Some(1..=3))) {
            if let (Some(from), Some(to)) = (d.get("Start").and_then(when), d.get("Finish").and_then(when)) {
                if to > from && d.get("Value").is_some_and(|v| parse_iso_dur(v, dm) > 0) {
                    worked.entry(tu).or_default().push((from, to));
                }
            }
        }
        let Some(&res) = int(a, "ResourceUID").and_then(|u| res_at.get(&u)) else { continue };
        if int(a, "CostRateTable").unwrap_or(0) != 0 {
            notes.add("ms-rate-table", &p.resources[res].name);
        }
        let work = a.get("Work").map(|w| parse_iso_dur(w, dm).max(0));
        let raw = RawAsg {
            res,
            units: num(a, "Units").filter(|u| *u >= 0.0).unwrap_or(1.0),
            work,
            overtime: a.get("OvertimeWork").map_or(0, |w| parse_iso_dur(w, dm)).clamp(0, work.unwrap_or(0)),
            delay: tenths(a, "Delay").max(0),
            contour: int(a, "WorkContour").unwrap_or(0),
            cost: money(a, "Cost").unwrap_or(0.0),
            fixed_material: !no(a, "HasFixedRateUnits"),
        };
        let list = on_task.entry(tu).or_default();
        match list.iter_mut().find(|x| x.res == res) {
            // One line per person here: the same person twice adds up.
            Some(x) => {
                notes.add("ms-twice", &p.resources[res].name);
                x.units += raw.units;
                x.cost += raw.cost;
                x.overtime += raw.overtime;
                x.work = x.work.zip(raw.work).map(|(a, b)| a + b);
            }
            None => list.push(raw),
        }
    }

    // ---- tasks ----
    // Tasks that stand for a task of another project, by UID.
    let external: HashMap<i64, (String, u32)> = task_els
        .iter()
        .filter(|t| yes(t, "ExternalTask"))
        .filter_map(|t| {
            let (file, id) = cross_project(t.get("ExternalTaskProject")?)?;
            Some((int(t, "UID")?, (file.to_string(), id)))
        })
        .collect();
    let valid = |t: &El| int(t, "UID").filter(|u| (1..=u32::MAX as i64).contains(u)).map(|u| u as u32);
    let mut next = task_els.iter().filter_map(|t| valid(t)).filter(|u| *u < u32::MAX / 2).max().unwrap_or(0);
    let mut used: HashSet<u32> = HashSet::new();
    let mut id_of: HashMap<i64, u32> = HashMap::new();
    let mut raws: Vec<RawTask> = vec![];
    let mut kept: Vec<&El> = vec![];
    for t in &task_els {
        if is_project(t) {
            let own = carried(t, &carry_cols);
            if !own.is_empty() {
                carry.head = own;
            }
            continue;
        }
        if yes(t, "IsNull") || (t.get("Name").is_none() && t.get("Duration").is_none() && t.get("Start").is_none()) {
            continue;
        }
        let uid = int(t, "UID");
        if uid.is_some_and(|u| external.contains_key(&u)) {
            continue;
        }
        let id = valid(t).filter(|u| !used.contains(u)).unwrap_or_else(|| {
            if uid.is_some_and(|u| id_of.contains_key(&u)) {
                notes.add("ms-same-number", clean(t.get("Name").unwrap_or("Untitled")));
            }
            next += 1;
            next
        });
        used.insert(id);
        if let Some(u) = uid {
            id_of.entry(u).or_insert(id);
        }
        kept.push(t);
        let level = int(t, "OutlineLevel").or_else(|| t.get("OutlineNumber").map(|n| n.split('.').count() as i64)).unwrap_or(1).clamp(1, 1000) as usize - 1;
        let raw_name = t.get("Name").unwrap_or("Untitled");
        let mut task = Task::new(id, &clean(raw_name), dm);
        if raw_name.contains(['|', ';']) {
            notes.add("ms-characters", raw_name);
        }
        task.level = level;
        p.tasks.push(task);
        let own = carried(t, &carry_cols);
        carry.tasks.push(if own.is_empty() { uid.and_then(|u| spilled.get(format!("t{u}").as_str())).unwrap_or(&"").to_string() } else { own });
    }
    p.normalize();
    let summary = p.summary_flags();
    let parents = p.parents();
    let mut extra: Vec<(&str, usize, String)> = vec![];
    for (i, t) in kept.iter().enumerate() {
        let label = format!("{} {}", p.tasks[i].id, p.tasks[i].name);
        let date = |k: &str| t.get(k).and_then(when);
        let (start, finish) = (date("Start"), date("Finish"));
        let format = int(t, "DurationFormat");
        let elapsed = !summary[i] && elapsed_format(format);
        let dur = match t.get("Duration") {
            Some(d) => parse_iso_dur(d, dm).max(0),
            None if yes(t, "Milestone") => 0,
            None => match (start, finish) {
                (Some(a), Some(b)) => p.calendar()?.work_between(a, b).clamp(0, MAX_MINS),
                _ => dm,
            },
        };
        let mut raw = RawTask {
            summary: summary[i],
            start,
            finish,
            dur,
            work: t.get("Work").map_or(0, |w| parse_iso_dur(w, dm)).max(0),
            effort: int(t, "Type") == Some(2) || (yes(t, "EffortDriven") && int(t, "Type") == Some(0)),
            units: int(t, "Type") == Some(0),
            actual_cost: money(t, "ActualCost"),
            leveling: tenths(t, "LevelingDelay").max(0),
        };
        if yes(t, "Estimated") || estimated_format(format) {
            notes.add("ms-estimated", &label);
        }
        if yes(t, "Milestone") && dur > 0 && !summary[i] {
            notes.add("ms-long-milestone", &label);
        }
        let task = &mut p.tasks[i];
        task.elapsed = elapsed;
        task.dur = if summary[i] { dm } else { dur };
        task.cost = money(t, "FixedCost").unwrap_or(0.0);
        let note = t.get("Notes").unwrap_or("");
        if note.contains('\n') {
            notes.say("ms-note-lines");
        }
        task.note = clean(&note.replace("\r\n", " "));
        if let Some(c) = int(t, "ConstraintType") {
            const CODES: [&str; 8] = ["asap", "alap", "mso", "mfo", "snet", "snlt", "fnet", "fnlt"];
            task.constraint = CODES.get(c.max(0) as usize).and_then(|c| Constraint::from_code(c, date("ConstraintDate"))).unwrap_or(Constraint::Asap);
        }
        task.deadline = t.get("Deadline").and_then(day_of);
        task.priority = int(t, "Priority").unwrap_or(500).clamp(0, 1000) as u32;
        task.inactive = no(t, "Active");
        if let Some(c) = int(t, "CalendarUID").and_then(|u| by_uid.get(&u)).filter(|k| Some(**k) != main) {
            match cals[*c].as_ref().and_then(|c| c.name.clone()) {
                Some(n) => task.cal = Some(n),
                None => notes.add("ms-task-calendar", &label),
            }
        }
        if let Some(f) = t.get("SubprojectName").filter(|_| t.get("IsSubproject").is_none() || yes(t, "IsSubproject")) {
            let file = plan_file(f);
            if file != f.trim() {
                notes.add("ms-sub", format!("{f} → {file}"));
            }
            task.sub = Some(file);
        }
        if !summary[i] {
            task.pct = num(t, "PercentComplete").unwrap_or(0.0).round().clamp(0.0, 100.0) as u8;
            task.actual_start = date("ActualStart");
            task.actual_finish = date("ActualFinish");
            if yes(t, "Manual") {
                task.manual = date("ManualStart").or(start);
                if task.manual.is_none() {
                    notes.add("ms-manual-undated", &label);
                }
            }
        } else {
            if yes(t, "Manual") {
                notes.add("ms-manual-summary", &label);
            }
            raw.leveling = 0;
        }
        if yes(t, "IgnoreResourceCalendar") && task.cal.is_none() {
            notes.add("ms-ignored-calendars", &label);
        }
        for (k, field) in [("Contact", "Contact"), ("HyperlinkAddress", "Link")] {
            if let Some(v) = t.get(k) {
                extra.push((field, i, clean(v)));
            }
        }
        if let (Some(w), Some(n)) = (t.get("WBS"), t.get("OutlineNumber")) {
            if w != n {
                extra.push(("WBS", i, clean(w)));
            }
        }

        // Links. The predecessor's number is looked up; what can't be linked is said below.
        for l in t.all("PredecessorLink") {
            let kind = match int(l, "Type") {
                Some(0) => Link::FF,
                Some(2) => Link::SF,
                Some(3) => Link::SS,
                _ => Link::FS,
            };
            let format = int(l, "LagFormat");
            let lag = tenths(l, "LinkLag");
            let pct = matches!(format, Some(19 | 20 | 51 | 52)).then(|| num(l, "LinkLag").map_or(0, |x| (if old { x / 10.0 } else { x }).round().clamp(-10000.0, 10000.0) as i32));
            if matches!(format, Some(20 | 52)) {
                notes.add("ms-lag-elapsed", &label);
            }
            let pred = int(l, "PredecessorUID");
            let other = l.get("CrossProjectName").filter(|_| !no(l, "CrossProject")).and_then(cross_project).map(|(f, id)| (f.to_string(), id)).or_else(|| pred.and_then(|u| external.get(&u).cloned()));
            if let Some((f, id)) = other {
                let file = plan_file(&f).replace([',', '#'], " ");
                if file != f.trim() {
                    notes.add("ms-cross", format!("{f} → {file}"));
                }
                if pct.is_some() || (elapsed_format(format) && lag != 0) {
                    notes.add("ms-cross-lag", &label);
                }
                p.tasks[i].xdeps.push(XDep { file, id, kind, lag: if pct.is_some() { 0 } else { lag } });
                continue;
            }
            let Some(&id) = pred.and_then(|u| id_of.get(&u)) else {
                notes.add("ms-links-missing", &label);
                continue;
            };
            p.tasks[i].deps.push(Dep { id, kind, lag: if pct.is_some() { 0 } else { lag }, elapsed: pct.is_none() && lag != 0 && elapsed_format(format), pct });
        }

        for b in t.all("Baseline") {
            let n = int(b, "Number").unwrap_or(0);
            if let (true, Some(s), Some(f)) = ((0..BASELINES as i64).contains(&n), b.get("Start").and_then(when), b.get("Finish").and_then(when)) {
                p.tasks[i].baselines[n as usize] = Some(Baseline { start: s, finish: f, cost: money(b, "Cost").unwrap_or(0.0), work: b.get("Work").map_or(0, |w| parse_iso_dur(w, dm)) });
            }
        }

        // Custom fields, in the order the project lists them.
        let mut values: Vec<(usize, String, String)> = vec![];
        for a in t.children.iter().filter(|a| a.name == "ExtendedAttribute" || a.name == "OutlineCode") {
            let Some(id) = a.get("FieldID").and_then(|x| x.parse::<u32>().ok()).filter(|id| !carry_cols.contains_key(id)) else { continue };
            let listed = || [a.get("ValueGUID"), a.get("ValueID")].into_iter().flatten().find_map(|k| lists.get(&(id, k.to_string())).cloned());
            let Some(raw) = a.get("Value").map(str::to_string).or_else(listed) else { continue };
            if !fields.contains_key(&id) {
                // Used but never described: MS Project's own name for the column.
                let Some(&(kind, n)) = col_of.get(&id) else {
                    notes.add("ms-unknown-fields", id.to_string());
                    continue;
                };
                let name = unique(format!("{kind}{n}"), &mut names);
                p.fields.push(FieldDef { name: name.clone(), kind: field_kind(kind).into(), values: vec![] });
                fields.insert(id, (name, kind));
            }
            let (name, kind) = &fields[&id];
            let v = match *kind {
                "Flag" => if matches!(raw.as_str(), "1" | "true" | "Yes") { "yes".into() } else { continue },
                "Number" => parse_num(&raw).map_or(raw, fmt_num),
                "Cost" => parse_num(&raw).map_or(raw, |v| fmt_num(v / 100.0)),
                "Date" | "Start" | "Finish" => when(&raw).map_or(raw, |d| if d.rem_euclid(DAY) == 0 { fmt_date(d.div_euclid(DAY)) } else { fmt_datetime(d) }),
                "Duration" => fmt_dur_e(parse_iso_dur(&raw, dm), elapsed_format(int(a, "DurationFormat")), dm),
                _ => clean(&raw),
            };
            let at = p.fields.iter().position(|f| f.name == *name).unwrap_or(0);
            if !v.is_empty() && !values.iter().any(|x| x.0 == at) {
                values.push((at, name.clone(), v));
            }
        }
        values.sort_by_key(|v| v.0);
        p.tasks[i].fields = values.into_iter().map(|v| (v.1, v.2)).collect();
        raws.push(raw);
    }
    for (field, i, v) in extra {
        // Things rplan has no column for become custom fields, so they aren't lost.
        let name = if p.fields.iter().any(|f| f.name == field) && !notes.0.iter().any(|n| n.1.iter().any(|w| w == field)) { format!("{field} (MS Project)") } else { field.to_string() };
        if !p.fields.iter().any(|f| f.name == name) {
            p.fields.push(FieldDef { name: name.clone(), kind: "text".into(), values: vec![] });
        }
        notes.add("ms-columns", field);
        p.tasks[i].fields.push((name, v));
    }
    for i in 0..p.tasks.len() {
        if std::iter::successors(parents[i], |&j| parents[j]).any(|j| p.tasks[j].inactive) {
            p.tasks[i].inactive = false;
        }
    }

    // ---- what needs the whole project ----
    for (t, el) in kept.iter().enumerate() {
        let list = int(el, "UID").filter(|u| id_of.get(u) == Some(&p.tasks[t].id)).and_then(|u| on_task.get(&u));
        settle(&mut p, t, &raws[t], list.map_or(&[], |v| v), &mut notes);
    }
    untangle(&mut p, &mut notes);
    let cals = calendars(&p)?;
    for (i, raw) in raws.iter().enumerate() {
        let hours = plain_hours(&p, &p.tasks[i]);
        let t = &mut p.tasks[i];
        // 08:00 on a day that starts at 08:00 is simply that day.
        if let Some(d) = t.constraint.date() {
            let (open, close) = day_edges(&cals.base, d.div_euclid(DAY));
            let at = d.rem_euclid(DAY);
            let whole = match t.constraint {
                Constraint::Mfo(_) | Constraint::Fnet(_) | Constraint::Fnlt(_) => at == close,
                _ => at == open && hours,
            };
            if whole {
                t.constraint = Constraint::from_code(t.constraint.code(), Some(d - at)).unwrap();
            }
        }
        t.delay = match raw.start {
            Some(s) if !old && !t.elapsed => cals.task[i].work_between(s - raw.leveling, s).max(0),
            _ => raw.leveling,
        };
    }
    let mut s = schedule(&p)?;
    let mut paused = false;
    for (i, el) in kept.iter().enumerate() {
        let (Some(a), Some(b)) = (raws[i].start, raws[i].finish) else { continue };
        let t = &p.tasks[i];
        if raws[i].summary || t.elapsed || raws[i].dur == 0 || s.tasks[i].ef == b || b - a > MAX_MINS {
            continue;
        }
        let tc = &*cals.task[i];
        if tc.work_between(a, b) <= raws[i].dur {
            continue;
        }
        let Some(work) = int(el, "UID").and_then(|u| worked.get(&u)) else { continue };
        let (d0, d1) = (a.div_euclid(DAY), (b - 1).div_euclid(DAY));
        let mut busy: HashSet<i64> = HashSet::new();
        for &(x, y) in work {
            busy.extend((x.max(a).div_euclid(DAY)..=(y.min(b) - 1).div_euclid(DAY)).filter(|d| tc.work_between(x.max(d * DAY), y.min((d + 1) * DAY)) > 0));
        }
        let mut gaps: Vec<(i64, i64)> = vec![];
        let mut open = false;
        for d in d0..=d1 {
            if tc.work_between(a.max(d * DAY), b.min((d + 1) * DAY)) == 0 {
                continue;
            }
            if busy.contains(&d) {
                open = false;
            } else if open {
                gaps.last_mut().unwrap().1 = d;
            } else {
                gaps.push((d, d));
                open = true;
            }
        }
        if !gaps.is_empty() {
            p.tasks[i].splits = gaps;
            paused = true;
        }
    }
    if paused {
        s = schedule(&p)?;
    }
    // rplan moves unfinished work past the status date; MS Project only does when told to.
    // The dates in the file matter more than the status date.
    let day = |t: i64| t.div_euclid(DAY);
    let moved = |raw: &RawTask, sc: &Sched| match (raw.start, raw.finish) {
        (Some(a), Some(b)) if !raw.summary && !sc.inactive => day(a) != day(sc.es) || day((b - 1).max(a)) != day((sc.ef - 1).max(sc.es)),
        _ => false,
    };
    let count = |s: &Schedule| raws.iter().zip(&s.tasks).filter(|(r, t)| moved(r, t)).count();
    if let (Some(d), true) = (p.status, count(&s) > 0) {
        p.status = None;
        let without = schedule(&p)?;
        if count(&without) < count(&s) {
            notes.once("ms-status-date", vec![fmt_date(d).into()]);
            s = without;
        } else {
            p.status = Some(d);
        }
    }
    for (i, raw) in raws.iter().enumerate() {
        if raw.summary {
            continue;
        }
        let (t, sc) = (&mut p.tasks[i], &s.tasks[i]);
        // Files always have an actual cost. It's only news if it isn't what the progress costs.
        if let Some(c) = raw.actual_cost {
            t.actual_cost = Some(c).filter(|c| (c - sc.ac).abs() > 0.02 + sc.ac.abs() * 0.001);
        }
        if let (Some(a), Some(b)) = (raw.start, raw.finish) {
            if moved(raw, sc) {
                notes.add("ms-other-dates", format!("{} {} {} – {} ({} – {})", t.id, t.name, fmt_date(day(sc.es)), fmt_date(day(sc.ef)), fmt_date(day(a)), fmt_date(day(b))));
            }
        }
    }
    let p = Project::parse(&p.serialize()).map_err(|e| format!("the project was read but can't be kept as a plan ({e})"))?;
    Ok((p, notes.list(), carry))
}

/// Puts people on a task so that both the hours and the length are the file's.
fn settle(p: &mut Project, i: usize, raw: &RawTask, list: &[RawAsg], notes: &mut Notes) {
    let label = format!("{} {}", p.tasks[i].id, p.tasks[i].name);
    let mut t = std::mem::replace(&mut p.tasks[i], Task::new(0, "", 0));
    let mut people: Vec<usize> = vec![];
    let mut hours: Vec<Option<i64>> = vec![];
    for a in list {
        let r = &p.resources[a.res];
        let mut w = Assign::person(&r.name, 100);
        match r.kind {
            ResKind::Work => {
                let (contour, average) = match a.contour {
                    1..=7 if a.contour != 3 => Contour::ALL.into_iter().map(|c| (c, contour_code(c))).find(|(_, k)| k.0 as i64 == a.contour).map_or((Contour::Flat, 1.0), |(c, k)| (c, k.1)),
                    0 => (Contour::Flat, 1.0),
                    k => {
                        notes.add(if k == 3 { "ms-double-peak" } else { "ms-by-day" }, &label);
                        // Their average, not the peak.
                        let regular = a.work.unwrap_or(0) - a.overtime;
                        let part = (raw.dur - a.delay).max(1) as f64 * a.units;
                        (Contour::Flat, if regular > 0 && part > 0.0 { (regular as f64 / part).min(1.0) } else { 1.0 })
                    }
                };
                let units = (a.units * average * 100.0).round();
                if units > 1000.0 {
                    notes.add("ms-percent", &label);
                }
                w.units = units.clamp(1.0, 1000.0) as u32;
                w.amount = w.units as f64;
                w.contour = contour;
                w.delay = a.delay;
                people.push(t.who.len());
                hours.push(a.work.map(|w| w - a.overtime));
            }
            // Materials: units are the quantity, unless they are used up "per day".
            ResKind::Material => {
                w.form = Form::Qty;
                w.amount = a.units;
                if !a.fixed_material {
                    w.amount = a.work.map_or(a.units, |x| x as f64 / 60.0);
                    notes.add("ms-materials", &label);
                }
            }
            ResKind::Cost => {
                w.form = Form::Money;
                w.amount = a.cost;
            }
        }
        t.who.push(w);
    }
    if raw.summary {
        if !list.is_empty() {
            notes.add("ms-summary-people", &label);
        }
        p.tasks[i] = t;
        return;
    }
    let overtime: Vec<i64> = list.iter().filter(|a| p.resources[a.res].kind == ResKind::Work).map(|a| a.overtime).collect();
    let total: i64 = overtime.iter().sum();
    if total > 0 {
        t.overtime = (total as f64 / overtime.len() as f64).round() as i64;
        if overtime.iter().any(|o| *o != t.overtime) {
            notes.add("ms-overtime", &label);
        }
    }
    let delays: Vec<i64> = people.iter().map(|&k| t.who[k].delay).collect();
    let close = |t: &Task, p: &Project| t.sub.is_some() || (effective_duration(p, t) - raw.dur).abs() <= 1;
    // Each person's own hours are only written if they aren't what the length and units give.
    let own = |t: &mut Task, p: &Project| {
        let base = base_duration(p, t);
        for (n, &k) in people.iter().enumerate() {
            let a = &mut t.who[k];
            a.work = hours[n].filter(|h| raw.dur > 0 && (base * a.units as i64 / 100 - h).abs() > 1);
        }
    };
    t.dur = raw.dur;
    if raw.effort && raw.work > 0 {
        t.work = Some(raw.work);
        t.fixed_units = raw.units;
        own(&mut t, p);
    }
    if t.work.is_none() || !close(&t, p) {
        t.fixed_units = false;
        if t.work.take().is_some() {
            notes.add("ms-fixed-duration", &label);
        }
        // The file's length includes people's late starts, which rplan adds to the duration.
        let mut lengths = vec![raw.dur];
        lengths.extend(delays.iter().filter(|d| **d > 0 && **d < raw.dur).map(|d| raw.dur - d));
        lengths.dedup();
        let mut best = (true, usize::MAX, raw.dur);
        for d in lengths {
            t.dur = d;
            own(&mut t, p);
            best = best.min((!close(&t, p), people.iter().filter(|&&k| t.who[k].work.is_some()).count(), d));
        }
        t.dur = best.2;
        own(&mut t, p);
    }
    if !close(&t, p) && raw.dur > 0 {
        // A person whose hours don't reach the end (or go past it) works evenly over their part.
        let mut order: Vec<usize> = (0..people.len()).collect();
        order.sort_by_key(|&n| -t.who[people[n]].work.unwrap_or(i64::MAX));
        for n in order {
            let k = people[n];
            let part = raw.dur - delays[n];
            let Some(h) = hours[n] else { continue };
            let late = part <= 0;
            let a = &mut t.who[k];
            if late {
                a.delay = 0;
            }
            let part = if late { raw.dur } else { part };
            a.units = ((h * 100) as f64 / part as f64).ceil().clamp(1.0, 1000.0) as u32;
            a.amount = a.units as f64;
            a.work = (a.delay > 0 || h * 100 != a.units as i64 * part).then_some(h);
            if !close(&t, p) && t.who[k].delay == 0 {
                t.who[k].work = None;
            }
            notes.add("ms-adapted", &label);
            if close(&t, p) {
                break;
            }
        }
    }
    p.tasks[i] = t;
}

/// Takes out the links rplan refuses: to a task's own summary or subtasks, and loops.
fn untangle(p: &mut Project, notes: &mut Notes) {
    let parents = p.parents();
    let at: HashMap<u32, usize> = p.tasks.iter().enumerate().map(|(i, t)| (t.id, i)).collect();
    let above = |a: usize, b: usize| std::iter::successors(parents[b], |&j| parents[j]).any(|j| j == a);
    for i in 0..p.tasks.len() {
        let label = format!("{} {}", p.tasks[i].id, p.tasks[i].name);
        p.tasks[i].deps.retain(|d| {
            let ok = at.get(&d.id).is_some_and(|&j| j != i && !above(j, i) && !above(i, j));
            if !ok {
                notes.add("ms-own-summary", &label);
            }
            ok
        });
    }
    // Every round takes out one link of a loop; real files have none or one.
    for _ in 0..1000 {
        let Err(e) = schedule(p) else { return };
        let Some((_, ids)) = e.split_once("in a loop: ") else { return };
        let ids: HashSet<u32> = ids.split(", ").filter_map(|x| x.parse().ok()).collect();
        let mut hit = None;
        'find: for i in (0..p.tasks.len()).rev() {
            // A summary's links hold back its subtasks too.
            let waits = ids.contains(&p.tasks[i].id) || ids.iter().any(|x| above(i, at[x]));
            for (k, d) in p.tasks[i].deps.iter().enumerate().filter(|_| waits) {
                if ids.contains(&d.id) || ids.iter().any(|x| above(at[&d.id], at[x])) {
                    hit = Some((i, k));
                    break 'find;
                }
            }
        }
        let Some((i, k)) = hit else { return };
        let d = p.tasks[i].deps.remove(k);
        notes.add("ms-loop", format!("{} → {}", d.id, p.tasks[i].id));
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    const RICH: &str = include_str!("../tests/fixtures/rich.plan");
    const MS_PROJECT: &str = include_str!("../tests/fixtures/msproject.xml");

    fn plan(s: &str) -> Project {
        Project::parse(s).unwrap()
    }

    /// What other programs see: the file without rplan's carried copy.
    fn standard_part(p: &Project) -> (Project, Vec<Note>) {
        let pr = Prep::new(p).unwrap();
        let xml = write_xml(p, &schedule_prep(&pr), &pr.cals, &p.all_resources(), &Carry::default());
        let (q, notes, carry) = read_project(&parse_xml(&xml).unwrap()).unwrap();
        assert!(carry.is_empty());
        (q, notes)
    }

    fn dates(p: &Project) -> Vec<(i64, i64)> {
        schedule(p).unwrap().tasks.iter().map(|t| (t.es, t.ef)).collect()
    }

    fn round_trip(p: &Project) -> String {
        let xml = export(p).unwrap();
        assert!(!xml.contains("<?rplan *"), "the pieces should be enough:\n{}", p.serialize());
        let (q, notes) = import_with_notes(&xml).unwrap();
        assert_eq!(q.serialize(), p.serialize());
        assert!(notes.is_empty(), "{notes:?}\n{}", p.serialize());
        assert_eq!(dates(&q), dates(p));
        xml
    }

    struct Rnd(u64);
    impl Rnd {
        fn n(&mut self, n: i64) -> i64 {
            self.0 = self.0.wrapping_mul(6364136223846793005).wrapping_add(1442695040888963407);
            ((self.0 >> 33) as i64).rem_euclid(n)
        }
        fn one(&mut self, k: i64) -> bool {
            self.n(k) == 0
        }
        fn pick<'a>(&mut self, v: &[&'a str]) -> &'a str {
            v[self.n(v.len() as i64) as usize]
        }
        fn date(&mut self) -> String {
            fmt_date(parse_date("2026-11-02").unwrap() + self.n(60))
        }
        fn time(&mut self) -> String {
            format!("{}T{}", self.date(), self.pick(&["08:00", "09:30", "13:00", "17:00", "00:00", "22:15"]))
        }
    }

    /// A project with a bit of everything the format has.
    fn random_plan(seed: u64) -> String {
        let mut r = Rnd(seed);
        let mut s = format!("project {}\nstart {}\n", r.pick(&["Plain", "Año & <Niño> \"x\"", "Ends in.xml", "50% ^ {odd}?>"]), r.date());
        for (k, line) in [
            "currency €", "currency COP", "pool team.plan", "dayhours 7.5", "dayhours 24", "week Mon-Thu 08:00-12:00 13:00-17:00\nweek Fri 07:00-12:00\nweek Sat,Sun off",
            "week Mon-Sun 00:00-24:00", "week Mon-Fri 06:00-07:00 08:00-09:00 10:00-11:00 12:00-13:00 14:00-15:00 16:00-17:00",
            "holiday 2026-11-26 Thanksgiving", "holiday 2026-12-24..2026-12-31 Winter break\nholiday 2026-12-01", "workday 2026-12-05 09:00-13:00 Release", "workday 2026-11-28..2026-11-29 22:00-24:00",
            "holiday every 12-25 observed Christmas", "holiday every 12-08 Day", "holiday every 3rd Mon Jan MLK", "holiday every last Fri Nov", "holiday every 5th Mon Nov Fifth", "holiday every easter-2 Good Friday", "holiday every 02-29 Leap",
            "leveling slack split order=id", "leveling order=priority", "risk default 90%-130%", "risk default 80%-150% correlation 30%",
        ]
        .iter()
        .enumerate()
        {
            if r.one(4) {
                s += &format!("{line}\n");
            }
            if k == 1 && r.one(3) {
                s += &format!("status {}\n", r.date());
            }
        }
        s += "calendar Night | week Mon-Fri 22:00-24:00 | week Sat,Sun off\ncalendar Standard | week Mon-Sat 10:00-14:00 | week Sun off\n";
        for name in ["Ana", "Bo", "Cy Dee/2"] {
            s += &format!("resource {name}");
            for f in ["rate 85.5", "capacity 50", "peruse 20.25", "overtime 120", "rate 95 from 2026-12-01 | rate 97.125 from 2027-01-01", "capacity 40 from 2026-12-01 | capacity 130 from 2027-02-01", "accrue end", "accrue start", "group Eng/Back", "initials A&B", "email a@example.com", "note Lead = <b>", "week Mon-Wed 08:00-17:00 | week Thu-Sun off", "off 2026-11-20..2026-11-22, 2026-12-01"] {
                if r.one(4) {
                    s += &format!(" | {f}");
                }
            }
            s += "\n";
        }
        s += "resource Cement | type material | unit bags | rate 9.5\nresource Paint | type material | rate 3 | peruse 5 | rate 4 from 2026-12-01\nresource Travel | type cost\n";
        s += "field Region | text\nfield Size | number\nfield Due | date\nfield Ok | flag\nfield Dept | code | Eng, Eng.Backend, Sales\nfield Pick | text | One, Two\n";
        let count = 1 + r.n(14);
        let mut level = 0;
        let mut open: Vec<(i64, u32)> = vec![];
        for i in 1..=count {
            let id = if i == 3 && r.one(6) { 0 } else { (i * 7 % 101) as u32 };
            level = r.n((level + 2).min(4));
            open.retain(|x| x.0 < level);
            let dur;
            s += &format!("{}task {id} | {} | {}", "  ".repeat(level as usize), r.pick(&["Dig", "Señal & <tag>", "", "“Q”", "=x"]), {
                dur = r.pick(&["0", "1d", "3d", "4h", "45m", "2w", "1mo", "3ed", "12eh", "50em", "77m"]);
                dur
            });
            let elapsed = dur.contains('e');
            let mut deps = vec![];
            for j in 1..i {
                let other = (j * 7 % 101) as u32;
                if r.one(5) && s.contains(&format!("task {other} |")) && !open.iter().any(|x| x.1 == other) {
                    deps.push(format!("{other}{}{}", r.pick(&["", "SS", "FF", "SF", "FS"]), r.pick(&["", "+1d", "-30m", "+12eh", "+2ed", "+50%", "-25%", "+90m"])));
                }
            }
            let mut who = vec![];
            for w in ["Ana", "Bo", "Cy Dee/2", "Zed", "Cement[20.5]", "Paint[3]", "Travel[$400.55]"] {
                if r.one(5) {
                    who.push(if w.contains('[') { w.to_string() } else { format!("{w}[{}%{}{}{}]", r.pick(&["100", "50", "33", "150", "7"]), r.pick(&["", "", " delay=4h", " delay=90m"]), r.pick(&["", "", " work=6h", " work=50m"]), r.pick(&["", "", " contour=bell", " contour=back", " contour=turtle", " contour=early", " contour=late", " contour=front"])) });
                }
            }
            s += &format!(" | {} | {} | {} | ", deps.join(","), who.join(","), r.pick(&["", "", "0", "10", "55", "100"]));
            for _ in 0..r.n(6) {
                let a = match r.n(29) {
                    0 => format!("{}={}", r.pick(&["snet", "snlt", "fnet", "fnlt", "mso", "mfo"]), if r.one(2) { r.date() } else { r.time() }),
                    1 => "alap".into(),
                    2 => format!("deadline={}", r.date()),
                    3 => format!("work={}", r.pick(&["40h", "10m", "7h", "0h"])),
                    4 => "cost=100.255".into(),
                    5 => "delay=2h".into(),
                    6 => format!("as={}", r.time()),
                    7 => format!("as=2026-11-03T08:00; af={}", r.time()),
                    8 => "ac=1200.5".into(),
                    9 => "ot=4h".into(),
                    10 => "split=2026-11-12..2026-11-13,2026-11-20".into(),
                    11 => "lsplit=2026-11-18".into(),
                    12 => format!("manual={}", r.time()),
                    13 => "inactive".into(),
                    14 => format!("priority={}", r.n(1001)),
                    15 => format!("cal={}", r.pick(&["Night", "Standard"])),
                    16 => "sub=Sub dir/Sub.plan".into(),
                    17 => "work=9h; type=units".into(),
                    18 => format!("x:Region={}", r.pick(&["North", "a & b", "x=y", "%41^{}?>"])),
                    19 => format!("x:Size={}", r.pick(&["12", "0.12345", "big"])),
                    20 => format!("x:Due={}", r.pick(&["2026-12-01", "2026-12-01T09:30", "soon"])),
                    21 => format!("x:Ok={}", r.pick(&["yes", "no"])),
                    22 => format!("x:Dept={}; x:Pick=Two; x:Unlisted=1", r.pick(&["Eng.Backend", "Sales", "New.Deep.Er"])),
                    23 => "ext=Other.plan#7SS+1d,More.plan#2-30m".into(),
                    24 => format!("base={}/{}/12.5/300; base{}=2026-11-09T08:00/2026-11-10T12:00/0/0", r.time(), r.time(), 1 + r.n(10)),
                    25 => "type=units".into(),
                    26 | 27 => "est=".to_string() + &r.pick(&["1/2/4", "2/2/2", "0/90/600"]).split('/').map(|x| format!("{x}{}", if elapsed { "em" } else { "m" })).collect::<Vec<_>>().join("/"),
                    _ => format!("note={}", r.pick(&["hi", "a = b & <c> %3f", "ñ 日本 🙂 {x}^"])),
                };
                s += &format!("{a}; ");
            }
            open.push((level, id));
            s += "\n";
        }
        s
    }

    #[test]
    fn the_rich_fixture_survives_exactly() {
        round_trip(&plan(RICH));
    }

    #[test]
    fn estimates_and_the_risk_line_are_carried() {
        let p = plan("project P\nstart 2026-11-09\nrisk default 90%-130% correlation 30%\ntask 1 | A | 3d | | Ana | 0 | est=2d/3d/6d\ntask 2 | B | 3ed | 1 | | 0 | est=2ed/3ed/5ed\n");
        round_trip(&p);
        let q = import(&export(&p).unwrap()).unwrap();
        assert_eq!((q.risk.range, q.risk.correlation), (Some((90, 130)), 30));
        assert_eq!((q.tasks[0].est, q.tasks[1].est), (Some([960, 1440, 2880]), Some([2880, 4320, 7200])));
    }

    #[test]
    fn random_projects_survive_exactly() {
        let mut done = 0;
        for seed in 0..600 {
            let text = random_plan(seed * 7919 + 1);
            let p = Project::parse(&text).unwrap_or_else(|e| panic!("{e}\n{text}"));
            if schedule(&p).is_ok() {
                round_trip(&p);
                done += 1;
            }
        }
        assert!(done > 400, "only {done} projects could be scheduled");
    }

    /// Other programs only see the standard elements, so those alone must give the same dates
    /// (to a few minutes, where hours and percents are rounded), or say which ones differ.
    #[test]
    fn the_standard_part_alone_keeps_the_dates() {
        let (mut same, mut all) = (0, 0);
        for seed in 0..600 {
            let p = plan(&random_plan(seed * 7919 + 1));
            // The format holds five working times a day; these projects have six.
            if schedule(&p).is_err() || p.week.iter().any(|h| h.len() > 5) {
                continue;
            }
            let (q, notes) = standard_part(&p);
            let (a, b) = (dates(&p), dates(&q));
            all += 1;
            same += (a == b) as usize;
            // Inactive tasks hold nobody up, so nothing is said about theirs.
            let far = a.iter().zip(&b).zip(&p.tasks).any(|((x, y), t)| !t.inactive && ((x.0 - y.0).abs() > 1440 || (x.1 - y.1).abs() > 1440));
            assert!(!far || notes.iter().any(|n| n.contains("other dates")), "{notes:?}\n{}\n{}", p.serialize(), q.serialize());
        }
        assert!(same * 100 > all * 90, "{same} of {all}");
    }

    #[test]
    fn names_a_plan_file_cleans_up_still_come_back() {
        let p = plan("project P\nstart 2026-11-09\nresource Cy; Dee | rate 5\ntask 1 | A | 1d | | Cy  Dee | 0\n");
        assert_eq!(import(&export(&p).unwrap()).unwrap().serialize(), p.serialize());
    }

    #[test]
    fn xml_reader_handles_the_basics() {
        let e = parse_xml("<?xml version=\"1.0\"?><!-- hi --><a x=\"1>2\"><b>1 &amp; 2</b><c/><ns:d><![CDATA[<raw>]]></ns:d></a>").unwrap();
        assert_eq!(e.name, "a");
        assert_eq!(e.get("b"), Some("1 & 2"));
        assert!(e.child("c").is_some());
        assert_eq!(e.get("d"), Some("<raw>"));
        assert!(parse_xml("<a><b></a>").is_err());
        assert_eq!(parse_iso_dur("PT8H30M0S", 480), 510);
        assert_eq!(parse_iso_dur("P1DT2H", 480), 600);
    }

    #[test]
    fn writes_the_standard_fields() {
        let xml = export(&plan(RICH)).unwrap();
        let root = parse_xml(&xml).unwrap();
        let task = |uid: &str| root.child("Tasks").unwrap().all("Task").find(|t| t.get("UID") == Some(uid)).unwrap();
        let has = |uid: &str, k: &str| task(uid).get(k).unwrap_or("").to_string();
        assert_eq!((has("5", "Duration"), has("5", "DurationFormat"), has("5", "Manual"), has("5", "ManualStart")), ("PT72H0M0S".into(), "8".into(), "1".into(), "2026-11-16T08:00:00".into()));
        assert_eq!((has("4", "Active"), has("4", "CalendarUID"), has("4", "ConstraintType")), ("0".into(), "2".into(), "1".into()));
        assert_eq!((has("7", "Type"), has("7", "EffortDriven"), has("2", "Type")), ("0".into(), "1".into(), "2".into()));
        // Money is in hundredths, a percent lag is the plain percent.
        assert_eq!((has("2", "FixedCost"), has("2", "ActualCost")), ("10000".into(), "120000".into()));
        let link = task("7").child("PredecessorLink").unwrap();
        assert_eq!((link.get("LinkLag"), link.get("LagFormat")), (Some("50"), Some("19")));
        let r = root.child("Resources").unwrap().child("Resource").unwrap();
        assert_eq!(r.child("Rates").unwrap().all("Rate").count(), 2);
        assert_eq!(r.child("AvailabilityPeriods").unwrap().all("AvailabilityPeriod").count(), 2);
        let from: Vec<&str> = root.child("Calendars").unwrap().child("Calendar").unwrap().child("Exceptions").unwrap().all("Exception").map(|e| e.child("TimePeriod").unwrap().get("FromDate").unwrap()).collect();
        assert!(from.windows(2).all(|w| w[0] <= w[1]), "sorted, or MS Project ignores them: {from:?}");
        assert!(root.child("Assignments").unwrap().children.iter().any(|a| a.all("TimephasedData").count() > 1));
        for v in xml.split("<Value>").skip(1) {
            assert!(v.split("</Value>").next().unwrap().chars().count() <= 260);
        }
    }

    #[test]
    fn what_was_edited_in_ms_project_wins() {
        let xml = export(&plan(RICH)).unwrap();
        let at = |name: &str| xml.find(&format!("<Name>{name}</Name>")).unwrap();
        // One name and one address change; everything else must stay as it was.
        let (a, b) = xml.split_at(at("Review"));
        let edited = format!("{a}{}", b.replacen("<Name>Review</Name>", "<Name>Check</Name>", 1)).replacen("<EmailAddress>ana@example.com<", "<EmailAddress>ana@example.org<", 1);
        let (q, notes) = import_with_notes(&edited).unwrap();
        let expected = plan(RICH).serialize().replace("| Review |", "| Check |").replace("ana@example.com", "ana@example.org");
        assert_eq!(q.serialize(), expected);
        assert!(notes.is_empty() || notes[0].contains("changed in another program"), "{notes:?}");

        // A new holiday replaces the carried list of holidays, and a deleted task just goes.
        let src = "project P\nstart 2026-11-09\nholiday every easter-2 Good Friday\nleveling slack\ntask 1 | A | 2d | | Ana | 0 | x:Free=1\ntask 2 | B | 1d | 1 | | 0\n";
        let xml = export(&plan(src)).unwrap();
        let edited = xml.replace("<Name>Good Friday</Name>", "<Name>Viernes Santo</Name>");
        let (q, notes) = import_with_notes(&edited).unwrap();
        assert!(q.recurring.is_empty() && q.exceptions.iter().any(|e| e.name == "Viernes Santo"), "{}", q.serialize());
        assert!(q.leveling.slack_only && q.tasks[0].field("Free") == Some("1"));
        assert!(notes[0].contains("changed in another program"));
        let cut = xml.find("<Task><UID>1</UID>").unwrap()..xml.find("<Task><UID>2</UID>").unwrap();
        let (q, _) = import_with_notes(&format!("{}{}", &xml[..cut.start], &xml[cut.end..])).unwrap();
        assert_eq!((q.tasks.len(), q.tasks[0].deps.len(), q.leveling.slack_only), (1, 0, true));
    }

    #[test]
    fn long_texts_are_carried_too() {
        let long = "x{y}? ".repeat(900);
        round_trip(&plan(&format!("project P\nstart 2026-11-09\nresource Ana | note {long}\ntask 1 | A | 1d | | Ana | 0 | x:Free={long}; x:Other=ñ🙂{long}\n")));
    }

    #[test]
    fn imports_what_ms_project_saves() {
        let (p, notes) = import_with_notes(MS_PROJECT).unwrap();
        let text = p.serialize();
        for line in [
            "holiday 2027-03-29 Easter Monday", "holiday 2027-04-20 Training", "holiday 2027-05-31 Inventory", "workday 2027-05-08 09:00-13:00 Open Saturday", "workday 2027-06-11 08:00-12:00 Summer hours",
            "holiday every 12-25 Christmas", "holiday every 1st Mon Sep Labour day", "calendar 24 Hours | week Mon-Sun 00:00-24:00",
            "calendar Night Shift | week Mon 23:00-24:00 | week Tue-Fri 00:00-03:00 04:00-08:00 23:00-24:00 | week Sat 00:00-03:00 04:00-08:00 | week Sun off",
            "resource Ana | rate 85 | peruse 20 | overtime 120 | rate 95 from 2027-04-01 | group Eng | initials A | week Mon-Thu 08:00-12:00 13:00-17:00 | week Fri-Sun off | off 2027-04-15",
            "resource Bo | rate 70 | capacity 50 from 2027-06-01", "resource Cement | type material | unit bags | rate 9.5", "resource Travel | type cost", "field Team | code | Eng, Eng.Backend",
            "  task 2 | Design | 3d |  | Ana | 50 | cost=250; as=2027-03-01T08:00; ac=2000; x:Region=North; x:Size=12.5; x:Approved=yes; x:Date1=2027-03-05; x:Team=Eng.Backend; base=2027-03-01T08:00/2027-03-02T17:00/1360/960; note=First line second line",
            "  task 3 | Build | 5d | 2 | Bo,Cement[20] | 0 | work=40h; split=2027-03-08..2027-03-09", "task 5 | Concrete cures | 3ed | 3 |  | 0", "task 6 | Review | 2d | 2FS+50% | Ana[50% contour=bell] | 0",
            "task 7 | Pinned visit | 1d |  | Travel[$400] | 0 | manual=2027-03-16T08:00", "task 8 | Dropped idea | 1d |  |  | 0 | inactive", "task 11 | Sign | 4h |  |  | 0 | ext=Town Hall.plan#7+1d",
            "task 12 | Site works | 1d |  |  | 0 | sub=Site.plan", "task 13 | Night move | 1d |  | Nia | 0 | cal=Night Shift",
        ] {
            assert!(text.lines().any(|l| l == line), "missing {line}\n{text}");
        }
        for n in ["manager", "Summer hours", "Inventory ×2", "first rate table", "Estimated", "Town Hall.mpp", "Site.mpp", "status date (2027-03-02)"] {
            assert!(notes.iter().any(|x| x.contains(n)), "{n}: {notes:#?}");
        }
        assert!(!notes.iter().any(|n| n.contains("other dates")), "{notes:#?}");
        round_trip(&p);
    }

    #[test]
    fn imports_what_projectlibre_saves() {
        let (p, notes) = import_with_notes(include_str!("../tests/fixtures/projectlibre.xml")).unwrap();
        assert!(notes.is_empty(), "{notes:?}");
        assert_eq!((p.name.as_str(), p.currency.as_str(), p.tasks.len(), p.resources.len()), ("Office Move", "€", 5, 1));
        assert_eq!(p.exceptions.len(), 1);
        round_trip(&p);
    }

    /// A file with only what the test is about.
    fn file(head: &str, tasks: &str, rest: &str) -> (Project, Vec<Note>) {
        import_with_notes(&format!("<Project><StartDate>2026-11-09T08:00:00</StartDate>{head}<Tasks>{tasks}</Tasks>{rest}</Project>")).unwrap()
    }

    #[test]
    fn imports_a_file_with_almost_nothing() {
        let xml = r#"<Project xmlns="http://schemas.microsoft.com/project"><Name>libre.xml</Name><StartDate>2026-11-09T08:00:00</StartDate>
<Tasks><Task><UID>0</UID><OutlineLevel>0</OutlineLevel><Name>root</Name></Task>
<Task><UID>5</UID><Name>Design</Name><OutlineLevel>1</OutlineLevel><Duration>PT16H0M0S</Duration></Task>
<Task><UID>7</UID><Name>Build</Name><OutlineLevel>1</OutlineLevel><Duration>PT24H0M0S</Duration>
<PredecessorLink><PredecessorUID>5</PredecessorUID><Type>1</Type><LinkLag>4800</LinkLag></PredecessorLink></Task></Tasks>
<Resources><Resource><UID>1</UID><Name>Dev</Name><MaxUnits>1.00</MaxUnits></Resource></Resources>
<Assignments><Assignment><TaskUID>7</TaskUID><ResourceUID>1</ResourceUID><Units>1</Units></Assignment>
<Assignment><TaskUID>5</TaskUID><ResourceUID>-65535</ResourceUID></Assignment></Assignments></Project>"#;
        let p = import(xml).unwrap();
        assert_eq!((p.name.as_str(), p.tasks.len()), ("libre", 2));
        assert_eq!(p.tasks[1].deps, vec![Dep { id: 5, kind: Link::FS, lag: 480, elapsed: false, pct: None }]);
        assert_eq!((p.tasks[1].who[0].name.as_str(), p.tasks[0].who.len()), ("Dev", 0));
        assert!(import("<html></html>").is_err());
        let (p, _) = import_with_notes("<Project/>").unwrap();
        assert!(p.tasks.is_empty());
    }

    #[test]
    fn tidies_up_what_a_plan_cannot_hold() {
        let t = |uid: i64, level: i64, name: &str, more: &str| format!("<Task><UID>{uid}</UID><Name>{name}</Name><OutlineLevel>{level}</OutlineLevel><Duration>PT8H0M0S</Duration>{more}</Task>");
        let link = |u: i64| format!("<PredecessorLink><PredecessorUID>{u}</PredecessorUID><Type>1</Type></PredecessorLink>");
        let tasks = [t(1, 1, "Sum", ""), t(2, 2, "A | b; c", &(link(1) + &link(3) + &link(99))), t(3, 2, "B", &link(2)), t(3, 1, "Twin", ""), t(4, 1, "Self", &link(4))].concat();
        let rest = "<Resources><Resource><UID>1</UID><Name>Ana, Bo [x]</Name><Type>1</Type></Resource><Resource><UID>2</UID><Name>Sam</Name></Resource><Resource><UID>3</UID><Name>Sam</Name></Resource></Resources><Assignments><Assignment><TaskUID>4</TaskUID><ResourceUID>2</ResourceUID></Assignment><Assignment><TaskUID>4</TaskUID><ResourceUID>3</ResourceUID></Assignment></Assignments>";
        let (p, notes) = file("<CurrencyCode>XTS</CurrencyCode>", &tasks, rest);
        assert_eq!((p.currency.as_str(), p.tasks.len()), ("XTS", 5));
        assert_eq!(p.tasks[4].who.len(), 2);
        assert!(p.tasks[4].deps.is_empty() && schedule(&p).is_ok());
        for n in ["in a loop", "same number", "own summary", "aren't in the file", "same name", "can't hold"] {
            assert!(notes.iter().any(|x| x.contains(n)), "{n}: {notes:#?}");
        }
    }

    #[test]
    fn reads_files_from_rplan_0_1() {
        let (p, _) = import_with_notes(include_str!("../tests/fixtures/rplan-0.1.xml")).unwrap();
        let t = |id: u32| p.tasks.iter().find(|t| t.id == id).unwrap();
        assert_eq!((t(2).cost, t(2).delay, t(3).deps[0].pct), (100.0, 120, Some(50)));
        assert_eq!(p.resources[0].per_use, 20.0);
    }

    #[test]
    fn reads_every_encoding() {
        let xml = MS_PROJECT.replace("Preparation", "Año €");
        let wide = |le: bool, bom: bool| -> Vec<u8> { xml.replace("UTF-8", "UTF-16").encode_utf16().fold(if bom { if le { vec![0xff, 0xfe] } else { vec![0xfe, 0xff] } } else { vec![] }, |mut v, u| { v.extend(if le { u.to_le_bytes() } else { u.to_be_bytes() }); v }) };
        let mut bom = vec![0xef, 0xbb, 0xbf];
        bom.extend(xml.as_bytes());
        let latin: Vec<u8> = xml.replace("UTF-8", "windows-1252").chars().map(|c| if c == '€' { 0x80 } else { c as u32 as u8 }).collect();
        for b in [xml.as_bytes().to_vec(), bom, wide(true, true), wide(false, true), wide(true, false), wide(false, false), latin] {
            assert_eq!(import_bytes(&b).unwrap().0.tasks[0].name, "Año € & build");
        }
    }

    #[test]
    fn broken_files_never_panic() {
        let rich = export(&plan(RICH)).unwrap();
        for src in [MS_PROJECT, rich.as_str()] {
            // Cut short anywhere.
            for n in (0..src.len()).step_by(97).filter(|&n| src.is_char_boundary(n)) {
                let _ = import(&src[..n]);
            }
            // Any value replaced by nonsense.
            let mut r = Rnd(7);
            let spots: Vec<usize> = src.match_indices('>').map(|m| m.0 + 1).filter(|&i| i < src.len() && src.as_bytes()[i] != b'<').collect();
            for n in 0..2500 {
                let i = spots[r.n(spots.len() as i64) as usize];
                let j = i + src[i..].find('<').unwrap_or(0);
                let bad = r.pick(&["", "-1", "0", "7", "99999999999999999999", "-9223372036854775808", "9223372036854775807", "4294967295", "NaN", "1e308", "-65535", "x", "PT999999999999H0M0S", "PT-5H", "P", "9999-12-31T23:59:59", "0000-00-00T99:99:99", "2027-13-45", "ñ🙂", "&#0;&bogus;", "25:61:00", "{a~b=%zz^%}"]);
                let _ = import(&format!("{}{bad}{}", &src[..i], &src[j..]));
                if n % 5 == 0 {
                    // And bytes changed at random.
                    let mut b = src.as_bytes().to_vec();
                    for _ in 0..8 {
                        let k = r.n(b.len() as i64) as usize;
                        b[k] = r.n(256) as u8;
                    }
                    let _ = import_bytes(&b);
                }
            }
        }
        let _ = import(&"<a>".repeat(100_000));
    }

    #[test]
    fn ten_thousand_tasks_are_quick() {
        let _turn = crate::clock::one_at_a_time();
        let mut s = String::from("project Big\nstart 2026-11-09\nstatus 2026-12-01\nholiday every easter-2 Good Friday\n");
        for i in 1..=10_000 {
            let _ = match i % 10 {
                1 => writeln!(s, "task {i} | Phase {i} |"),
                2 => writeln!(s, "  task {i} | Step {i} | 3d | | R{} | 50 | x:Free=1", i % 40),
                k => writeln!(s, "  task {i} | Step {i} | {k}d | {} | R{}[50%] | 0 | note=hello", i - 1, i % 40),
            };
        }
        let p = plan(&s);
        // About 0.9 s on a laptop. The best of three, with room for slow or busy machines: this is
        // here to catch work that grows faster than the project, not to time the computer.
        let mut best = f64::MAX;
        for _ in 0..3 {
            let t = std::time::Instant::now();
            let q = import(&export(&p).unwrap()).unwrap();
            best = best.min(t.elapsed().as_secs_f64());
            assert_eq!(q.serialize(), p.serialize());
            if best < 2.0 {
                break;
            }
        }
        // The promise is for release builds; tests may run without optimizations.
        assert!(cfg!(debug_assertions) || best < 4.0, "{best:.2} s");
    }
}
