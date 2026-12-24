//! Excel workbooks: a workbook people like to open, and any sheet with a table of tasks.

use super::table::{assignment_columns, end_of, people_columns, task_columns, verdict, Grid, OutCol, Row, Val};
use super::xml::{esc, Ev, Reader};
use super::zip::{self, Archive};
use crate::calendar::*;
use crate::model::*;
use crate::schedule::Schedule;
use std::collections::HashMap;
use std::fmt::Write;

/// Columns further right than this are never a task table, only stray formatting.
const MAX_COLS: usize = 400;
const MAX_ROWS: usize = 200_000;

// ---------- reading ----------

fn utf8(b: Vec<u8>) -> String {
    super::csv::decode(&b).0
}

/// `BC12` → (54, 12)
fn cell_ref(s: &str) -> Option<(usize, usize)> {
    let k = s.bytes().take_while(u8::is_ascii_alphabetic).count();
    if k == 0 || k > 3 {
        return None;
    }
    let c = s.bytes().take(k).fold(0, |n, b| n * 26 + (b.to_ascii_uppercase() - b'A') as usize + 1);
    Some((c - 1, s[k..].parse().ok()?))
}

/// What a number format shows: a date, a percentage or a plain number.
#[derive(Clone, Copy, PartialEq)]
enum Shows {
    Number,
    Date,
    Percent,
}

fn shows(id: u32, code: Option<&str>) -> Shows {
    let Some(code) = code else {
        return match id {
            9 | 10 => Shows::Percent,
            14..=17 | 22 | 27..=31 | 34..=36 | 50..=58 => Shows::Date,
            _ => Shows::Number,
        };
    };
    // Without quoted text, escapes, colours and locales: is there a day or a year?
    let (mut quoted, mut bracket, mut skip) = (false, false, false);
    let mut plain = String::new();
    for c in code.split(';').next().unwrap_or("").chars() {
        match c {
            _ if skip => skip = false,
            '\\' | '_' | '*' if !quoted => skip = true,
            '"' => quoted = !quoted,
            '[' if !quoted => bracket = true,
            ']' if !quoted => bracket = false,
            c if !quoted && !bracket => plain.push(c.to_ascii_lowercase()),
            _ => {}
        }
    }
    if plain.contains('%') {
        Shows::Percent
    } else if !plain.contains("general") && plain.contains(['d', 'y']) || plain.contains("mmm") {
        Shows::Date
    } else {
        Shows::Number
    }
}

/// Number format and indent of each cell style.
fn read_styles(xml: &str) -> Result<Vec<(Shows, usize)>, String> {
    let mut codes: HashMap<u32, String> = HashMap::new();
    let mut out = vec![];
    let mut inside = false;
    let mut r = Reader::new(xml);
    while let Some(e) = r.next()? {
        match e {
            Ev::Open("numFmt", a, _) => {
                if let (Some(id), Some(c)) = (a.num("numFmtId"), a.get("formatCode")) {
                    codes.insert(id, c.into_owned());
                }
            }
            Ev::Open("cellXfs", _, empty) => inside = !empty,
            Ev::Close("cellXfs") => inside = false,
            Ev::Open("xf", a, _) if inside => {
                let id = a.num("numFmtId").unwrap_or(0);
                out.push((shows(id, codes.get(&id).map(String::as_str)), 0));
            }
            Ev::Open("alignment", a, _) if inside => {
                if let Some(x) = out.last_mut() {
                    x.1 = a.num("indent").unwrap_or(0);
                }
            }
            _ => {}
        }
    }
    Ok(out)
}

fn read_strings(xml: &str) -> Result<Vec<String>, String> {
    let mut out = vec![];
    let (mut cur, mut text, mut phonetic) = (String::new(), false, false);
    let mut r = Reader::new(xml);
    while let Some(e) = r.next()? {
        match e {
            Ev::Open("si", _, true) => out.push(String::new()),
            Ev::Open("t", _, empty) => text = !empty,
            Ev::Close("t") => text = false,
            Ev::Open("rPh", _, empty) => phonetic = !empty,
            Ev::Close("rPh") => phonetic = false,
            Ev::Close("si") => out.push(std::mem::take(&mut cur)),
            Ev::Text(t) if text && !phonetic => cur.push_str(&t),
            _ => {}
        }
    }
    Ok(out)
}

