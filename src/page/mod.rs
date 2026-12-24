//! The plan as a web page to send to somebody: one file that asks nothing of the network and
//! runs only its own script. It leaves out costs, rates and notes, which are rarely for everyone.

use crate::calendar::*;
use crate::model::*;
use crate::report::{days_str, esc, favicon_data_uri, finish_day};
use crate::schedule::*;
use std::fmt::Write as _;

const CSS: &str = include_str!("page.css");
const JS: &str = include_str!("page.js");
const MONTHS_ES: [&str; 12] = ["ene", "feb", "mar", "abr", "may", "jun", "jul", "ago", "sept", "oct", "nov", "dic"];
const DAYS_ES: [&str; 7] = ["dom", "lun", "mar", "mié", "jue", "vie", "sáb"];

struct Words {
    es: bool,
}

impl Words {
    fn t(&self, en: &'static str, es: &'static str) -> &'static str {
        if self.es { es } else { en }
    }
    fn n(&self, n: usize, en: (&str, &str), es: (&str, &str)) -> String {
        let (one, many) = if self.es { es } else { en };
        format!("{n} {}", if n == 1 { one } else { many })
    }
    fn month(&self, m: i64) -> &'static str {
        if self.es { MONTHS_ES[(m - 1) as usize] } else { &MONTHS[(m - 1) as usize][..3] }
    }
    fn short(&self, d: i64, year: bool) -> String {
        let (y, m, day) = civil_from_days(d);
        let base = format!("{day} {}", self.month(m as i64));
        if year { format!("{base} {y}") } else { base }
    }
    fn long(&self, d: i64) -> String {
        format!("{} {}", if self.es { DAYS_ES[weekday(d)] } else { &WEEKDAYS[weekday(d)][..3] }, self.short(d, true))
    }
}

/// The answer first: when it ends, against what was agreed, and what is late.
pub fn verdict(p: &Project, s: &Schedule, cal: &Calendar, es: bool) -> String {
    let w = Words { es };
    let last = (s.finish - 1).div_euclid(DAY).max(p.start);
    let mut o = format!("{} {}", w.t("Finishes on", "Termina el"), w.long(last));
    let agreed = p.tasks.iter().filter_map(|t| t.baseline()).map(|b| b.finish).max();
    if let Some(b) = agreed {
        let off = cal.work_between(b.min(s.finish), b.max(s.finish)) as f64 / p.day_minutes as f64;
        let n = off.round().max(0.0) as usize;
        let days = w.n(n, ("working day", "working days"), ("día laborable", "días laborables"));
        o.push_str(&match (n, s.finish > b) {
            (0, _) => w.t(", as planned", ", como estaba planeado").to_string(),
            (_, true) => format!(", {days} {}", w.t("later than planned", "después de lo planeado")),
            _ => format!(", {days} {}", w.t("earlier than planned", "antes de lo planeado")),
        });
    }
    o.push_str(". ");
    let late: Vec<&str> = p.tasks.iter().zip(&s.tasks).filter(|(_, x)| x.late).map(|(t, _)| t.name.as_str()).collect();
    match late[..] {
        [] if p.tasks.iter().any(|t| t.deadline.is_some()) => o.push_str(w.t("Every deadline is met.", "Se cumplen todas las fechas límite.")),
        [] => {}
        [one] => o.push_str(&if w.es { format!("“{one}” termina después de su fecha límite.") } else { format!("“{one}” finishes after its deadline.") }),
        _ => o.push_str(&if w.es { format!("{} tareas terminan después de su fecha límite.", late.len()) } else { format!("{} tasks finish after their deadlines.", late.len()) }),
    }
    o.trim_end().to_string()
}

