//! The `rplan` program: the command line, and the way into the desktop app.

use rplan::calendar::*;
use rplan::model::*;
use rplan::report::{GRN, RST};
use rplan::{blank_project, desktop, external, formats, host, insight, install, plan_text, report, risk, schedule, server, store, DEMO};
use std::io::IsTerminal;
use std::{env, fs, process};

const HELP: &str = "rplan — plain-text project scheduling (critical path, Gantt, resources)

OPEN THE APP
  rplan <file.plan>                           same as `rplan app <file.plan>`
  rplan app [<file>]                          desktop window (closes rplan when you close it);
                                              without a file: recent projects and templates
  rplan ui [<file>] [--port 7878] [--no-open] same editor in a browser tab
  rplan install | uninstall                   add rplan to your programs and open .plan files with a
                                              double-click, for you only (or undo that)

PROJECT
  rplan init <file> \"<name>\" <YYYY-MM-DD>     new empty project
  rplan demo <file>                           sample project
  rplan import <in> <file.plan> [--sheet <name>] [--project <id|name>] [--map <json>]
                                              from Excel (.xlsx), CSV, MS Project XML, Primavera (.xer),
                                              GanttProject (.gan) or JSON
  rplan export <file.plan> <out>              by extension: .xlsx .csv .tsv .xml .xer .gan .ics .mmd .md .json .html
  rplan html <file> <out.html>                shareable, printable Gantt

TASKS
  rplan add <file> \"<name>\" <duration> [--after 2,3SS+1d] [--who \"Ana,Bo[50%]\"] [--under <id>]
  rplan set <file> <id> [--name ..] [--dur 3d] [--after ..] [--who ..] [--done 50]
                        [--snet DATE|none] [--deadline DATE|none] [--cost 500] [--note ..]
  rplan rm <file> <id>                        (also removes its subtasks)
  rplan indent|outdent <file> <id>            make / unmake a subtask

CALENDAR
  rplan week <file> <Mon-Fri> <08:00-12:00 13:00-17:00 | off>
  rplan dayhours <file> <hours>               hours in one day of duration
  rplan holiday <file> <DATE[..DATE]> [name]
  rplan workday <file> <DATE[..DATE]> [HH:MM-HH:MM ...] [name]
  rplan resource <file> <name> [--rate 85] [--capacity 50] [--off DATE[..DATE],...]

ANSWERS (add --json for scripts)
  rplan why <file> <id>       why a task starts when it does, and what would bring it forward
  rplan risk <file> [--runs 2000] [--seed 1] [--range 90%-130%] [--correlation 30] [--by DATE]
                              simulate the plan: how sure is the finish?
  rplan check <file>          problems, fixes and schedule health; exit code 1 if a deadline is missed
  rplan compare <a> <b>       what moved between two plans

REPORTS & TOOLS
  rplan show | gantt | resources <file>       (show also takes --json)
  rplan level <file>          delay flexible tasks so nobody is over-booked
  rplan unlevel <file>        remove leveling delays
  rplan progress <file>       set progress as planned up to the status date
  rplan baseline <file> [0-10] [clear]        save / clear a baseline (0 = the main one)
  rplan status <file> <DATE|today|none>       measure progress as of this date
  rplan holidays <file> <CO|ES|MX|UK|US>      add a country's public holidays (repeating)

Durations: 3d, 4h, 30m, 2w, 0 = milestone. Links: 3 (finish-to-start), 3SS, 3FF, 3SF, with lag 3+2d or lead 3-4h.";