fn read_sheet(xml: &str, name: &str, strings: &[String], styles: &[(Shows, usize)], shift: f64) -> Result<Grid, String> {
    let mut g = Grid { name: name.to_string(), rows: vec![] };
    let mut row = Row::default();
    let mut indents: Vec<usize> = vec![];
    let mut merges: Vec<(usize, usize, usize)> = vec![];
    let (mut num, mut col) = (0usize, 0usize);
    let (mut kind, mut style, mut value, mut take) = (String::new(), 0usize, String::new(), false);
    let mut r = Reader::new(xml);
    while let Some(e) = r.next()? {
        match e {
            Ev::Open("row", a, empty) => {
                num = a.num("r").unwrap_or(num + 1);
                col = 0;
                row = Row { num, cells: vec![], indent: a.num::<usize>("outlineLevel").unwrap_or(0).min(20) };
                indents.clear();
                if empty {
                    row = Row::default();
                }
            }
            Ev::Close("row") => {
                // The first indented text of the row says how deep it is, unless the rows are grouped.
                if row.indent == 0 {
                    row.indent = row.cells.iter().zip(&indents).find(|(c, _)| matches!(c, Val::Text(_)) ).map_or(0, |x| *x.1).max(indents.iter().copied().max().unwrap_or(0));
                }
                if row.cells.iter().any(|c| !c.is_empty()) {
                    if g.rows.len() >= MAX_ROWS {
                        return Err(format!("the sheet “{name}” has more than 200,000 rows, which is too many for a project"));
                    }
                    g.rows.push(std::mem::take(&mut row));
                }
            }
            Ev::Open("c", a, empty) => {
                if let Some((c, _)) = a.get("r").and_then(|r| cell_ref(&r)) {
                    col = c;
                }
                kind = a.get("t").map_or(String::new(), |t| t.into_owned());
                style = a.num("s").unwrap_or(0);
                value.clear();
                col += empty as usize;
            }
            Ev::Open("v" | "t", _, empty) => take = !empty,
            Ev::Close("v" | "t") => take = false,
            Ev::Text(t) if take => value.push_str(&t),
            Ev::Close("c") => {
                let (look, indent) = styles.get(style).copied().unwrap_or((Shows::Number, 0));
                let v = match kind.as_str() {
                    "s" => value.trim().parse::<usize>().ok().and_then(|i| strings.get(i)).map_or(Val::Empty, |s| Val::Text(s.clone())),
                    "inlineStr" | "str" => Val::Text(std::mem::take(&mut value)),
                    "b" => Val::Bool(value.trim() == "1"),
                    "e" => Val::Empty,
                    "d" => parse_datetime(value.trim().trim_end_matches('Z')).map_or(Val::Empty, Val::Date),
                    _ => match (parse_num(&value), look) {
                        (None, _) => Val::Empty,
                        (Some(n), Shows::Percent) => Val::Pct((n * 1e6).round() / 1e4),
                        // Excel counts days from 1899-12-30 (or 1904-01-01).
                        (Some(n), Shows::Date) if (0.0..300_000.0).contains(&n) => Val::Date(((n + shift - 25_569.0) * 1440.0).round() as i64),
                        (Some(n), _) => Val::Num(n),
                    },
                };
                if !v.is_empty() && col < MAX_COLS {
                    row.cells.resize(row.cells.len().max(col + 1), Val::Empty);
                    indents.resize(row.cells.len(), 0);
                    row.cells[col] = v;
                    indents[col] = indent.min(20);
                }
                col += 1;
            }
            Ev::Open("mergeCell", a, _) => {
                if let Some(((c, r0), (_, r1))) = a.get("ref").and_then(|r| r.split_once(':').and_then(|(x, y)| Some((cell_ref(x)?, cell_ref(y)?)))) {
                    if r1 > r0 && merges.len() < 50_000 {
                        merges.push((c, r0, r1));
                    }
                }
            }
            _ => {}
        }
    }
    // A cell merged down over several rows counts for each of them (a phase next to its tasks).
    let mut budget = 2 * MAX_ROWS;
    for (c, r0, r1) in merges {
        let i = g.rows.partition_point(|r| r.num < r0);
        let Some(v) = g.rows.get(i).filter(|r| r.num == r0).and_then(|r| r.cells.get(c)).filter(|v| !v.is_empty()).cloned() else { continue };
        for r in g.rows[i + 1..].iter_mut().take_while(|r| r.num <= r1) {
            budget = budget.saturating_sub(1);
            if budget > 0 && r.cells.get(c).is_none_or(Val::is_empty) {
                r.cells.resize(r.cells.len().max(c + 1), Val::Empty);
                r.cells[c] = v.clone();
            }
        }
    }
    g.rows.sort_by_key(|r| r.num);
    Ok(g)
}

