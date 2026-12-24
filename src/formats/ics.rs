//! iCalendar: tasks, milestones and deadlines as all-day events. The ids stay the same from one
//! export to the next, so importing again updates the events instead of repeating them.

use super::Want;
use crate::calendar::*;
use crate::model::*;
use crate::report::finish_day;
use crate::schedule::Schedule;

/// Commas, semicolons, backslashes and line breaks have a meaning in this format.
fn text(s: &str) -> String {
    s.replace('\\', "\\\\").replace(';', "\\;").replace(',', "\\,").replace('\r', "").replace('\n', "\\n")
}

/// Lines hold at most 75 bytes; longer ones continue after a space.
fn line(o: &mut String, s: &str) {
    let mut n = 0;
    for c in s.chars() {
        if n + c.len_utf8() > 74 {
            o.push_str("\r\n ");
            n = 1;
        }
        o.push(c);
        n += c.len_utf8();
    }
    o.push_str("\r\n");
}

/// Dates without dashes.
fn day(d: i64) -> String {
    fmt_date(d).replace('-', "")
}

/// The file and how many events it has.
pub fn export(p: &Project, s: &Schedule, now_secs: u64, want: &Want) -> Result<(Vec<u8>, usize), String> {
    let say = |en: &'static str, es: &'static str| if want.spanish { es } else { en };
    // FNV of the project's name keeps two projects apart in one calendar.
    let key = p.name.bytes().fold(0xcbf2_9ce4_8422_2325u64, |h, b| (h ^ b as u64).wrapping_mul(0x100_0000_01b3));
    let t = now_secs as i64;
    let stamp = format!("{}T{:02}{:02}{:02}Z", day(t.div_euclid(86_400)), t / 3600 % 24, t / 60 % 60, t % 60);
    // Grows with time: calendars only accept an update with a higher number.
    let seq = (t / 60 - 28_000_000).max(0);
    let mut o = String::new();
    for l in ["BEGIN:VCALENDAR", "VERSION:2.0", "PRODID:-//rplan//rplan//EN", "CALSCALE:GREGORIAN", "METHOD:PUBLISH"] {
        line(&mut o, l);
    }
    line(&mut o, &format!("X-WR-CALNAME:{}", text(&want.who.as_ref().map_or(p.name.clone(), |w| format!("{} · {w}", p.name)))));
    let flags = p.summary_flags();
    let parents = p.parents();
    let mut count = 0;
    let mut event = |id: String, title: &str, from: i64, to: i64, about: &str, kind: &str| {
        count += 1;
        for l in ["BEGIN:VEVENT".to_string(), format!("UID:{id}-{key:016x}@rplan"), format!("DTSTAMP:{stamp}"), format!("SEQUENCE:{seq}"), format!("DTSTART;VALUE=DATE:{}", day(from)), format!("DTEND;VALUE=DATE:{}", day(to + 1)), format!("SUMMARY:{}", text(title))] {
            line(&mut o, &l);
        }
        if !about.is_empty() {
            line(&mut o, &format!("DESCRIPTION:{}", text(about)));
        }
        line(&mut o, &format!("CATEGORIES:{kind}"));
        // A task isn't a meeting: it shouldn't make anybody look busy.
        line(&mut o, "TRANSP:TRANSPARENT");
        line(&mut o, "END:VEVENT");
    };
    for (i, t) in p.tasks.iter().enumerate() {
        let sc = &s.tasks[i];
        if sc.inactive {
            continue;
        }
        if want.who.as_ref().is_some_and(|w| !t.who.iter().any(|a| a.name == *w)) {
            continue;
        }
        let stone = sc.ef == sc.es;
        if !flags[i] && (stone || !want.stones) {
            let mut about: Vec<String> = vec![];
            if let Some(j) = parents[i] {
                about.push(format!("{}: {}", say("Phase", "Fase"), p.tasks[j].name));
            }
            if !t.who.is_empty() {
                about.push(format!("{}: {}", say("Who", "Quién"), t.who.iter().map(|a| a.name.as_str()).collect::<Vec<_>>().join(", ")));
            }
            about.push(format!("{}: {:.0}%", say("Done", "Avance"), sc.pct));
            if sc.crit && !sc.done {
                about.push(say("On the critical path: if it is late, the project is late.", "En la ruta crítica: si se atrasa, se atrasa el proyecto.").into());
            }
            if !t.note.is_empty() {
                about.push(t.note.clone());
            }
            let first = sc.es.div_euclid(DAY);
            event(format!("task-{}", t.id), &if stone { format!("◆ {}", t.name) } else { t.name.clone() }, first, finish_day(sc).max(first), &about.join("\n"), if stone { say("Milestone", "Hito") } else { say("Task", "Tarea") });
        }
        if let Some(d) = t.deadline {
            event(format!("deadline-{}", t.id), &format!("{}: {}", say("Deadline", "Fecha límite"), t.name), d, d, "", say("Deadline", "Fecha límite"));
        }
    }
    if count == 0 {
        return Err(match &want.who {
            Some(w) => format!("there's nothing for {w} to put in a calendar"),
            None => "there's nothing to put in a calendar yet".into(),
        });
    }
    line(&mut o, "END:VCALENDAR");
    Ok((o.into_bytes(), count))
}