#[cfg(windows)]
fn enable_ansi() {
    use std::ffi::c_void;
    #[link(name = "kernel32")]
    extern "system" {
        fn GetStdHandle(n: u32) -> *mut c_void;
        fn GetConsoleMode(h: *mut c_void, m: *mut u32) -> i32;
        fn SetConsoleMode(h: *mut c_void, m: u32) -> i32;
    }
    // STD_OUTPUT_HANDLE / STD_ERROR_HANDLE; 4 = ENABLE_VIRTUAL_TERMINAL_PROCESSING
    for n in [-11i32 as u32, -12i32 as u32] {
        unsafe {
            let h = GetStdHandle(n);
            let mut m = 0u32;
            if GetConsoleMode(h, &mut m) != 0 {
                SetConsoleMode(h, m | 4);
            }
        }
    }
}

fn strip_ansi(s: &str) -> String {
    let mut out = String::with_capacity(s.len());
    let mut it = s.chars().peekable();
    while let Some(c) = it.next() {
        if c == '\x1b' && it.peek() == Some(&'[') {
            for d in it.by_ref() {
                if d.is_ascii_alphabetic() {
                    break;
                }
            }
        } else {
            out.push(c);
        }
    }
    out
}

fn out(s: &str) {
    if std::io::stdout().is_terminal() && env::var_os("NO_COLOR").is_none() {
        print!("{s}");
    } else {
        print!("{}", strip_ansi(s));
    }
}

fn load(path: &str) -> Result<Project, String> {
    let mut p = Project::parse(&store::read(path).map_err(|e| format!("can't read {path}: {e}"))?)?;
    for w in external::resolve(&mut p, path) {
        // Not among the results: they may be on their way to another program.
        eprintln!("warning: {w}");
    }
    Ok(p)
}

/// Answers with JSON when `--json` is given, and with text otherwise.
fn answer(a: &[String], json: impl FnOnce() -> Result<String, String>, text: impl FnOnce() -> Result<String, String>) -> Result<(), String> {
    if a.iter().any(|x| x == "--json") {
        println!("{}", json()?);
    } else {
        out(&text()?);
    }
    Ok(())
}

fn save(path: &str, p: &Project) -> Result<(), String> {
    store::write(path, &plan_text(p)?)
}

fn flag(a: &[String], name: &str) -> Option<String> {
    a.iter().position(|x| x == name).and_then(|i| a.get(i + 1)).cloned()
}

fn index_of(p: &Project, id: &str) -> Result<usize, String> {
    let id: u32 = id.trim_start_matches('#').parse().map_err(|_| format!("'{id}' isn't a task id"))?;
    p.tasks.iter().position(|t| t.id == id).ok_or(format!("there's no task {id}"))
}

/// One past the last task inside `i`'s subtree.
fn subtree_end(p: &Project, i: usize) -> usize {
    let lv = p.tasks[i].level;
    let mut j = i + 1;
    while j < p.tasks.len() && p.tasks[j].level > lv {
        j += 1;
    }
    j
}

fn ok(msg: &str) {
    out(&format!("{GRN}✓ {msg}{RST}\n"));
}

/// Says it in the terminal or, without one (Settings ▸ Apps ▸ Uninstall), in a message.
fn tell(a: &[String], msg: &str) {
    if a.iter().any(|x| x == "--quiet") || !desktop::say(&format!("{msg}."), false) {
        ok(msg);
    }
}

/// What to do when nothing was asked: help in a terminal; the app when someone double-clicked it.
/// On a Mac (inside rplan.app) the last project comes back. Older macOS adds a `-psn_…` argument.
fn asked(a: Vec<String>) -> Vec<String> {
    #[cfg(target_os = "macos")]
    if a.iter().all(|x| x.starts_with("-psn_")) && env::current_exe().is_ok_and(|e| e.to_string_lossy().contains(".app/Contents/MacOS/")) {
        return std::iter::once("app".to_string()).chain(host::last_project()).collect();
    }
    // `rplan My.plan` (or a file dropped on the program) opens it in the app.
    if a.len() == 1 && a[0].to_ascii_lowercase().ends_with(".plan") {
        return vec!["app".into(), a[0].clone()];
    }
    if a.is_empty() && desktop::double_clicked() {
        return vec!["app".into()];
    }
    a
}