pub fn read(z: &Archive) -> Result<Vec<Grid>, String> {
    let part = |n: &str| z.read(n).map(|b| b.map(utf8));
    let book = part("xl/workbook.xml")?.ok_or("this zip file isn't an Excel workbook")?;
    let rels = part("xl/_rels/workbook.xml.rels")?.unwrap_or_default();
    let mut targets: HashMap<String, String> = HashMap::new();
    let mut r = Reader::new(&rels);
    while let Some(e) = r.next()? {
        if let Ev::Open("Relationship", a, _) = e {
            if let (Some(id), Some(t)) = (a.get("Id"), a.get("Target")) {
                let t = t.strip_prefix('/').map_or_else(|| format!("xl/{t}"), String::from);
                targets.insert(id.into_owned(), t);
            }
        }
    }
    let mut shift = 0.0;
    let mut sheets: Vec<(String, String)> = vec![];
    let mut r = Reader::new(&book);
    while let Some(e) = r.next()? {
        match e {
            Ev::Open("workbookPr", a, _) if a.get("date1904").is_some_and(|v| v == "1" || v == "true") => shift = 1462.0,
            Ev::Open("sheet", a, _) => {
                let name = a.get("name").unwrap_or_default().into_owned();
                let path = a.get(":id").and_then(|id| targets.get(&*id).cloned()).unwrap_or_else(|| format!("xl/worksheets/sheet{}.xml", sheets.len() + 1));
                sheets.push((name, path));
            }
            _ => {}
        }
    }
    let strings = part("xl/sharedStrings.xml")?.map_or(Ok(vec![]), |x| read_strings(&x))?;
    let styles = part("xl/styles.xml")?.map_or(Ok(vec![]), |x| read_styles(&x))?;
    let mut out = vec![];
    for (name, path) in sheets.iter().take(60) {
        // Chart sheets have no cells.
        if let Some(x) = part(path)?.filter(|_| path.contains("worksheets")) {
            out.push(read_sheet(&x, name, &strings, &styles, shift)?);
        }
    }
    if out.is_empty() {
        return Err("the workbook has no sheets with data".into());
    }
    Ok(out)
}

// ---------- writing ----------

fn col_name(mut c: usize) -> String {
    let mut s = String::new();
    loop {
        s.insert(0, (b'A' + (c % 26) as u8) as char);
        if c < 26 {
            return s;
        }
        c = c / 26 - 1;
    }
}

/// Adds to a list unless it's there, and gives its place.
fn intern(v: &mut Vec<String>, s: String) -> usize {
    v.iter().position(|x| *x == s).unwrap_or_else(|| {
        v.push(s);
        v.len() - 1
    })
}

#[derive(Clone, Copy, Default, PartialEq, Eq, Hash)]
struct Style {
    bold: bool,
    size: u8,
    color: &'static str,
    fill: &'static str,
    /// Index into `Book::formats`; 0 = general.
    format: usize,
    indent: usize,
    center: bool,
    right: bool,
    wrap: bool,
    turned: bool,
    rule: bool,
}

struct Book {
    fonts: Vec<String>,
    fills: Vec<String>,
    xfs: Vec<String>,
    known: HashMap<Style, usize>,
    formats: Vec<(u32, String)>,
    strings: Vec<String>,
    places: HashMap<String, usize>,
    uses: usize,
}

const DATE: usize = 1;
const PERCENT: usize = 2;
const DECIMAL: usize = 3;
const MONEY: usize = 4;
const WEEK: usize = 5;
const MONTH: usize = 6;
const YEAR: usize = 7;

impl Book {
    fn new(currency: &str) -> Book {
        let cur = currency.replace('"', "");
        let mut b = Book {
            fonts: vec!["<font><sz val=\"11\"/><name val=\"Calibri\"/><family val=\"2\"/></font>".into()],
            fills: vec!["<fill><patternFill patternType=\"none\"/></fill>".into(), "<fill><patternFill patternType=\"gray125\"/></fill>".into()],
            xfs: vec![],
            known: HashMap::new(),
            // 14 is "short date": Excel shows it the way the reader's computer writes dates.
            formats: [(0, String::new()), (14, String::new()), (9, String::new()), (164, "#,##0.##".into()), (165, format!("\"{cur}\"#,##0.00")), (166, "d mmm".into()), (167, "mmm yy".into()), (168, "yyyy".into())].into(),
            strings: vec![],
            places: HashMap::new(),
            uses: 0,
        };
        b.style(Style::default());
        b
    }