pub fn html(p: &Project, es: bool) -> Result<String, String> {
    let s = schedule(p)?;
    let cal = p.calendar()?;
    let w = Words { es };
    // The chart spans the plan, its baseline and its deadlines, plus a little air.
    let ends = p.tasks.iter().filter_map(|t| t.deadline.map(|d| d + 1)).chain(p.tasks.iter().filter_map(|t| t.baseline()).map(|b| b.finish.div_euclid(DAY) + 1));
    let first = s.tasks.iter().map(|x| x.es.div_euclid(DAY)).chain([p.start]).min().unwrap_or(p.start);
    let last = ends.chain([s.finish.div_euclid(DAY) + 1]).max().unwrap_or(first);
    let pad = ((last - first) / 40).max(1);
    let (first, days) = (first - pad, last - first + 2 * pad);
    let x = |t: i64| (t - first * DAY) as f64 / (days * DAY) as f64 * 100.0;
    let pc = |v: f64| format!("{}%", (v * 100.0).round() / 100.0);

    let (mut grid, mut head) = (String::new(), String::new());
    if days <= 150 {
        let mut d = first;
        while d < first + days {
            let from = d;
            while d < first + days && !cal.is_working_day(d) {
                d += 1;
            }
            if d > from {
                let _ = write!(grid, r#"<rect class="w" x="{}" width="{}" height="40"/>"#, pc(x(from * DAY)), pc((d - from) as f64 / days as f64 * 100.0));
            }
            d += 1;
        }
    }
    // Lines by week, month, quarter or year: as many as leave room for their dates.
    let (y0, m0, _) = civil_from_days(first);
    let step: Option<i64> = [(100, None), (430, Some(1)), (1200, Some(3))].iter().find(|c| days <= c.0).map_or(Some(12), |c| c.1);
    let marks: Vec<(i64, String)> = match step {
        None => {
            let every = if days <= 50 { 7 } else { 14 };
            (first..first + days).filter(|d| weekday(*d) == 1).step_by(every / 7).map(|d| (d, w.short(d, false))).collect()
        }
        Some(n) => (0..)
            .map(|k| (m0 as i64 - 1).div_euclid(n) * n + k * n)
            .map(|m| (y0 + m.div_euclid(12), m.rem_euclid(12) + 1))
            .map(|(y, m)| (days_from_civil(y, m as _, 1), if n == 12 { y.to_string() } else if m == 1 || n == 3 { format!("{} {y}", w.month(m)) } else { w.month(m).to_string() }))
            .take_while(|m| m.0 < first + days)
            .filter(|m| m.0 >= first)
            .collect(),
    };
    let every = marks.len().div_ceil(13).max(1);
    for (k, (d, label)) in marks.iter().enumerate() {
        let at = pc(x(d * DAY));
        let _ = write!(grid, r#"<line class="g" x1="{at}" x2="{at}" y2="40"/>"#);
        if k % every == 0 && x(d * DAY) < 96.0 {
            let _ = write!(head, r#"<line class="g" x1="{at}" x2="{at}" y1="8" y2="40"/><svg x="{at}"><text x="4" y="18">{label}</text></svg>"#);
        }
    }

    let flags = p.summary_flags();
    let name_of = |id: u32| p.tasks.iter().find(|t| t.id == id).map_or("", |t| t.name.as_str());
    let (mut rows, mut stones) = (String::new(), String::new());
    let mut people: Vec<&str> = vec![];
    let mut listed = 0;
    for (i, t) in p.tasks.iter().enumerate() {
        let sc = &s.tasks[i];
        let (a, b) = (sc.es.div_euclid(DAY), finish_day(sc).max(sc.es.div_euclid(DAY)));
        let stone = !flags[i] && sc.ef == sc.es;
        let who: Vec<&str> = t.who.iter().map(|x| x.name.as_str()).collect();
        for n in &who {
            if !people.contains(n) {
                people.push(n);
            }
        }
        let crit = sc.crit && !flags[i] && !sc.done && !sc.inactive;
        let mut kinds = String::new();
        for (on, k) in [(flags[i], 's'), (crit, 'c'), (sc.late, 'l'), (!flags[i] && !sc.done && !sc.inactive, 'o'), (stone, 'm')] {
            if on {
                kinds.push(k);
            }
        }
        let mut tip = vec![if stone { w.long(a) } else { format!("{} – {} · {}", w.long(a), w.long(b), days_str(sc.span, p.day_minutes)) }];
        if !stone {
            tip.push(format!("{:.0}% {}", sc.pct, w.t("done", "de avance")));
        }
        if !who.is_empty() {
            tip.push(who.join(", "));
        }
        if !t.deps.is_empty() {
            tip.push(format!("{} {}", w.t("After:", "Después de:"), t.deps.iter().map(|d| name_of(d.id)).collect::<Vec<_>>().join(", ")));
        }
        if let Some(d) = t.deadline {
            tip.push(format!("{} {}{}", w.t("Deadline:", "Fecha límite:"), w.long(d), if sc.late { w.t(" (missed)", " (no se cumple)") } else { "" }));
        }
        if crit {
            tip.push(w.t("Critical: if it is late, the project is late.", "Crítica: si se atrasa, se atrasa el proyecto.").into());
        }
        let (x1, x2) = (x(sc.es), x(sc.ef));
        let mut g = String::new();
        if let Some(b) = t.baseline() {
            let _ = write!(g, r#"<rect class="o" x="{}" y="20" width="{}" height="3"/>"#, pc(x(b.start)), pc((x(b.finish) - x(b.start)).max(0.2)));
        }
        if flags[i] {
            let _ = write!(g, r#"<rect class="s" x="{}" y="8" width="{}" height="5"/><svg x="{}"><path class="s" d="M0 8h5l-5 9z"/></svg><svg x="{}"><path class="s" d="M0 8h-5l5 9z"/></svg>"#, pc(x1), pc(x2 - x1), pc(x1), pc(x2));
        } else if stone {
            let _ = write!(g, r#"<svg x="{}"><path class="m" d="M-7 12l7-7 7 7-7 7z"/></svg>"#, pc(x1));
        } else {
            let _ = write!(g, r#"<rect class="b" x="{}" y="5" width="{}" height="13" rx="2"/>"#, pc(x1), pc((x2 - x1).max(0.25)));
            if sc.pct > 0.0 {
                let _ = write!(g, r#"<rect class="d" x="{}" y="9" width="{}" height="5"/>"#, pc(x1), pc((x2 - x1) * sc.pct / 100.0));
            }
        }
        if let Some(d) = t.deadline {
            let at = pc(x((d + 1) * DAY));
            let _ = write!(g, r#"<line class="dl" x1="{at}" x2="{at}" y1="3" y2="20"/>"#);
        }
        let name = if flags[i] { format!(r#"<button type="button" aria-expanded="true">{}</button>"#, esc(&t.name)) } else { esc(&t.name) };
        let cls: Vec<&str> = [(flags[i], "sum"), (crit, "c"), (sc.inactive, "off")].iter().filter(|c| c.0).map(|c| c.1).collect();
        let _ = writeln!(
            rows,
            r##"<tr{}{} data-l="{}" data-t="{}"><td class="l{}">{name}<td>{}<td>{}<td>{}<td>{}<td><svg aria-hidden="true"><use href="#g"/>{g}</svg>"##,
            if cls.is_empty() { String::new() } else { format!(r#" class="{}""#, cls.join(" ")) },
            if kinds.is_empty() { String::new() } else { format!(r#" data-c="{kinds}""#) },
            t.level,
            esc(&tip.join("\n")),
            t.level.min(5),
            w.short(a, false),
            w.short(b, false),
            esc(&who.join(", ")),
            if stone { String::new() } else { format!("{:.0}%", sc.pct) },
        );
        if stone && !sc.inactive && listed < 12 {
            listed += 1;
            let state = if sc.done {
                format!(r#"<i class="hit">{}</i>"#, w.t("reached", "cumplido"))
            } else if sc.late {
                format!(r#"<i class="late">{}</i>"#, w.t("after its deadline", "después de su fecha límite"))
            } else {
                String::new()
            };
            let _ = write!(stones, "<li><b>{}</b> <span>{}</span> {state}</li>", w.short(a, civil_from_days(a).0 != civil_from_days(p.start).0), esc(&t.name));
        }
    }
    people.sort_by_key(|n| n.to_lowercase());
    let options: String = people.iter().map(|n| format!(r#"<option value="@{0}">{0}</option>"#, esc(n))).collect();
    let tasks = flags.iter().filter(|f| !**f).count();
    let finish = (s.finish - 1).div_euclid(DAY).max(p.start);
    let facts = [
        format!("{} – {}", w.short(p.start, civil_from_days(p.start).0 != civil_from_days(finish).0), w.short(finish, true)),
        format!("{:.0}% {}", s.progress, w.t("done", "de avance")),
        w.n(tasks, ("task", "tasks"), ("tarea", "tareas")),
        w.n(people.len(), ("person or material", "people and materials"), ("persona o material", "personas y materiales")),
    ];
    let key = |shape: &str, label: &str, cls: &str| format!(r#"<span class="{cls}"><svg aria-hidden="true">{shape}</svg>{label}</span>"#);
    let has = |f: &dyn Fn(usize) -> bool| (0..p.tasks.len()).any(f);
    let mut legend = key(r#"<rect class="b" width="22" height="10" y="1" rx="2"/><rect class="d" y="4" width="11" height="4"/>"#, w.t("Task and its progress", "Tarea y su avance"), "");
    if has(&|i| s.tasks[i].crit && !flags[i] && !s.tasks[i].done) {
        legend += &key(r#"<g class="c"><rect class="b" width="22" height="10" y="1" rx="2"/></g>"#, w.t("Critical: if it is late, the project is late", "Crítica: si se atrasa, se atrasa el proyecto"), "");
    }
    if listed > 0 {
        legend += &key(r#"<path class="m" d="M4 6l6-6 6 6-6 6z"/>"#, w.t("Milestone", "Hito"), "");
    }
    if has(&|i| p.tasks[i].baseline().is_some()) {
        legend += &key(r#"<rect class="o" y="5" width="22" height="3"/>"#, w.t("Baseline", "Línea base"), "");
    }
    if has(&|i| p.tasks[i].deadline.is_some()) {
        legend += &key(r#"<line class="dl" x1="10" x2="10" y2="12"/>"#, w.t("Deadline", "Fecha límite"), "");
    }
    legend += &key(r#"<line class="now" x1="10" x2="10" y2="12"/>"#, w.t("Today", "Hoy"), "t");
    if !stones.is_empty() {
        stones = format!(r#"<h2>{}</h2><ul class="ms">{stones}</ul>"#, w.t("Milestones", "Hitos"));
    }
    Ok(format!(
        r##"<!doctype html>
<html lang="{lang}"><head><meta charset="utf-8"><meta http-equiv="Content-Security-Policy" content="default-src 'none'; script-src 'sha256-{js_hash}'; style-src 'sha256-{css_hash}'; img-src data:; base-uri 'none'; form-action 'none'">
<meta name="viewport" content="width=device-width,initial-scale=1"><meta name="referrer" content="no-referrer"><title>{name}</title><link rel="icon" href="{icon}"><style>{CSS}</style></head>
<body data-from="{first}" data-days="{days}" data-one="{one}" data-many="{many}" data-open="{open}" data-close="{close}">
<header><h1>{name}</h1><p class="say">{say}</p><p class="facts">{facts}</p></header>
{stones}
<div class="tools"><input id="q" type="search" placeholder="{find}" aria-label="{find}"><select id="f" aria-label="{filter}"><option value="">{all}</option><option value="o">{open_tasks}</option><option value="c">{critical}</option><option value="l">{late}</option><option value="m">{miles}</option>{people}</select><button type="button" id="all">{close}</button><span class="n" role="status"></span></div>
<svg width="0" height="0" aria-hidden="true" class="defs"><g id="g">{grid}<line class="now" y2="40"/></g></svg>
<main><table><colgroup><col class="c1"><col class="c2"><col class="c3"><col class="c4"><col class="c5"><col></colgroup><thead><tr><th scope="col">{task}<th scope="col">{start}<th scope="col">{end}<th scope="col">{whom}<th scope="col">{done}<th aria-hidden="true"><svg>{head}</svg></thead><tbody>
{rows}</tbody></table><div class="key">{legend}</div></main>
<p class="foot">{foot}</p><div id="tip" hidden></div><script>{JS}</script></body></html>
"##,
        lang = w.t("en", "es"),
        js_hash = sha256_base64(JS.as_bytes()),
        css_hash = sha256_base64(CSS.as_bytes()),
        name = esc(&p.name),
        icon = favicon_data_uri(),
        say = esc(&verdict(p, &s, &cal, es)),
        facts = facts.join(" · "),
        people = if options.is_empty() { String::new() } else { format!(r#"<optgroup label="{}">{options}</optgroup>"#, w.t("Tasks of", "Tareas de")) },
        one = w.t("1 task", "1 tarea"),
        many = w.t("{} tasks", "{} tareas"),
        open = w.t("Show every task", "Mostrar todas las tareas"),
        close = w.t("Show only phases", "Mostrar solo las fases"),
        find = w.t("Find a task or a person", "Buscar una tarea o persona"),
        filter = w.t("Which tasks to show", "Qué tareas mostrar"),
        all = w.t("All tasks", "Todas las tareas"),
        open_tasks = w.t("Not finished", "Sin terminar"),
        critical = w.t("Critical", "Críticas"),
        late = w.t("After their deadline", "Después de su fecha límite"),
        miles = w.t("Milestones", "Hitos"),
        task = w.t("Task", "Tarea"),
        start = w.t("Start", "Comienzo"),
        end = w.t("Finish", "Fin"),
        whom = w.t("Who", "Quién"),
        done = w.t("Done", "Avance"),
        foot = w.t("Made with rplan", "Hecho con rplan"),
    ))
}

/// The browser only runs the script and styles with these fingerprints.
fn sha256_base64(data: &[u8]) -> String {
    let primes: Vec<u64> = (2u64..).filter(|n| (2..*n).take_while(|d| d * d <= *n).all(|d| n % d != 0)).take(64).collect();
    // The first 32 bits after the point of the roots of the first primes, by whole-number search.
    let frac = |n: u64, cube: bool| -> u32 {
        let (mut lo, mut hi) = (0u128, 1u128 << 40);
        let goal = (n as u128) << if cube { 96 } else { 64 };
        while hi - lo > 1 {
            let m = (lo + hi) / 2;
            if (if cube { m * m * m } else { m * m }) <= goal { lo = m } else { hi = m }
        }
        lo as u32
    };
    let k: Vec<u32> = primes.iter().map(|&n| frac(n, true)).collect();
    let mut h: Vec<u32> = primes[..8].iter().map(|&n| frac(n, false)).collect();
    let mut m = data.to_vec();
    m.push(0x80);
    m.resize((m.len() + 8).next_multiple_of(64) - 8, 0);
    m.extend((data.len() as u64 * 8).to_be_bytes());
    for block in m.chunks(64) {
        let mut w: Vec<u32> = block.chunks(4).map(|b| u32::from_be_bytes([b[0], b[1], b[2], b[3]])).collect();
        for i in 16..64 {
            let (a, b) = (w[i - 15], w[i - 2]);
            let (a, b) = (a.rotate_right(7) ^ a.rotate_right(18) ^ (a >> 3), b.rotate_right(17) ^ b.rotate_right(19) ^ (b >> 10));
            w.push(w[i - 16].wrapping_add(a).wrapping_add(w[i - 7]).wrapping_add(b));
        }
        let mut v = h.clone();
        for i in 0..64 {
            let s1 = v[4].rotate_right(6) ^ v[4].rotate_right(11) ^ v[4].rotate_right(25);
            let t1 = v[7].wrapping_add(s1).wrapping_add((v[4] & v[5]) ^ (!v[4] & v[6])).wrapping_add(k[i]).wrapping_add(w[i]);
            let s0 = v[0].rotate_right(2) ^ v[0].rotate_right(13) ^ v[0].rotate_right(22);
            let t2 = s0.wrapping_add((v[0] & v[1]) ^ (v[0] & v[2]) ^ (v[1] & v[2]));
            v.rotate_right(1);
            v[4] = v[4].wrapping_add(t1);
            v[0] = t1.wrapping_add(t2);
        }
        h.iter_mut().zip(&v).for_each(|(a, b)| *a = a.wrapping_add(*b));
    }
    let bytes: Vec<u8> = h.iter().flat_map(|x| x.to_be_bytes()).collect();
    let abc = b"ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";
    bytes
        .chunks(3)
        .map(|c| {
            let n = c.iter().fold(0u32, |n, b| n << 8 | *b as u32) << (8 * (3 - c.len()));
            (0..4).map(|i| if i <= c.len() { abc[(n >> (18 - 6 * i)) as usize & 63] as char } else { '=' }).collect::<String>()
        })
        .collect()
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn fingerprints_are_sha256() {
        assert_eq!(sha256_base64(b""), "47DEQpj8HBSa+/TImW+5JCeuQeRkm5NMpJWZG3hSuFU=");
        assert_eq!(sha256_base64(b"abc"), "ungWv48Bz+pBQUDeXa4iI7ADYaOWF3qctBD/YfIAFa0=");
    }

    #[test]
    fn a_page_for_anybody() {
        let p = Project::parse(crate::DEMO).unwrap();
        for es in [false, true] {
            let h = html(&p, es).unwrap();
            assert!(h.starts_with("<!doctype html>") && h.contains("Website Launch") && h.contains(if es { "Termina el" } else { "Finishes on" }));
            // Nothing from outside, and nothing that isn't for everyone.
            assert!(!h.replace("http://www.w3.org/2000/svg", "").contains("http://") && !h.contains("https://") && !h.contains("style="), "{es}");
            assert_eq!(h.matches("<tr").count(), p.tasks.len() + 1);
        }
        let odd = Project::parse("project <b>& \"x\"\nstart 2026-11-09\ntask 1 | </script><img src=x> | 1d\n").unwrap();
        let h = html(&odd, false).unwrap();
        assert!(!h.contains("<img") && h.contains("&lt;/script&gt;"));
        html(&Project::parse("project Empty\nstart 2026-11-09\n").unwrap(), true).unwrap();
    }
}
