//! Zip files, just enough for Office documents: reading (stored and deflated entries, with a
//! limit on how much may come out) and writing.

use std::cell::Cell;

/// The most a file may unpack to, all entries together. A real plan is far below this.
const MAX_OUT: usize = 200 << 20;
const MAX_ENTRIES: usize = 10_000;

const DAMAGED: &str = "the file is damaged or incomplete (its zip data can't be read): download or save it again";
const TOO_BIG: &str = "the file unpacks to more than 200 MB, which is too much for a project: save it again with only the task sheet";

pub fn crc32(data: &[u8]) -> u32 {
    const fn table() -> [u32; 256] {
        let mut t = [0u32; 256];
        let mut i = 0;
        while i < 256 {
            let mut c = i as u32;
            let mut k = 0;
            while k < 8 {
                c = if c & 1 == 1 { 0xEDB8_8320 ^ (c >> 1) } else { c >> 1 };
                k += 1;
            }
            t[i] = c;
            i += 1;
        }
        t
    }
    static T: [u32; 256] = table();
    !data.iter().fold(!0u32, |c, &b| T[((c ^ b as u32) & 255) as usize] ^ (c >> 8))
}

// ---------- inflate ----------

struct Bits<'a> {
    data: &'a [u8],
    pos: usize,
    buf: u64,
    n: u32,
}

impl Bits<'_> {
    fn fill(&mut self) {
        while self.n <= 48 && self.pos < self.data.len() {
            self.buf |= (self.data[self.pos] as u64) << self.n;
            self.pos += 1;
            self.n += 8;
        }
    }
    fn take(&mut self, k: u32) -> Result<u32, String> {
        if self.n < k {
            self.fill();
            if self.n < k {
                return Err(DAMAGED.into());
            }
        }
        let v = (self.buf & ((1u64 << k) - 1)) as u32;
        self.buf >>= k;
        self.n -= k;
        Ok(v)
    }
}

const FAST: u32 = 10;

/// A canonical Huffman code: a table for short codes, a walk for the long ones.
struct Huff {
    fast: Vec<u16>,
    count: [u16; 16],
    symbol: Vec<u16>,
}

impl Huff {
    fn new(lens: &[u8]) -> Result<Huff, String> {
        let mut count = [0u16; 16];
        for &l in lens {
            count[l as usize] += 1;
        }
        count[0] = 0;
        let mut left = 1i32;
        for c in &count[1..] {
            left = left * 2 - *c as i32;
            if left < 0 {
                return Err(DAMAGED.into());
            }
        }
        let mut offs = [0u16; 16];
        let mut code = [0u32; 16];
        for i in 1..15 {
            offs[i + 1] = offs[i] + count[i];
            code[i + 1] = (code[i] + count[i] as u32) << 1;
        }
        let mut symbol = vec![0u16; lens.len()];
        let mut fast = vec![0u16; 1 << FAST];
        for (s, &l) in lens.iter().enumerate().filter(|(_, l)| **l > 0) {
            let l = l as usize;
            symbol[offs[l] as usize] = s as u16;
            offs[l] += 1;
            let c = code[l];
            code[l] += 1;
            if l as u32 <= FAST {
                let mut at = (c.reverse_bits() >> (32 - l)) as usize;
                while at < fast.len() {
                    fast[at] = (s as u16) << 4 | l as u16;
                    at += 1 << l;
                }
            }
        }
        Ok(Huff { fast, count, symbol })
    }

    fn decode(&self, b: &mut Bits) -> Result<usize, String> {
        if b.n < 15 {
            b.fill();
        }
        let f = self.fast[(b.buf & ((1 << FAST) - 1)) as usize];
        if f != 0 && (f & 15) as u32 <= b.n {
            b.buf >>= f & 15;
            b.n -= (f & 15) as u32;
            return Ok((f >> 4) as usize);
        }
        let (mut code, mut first, mut index) = (0i32, 0i32, 0i32);
        for len in 1..16 {
            code |= b.take(1)? as i32;
            let c = self.count[len] as i32;
            if code - c < first {
                return Ok(self.symbol[(index + code - first) as usize] as usize);
            }
            index += c;
            first = (first + c) << 1;
            code <<= 1;
        }
        Err(DAMAGED.into())
    }
}