    fn style(&mut self, s: Style) -> usize {
        if let Some(i) = self.known.get(&s) {
            return *i;
        }
        let font = format!(
            "<font>{}<sz val=\"{}\"/>{}<name val=\"Calibri\"/><family val=\"2\"/></font>",
            if s.bold { "<b/>" } else { "" },
            if s.size == 0 { 11 } else { s.size },
            if s.color.is_empty() { String::new() } else { format!("<color rgb=\"FF{}\"/>", s.color) }
        );
        let font = intern(&mut self.fonts, font);
        let fill = if s.fill.is_empty() { 0 } else { intern(&mut self.fills, format!("<fill><patternFill patternType=\"solid\"><fgColor rgb=\"FF{}\"/><bgColor indexed=\"64\"/></patternFill></fill>", s.fill)) };
        let mut align = String::new();
        if s.indent > 0 {
            let _ = write!(align, " horizontal=\"left\" indent=\"{}\"", s.indent.min(15));
        } else if s.center {
            align.push_str(" horizontal=\"center\"");
        } else if s.right {
            align.push_str(" horizontal=\"right\"");
        }
        if s.wrap {
            align.push_str(" vertical=\"top\" wrapText=\"1\"");
        }
        if s.turned {
            align.push_str(" textRotation=\"90\"");
        }
        let align = if align.is_empty() { String::new() } else { format!("<alignment{align}/>") };
        self.xfs.push(format!(
            "<xf numFmtId=\"{}\" fontId=\"{font}\" fillId=\"{fill}\" borderId=\"{}\" xfId=\"0\" applyNumberFormat=\"1\" applyFont=\"1\" applyFill=\"1\" applyBorder=\"1\" applyAlignment=\"1\">{align}</xf>",
            self.formats[s.format].0, s.rule as u8
        ));
        self.known.insert(s, self.xfs.len() - 1);
        self.xfs.len() - 1
    }

    fn styles_xml(&self) -> String {
        let formats: String = self.formats.iter().filter(|f| f.0 >= 164).map(|(id, c)| format!("<numFmt numFmtId=\"{id}\" formatCode=\"{}\"/>", esc(c))).collect();
        format!(
            "{XML}<styleSheet xmlns=\"{MAIN}\"><numFmts count=\"5\">{formats}</numFmts><fonts count=\"{}\">{}</fonts><fills count=\"{}\">{}</fills><borders count=\"2\"><border><left/><right/><top/><bottom/><diagonal/></border><border><left/><right/><top/><bottom style=\"thin\"><color rgb=\"FF7C8891\"/></bottom><diagonal/></border></borders><cellStyleXfs count=\"1\"><xf numFmtId=\"0\" fontId=\"0\" fillId=\"0\" borderId=\"0\"/></cellStyleXfs><cellXfs count=\"{}\">{}</cellXfs><cellStyles count=\"1\"><cellStyle name=\"Normal\" xfId=\"0\" builtinId=\"0\"/></cellStyles></styleSheet>",
            self.fonts.len(),
            self.fonts.concat(),
            self.fills.len(),
            self.fills.concat(),
            self.xfs.len(),
            self.xfs.concat()
        )
    }

    fn cell(&mut self, o: &mut String, c: usize, r: usize, v: &Val, s: Style) {
        let s = self.style(s);
        let at = col_name(c);
        let _ = match v {
            Val::Empty => write!(o, "<c r=\"{at}{r}\" s=\"{s}\"/>"),
            Val::Num(n) => write!(o, "<c r=\"{at}{r}\" s=\"{s}\"><v>{n}</v></c>"),
            Val::Pct(n) => write!(o, "<c r=\"{at}{r}\" s=\"{s}\"><v>{}</v></c>", n / 100.0),
            Val::Date(t) => write!(o, "<c r=\"{at}{r}\" s=\"{s}\"><v>{}</v></c>", ((*t as f64 / 1440.0 + 25_569.0) * 1e10).round() / 1e10),
            Val::Bool(b) => write!(o, "<c r=\"{at}{r}\" s=\"{s}\" t=\"b\"><v>{}</v></c>", *b as u8),
            Val::Text(t) => {
                // A cell holds up to 32,767 characters.
                let t: String = if t.len() > 32_000 { t.chars().take(8_000).collect() } else { t.clone() };
                self.uses += 1;
                let n = self.strings.len();
                let i = *self.places.entry(t.clone()).or_insert(n);
                if i == n {
                    self.strings.push(t);
                }
                write!(o, "<c r=\"{at}{r}\" s=\"{s}\" t=\"s\"><v>{i}</v></c>")
            }
        };
    }
}

const XML: &str = "<?xml version=\"1.0\" encoding=\"UTF-8\" standalone=\"yes\"?>\n";
const MAIN: &str = "http://schemas.openxmlformats.org/spreadsheetml/2006/main";
const REL: &str = "http://schemas.openxmlformats.org/officeDocument/2006/relationships";