fn run() -> Result<(), String> {
    let a = asked(env::args().skip(1).collect());
    let need = |n: usize| if a.len() < n { Err(format!("not enough arguments\n\n{HELP}")) } else { Ok(()) };
    let cmd = a.first().map(String::as_str).unwrap_or("");
    match cmd {
        "ui" | "app" => {
            let file = a.get(1).filter(|f| !f.starts_with("--")).map_or("", String::as_str);
            if !file.is_empty() && !store::is_file(file) {
                save(file, &blank_project(file))?;
                ok(&format!("Created a new, empty project in {file}"));
            }
            let port = flag(&a, "--port").and_then(|v| v.parse().ok()).unwrap_or(7878);
            let launch = if a.iter().any(|x| x == "--no-open") {
                host::Launch::None
            } else if cmd == "app" {
                host::Launch::Window
            } else {
                host::Launch::Browser
            };
            host::serve(file, port, launch)?;
        }
        "init" => {
            need(4)?;
            let p = Project { name: a[2].clone(), start: parse_date(&a[3])?, ..Default::default() };
            save(&a[1], &p)?;
            ok(&format!("Created {}", a[1]));
        }
        "demo" => {
            need(2)?;
            let p = Project::parse(DEMO)?;
            save(&a[1], &p)?;
            ok(&format!("Wrote the sample project to {}\n", a[1]));
            out(&report::gantt(&p)?);
        }
        "import" => {
            need(3)?;
            let bytes = fs::read(&a[1]).map_err(|e| format!("can't read {}: {e}", a[1]))?;
            let mut opt = match flag(&a, "--map") {
                Some(m) => formats::Options::from_json(&m)?,
                None => formats::Options::default(),
            };
            opt.sheet = flag(&a, "--sheet").or(opt.sheet);
            opt.project = flag(&a, "--project").or(opt.project);
            let i = formats::import_with(&a[1], &bytes, &opt)?;
            save(&a[2], &i.project)?;
            for n in &i.notes {
                out(&format!("  {n}\n"));
            }
            ok(&format!("Imported {} tasks and {} people into {}", i.project.tasks.len(), i.project.resources.len(), a[2]));
        }
        "export" => {
            need(3)?;
            let format = formats::by_name(&a[2]).ok_or_else(|| {
                let all: Vec<String> = formats::list().iter().filter(|f| f.export).map(|f| format!(".{}", f.extensions[0])).collect();
                format!("the name of the new file has to say what kind it is: end it in {}", all.join(", "))
            })?;
            let f = formats::export(&load(&a[1])?, format.id)?;
            fs::write(&a[2], f.bytes).map_err(|e| format!("can't write {}: {e}", a[2]))?;
            for n in &f.notes {
                out(&format!("  {n}\n"));
            }
            ok(&format!("Wrote {} ({})", a[2], format.label));
        }
        "html" => {
            need(3)?;
            fs::write(&a[2], report::html(&load(&a[1])?)?).map_err(|e| e.to_string())?;
            ok(&format!("Wrote {}", a[2]));
        }
        "show" => {
            need(2)?;
            let p = load(&a[1])?;
            answer(&a, || server::project_json(&p, &a[1]), || report::show(&p))?;
        }
        "gantt" => {
            need(2)?;
            out(&report::gantt(&load(&a[1])?)?);
        }
        "resources" => {
            need(2)?;
            out(&report::resources(&load(&a[1])?)?);
        }
        "why" => {
            need(3)?;
            let p = load(&a[1])?;
            let i = index_of(&p, &a[2])?;
            let pl = insight::Plan::new(&p)?;
            answer(&a, || Ok(pl.why_json(i)), || Ok(report::why(&pl, i)))?;
        }
        "risk" => {
            need(2)?;
            let p = load(&a[1])?;
            let n = |k: &str, d: u64| flag(&a, k).map_or(Ok(d), |v| v.trim_end_matches('%').parse::<u64>().map_err(|_| format!("bad {k} '{v}'")));
            let o = risk::Opts {
                runs: n("--runs", 2000)?.clamp(1, 100_000) as usize,
                seed: n("--seed", 1)?,
                range: flag(&a, "--range").map(|v| RiskOpts::parse_range(&v)).transpose()?,
                correlation: flag(&a, "--correlation").map(|_| n("--correlation", 0).map(|c| c.min(100) as u32)).transpose()?,
                by: flag(&a, "--by").map(|v| parse_date(&v)).transpose()?,
            };
            let r = risk::simulate(&p, &o)?;
            answer(&a, || risk::json(&p, &r, &o), || Ok(report::risk(&p, &r, &o)))?;
        }
        "check" => {
            need(2)?;
            let p = load(&a[1])?;
            let missed = if a.iter().any(|x| x == "--json") {
                let (j, missed) = insight::check_json(&p)?;
                println!("{j}");
                missed
            } else {
                let r = insight::report(&p, None, None)?;
                out(&report::check(&p, &r, &insight::health(&p)?));
                !r.before.late.is_empty()
            };
            if missed {
                process::exit(1);
            }
        }
        "compare" => {
            need(3)?;
            let (x, y) = (load(&a[1])?, load(&a[2])?);
            answer(&a, || insight::compare_json((&a[1], &x), (&a[2], &y)), || report::compare(&x, &y))?;
        }
        "level" => {
            need(2)?;
            let mut p = load(&a[1])?;
            let changed = schedule::level(&mut p)?;
            for (id, d) in &changed {
                out(&format!("  task {id} delayed by {}\n", fmt_dur(*d, p.day_minutes)));
            }
            save(&a[1], &p)?;
            ok(&format!("Leveled ({} task(s) delayed, no links added)", changed.len()));
            out(&report::resources(&p)?);
        }
        "progress" => {
            need(2)?;
            let mut p = load(&a[1])?;
            let n = schedule::update_progress(&mut p)?;
            save(&a[1], &p)?;
            ok(&format!("Updated progress on {n} task(s) to the status date"));
        }
        "unlevel" => {
            need(2)?;
            let mut p = load(&a[1])?;
            let n = schedule::clear_leveling(&mut p);
            save(&a[1], &p)?;
            ok(&format!("Removed leveling delays from {n} task(s)"));
        }
        "baseline" => {
            need(2)?;
            let mut p = load(&a[1])?;
            let n: usize = a.iter().skip(2).find_map(|x| x.parse().ok()).unwrap_or(0);
            if n >= BASELINES {
                return Err(format!("baselines are numbered 0–{}", BASELINES - 1));
            }
            if a.iter().any(|x| x == "clear") {
                schedule::clear_baseline(&mut p, n);
                save(&a[1], &p)?;
                ok(&format!("Baseline {n} cleared"));
            } else {
                schedule::set_baseline(&mut p, n)?;
                save(&a[1], &p)?;
                ok(&format!("Baseline {n} saved"));
            }
        }
        "status" => {
            need(3)?;
            let mut p = load(&a[1])?;
            p.status = if a[2] == "none" { None } else if a[2] == "today" { Some(local_today()) } else { Some(parse_date(&a[2])?) };
            save(&a[1], &p)?;
            ok(&p.status.map_or("Status date removed".into(), |d| format!("Status date: {}", fmt_date(d))));
        }
        "holidays" => {
            need(3)?;
            let mut p = load(&a[1])?;
            let rules = country_holidays(&a[2]).ok_or_else(|| format!("unknown country '{}' — try {}", a[2], COUNTRIES.iter().map(|c| c.0).collect::<Vec<_>>().join(", ")))?;
            let mut added = 0;
            for r in rules {
                let r = parse_recurring(r)?;
                if !p.recurring.contains(&r) {
                    p.recurring.push(r);
                    added += 1;
                }
            }
            save(&a[1], &p)?;
            ok(&format!("Added {added} repeating holidays for {}", a[2].to_uppercase()));
        }
        "add" => {
            need(4)?;
            let mut p = load(&a[1])?;
            let dur = parse_dur(&a[3], p.day_minutes)?;
            if dur < 0 {
                return Err("duration can't be negative".into());
            }
            let mut t = Task::new(p.next_id(), &clean(&a[2]), dur);
            t.deps = parse_deps(&flag(&a, "--after").unwrap_or_default(), p.day_minutes)?;
            t.who = parse_who(&flag(&a, "--who").unwrap_or_default())?;
            let id = t.id;
            match flag(&a, "--under") {
                Some(u) => {
                    let i = index_of(&p, &u)?;
                    t.level = p.tasks[i].level + 1;
                    let at = subtree_end(&p, i);
                    p.tasks.insert(at, t);
                }
                None => p.tasks.push(t),
            }
            save(&a[1], &p)?;
            ok(&format!("Added task {id}"));
        }
        "set" => {
            need(3)?;
            let mut p = load(&a[1])?;
            let i = index_of(&p, &a[2])?;
            let dm = p.day_minutes;
            let t = &mut p.tasks[i];
            if let Some(v) = flag(&a, "--name") {
                t.name = clean(&v);
            }
            if let Some(v) = flag(&a, "--dur").or(flag(&a, "--days")) {
                t.dur = parse_dur(&v, dm)?.max(0);
            }
            if let Some(v) = flag(&a, "--after") {
                t.deps = parse_deps(&v, dm)?;
            }
            if let Some(v) = flag(&a, "--who") {
                t.who = parse_who(&v)?;
            }
            if let Some(v) = flag(&a, "--done") {
                t.pct = v.trim_end_matches('%').parse::<u8>().map_err(|_| "bad --done (0-100)")?.min(100);
            }
            if let Some(v) = flag(&a, "--snet") {
                t.constraint = if v == "none" { Constraint::Asap } else { Constraint::Snet(parse_datetime(&v)?) };
            }
            if let Some(v) = flag(&a, "--deadline") {
                t.deadline = if v == "none" { None } else { Some(parse_date(&v)?) };
            }
            if let Some(v) = flag(&a, "--cost") {
                t.cost = parse_num(&v).ok_or("bad --cost")?;
            }
            if let Some(v) = flag(&a, "--note") {
                t.note = clean(&v);
            }
            let id = t.id;
            save(&a[1], &p)?;
            ok(&format!("Updated task {id}"));
        }
        "rm" => {
            need(3)?;
            let mut p = load(&a[1])?;
            let i = index_of(&p, &a[2])?;
            let end = subtree_end(&p, i);
            let gone: Vec<u32> = p.tasks.drain(i..end).map(|t| t.id).collect();
            for t in &mut p.tasks {
                t.deps.retain(|d| !gone.contains(&d.id));
            }
            save(&a[1], &p)?;
            ok(&format!("Removed {} task(s) and their links", gone.len()));
        }
        "indent" | "outdent" => {
            need(3)?;
            let mut p = load(&a[1])?;
            let i = index_of(&p, &a[2])?;
            let end = subtree_end(&p, i);
            if cmd == "indent" {
                if i == 0 || p.tasks[i - 1].level < p.tasks[i].level {
                    return Err("can't indent: there's no task above at the same level".into());
                }
                p.tasks[i..end].iter_mut().for_each(|t| t.level += 1);
            } else {
                if p.tasks[i].level == 0 {
                    return Err("already at the top level".into());
                }
                p.tasks[i..end].iter_mut().for_each(|t| t.level -= 1);
            }
            p.normalize();
            save(&a[1], &p)?;
            ok(&format!("Task {} is now at level {}", p.tasks[i].id, p.tasks[i].level + 1));
        }
        "week" => {
            need(4)?;
            let mut p = load(&a[1])?;
            let hours = parse_hours(&a[3..].join(" "))?;
            for d in parse_weekdays(&a[2])? {
                p.week[d] = hours.clone();
            }
            save(&a[1], &p)?;
            ok(&format!("{} now: {}", a[2], fmt_hours(&hours)));
        }
        "dayhours" => {
            need(3)?;
            let mut p = load(&a[1])?;
            let h: f64 = a[2].parse().map_err(|_| "bad hours")?;
            if !(0.25..=24.0).contains(&h) {
                return Err("dayhours must be between 0.25 and 24".into());
            }
            p.day_minutes = (h * 60.0).round() as i64;
            save(&a[1], &p)?;
            ok(&format!("One day of duration = {h} hours"));
        }
        "holiday" | "workday" => {
            need(3)?;
            let mut p = load(&a[1])?;
            let (from, to) = parse_range(&a[2])?;
            let rest = &a[3..];
            let nh = rest.iter().take_while(|t| t.contains(':') && t.contains('-')).count();
            let mut hours = parse_hours(&rest[..nh].join(" "))?;
            if cmd == "holiday" {
                hours.clear();
            } else if hours.is_empty() {
                hours = p.week.iter().find(|h| !h.is_empty()).cloned().unwrap_or_default();
            }
            p.exceptions.push(Exception { from, to, name: clean(&rest[nh..].join(" ")), hours });
            save(&a[1], &p)?;
            ok(&format!("Added {cmd} {}", fmt_range(from, to)));
        }
        "resource" => {
            need(3)?;
            let mut p = load(&a[1])?;
            let name = clean(&a[2]);
            if name.is_empty() {
                return Err("the resource needs a name".into());
            }
            let mut r = p.resource(&name).into_owned();
            // Editing someone from the shared team file makes a local copy that overrides it.
            r.pooled = false;
            if let Some(v) = flag(&a, "--rate") {
                r.rate = parse_num(&v).ok_or("bad --rate")?;
            }
            if let Some(v) = flag(&a, "--capacity") {
                r.capacity = v.trim_end_matches('%').parse().ok().filter(|c| *c > 0).ok_or("bad --capacity (a percentage above 0)")?;
            }
            if let Some(v) = flag(&a, "--off") {
                r.off = v.split(',').map(str::trim).filter(|x| !x.is_empty()).map(parse_range).collect::<Result<_, _>>()?;
            }
            match p.resources.iter_mut().find(|x| x.name == name) {
                Some(x) => *x = r,
                None => p.resources.push(r),
            }
            save(&a[1], &p)?;
            ok(&format!("Saved resource {name}"));
        }
        "install" => {
            let to = install::install()?;
            tell(&a, &format!("rplan is installed in {}. It's in your programs menu, and .plan files open with it", to.display()));
        }
        "uninstall" => {
            let from = install::uninstall()?;
            tell(&a, &format!("rplan was removed from {}. Your projects stay where they are; settings stay in {}", from.display(), desktop::home().display()));
        }
        "" | "help" | "-h" | "--help" => println!("{HELP}"),
        "version" | "-V" | "--version" => println!("rplan {}", env!("CARGO_PKG_VERSION")),
        _ => return Err(format!("unknown command '{cmd}' — run `rplan help` to see them all")),
    }
    Ok(())
}

fn main() {
    #[cfg(windows)]
    enable_ansi();
    if let Err(e) = run() {
        // The console may be gone (desktop window mode), so never panic while reporting.
        if !env::args().any(|x| x == "--quiet") {
            desktop::say(&e, true);
        }
        let _ = std::io::Write::write_fmt(&mut std::io::stderr(), format_args!("{}error:{} {e}\n", report::RED, RST));
        process::exit(1);
    }
}
