//! Text for other people's pages: a Mermaid Gantt and a Markdown status table.

use super::table::verdict;
use crate::calendar::*;
use crate::model::*;
use crate::report::finish_day;
use crate::schedule::Schedule;
use std::fmt::Write;

pub fn mermaid(p: &Project, s: &Schedule) -> String {
    // Colons, semicolons and # end a name in this format.
    let safe = |t: &str| {
        let t: String = t.chars().map(|c| match c { ':' => '：', ';' => ',', '#' => '№', c if c.is_control() => ' ', c => c }).collect();
        if t.trim().is_empty() { "Untitled".into() } else { t.trim().to_string() }
    };
    let flags = p.summary_flags();
    let mut o = format!("gantt\n    title {}\n    dateFormat YYYY-MM-DD\n    axisFormat %d %b\n", safe(&p.name));
    let mut path: Vec<String> = vec![];
    let mut section = String::new();
    for (i, t) in p.tasks.iter().enumerate() {
        let sc = &s.tasks[i];
        path.truncate(t.level);
        if flags[i] {
            path.push(safe(&t.name));
            continue;
        }
        if sc.inactive {
            continue;
        }
        let here = path.join(" / ");
        if here != section {
            let _ = writeln!(o, "    section {}", if here.is_empty() { safe(&p.name) } else { here.clone() });
            section = here;
        }
        let mut tags = String::new();
        if sc.crit && !sc.done {
            tags.push_str("crit, ");
        }
        if sc.done {
            tags.push_str("done, ");
        } else if sc.started {
            tags.push_str("active, ");
        }
        let first = sc.es.div_euclid(DAY);
        if sc.ef == sc.es {
            let _ = writeln!(o, "    {} :{tags}milestone, t{}, {}, 0d", safe(&t.name), t.id, fmt_date(first));
        } else {
            let _ = writeln!(o, "    {} :{tags}t{}, {}, {}", safe(&t.name), t.id, fmt_date(first), fmt_date(finish_day(sc) + 1));
        }
    }
    o
}

pub fn markdown(p: &Project, s: &Schedule, es: bool) -> String {
    let w = |en: &'static str, sp: &'static str| if es { sp } else { en };
    let safe = |t: &str| {
        let mut o = String::new();
        for c in t.chars() {
            if matches!(c, '|' | '\\' | '`' | '*' | '_' | '[' | ']' | '<' | '>') {
                o.push('\\');
            }
            o.push(if c.is_control() { ' ' } else { c });
        }
        o
    };
    let say = p.calendar().ok().filter(|_| es).map_or_else(|| verdict(p, s), |c| crate::page::verdict(p, s, &c, true));
    let head = w("Task | Who | Start | Finish | Done | Status", "Tarea | Quién | Comienzo | Fin | % de avance | Estado");
    let mut o = format!("# {}\n\n{}\n\n| {head} |\n|---|---|---|---|---:|---|\n", safe(&p.name), safe(&say));
    let status_end = p.status.map(|d| (d + 1) * DAY);
    for (t, sc) in p.tasks.iter().zip(&s.tasks) {
        let who = t.who.iter().map(|a| safe(&a.name)).collect::<Vec<_>>().join(", ");
        let status = if sc.inactive {
            w("Inactive", "Inactiva")
        } else if sc.done {
            w("Done", "Terminada")
        } else if sc.late {
            w("**Late**", "**Fuera de plazo**")
        } else if status_end.is_some_and(|e| sc.ef <= e) {
            w("Overdue", "Vencida")
        } else if sc.started || sc.pct > 0.0 {
            w("In progress", "En curso")
        } else if sc.crit {
            w("Critical", "Crítica")
        } else {
            w("Not started", "Sin empezar")
        };
        let name = if sc.summary { format!("**{}**", safe(&t.name)) } else if sc.ef == sc.es { format!("◆ {}", safe(&t.name)) } else { safe(&t.name) };
        let _ = writeln!(o, "| {}{name} | {who} | {} | {} | {:.0}% | {status} |", "&nbsp;&nbsp;".repeat(t.level), fmt_date(sc.es.div_euclid(DAY)), fmt_date(finish_day(sc)), sc.pct);
    }
    o
}