const HEAD: Style = Style { bold: true, size: 0, color: "12181D", fill: "E9EDEF", format: 0, indent: 0, center: false, right: false, wrap: true, turned: false, rule: true };

fn format_of(title: &str, v: &Val) -> usize {
    match v {
        Val::Date(_) => DATE,
        Val::Pct(_) => PERCENT,
        Val::Num(_) if title.contains("cost") || title.contains("Cost") || title.contains("rate") || title.contains("Rate") || title == "Amount" => MONEY,
        Val::Num(n) if n.fract() != 0.0 => DECIMAL,
        _ => 0,
    }
}

/// Numbers go right with their header, words left with some air, ids in the middle.
fn place(col: &OutCol, s: Style) -> Style {
    if matches!(col.title.as_str(), "ID" | "Outline level" | "Task ID") {
        Style { center: true, ..s }
    } else if matches!(col.cells.iter().find(|v| **v != Val::Empty), Some(Val::Text(_)) | None) {
        Style { indent: s.indent + 1, ..s }
    } else {
        Style { right: true, ..s }
    }
}

/// `<cols>`: widths, then `extra` narrow columns for the chart.
fn widths(cols: &[OutCol], extra: usize) -> String {
    let mut o = String::from("<cols>");
    for (i, c) in cols.iter().enumerate() {
        let _ = write!(o, "<col min=\"{0}\" max=\"{0}\" width=\"{1}\" customWidth=\"1\"/>", i + 1, c.width + 0.7);
    }
    if extra > 0 {
        let _ = write!(o, "<col min=\"{}\" max=\"{}\" width=\"3.3\" customWidth=\"1\"/>", cols.len() + 1, cols.len() + extra);
    }
    o + "</cols>"
}

fn view(freeze_cols: usize, selected: bool) -> String {
    let (x, at, pane) = if freeze_cols > 0 { (format!(" xSplit=\"{freeze_cols}\""), col_name(freeze_cols), "bottomRight") } else { (String::new(), "A".into(), "bottomLeft") };
    format!("<sheetViews><sheetView showGridLines=\"0\"{} workbookViewId=\"0\"><pane{x} ySplit=\"1\" topLeftCell=\"{at}2\" activePane=\"{pane}\" state=\"frozen\"/><selection pane=\"{pane}\" activeCell=\"{at}2\" sqref=\"{at}2\"/></sheetView></sheetViews>", if selected { " tabSelected=\"1\"" } else { "" })
}

const PAGE: &str = "<pageMargins left=\"0.4\" right=\"0.4\" top=\"0.5\" bottom=\"0.5\" header=\"0.3\" footer=\"0.3\"/><pageSetup orientation=\"landscape\" fitToHeight=\"0\"/>";

/// The periods of the chart: weeks, or longer ones when the plan has too many for a sheet.
fn periods(a: i64, b: i64) -> (Vec<i64>, usize) {
    let monday = a - (weekday(a) as i64 + 6) % 7;
    if (b - monday) / 7 < 130 {
        return ((0..).map(|k| monday + 7 * k).take_while(|d| *d <= b + 7).collect(), WEEK);
    }
    let (y, m, _) = civil_from_days(a);
    let every = |step: i64| -> Vec<i64> {
        let m0 = (m - 1) / step.min(12) * step.min(12);
        (0..200).map(|k| { let n = m0 + k * step; days_from_civil(y + n / 12, n % 12 + 1, 1) }).scan(false, |done, d| { let go = !*done; *done = d > b; go.then_some(d) }).collect()
    };
    if b - a < 120 * 30 { (every(1), MONTH) } else if b - a < 120 * 91 { (every(3), MONTH) } else { (every(12), YEAR) }
}

