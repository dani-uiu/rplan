//! Gives rplan.exe its icon and its manifest. Both go in a small object file written here, so that
//! no resource compiler is needed: the linkers of both Windows toolchains take it as it is.

use std::{env, fs, path::Path};

/// Resource types, as Windows numbers them.
const ICON: u32 = 3;
const GROUP_ICON: u32 = 14;
const MANIFEST: u32 = 24;
const HIGH: u32 = 0x8000_0000;

fn main() {
    println!("cargo:rerun-if-changed=build.rs");
    println!("cargo:rerun-if-changed=assets/rplan.ico");
    println!("cargo:rerun-if-changed=assets/windows/rplan.manifest");
    if env::var("CARGO_CFG_TARGET_OS").as_deref() != Ok("windows") {
        return;
    }
    let ico = fs::read("assets/rplan.ico").expect("assets/rplan.ico");
    let mut res: Vec<(u32, u32, Vec<u8>)> = vec![];
    // An .ico is a list of 16-byte entries that end in an offset; in a program they end in a number.
    let mut group = ico[..6].to_vec();
    for k in 0..u16::from_le_bytes([ico[4], ico[5]]) as usize {
        let e = &ico[6 + 16 * k..22 + 16 * k];
        let at = |i: usize| u32::from_le_bytes(e[i..i + 4].try_into().unwrap()) as usize;
        res.push((ICON, k as u32 + 1, ico[at(12)..at(12) + at(8)].to_vec()));
        group.extend(&e[..12]);
        group.extend((k as u16 + 1).to_le_bytes());
    }
    res.push((GROUP_ICON, 1, group));
    res.push((MANIFEST, 1, fs::read("assets/windows/rplan.manifest").expect("the manifest")));
    let machine: u16 = if env::var("CARGO_CFG_TARGET_ARCH").as_deref() == Ok("aarch64") { 0xAA64 } else { 0x8664 };
    let dir = env::var("OUT_DIR").unwrap();
    let out = Path::new(&dir).join("resources.o");
    fs::write(&out, object(machine, &res)).expect("the resources");
    println!("cargo:rustc-link-arg-bins={}", out.display());
    if env::var("CARGO_CFG_TARGET_ENV").as_deref() == Ok("gnu") {
        // Some builds of gcc add a manifest of their own, and a program can't have two: an empty one, found first.
        let mut empty = [0u8; 24];
        empty[..2].copy_from_slice(&machine.to_le_bytes());
        empty[8] = 20; // where the (empty) list of symbols is
        empty[20] = 4;
        fs::write(Path::new(&dir).join("default-manifest.o"), empty).expect("the empty manifest");
        println!("cargo:rustc-link-arg-bins=-B{dir}");
    }
}

/// A COFF object with one `.rsrc` section: a tree type → id → language, then the data.
fn object(machine: u16, res: &[(u32, u32, Vec<u8>)]) -> Vec<u8> {
    let mut types: Vec<u32> = res.iter().map(|r| r.0).collect();
    types.dedup();
    let dir = |n: usize| 16 + 8 * n as u32;
    let table = |n: usize| [&[0u8; 14][..], &(n as u16).to_le_bytes()].concat();
    let two = |a: u32, b: u32| [a.to_le_bytes(), b.to_le_bytes()].concat();
    // The sizes are known beforehand, so every offset is too.
    let ids_at = dir(types.len());
    let langs_at = ids_at + types.iter().map(|t| dir(res.iter().filter(|r| r.0 == *t).count())).sum::<u32>();
    let entries_at = langs_at + dir(1) * res.len() as u32;
    let (mut top, mut ids, mut langs, mut entries, mut data, mut fixes) = (table(types.len()), vec![], vec![], vec![], vec![], vec![]);
    let mut k = 0;
    for t in types {
        top.extend(two(t, HIGH | (ids_at + ids.len() as u32)));
        let mine: Vec<_> = res.iter().filter(|r| r.0 == t).collect();
        ids.extend(table(mine.len()));
        for (_, id, bytes) in mine {
            ids.extend(two(*id, HIGH | (langs_at + dir(1) * k)));
            langs.extend(table(1));
            langs.extend(two(1033, entries_at + 16 * k));
            fixes.push(entries_at + 16 * k);
            entries.extend(two(entries_at + 16 * res.len() as u32 + data.len() as u32, bytes.len() as u32));
            entries.extend([0; 8]);
            data.extend(bytes);
            data.resize(data.len().next_multiple_of(8), 0);
            k += 1;
        }
    }
    let body = [top, ids, langs, entries, data].concat();
    let mut o = vec![];
    let relocs = 60 + body.len() as u32;
    // Header: machine, 1 section, no date, where the symbols are, 1 symbol.
    o.extend(machine.to_le_bytes());
    o.extend(1u16.to_le_bytes());
    o.extend([0; 4]);
    o.extend(two(relocs + 10 * fixes.len() as u32, 1));
    o.extend([0; 4]);
    // The section: name, address, size, data, relocations; initialised data that can be read.
    o.extend(b".rsrc\0\0\0");
    o.extend(two(0, 0));
    o.extend(two(body.len() as u32, 60));
    o.extend(two(relocs, 0));
    o.extend((fixes.len() as u16).to_le_bytes());
    o.extend([0; 2]);
    o.extend(0x4000_0040u32.to_le_bytes());
    o.extend(body);
    // Where the data is, is only known once everything is put together: relative to the image.
    for at in fixes {
        o.extend(two(at, 0));
        o.extend(if machine == 0xAA64 { 2u16 } else { 3 }.to_le_bytes());
    }
    // The symbol those refer to: the start of the section. And an empty table of long names.
    o.extend(b".rsrc\0\0\0");
    o.extend([0; 4]);
    o.extend(1u16.to_le_bytes());
    o.extend([0, 0, 3, 0]);
    o.extend(4u32.to_le_bytes());
    o
}