const LEN_BASE: [u16; 29] = [3, 4, 5, 6, 7, 8, 9, 10, 11, 13, 15, 17, 19, 23, 27, 31, 35, 43, 51, 59, 67, 83, 99, 115, 131, 163, 195, 227, 258];
const LEN_BITS: [u8; 29] = [0, 0, 0, 0, 0, 0, 0, 0, 1, 1, 1, 1, 2, 2, 2, 2, 3, 3, 3, 3, 4, 4, 4, 4, 5, 5, 5, 5, 0];
const DIST_BASE: [u16; 30] = [1, 2, 3, 4, 5, 7, 9, 13, 17, 25, 33, 49, 65, 97, 129, 193, 257, 385, 513, 769, 1025, 1537, 2049, 3073, 4097, 6145, 8193, 12289, 16385, 24577];
const DIST_BITS: [u8; 30] = [0, 0, 0, 0, 1, 1, 2, 2, 3, 3, 4, 4, 5, 5, 6, 6, 7, 7, 8, 8, 9, 9, 10, 10, 11, 11, 12, 12, 13, 13];

fn fixed_lens() -> Vec<u8> {
    (0..288).map(|i| if i < 144 { 8 } else if i < 256 { 9 } else if i < 280 { 7 } else { 8 }).collect()
}

/// Unpacks raw deflate data, giving up once more than `limit` bytes come out.
pub fn inflate(data: &[u8], limit: usize) -> Result<Vec<u8>, String> {
    let mut b = Bits { data, pos: 0, buf: 0, n: 0 };
    let mut out: Vec<u8> = Vec::with_capacity((data.len() * 4).min(limit).min(16 << 20));
    loop {
        let last = b.take(1)? == 1;
        match b.take(2)? {
            0 => {
                let k = b.n % 8;
                b.take(k)?;
                let len = b.take(16)? as usize;
                if b.take(16)? as usize != len ^ 0xFFFF {
                    return Err(DAMAGED.into());
                }
                if out.len() + len > limit {
                    return Err(TOO_BIG.into());
                }
                for _ in 0..len {
                    out.push(b.take(8)? as u8);
                }
            }
            t @ (1 | 2) => {
                let (lit, dist) = if t == 1 {
                    (Huff::new(&fixed_lens())?, Huff::new(&[5; 30])?)
                } else {
                    let (nl, nd, nc) = (b.take(5)? as usize + 257, b.take(5)? as usize + 1, b.take(4)? as usize + 4);
                    let mut cl = [0u8; 19];
                    for &i in &[16, 17, 18, 0, 8, 7, 9, 6, 10, 5, 11, 4, 12, 3, 13, 2, 14, 1, 15][..nc] {
                        cl[i] = b.take(3)? as u8;
                    }
                    let h = Huff::new(&cl)?;
                    let mut lens: Vec<u8> = Vec::with_capacity(nl + nd);
                    while lens.len() < nl + nd {
                        let (v, n) = match h.decode(&mut b)? {
                            16 => (*lens.last().ok_or(DAMAGED)?, 3 + b.take(2)?),
                            17 => (0, 3 + b.take(3)?),
                            18 => (0, 11 + b.take(7)?),
                            s => (s as u8, 1),
                        };
                        lens.extend(std::iter::repeat_n(v, n as usize));
                    }
                    if lens.len() > nl + nd {
                        return Err(DAMAGED.into());
                    }
                    (Huff::new(&lens[..nl])?, Huff::new(&lens[nl..])?)
                };
                loop {
                    let s = lit.decode(&mut b)?;
                    if s < 256 {
                        if out.len() >= limit {
                            return Err(TOO_BIG.into());
                        }
                        out.push(s as u8);
                    } else if s == 256 {
                        break;
                    } else {
                        let s = s - 257;
                        let len = *LEN_BASE.get(s).ok_or(DAMAGED)? as usize + b.take(LEN_BITS[s] as u32)? as usize;
                        let d = dist.decode(&mut b)?;
                        let d = *DIST_BASE.get(d).ok_or(DAMAGED)? as usize + b.take(DIST_BITS[d] as u32)? as usize;
                        if d > out.len() {
                            return Err(DAMAGED.into());
                        }
                        if out.len() + len > limit {
                            return Err(TOO_BIG.into());
                        }
                        let from = out.len() - d;
                        for i in from..from + len {
                            out.push(out[i]);
                        }
                    }
                }
            }
            _ => return Err(DAMAGED.into()),
        }
        if last {
            return Ok(out);
        }
    }
}