fn task_sheet(b: &mut Book, p: &Project, s: &Schedule) -> (String, String) {
    let cols = task_columns(p, s);
    let n = cols.len();
    let first = s.tasks.iter().map(|t| t.es).min().unwrap_or(s.start).min(s.start).div_euclid(DAY);
    let last = s.tasks.iter().map(|t| t.ef - 1).max().unwrap_or(s.finish).max(s.finish).div_euclid(DAY).max(first);
    let (marks, unit) = if p.tasks.is_empty() { (vec![], WEEK) } else { periods(first, last) };
    let weeks = marks.len().saturating_sub(1);
    let name = cols.iter().position(|c| c.title == "Task name").unwrap_or(0);
    let mut o = String::with_capacity(p.tasks.len() * 1600 + 4000);
    let end = format!("{}{}", col_name(n + weeks - (weeks > 0) as usize), p.tasks.len() + 1);
    let _ = write!(o, "{XML}<worksheet xmlns=\"{MAIN}\"><sheetPr><outlinePr summaryBelow=\"0\"/><pageSetUpPr fitToPage=\"1\"/></sheetPr><dimension ref=\"A1:{end}\"/>{}<sheetFormatPr defaultRowHeight=\"15\" outlineLevelRow=\"{}\"/>{}<sheetData><row r=\"1\" ht=\"42\" customHeight=\"1\">", view(name + 1, true), p.tasks.iter().map(|t| t.level).max().unwrap_or(0).min(7), widths(&cols, weeks));
    for (c, col) in cols.iter().enumerate() {
        b.cell(&mut o, c, 1, &Val::Text(col.title.clone()), place(col, HEAD));
    }
    for (k, d) in marks.iter().take(weeks).enumerate() {
        b.cell(&mut o, n + k, 1, &Val::Date(d * DAY), Style { bold: false, size: 8, format: unit, turned: true, center: true, wrap: false, ..HEAD });
    }
    o.push_str("</row>");
    for (i, t) in p.tasks.iter().enumerate() {
        let sc = &s.tasks[i];
        let r = i + 2;
        let level = t.level.min(7);
        let _ = write!(o, "<row r=\"{r}\"{}>", if level > 0 { format!(" outlineLevel=\"{level}\"") } else { String::new() });
        let base = Style { bold: sc.summary, color: if sc.inactive { "7C8891" } else if sc.crit && !sc.done { "B23D08" } else { "" }, ..Default::default() };
        for (c, col) in cols.iter().enumerate() {
            let v = &col.cells[i];
            if *v != Val::Empty {
                b.cell(&mut o, c, r, v, place(col, Style { format: format_of(&col.title, v), indent: if c == name { t.level } else { 0 }, ..base }));
            }
        }
        // The bar: done part darker, critical orange, summaries dark, a diamond for milestones.
        let done = sc.es + ((sc.ef - sc.es) as f64 * sc.pct / 100.0) as i64;
        let from = marks.partition_point(|m| m * DAY <= sc.es).saturating_sub(1);
        for k in from..weeks {
            let (a, z) = (marks[k] * DAY, marks[k + 1] * DAY);
            if a >= sc.ef.max(sc.es + 1) {
                break;
            }
            if sc.ef == sc.es {
                let color = if sc.crit { "C8460C" } else { "12181D" };
                b.cell(&mut o, n + k, r, &Val::Text("◆".into()), Style { color, center: true, ..Default::default() });
            } else {
                let mid = (a.max(sc.es) + z.min(sc.ef)) / 2;
                let fill = match (sc.inactive, sc.summary, sc.crit, mid < done) {
                    (true, ..) => "D9DFE3",
                    (_, true, ..) => "4E5A64",
                    (_, _, true, true) => "8F2F06",
                    (_, _, true, false) => "C8460C",
                    (_, _, false, true) => "0C5563",
                    (_, _, false, false) => "1A7F8F",
                };
                b.cell(&mut o, n + k, r, &Val::Empty, Style { fill, ..Default::default() });
            }
        }
        o.push_str("</row>");
    }
    let filter = format!("$A$1:${}${}", col_name(n - 1), p.tasks.len() + 1);
    let _ = write!(o, "</sheetData><autoFilter ref=\"{}\"/>", filter.replace('$', ""));
    if let Some(c) = cols.iter().position(|c| c.title == "% complete").filter(|_| !p.tasks.is_empty()) {
        let c = col_name(c);
        let _ = write!(o, "<conditionalFormatting sqref=\"{c}2:{c}{}\"><cfRule type=\"dataBar\" priority=\"1\"><dataBar><cfvo type=\"num\" val=\"0\"/><cfvo type=\"num\" val=\"1\"/><color rgb=\"FFA9D3D9\"/></dataBar></cfRule></conditionalFormatting>", p.tasks.len() + 1);
    }
    let _ = write!(o, "{PAGE}</worksheet>");
    (o, filter)
}

