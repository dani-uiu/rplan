//! CSV, TSV and text pasted from a spreadsheet.

use super::table::{task_columns, Grid, Row, Val};
use crate::model::Project;
use crate::schedule::Schedule;

/// Text in whatever encoding a spreadsheet or an old program wrote it: UTF-8, UTF-16 or
/// Windows-1252. Also says which, when it isn't UTF-8.
pub fn decode(b: &[u8]) -> (String, Option<&'static str>) {
    let wide = |b: &[u8], big: bool| {
        let u: Vec<u16> = b.chunks_exact(2).map(|c| if big { u16::from_be_bytes([c[0], c[1]]) } else { u16::from_le_bytes([c[0], c[1]]) }).collect();
        (String::from_utf16_lossy(&u), Some("UTF-16"))
    };
    match b {
        [0xEF, 0xBB, 0xBF, rest @ ..] => return (String::from_utf8_lossy(rest).into_owned(), None),
        [0xFF, 0xFE, rest @ ..] => return wide(rest, false),
        [0xFE, 0xFF, rest @ ..] => return wide(rest, true),
        _ => {}
    }
    // UTF-16 without its mark: every other byte of plain text is zero.
    let head = &b[..b.len().min(2000) & !1];
    if head.len() >= 8 {
        let zeros = |k: usize| head.iter().skip(k).step_by(2).filter(|x| **x == 0).count() * 2;
        let (even, odd) = (zeros(0), zeros(1));
        if odd * 10 > head.len() * 6 && even * 10 < head.len() {
            return wide(b, false);
        }
        if even * 10 > head.len() * 6 && odd * 10 < head.len() {
            return wide(b, true);
        }
    }
    match std::str::from_utf8(b) {
        Ok(s) => (s.to_string(), None),
        Err(_) => (b.iter().map(|&c| cp1252(c)).collect(), Some("Windows-1252")),
    }
}

const HIGH: [char; 32] = [
    '€', '\u{81}', '‚', 'ƒ', '„', '…', '†', '‡', 'ˆ', '‰', 'Š', '‹', 'Œ', '\u{8D}', 'Ž', '\u{8F}', '\u{90}', '‘', '’', '“', '”', '•', '–', '—', '˜', '™', 'š', '›', 'œ', '\u{9D}', 'ž', 'Ÿ',
];

fn cp1252(c: u8) -> char {
    if (0x80..0xA0).contains(&c) { HIGH[c as usize - 0x80] } else { c as char }
}

/// Windows-1252 bytes, or `None` if a character doesn't exist there.
pub fn encode_1252(s: &str) -> Option<Vec<u8>> {
    s.chars()
        .map(|c| match c as u32 {
            0..=0x7F | 0xA0..=0xFF => Some(c as u32 as u8),
            _ => HIGH.iter().position(|h| *h == c).map(|i| i as u8 + 0x80),
        })
        .collect()
}

fn records(s: &str, sep: char, quotes: bool, max: usize) -> Option<Vec<Vec<String>>> {
    let mut out = vec![];
    let mut row: Vec<String> = vec![];
    let mut cell = String::new();
    let mut quoted = false;
    let mut it = s.chars().peekable();
    while let Some(c) = it.next() {
        if quoted {
            if c != '"' {
                cell.push(c);
            } else if it.peek() == Some(&'"') {
                cell.push('"');
                it.next();
            } else {
                quoted = false;
            }
        } else if c == '"' && quotes && cell.trim().is_empty() {
            cell.clear();
            quoted = true;
        } else if c == sep {
            row.push(std::mem::take(&mut cell));
        } else if c == '\n' || c == '\r' {
            if c == '\r' && it.peek() == Some(&'\n') {
                it.next();
            }
            row.push(std::mem::take(&mut cell));
            out.push(std::mem::take(&mut row));
            if out.len() >= max {
                return Some(out);
            }
        } else {
            cell.push(c);
        }
    }
    if quoted {
        return None;
    }
    if !cell.is_empty() || !row.is_empty() {
        row.push(cell);
        out.push(row);
    }
    Some(out)
}

/// The separator that cuts the first lines into the most even table.
fn separator(s: &str) -> char {
    let mut best = (0, ',');
    for sep in ['\t', ';', ',', '|'] {
        let r = records(s, sep, true, 30).or_else(|| records(s, sep, false, 30)).unwrap_or_default();
        let mut widths: Vec<usize> = r.iter().map(Vec::len).filter(|w| *w > 1).collect();
        widths.sort();
        let Some(&mid) = widths.get(widths.len() / 2) else { continue };
        let score = widths.iter().filter(|w| **w == mid).count() * 100 + mid.min(50);
        if score > best.0 {
            best = (score, sep);
        }
    }
    best.1
}