// ---------- deflate ----------

struct Out {
    bytes: Vec<u8>,
    buf: u64,
    n: u32,
}

impl Out {
    fn put(&mut self, v: u32, k: u32) {
        self.buf |= (v as u64) << self.n;
        self.n += k;
        while self.n >= 8 {
            self.bytes.push(self.buf as u8);
            self.buf >>= 8;
            self.n -= 8;
        }
    }
    /// A literal, length or end symbol in the fixed code.
    fn sym(&mut self, s: u32) {
        let (c, l) = match s {
            0..=143 => (0x30 + s, 8),
            144..=255 => (0x190 + s - 144, 9),
            256..=279 => (s - 256, 7),
            _ => (0xC0 + s - 280, 8),
        };
        self.put(c.reverse_bits() >> (32 - l), l);
    }
}

/// Packs with matches of up to 258 bytes and the fixed Huffman code: small code, and tables
/// (very repetitive XML) still shrink to a tenth or less.
pub fn deflate(data: &[u8]) -> Vec<u8> {
    const HASH: usize = 1 << 15;
    const WINDOW: usize = 1 << 15;
    let mut o = Out { bytes: Vec::with_capacity(data.len() / 6 + 16), buf: 0, n: 0 };
    o.put(1, 1);
    o.put(1, 2);
    let hash = |i: usize| ((data[i] as usize) << 10 ^ (data[i + 1] as usize) << 5 ^ data[i + 2] as usize) & (HASH - 1);
    let mut head = vec![usize::MAX; HASH];
    let mut prev = vec![usize::MAX; WINDOW];
    let mut i = 0;
    while i < data.len() {
        let (mut best, mut dist) = (0, 0);
        if i + 3 <= data.len() {
            let max = (data.len() - i).min(258);
            let mut c = head[hash(i)];
            for _ in 0..24 {
                if c == usize::MAX || i - c > WINDOW - 1 {
                    break;
                }
                if best == 0 || data[c + best.min(max - 1)] == data[i + best.min(max - 1)] {
                    let l = data[c..c + max].iter().zip(&data[i..i + max]).take_while(|(a, b)| a == b).count();
                    if l > best {
                        (best, dist) = (l, i - c);
                        if l == max {
                            break;
                        }
                    }
                }
                let p = prev[c % WINDOW];
                if p == usize::MAX || p >= c {
                    break;
                }
                c = p;
            }
        }
        let step = if best >= 3 {
            let s = LEN_BASE.iter().rposition(|&b| b as usize <= best).unwrap_or(0);
            o.sym(257 + s as u32);
            o.put((best - LEN_BASE[s] as usize) as u32, LEN_BITS[s] as u32);
            let d = DIST_BASE.iter().rposition(|&b| b as usize <= dist).unwrap_or(0);
            o.put((d as u32).reverse_bits() >> 27, 5);
            o.put((dist - DIST_BASE[d] as usize) as u32, DIST_BITS[d] as u32);
            best
        } else {
            o.sym(data[i] as u32);
            1
        };
        for k in i..i + step {
            if k + 3 <= data.len() {
                let h = hash(k);
                prev[k % WINDOW] = head[h];
                head[h] = k;
            }
        }
        i += step;
    }
    o.sym(256);
    o.put(0, 7);
    o.bytes
}

