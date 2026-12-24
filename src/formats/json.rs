//! A small JSON reader, for column mappings and rplan's own JSON.

#[derive(Debug, Clone, PartialEq)]
pub enum Json {
    Null,
    Bool(bool),
    Num(f64),
    Str(String),
    List(Vec<Json>),
    Map(Vec<(String, Json)>),
}

impl Json {
    pub fn get(&self, key: &str) -> Option<&Json> {
        match self {
            Json::Map(m) => m.iter().find(|(k, _)| k == key).map(|x| &x.1),
            _ => None,
        }
    }
    pub fn str(&self) -> Option<&str> {
        match self {
            Json::Str(s) => Some(s),
            _ => None,
        }
    }
    pub fn num(&self) -> Option<f64> {
        match self {
            Json::Num(n) => Some(*n),
            _ => None,
        }
    }
}

struct P<'a> {
    s: &'a str,
    at: usize,
}

pub fn parse(s: &str) -> Result<Json, String> {
    let mut p = P { s, at: 0 };
    let v = p.value(0)?;
    p.space();
    if p.at < s.len() {
        return Err(p.bad());
    }
    Ok(v)
}

impl P<'_> {
    fn bad(&self) -> String {
        format!("this isn't valid JSON (at character {})", self.s[..self.at].chars().count() + 1)
    }
    fn peek(&self) -> Option<u8> {
        self.s.as_bytes().get(self.at).copied()
    }
    fn space(&mut self) {
        while self.peek().is_some_and(|b| b.is_ascii_whitespace()) {
            self.at += 1;
        }
    }
    fn eat(&mut self, b: u8) -> bool {
        self.space();
        let y = self.peek() == Some(b);
        self.at += y as usize;
        y
    }
    fn value(&mut self, depth: usize) -> Result<Json, String> {
        self.space();
        if depth > 64 {
            return Err(self.bad());
        }
        for (w, v) in [("null", Json::Null), ("true", Json::Bool(true)), ("false", Json::Bool(false))] {
            if self.s[self.at..].starts_with(w) {
                self.at += w.len();
                return Ok(v);
            }
        }
        match self.peek() {
            Some(b'"') => self.string().map(Json::Str),
            Some(b'[') => {
                self.at += 1;
                let mut v = vec![];
                if self.eat(b']') {
                    return Ok(Json::List(v));
                }
                loop {
                    v.push(self.value(depth + 1)?);
                    if self.eat(b']') {
                        return Ok(Json::List(v));
                    }
                    if !self.eat(b',') {
                        return Err(self.bad());
                    }
                }
            }
            Some(b'{') => {
                self.at += 1;
                let mut v = vec![];
                if self.eat(b'}') {
                    return Ok(Json::Map(v));
                }
                loop {
                    self.space();
                    let k = self.string()?;
                    if !self.eat(b':') {
                        return Err(self.bad());
                    }
                    v.push((k, self.value(depth + 1)?));
                    if self.eat(b'}') {
                        return Ok(Json::Map(v));
                    }
                    if !self.eat(b',') {
                        return Err(self.bad());
                    }
                }
            }
            _ => {
                let n = self.s[self.at..].bytes().take_while(|b| b.is_ascii_digit() || b"+-.eE".contains(b)).count();
                let v = self.s[self.at..self.at + n].parse::<f64>().ok().filter(|v| v.is_finite()).ok_or_else(|| self.bad())?;
                self.at += n;
                Ok(Json::Num(v))
            }
        }
    }
    fn hex4(&mut self) -> Result<u32, String> {
        let v = self.s.get(self.at..self.at + 4).and_then(|h| u32::from_str_radix(h, 16).ok()).ok_or_else(|| self.bad())?;
        self.at += 4;
        Ok(v)
    }
    fn string(&mut self) -> Result<String, String> {
        if self.peek() != Some(b'"') {
            return Err(self.bad());
        }
        self.at += 1;
        let mut out = String::new();
        loop {
            let rest = &self.s[self.at..];
            let k = rest.find(['"', '\\']).ok_or_else(|| self.bad())?;
            out.push_str(&rest[..k]);
            self.at += k + 1;
            if rest.as_bytes()[k] == b'"' {
                return Ok(out);
            }
            let e = self.peek().ok_or_else(|| self.bad())?;
            if !e.is_ascii() {
                return Err(self.bad());
            }
            self.at += 1;
            out.push(match e {
                b'n' => '\n',
                b'r' => '\r',
                b't' => '\t',
                b'b' => '\u{8}',
                b'f' => '\u{c}',
                b'u' => {
                    let mut c = self.hex4()?;
                    if (0xD800..0xDC00).contains(&c) && self.s[self.at..].starts_with("\\u") {
                        self.at += 2;
                        let low = self.hex4()?;
                        c = 0x10000 + ((c - 0xD800) << 10) + (low.wrapping_sub(0xDC00) & 0x3FF);
                    }
                    char::from_u32(c).unwrap_or('\u{FFFD}')
                }
                c => c as char,
            });
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn reads_json() {
        let j = parse(r#" {"a": [1, -2.5e1, true, null], "b": {"c": "x\n\"\u00e9\ud83d\ude00"}} "#).unwrap();
        assert_eq!(j.get("a").unwrap(), &Json::List(vec![Json::Num(1.0), Json::Num(-25.0), Json::Bool(true), Json::Null]));
        assert_eq!(j.get("b").unwrap().get("c").unwrap().str(), Some("x\n\"é😀"));
        for bad in ["", "{", "[1,", "{\"a\"}", "\"x", "\"\\", "\"\\u12", "nul", "1 2", "\"\\é\""] {
            assert!(parse(bad).is_err(), "{bad}");
        }
        assert!(parse(&"[".repeat(100_000)).is_err());
    }
}