pub fn read(text: &str, name: &str) -> Grid {
    // Excel's own hint: a first line with "sep=;".
    let (text, told, skipped) = match text.strip_prefix("sep=").and_then(|r| Some((r.chars().next()?, r.split_once('\n')?.1))) {
        Some((c, rest)) => (rest, Some(c), 1),
        None => (text, None, 0),
    };
    let sep = told.unwrap_or_else(|| separator(text));
    // A quote that never closes would swallow the rest of the file: then quotes are just text.
    let rows = records(text, sep, true, usize::MAX).or_else(|| records(text, sep, false, usize::MAX)).unwrap_or_default();
    let cell = |c: String| {
        // An apostrophe keeps "=…" from running as a formula (see `write`).
        let c = match c.strip_prefix('\'') {
            Some(r) if r.starts_with(['=', '+', '-', '@']) => r.to_string(),
            _ => c,
        };
        if c.trim().is_empty() { Val::Empty } else { Val::Text(c) }
    };
    let rows = rows
        .into_iter()
        .enumerate()
        .map(|(i, r)| Row { num: i + 1 + skipped, cells: r.into_iter().take(500).map(cell).collect(), indent: 0 })
        .filter(|r: &Row| r.cells.iter().any(|c| !c.is_empty()))
        .collect();
    Grid { name: name.to_string(), rows }
}

/// The task table. With a byte order mark, so Excel shows accents.
pub fn write(p: &Project, s: &Schedule, sep: char) -> Vec<u8> {
    let cols = task_columns(p, s);
    let mut o = String::from("\u{FEFF}");
    let mut put = |v: String, text: bool, last: bool| {
        // Spreadsheets run text that starts like a formula.
        let v = if text && v.starts_with(['=', '+', '-', '@']) { format!("'{v}") } else { v };
        if v.contains([sep, '"', '\n', '\r']) || v.starts_with(' ') {
            o.push('"');
            o.push_str(&v.replace('"', "\"\""));
            o.push('"');
        } else {
            o.push_str(&v);
        }
        o.push_str(if last { "\r\n" } else { "" });
        if !last {
            o.push(sep);
        }
    };
    let n = cols.len();
    for (k, c) in cols.iter().enumerate() {
        put(c.title.clone(), true, k + 1 == n);
    }
    for i in 0..p.tasks.len() {
        for (k, c) in cols.iter().enumerate() {
            put(c.cells[i].text(), matches!(c.cells[i], Val::Text(_)), k + 1 == n);
        }
    }
    o.into_bytes()
}

#[cfg(test)]
mod tests {
    use super::*;

    fn cells(s: &str) -> Vec<Vec<String>> {
        read(s, "x").rows.iter().map(|r| r.cells.iter().map(Val::text).collect()).collect()
    }

    #[test]
    fn separators_quotes_and_newlines() {
        assert_eq!(cells("a;b;c\n1,5;\"x;\"\"y\"\"\nz\";3\n\n4;5;6"), [["a", "b", "c"], ["1,5", "x;\"y\"\nz", "3"], ["4", "5", "6"]]);
        assert_eq!(cells("a\tb\r\n1, 2, 3\t4\r\n"), [["a", "b"], ["1, 2, 3", "4"]]);
        assert_eq!(cells("sep=|\na|b\n"), [["a", "b"]]);
        assert_eq!(cells("a,b\n\"open,1\nc,2").len(), 3, "a quote that never closes is text");
        assert_eq!(read("a,b\n\n\nc,d", "x").rows[1].num, 4);
        assert!(cells("").is_empty());
    }

    #[test]
    fn encodings() {
        let s = "Tarea,Año\nDiseño “A”,1 €";
        let le: Vec<u8> = s.encode_utf16().flat_map(u16::to_le_bytes).collect();
        let be: Vec<u8> = s.encode_utf16().flat_map(u16::to_be_bytes).collect();
        assert_eq!(decode(s.as_bytes()), (s.into(), None));
        assert_eq!(decode(&[&[0xEF, 0xBB, 0xBF], s.as_bytes()].concat()), (s.into(), None));
        assert_eq!(decode(&[&[0xFF, 0xFE], &le[..]].concat()).0, s);
        assert_eq!(decode(&[&[0xFE, 0xFF], &be[..]].concat()).0, s);
        assert_eq!((decode(&le).0, decode(&be).0), (s.into(), s.into()));
        assert_eq!(decode(&encode_1252(s).unwrap()), (s.into(), Some("Windows-1252")));
        assert_eq!(encode_1252("日"), None);
    }
}
