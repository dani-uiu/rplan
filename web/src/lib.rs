//! rplan's engine in the browser. The page talks to it with the same requests the desktop
//! app sends to its local server; `web/static/app/engine.js` is the other side of this.
//!
//! Text crosses as UTF-8 buffers: the page asks for room with `alloc`, writes there and
//! passes the address; answers come back as an address with the length in front.

#![cfg(target_arch = "wasm32")]

use rplan::server::{answer, Ctx, Req, Resp};
use rplan::store::mem;
use std::sync::OnceLock;

fn ctx() -> &'static Ctx {
    static CTX: OnceLock<Ctx> = OnceLock::new();
    CTX.get_or_init(|| Ctx::new("", 0, String::new()))
}

#[no_mangle]
pub extern "C" fn alloc(len: usize) -> *mut u8 {
    let mut v: Vec<u8> = Vec::with_capacity(len.max(1));
    let p = v.as_mut_ptr();
    std::mem::forget(v);
    p
}

/// # Safety
/// `p` and `len` must come from one `alloc(len)`, fully written, and not be used again.
unsafe fn take(p: *mut u8, len: usize) -> Vec<u8> {
    Vec::from_raw_parts(p, len, len.max(1))
}

/// Hands a buffer to the page: 4 bytes of length, then the bytes. It gives it back with `release`.
fn give(body: Vec<u8>) -> *mut u8 {
    let mut v = Vec::with_capacity(body.len() + 4);
    v.extend_from_slice(&(body.len() as u32).to_le_bytes());
    v.extend_from_slice(&body);
    Box::into_raw(v.into_boxed_slice()) as *mut u8
}

/// # Safety
/// `p` must be an address returned by `request` or `changes`, released once.
#[no_mangle]
pub unsafe extern "C" fn release(p: *mut u8) {
    let len = u32::from_le_bytes(std::ptr::read_unaligned(p as *const [u8; 4])) as usize + 4;
    drop(Box::from_raw(std::ptr::slice_from_raw_parts_mut(p, len)));
}

/// `METHOD /path?query`, header lines, an empty line and the body → `code type`, header lines,
/// an empty line and the body.
///
/// # Safety
/// See `take`.
#[no_mangle]
pub unsafe extern "C" fn request(p: *mut u8, len: usize) -> *mut u8 {
    let raw = take(p, len);
    let cut = raw.windows(2).position(|w| w == b"\n\n").unwrap_or(raw.len());
    let head = String::from_utf8_lossy(&raw[..cut]).to_string();
    let mut lines = head.lines();
    let (method, target) = lines.next().unwrap_or("").split_once(' ').unwrap_or(("", ""));
    let (path, query) = target.split_once('?').unwrap_or((target, ""));
    let req = Req {
        method: method.into(),
        path: path.into(),
        query: query.into(),
        headers: lines.filter_map(|l| l.split_once(": ")).map(|(k, v)| (k.into(), v.into())).collect(),
        body: raw.get(cut + 2..).unwrap_or_default().to_vec(),
    };
    let r = answer(&req, ctx());
    give(pack(r))
}

fn pack(r: Resp) -> Vec<u8> {
    let mut out = format!("{} {}\n", r.code, r.ctype).into_bytes();
    for (k, v) in &r.extra {
        out.extend_from_slice(format!("{k}: {v}\n").as_bytes());
    }
    out.push(b'\n');
    out.extend_from_slice(&r.body);
    out
}

/// Loads a file the page had stored: `name\ntime\n` and its text.
///
/// # Safety
/// See `take`.
#[no_mangle]
pub unsafe extern "C" fn put(p: *mut u8, len: usize) {
    let s = String::from_utf8(take(p, len)).unwrap_or_default();
    let mut it = s.splitn(3, '\n');
    if let (Some(name), Some(at), Some(text)) = (it.next(), it.next(), it.next()) {
        mem::put(name, text.to_string(), at.parse().unwrap_or(0));
    }
}

/// Deletes a file.
///
/// # Safety
/// See `take`.
#[no_mangle]
pub unsafe extern "C" fn remove(p: *mut u8, len: usize) {
    mem::remove(&String::from_utf8(take(p, len)).unwrap_or_default());
}

/// Opens a project; creates it, empty, if it isn't there yet.
///
/// # Safety
/// See `take`.
#[no_mangle]
pub unsafe extern "C" fn open(p: *mut u8, len: usize) {
    let path = String::from_utf8(take(p, len)).unwrap_or_default();
    if !rplan::store::is_file(&path) {
        if let Ok(text) = rplan::plan_text(&rplan::blank_project(&path)) {
            let _ = rplan::store::write(&path, &text);
        }
    }
    ctx().switch(path);
}

/// Puts the current contents of a file in its version history, whatever was recorded a moment
/// ago: `path\nnote`. For changes that replace everything at once.
///
/// # Safety
/// See `take`.
#[no_mangle]
pub unsafe extern "C" fn remember(p: *mut u8, len: usize) {
    let s = String::from_utf8(take(p, len)).unwrap_or_default();
    let (path, note) = s.split_once('\n').unwrap_or((&s, "Edit"));
    if let Ok(text) = rplan::store::read(path) {
        rplan::history::record(path, &text, note, true);
    }
}

/// Everything that changed since the last call, for the page to store: the open project's name,
/// then for each file `name\ntime\nbytes\n` and its text (`-1` bytes = deleted).
#[no_mangle]
pub extern "C" fn changes() -> *mut u8 {
    let mut out = format!("{}\n", ctx().path()).into_bytes();
    for (name, f) in mem::take_changes() {
        match f {
            Some((text, at)) => {
                out.extend_from_slice(format!("{name}\n{at}\n{}\n", text.len()).as_bytes());
                out.extend_from_slice(text.as_bytes());
            }
            None => out.extend_from_slice(format!("{name}\n0\n-1\n").as_bytes()),
        }
    }
    give(out)
}