// ---------- the container ----------

struct Entry {
    name: String,
    method: u16,
    flags: u16,
    crc: u32,
    size: usize,
    offset: usize,
}

pub struct Archive<'a> {
    data: &'a [u8],
    entries: Vec<Entry>,
    left: Cell<usize>,
}

fn u16_at(d: &[u8], i: usize) -> Result<usize, String> {
    d.get(i..i + 2).map(|b| u16::from_le_bytes([b[0], b[1]]) as usize).ok_or_else(|| DAMAGED.into())
}

fn u32_at(d: &[u8], i: usize) -> Result<usize, String> {
    d.get(i..i + 4).map(|b| u32::from_le_bytes([b[0], b[1], b[2], b[3]]) as usize).ok_or_else(|| DAMAGED.into())
}

impl<'a> Archive<'a> {
    pub fn open(data: &'a [u8]) -> Result<Archive<'a>, String> {
        let from = data.len().saturating_sub(65_557);
        let end = (from..data.len().saturating_sub(21)).rev().find(|&i| data[i..].starts_with(b"PK\x05\x06")).ok_or(DAMAGED)?;
        let count = u16_at(data, end + 10)?;
        let mut at = u32_at(data, end + 16)?;
        let mut entries = vec![];
        for _ in 0..count.min(MAX_ENTRIES) {
            if !data.get(at..).is_some_and(|d| d.starts_with(b"PK\x01\x02")) {
                return Err(DAMAGED.into());
            }
            let (nl, xl, cl) = (u16_at(data, at + 28)?, u16_at(data, at + 30)?, u16_at(data, at + 32)?);
            let name = data.get(at + 46..at + 46 + nl).ok_or(DAMAGED)?;
            entries.push(Entry {
                name: String::from_utf8_lossy(name).replace('\\', "/"),
                flags: u16_at(data, at + 8)? as u16,
                method: u16_at(data, at + 10)? as u16,
                crc: u32_at(data, at + 16)? as u32,
                size: u32_at(data, at + 20)?,
                offset: u32_at(data, at + 42)?,
            });
            at += 46 + nl + xl + cl;
        }
        Ok(Archive { data, entries, left: Cell::new(MAX_OUT) })
    }

    pub fn has(&self, name: &str) -> bool {
        self.entries.iter().any(|e| e.name.eq_ignore_ascii_case(name))
    }

    /// An entry's contents; `None` if there is no such entry.
    pub fn read(&self, name: &str) -> Result<Option<Vec<u8>>, String> {
        let Some(e) = self.entries.iter().find(|e| e.name.eq_ignore_ascii_case(name)) else { return Ok(None) };
        if e.flags & 1 == 1 {
            return Err("the file is protected with a password: save it without one and import it again".into());
        }
        if !self.data.get(e.offset..).is_some_and(|d| d.starts_with(b"PK\x03\x04")) {
            return Err(DAMAGED.into());
        }
        let from = e.offset + 30 + u16_at(self.data, e.offset + 26)? + u16_at(self.data, e.offset + 28)?;
        let raw = self.data.get(from..from.saturating_add(e.size)).ok_or(DAMAGED)?;
        let out = match e.method {
            0 if raw.len() > self.left.get() => return Err(TOO_BIG.into()),
            0 => raw.to_vec(),
            8 => inflate(raw, self.left.get())?,
            _ => return Err("the file uses an unusual kind of zip compression: open it in Excel and save it again".into()),
        };
        self.left.set(self.left.get() - out.len());
        if crc32(&out) != e.crc {
            return Err(DAMAGED.into());
        }
        Ok(Some(out))
    }
}

/// A zip file with these entries, in order.
pub fn write(files: &[(&str, Vec<u8>)]) -> Vec<u8> {
    let mut out: Vec<u8> = vec![];
    let mut dir: Vec<u8> = vec![];
    for (name, body) in files {
        let packed = deflate(body);
        let at = out.len() as u32;
        // Version 2.0, no flags, deflate, 1980-01-01 00:00: the same plan gives the same file.
        let mut h: Vec<u8> = vec![20, 0, 0, 0, 8, 0, 0, 0, 0x21, 0];
        for v in [crc32(body), packed.len() as u32, body.len() as u32] {
            h.extend_from_slice(&v.to_le_bytes());
        }
        h.extend_from_slice(&(name.len() as u16).to_le_bytes());
        h.extend_from_slice(&[0, 0]);
        out.extend_from_slice(b"PK\x03\x04");
        out.extend_from_slice(&h);
        out.extend_from_slice(name.as_bytes());
        out.extend_from_slice(&packed);
        dir.extend_from_slice(b"PK\x01\x02\x14\x00");
        dir.extend_from_slice(&h);
        dir.extend_from_slice(&[0; 10]);
        dir.extend_from_slice(&at.to_le_bytes());
        dir.extend_from_slice(name.as_bytes());
    }
    let (at, len, n) = (out.len() as u32, dir.len() as u32, files.len() as u16);
    out.extend_from_slice(&dir);
    out.extend_from_slice(b"PK\x05\x06\x00\x00\x00\x00");
    out.extend_from_slice(&n.to_le_bytes());
    out.extend_from_slice(&n.to_le_bytes());
    out.extend_from_slice(&len.to_le_bytes());
    out.extend_from_slice(&at.to_le_bytes());
    out.extend_from_slice(&[0, 0]);
    out
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn packs_and_unpacks() {
        let mut noise = vec![];
        let mut x = 7u32;
        for _ in 0..70_000 {
            x = x.wrapping_mul(1_103_515_245).wrapping_add(12345);
            noise.push((x >> 16) as u8);
        }
        let xml = "<row r=\"1\"><c r=\"A1\" s=\"4\"><v>12</v></c></row>".repeat(5000);
        for d in [&b""[..], b"a", b"abc", b"aaaaaaaaaaaaaaaaaaaaaaaaaaa", &noise, xml.as_bytes()] {
            assert_eq!(inflate(&deflate(d), MAX_OUT).unwrap(), d);
        }
        assert!(deflate(xml.as_bytes()).len() * 20 < xml.len());
        assert_eq!(crc32(b"123456789"), 0xCBF4_3926);
        let z = write(&[("a.txt", b"hello".to_vec()), ("d/b.txt", noise.clone())]);
        let a = Archive::open(&z).unwrap();
        assert_eq!(a.read("d/b.txt").unwrap().unwrap(), noise);
        assert_eq!(a.read("A.TXT").unwrap().unwrap(), b"hello");
        assert!(a.read("nope").unwrap().is_none());
    }

    #[test]
    fn reads_dynamic_codes_from_another_program() {
        // zlib level 9, raw, of "task,start,finish\n" + 60 numbered lines.
        let z = include_bytes!("../../tests/fixtures/formats/dynamic.deflate");
        let t = String::from_utf8(inflate(z, 1 << 20).unwrap()).unwrap();
        assert!(t.starts_with("task,start,finish\n") && t.contains("Task 59,2026-11-09,"), "{t}");
    }

    #[test]
    fn damage_and_bombs_are_errors() {
        let z = write(&[("a", vec![0u8; 5 << 20])]);
        for n in 0..z.len().min(400) {
            if let Ok(a) = Archive::open(&z[..n]) {
                let _ = a.read("a");
            }
        }
        // The headers byte by byte, and here and there in the data.
        for i in (0..z.len()).filter(|i| *i < 60 || *i % 997 == 0 || *i + 100 > z.len()) {
            let mut y = z.clone();
            y[i] ^= 0x55;
            if let Ok(a) = Archive::open(&y) {
                let _ = a.read("a");
            }
        }
        assert!(inflate(&deflate(&vec![0u8; 3 << 20]), 1 << 20).unwrap_err().contains("200 MB"));
        // The same large entry many times over: the limit is on the total.
        let a = Archive { left: Cell::new(6 << 20), ..Archive::open(&z).unwrap() };
        assert!(a.read("a").is_ok() && a.read("a").is_err());
    }
}