fn plain_sheet(b: &mut Book, cols: &[OutCol], freeze: usize) -> (String, String) {
    let rows = cols.first().map_or(0, |c| c.cells.len());
    let mut o = String::new();
    let _ = write!(o, "{XML}<worksheet xmlns=\"{MAIN}\"><sheetPr><pageSetUpPr fitToPage=\"1\"/></sheetPr><dimension ref=\"A1:{}{}\"/>{}<sheetFormatPr defaultRowHeight=\"15\"/>{}<sheetData><row r=\"1\" ht=\"30\" customHeight=\"1\">", col_name(cols.len() - 1), rows + 1, view(freeze, false), widths(cols, 0));
    for (c, col) in cols.iter().enumerate() {
        b.cell(&mut o, c, 1, &Val::Text(col.title.clone()), place(col, HEAD));
    }
    o.push_str("</row>");
    for i in 0..rows {
        let _ = write!(o, "<row r=\"{}\">", i + 2);
        for (c, col) in cols.iter().enumerate() {
            let v = &col.cells[i];
            if *v != Val::Empty {
                let over = col.title == "Over-booked days";
                b.cell(&mut o, c, i + 2, v, place(col, Style { format: format_of(&col.title, v), bold: over, color: if over { "B5123A" } else { "" }, ..Default::default() }));
            }
        }
        o.push_str("</row>");
    }
    let filter = format!("$A$1:${}${}", col_name(cols.len() - 1), rows + 1);
    let _ = write!(o, "</sheetData><autoFilter ref=\"{}\"/>{PAGE}</worksheet>", filter.replace('$', ""));
    (o, filter)
}

fn summary_sheet(b: &mut Book, p: &Project, s: &Schedule) -> String {
    let mut o = format!("{XML}<worksheet xmlns=\"{MAIN}\"><sheetViews><sheetView showGridLines=\"0\" workbookViewId=\"0\"/></sheetViews><sheetFormatPr defaultRowHeight=\"15\"/><cols><col min=\"1\" max=\"1\" width=\"24\" customWidth=\"1\"/><col min=\"2\" max=\"2\" width=\"60\" customWidth=\"1\"/></cols><sheetData>");
    let flags = p.summary_flags();
    let leaves: Vec<usize> = (0..p.tasks.len()).filter(|&i| !flags[i] && !s.tasks[i].inactive).collect();
    let count = |f: &dyn Fn(usize) -> bool| Val::Num(leaves.iter().filter(|&&i| f(i)).count() as f64);
    let text = |s: String| Val::Text(s);
    let mut rows: Vec<(&str, Val, Style)> = vec![
        ("Project", text(p.name.clone()), Style { bold: true, size: 16, ..Default::default() }),
        ("Status", text(verdict(p, s)), Style::default()),
        ("", Val::Empty, Style::default()),
        ("Project start", Val::Date(p.start * DAY), Style { format: DATE, ..Default::default() }),
        ("Finish", Val::Date(end_of(s.start, s.finish)), Style { format: DATE, ..Default::default() }),
    ];
    if let Some(d) = p.status {
        rows.push(("Status date", Val::Date(d * DAY), Style { format: DATE, ..Default::default() }));
    }
    rows.extend([
        ("Progress", Val::Pct(s.progress.round()), Style { format: PERCENT, indent: 0, ..Default::default() }),
        ("Tasks", count(&|_| true), Style::default()),
        ("Done", count(&|i| s.tasks[i].done), Style::default()),
        ("Critical", count(&|i| s.tasks[i].crit), Style::default()),
        ("Past their deadline", count(&|i| s.tasks[i].late), Style::default()),
        ("Work (hours)", Val::Num((s.work as f64 / 60.0).round()), Style { format: DECIMAL, ..Default::default() }),
        ("Cost", Val::Num((s.cost * 100.0).round() / 100.0), Style { format: MONEY, ..Default::default() }),
        ("Currency", text(p.currency.clone()), Style::default()),
        ("", Val::Empty, Style::default()),
        ("Hours per day", Val::Num(p.day_minutes as f64 / 60.0), Style::default()),
    ]);
    rows.extend(fmt_week(&p.week).into_iter().map(|w| ("Working time", text(w), Style::default())));
    for e in &p.exceptions {
        let when = fmt_range(e.from, e.to);
        rows.push(if e.hours.is_empty() { ("Day off", text(format!("{when} {}", e.name)), Style::default()) } else { ("Extra working day", text(format!("{when} {} {}", fmt_hours(&e.hours), e.name)), Style::default()) });
    }
    rows.extend(p.recurring.iter().map(|r| ("Day off", text(format!("every {}", fmt_recurring(r))), Style::default())));
    for (i, (k, v, st)) in rows.iter().enumerate() {
        let r = i + 1;
        let _ = write!(o, "<row r=\"{r}\"{}>", if r == 1 { " ht=\"24\" customHeight=\"1\"" } else { "" });
        if !k.is_empty() {
            b.cell(&mut o, 0, r, &Val::Text(k.to_string()), Style { color: "4E5A64", ..Default::default() });
            let left = Style { wrap: r == 2, indent: 1, ..*st };
            b.cell(&mut o, 1, r, v, left);
        }
        o.push_str("</row>");
    }
    let _ = write!(o, "</sheetData>{PAGE}</worksheet>");
    o.replace(" fitToHeight=\"0\"", "")
}

