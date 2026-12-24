//! A small XML reader that keeps attributes and never builds a tree, so a sheet with
//! 50,000 rows is read in one pass.

use std::borrow::Cow;

pub enum Ev<'a> {
    /// Name without its prefix, attributes as written, and whether it closes itself.
    Open(&'a str, Attrs<'a>, bool),
    Close(&'a str),
    Text(Cow<'a, str>),
}

#[derive(Clone, Copy)]
pub struct Attrs<'a>(&'a str);

impl<'a> Attrs<'a> {
    /// All attributes: (name as written, value).
    pub fn iter(self) -> impl Iterator<Item = (&'a str, Cow<'a, str>)> {
        let mut s = self.0;
        std::iter::from_fn(move || {
            let (k, rest) = s.split_once('=')?;
            let rest = rest.trim_start();
            let q = rest.chars().next().filter(|c| *c == '"' || *c == '\'')?;
            let end = rest[1..].find(q)? + 1;
            s = &rest[end + 1..];
            Some((k.trim(), unescape(&rest[1..end])))
        })
    }
    /// By name; `:id` finds an `id` with any prefix.
    pub fn get(self, name: &str) -> Option<Cow<'a, str>> {
        self.iter().find(|(k, _)| *k == name || (name.starts_with(':') && k.ends_with(name))).map(|x| x.1)
    }
    pub fn num<T: std::str::FromStr>(self, name: &str) -> Option<T> {
        self.get(name).and_then(|v| v.trim().parse().ok())
    }
}

pub struct Reader<'a> {
    src: &'a str,
    at: usize,
}

fn local(n: &str) -> &str {
    n.rsplit(':').next().unwrap_or(n)
}

impl<'a> Reader<'a> {
    pub fn new(src: &'a str) -> Reader<'a> {
        Reader { src, at: 0 }
    }

    /// The next piece; `None` at the end. A document cut in the middle of a tag is an error.
    pub fn next(&mut self) -> Result<Option<Ev<'a>>, String> {
        let cut = || "the file is damaged or incomplete (its XML stops in the middle)".to_string();
        loop {
            let rest = &self.src[self.at..];
            if rest.is_empty() {
                return Ok(None);
            }
            if !rest.starts_with('<') {
                let end = rest.find('<').unwrap_or(rest.len());
                self.at += end;
                return Ok(Some(Ev::Text(unescape(&rest[..end]))));
            }
            if let Some(r) = rest.strip_prefix("<![CDATA[") {
                let end = r.find("]]>").ok_or_else(cut)?;
                self.at += end + 12;
                return Ok(Some(Ev::Text(Cow::Borrowed(&r[..end]))));
            }
            let skip = if rest.starts_with("<?") { Some("?>") } else if rest.starts_with("<!--") { Some("-->") } else if rest.starts_with("<!") { Some(">") } else { None };
            if let Some(e) = skip {
                self.at += rest.find(e).ok_or_else(cut)? + e.len();
                continue;
            }
            let mut quote = 0u8;
            let end = rest
                .bytes()
                .position(|b| {
                    if quote != 0 {
                        if b == quote {
                            quote = 0;
                        }
                        return false;
                    }
                    if b == b'"' || b == b'\'' {
                        quote = b;
                    }
                    b == b'>'
                })
                .ok_or_else(cut)?;
            self.at += end + 1;
            let tag = &rest[1..end];
            if let Some(n) = tag.strip_prefix('/') {
                return Ok(Some(Ev::Close(local(n.trim()))));
            }
            let (tag, empty) = tag.strip_suffix('/').map_or((tag, false), |t| (t, true));
            let (name, attrs) = tag.split_once(|c: char| c.is_ascii_whitespace()).unwrap_or((tag, ""));
            return Ok(Some(Ev::Open(local(name), Attrs(attrs), empty)));
        }
    }
}

pub fn unescape(s: &str) -> Cow<'_, str> {
    if !s.contains('&') {
        return Cow::Borrowed(s);
    }
    let mut out = String::with_capacity(s.len());
    let mut rest = s;
    while let Some(i) = rest.find('&') {
        out.push_str(&rest[..i]);
        rest = &rest[i + 1..];
        let end = rest.bytes().take(12).position(|b| b == b';');
        let c = end.and_then(|j| match &rest[..j] {
            "lt" => Some('<'),
            "gt" => Some('>'),
            "amp" => Some('&'),
            "quot" => Some('"'),
            "apos" => Some('\''),
            e => {
                let n = e.strip_prefix('#')?;
                let v = match n.strip_prefix(['x', 'X']) {
                    Some(h) => u32::from_str_radix(h, 16).ok()?,
                    None => n.parse().ok()?,
                };
                char::from_u32(v)
            }
        });
        match (c, end) {
            (Some(c), Some(j)) => {
                out.push(c);
                rest = &rest[j + 1..];
            }
            _ => out.push('&'),
        }
    }
    out.push_str(rest);
    Cow::Owned(out)
}

/// Text for an element or an attribute, without the control characters XML doesn't allow.
pub fn esc(s: &str) -> String {
    let mut o = String::with_capacity(s.len() + 8);
    for c in s.chars() {
        match c {
            '&' => o.push_str("&amp;"),
            '<' => o.push_str("&lt;"),
            '>' => o.push_str("&gt;"),
            '"' => o.push_str("&quot;"),
            '\t' | '\n' | '\r' => o.push(c),
            c if (c as u32) < 32 || c == '\u{FFFE}' || c == '\u{FFFF}' => {}
            c => o.push(c),
        }
    }
    o
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn reads_tags_attributes_and_text() {
        let mut r = Reader::new("<?xml version='1.0'?><!-- <x> --><a:b r:id=\"1>2\" n = 'é &amp; &#65;'>x &lt; y<c/><![CDATA[<raw>]]></a:b>");
        let mut log = String::new();
        while let Some(e) = r.next().unwrap() {
            match e {
                Ev::Open(n, a, empty) => log.push_str(&format!("[{n} {:?} {:?} {empty}]", a.get(":id"), a.get("n"))),
                Ev::Close(n) => log.push_str(&format!("[/{n}]")),
                Ev::Text(t) => log.push_str(&t),
            }
        }
        assert_eq!(log, r#"[b Some("1>2") Some("é & A") false]x < y[c None None true]<raw>[/b]"#);
        for bad in ["<a", "<a b='", "<!-- x", "<![CDATA[ x"] {
            assert!(Reader::new(bad).next().is_err());
        }
        assert_eq!(unescape("a & b &nope; &#xZZ;"), "a & b &nope; &#xZZ;");
        assert_eq!(esc("a\u{1}<\"&"), "a&lt;&quot;&amp;");
    }
}