pub fn write(p: &Project, s: &Schedule) -> Vec<u8> {
    let mut b = Book::new(&p.currency);
    let (tasks, f1) = task_sheet(&mut b, p, s);
    let (people, f2) = plain_sheet(&mut b, &people_columns(p, s), 1);
    let (work, f3) = plain_sheet(&mut b, &assignment_columns(p, s), 2);
    let summary = summary_sheet(&mut b, p, s);
    let names = ["Tasks", "Resources", "Assignments", "Summary"];
    let kind = "application/vnd.openxmlformats-officedocument.spreadsheetml";
    let parts: String = (1..=4).map(|i| format!("<Override PartName=\"/xl/worksheets/sheet{i}.xml\" ContentType=\"{kind}.worksheet+xml\"/>")).collect();
    let types = format!("{XML}<Types xmlns=\"http://schemas.openxmlformats.org/package/2006/content-types\"><Default Extension=\"rels\" ContentType=\"application/vnd.openxmlformats-package.relationships+xml\"/><Default Extension=\"xml\" ContentType=\"application/xml\"/><Override PartName=\"/xl/workbook.xml\" ContentType=\"{kind}.sheet.main+xml\"/>{parts}<Override PartName=\"/xl/styles.xml\" ContentType=\"{kind}.styles+xml\"/><Override PartName=\"/xl/sharedStrings.xml\" ContentType=\"{kind}.sharedStrings+xml\"/></Types>");
    let pkg = "http://schemas.openxmlformats.org/package/2006/relationships";
    let root = format!("{XML}<Relationships xmlns=\"{pkg}\"><Relationship Id=\"rId1\" Type=\"{REL}/officeDocument\" Target=\"xl/workbook.xml\"/></Relationships>");
    let sheets: String = names.iter().enumerate().map(|(i, n)| format!("<sheet name=\"{n}\" sheetId=\"{0}\" r:id=\"rId{0}\"/>", i + 1)).collect();
    let mut defined: String = [f1, f2, f3].iter().enumerate().map(|(i, f)| format!("<definedName name=\"_xlnm._FilterDatabase\" localSheetId=\"{i}\" hidden=\"1\">{}!{f}</definedName>", names[i])).collect();
    // The header row on every printed page.
    defined.push_str("<definedName name=\"_xlnm.Print_Titles\" localSheetId=\"0\">Tasks!$1:$1</definedName>");
    let book = format!("{XML}<workbook xmlns=\"{MAIN}\" xmlns:r=\"{REL}\"><bookViews><workbookView activeTab=\"0\"/></bookViews><sheets>{sheets}</sheets><definedNames>{defined}</definedNames></workbook>");
    let mut rels: String = (1..=4).map(|i| format!("<Relationship Id=\"rId{i}\" Type=\"{REL}/worksheet\" Target=\"worksheets/sheet{i}.xml\"/>")).collect();
    rels.push_str(&format!("<Relationship Id=\"rId5\" Type=\"{REL}/styles\" Target=\"styles.xml\"/><Relationship Id=\"rId6\" Type=\"{REL}/sharedStrings\" Target=\"sharedStrings.xml\"/>"));
    let rels = format!("{XML}<Relationships xmlns=\"{pkg}\">{rels}</Relationships>");
    let strings: String = b.strings.iter().map(|s| format!("<si><t xml:space=\"preserve\">{}</t></si>", esc(s))).collect();
    let strings = format!("{XML}<sst xmlns=\"{MAIN}\" count=\"{}\" uniqueCount=\"{}\">{strings}</sst>", b.uses, b.strings.len());
    zip::write(&[
        ("[Content_Types].xml", types.into_bytes()),
        ("_rels/.rels", root.into_bytes()),
        ("xl/workbook.xml", book.into_bytes()),
        ("xl/_rels/workbook.xml.rels", rels.into_bytes()),
        ("xl/worksheets/sheet1.xml", tasks.into_bytes()),
        ("xl/worksheets/sheet2.xml", people.into_bytes()),
        ("xl/worksheets/sheet3.xml", work.into_bytes()),
        ("xl/worksheets/sheet4.xml", summary.into_bytes()),
        ("xl/styles.xml", b.styles_xml().into_bytes()),
        ("xl/sharedStrings.xml", strings.into_bytes()),
    ])
}
