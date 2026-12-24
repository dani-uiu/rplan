use super::*;
use crate::server::{new_token, route as serve};

/// Panics unless `s` is one well-formed JSON value.
pub(crate) fn check_json(s: &str) {
    fn ws(b: &[u8], i: &mut usize) {
        while *i < b.len() && b[*i].is_ascii_whitespace() {
            *i += 1;
        }
    }
    fn string(b: &[u8], i: &mut usize) -> bool {
        if b.get(*i) != Some(&b'"') {
            return false;
        }
        *i += 1;
        while let Some(&c) = b.get(*i) {
            *i += 1;
            match c {
                b'"' => return true,
                b'\\' => *i += 1,
                0..=31 => return false,
                _ => {}
            }
        }
        false
    }
    fn value(b: &[u8], i: &mut usize) -> bool {
        ws(b, i);
        let ok = match b.get(*i) {
            Some(b'"') => string(b, i),
            Some(&c @ (b'{' | b'[')) => {
                let end = if c == b'{' { b'}' } else { b']' };
                *i += 1;
                ws(b, i);
                if b.get(*i) == Some(&end) {
                    *i += 1;
                    return true;
                }
                loop {
                    if c == b'{' {
                        ws(b, i);
                        if !string(b, i) || b.get(*i) != Some(&b':') {
                            return false;
                        }
                        *i += 1;
                    }
                    if !value(b, i) {
                        return false;
                    }
                    match b.get(*i) {
                        Some(b',') => *i += 1,
                        Some(x) if *x == end => {
                            *i += 1;
                            break true;
                        }
                        _ => return false,
                    }
                }
            }
            Some(_) => {
                let from = *i;
                while b.get(*i).is_some_and(|c| c.is_ascii_alphanumeric() || b"+-.".contains(c)) {
                    *i += 1;
                }
                let w = std::str::from_utf8(&b[from..*i]).unwrap();
                matches!(w, "true" | "false" | "null") || w.parse::<f64>().is_ok_and(|x| x.is_finite() && !w.contains("inf"))
            }
            None => false,
        };
        ws(b, i);
        ok
    }
    let mut i = 0;
    let good = value(s.as_bytes(), &mut i) && i == s.len();
    let from = (0..=i.saturating_sub(60)).rev().find(|&k| s.is_char_boundary(k)).unwrap_or(0);
    assert!(good, "bad JSON near byte {i}: {}", s[from..].chars().take(120).collect::<String>());
}

pub(crate) fn ctx(text: &str) -> Ctx {
    let dir = std::env::temp_dir().join(format!("rplan-insight-{}", new_token()));
    let path = dir.join("t.plan").to_string_lossy().to_string();
    crate::store::write(&path, text).unwrap();
    Ctx::new(&path, 7999, "secret".into())
}

pub(crate) fn call(c: &Ctx, method: &str, url: &str, body: &str) -> (u16, String) {
    let (path, query) = url.split_once('?').unwrap_or((url, ""));
    let headers = [("Host", "127.0.0.1:7999"), ("X-Rplan-Token", "secret")];
    let r = serve(&Req { method: method.into(), path: path.into(), query: query.into(), headers: headers.iter().map(|(k, v)| (k.to_string(), v.to_string())).collect(), body: body.as_bytes().to_vec() }, c);
    (r.code, String::from_utf8(r.body).unwrap())
}

fn project(body: &str) -> Project {
    Project::parse(&format!("start 2026-11-09\n{body}")).unwrap()
}

/// The driver code of a task, the codes of its steps, and its whole answer.
fn why(p: &Project, id: u32) -> (String, Vec<&'static str>, String) {
    let pl = Plan::new(p).unwrap();
    let i = pl.index(id).unwrap();
    let j = pl.why_json(i);
    check_json(&j);
    (pl.driver(i).code.to_string(), pl.steps(i).0.iter().map(|d| d.code).collect(), j)
}

#[track_caller]
fn has(j: &str, what: &str) {
    assert!(j.contains(what), "no {what} in\n{j}");
}

#[test]
fn every_kind_of_driver() {
    let one = |body: &str, code: &str, steps: &[&str], parts: &[&str]| {
        let p = project(body);
        let (c, s, j) = why(&p, 2);
        assert_eq!((c.as_str(), s.as_slice()), (code, steps), "{body}\n{j}");
        parts.iter().for_each(|x| has(&j, x));
    };
    let a = "task 1 | A | 2d | | Ana\n";
    one(&format!("{a}task 2 | B | 1d"), "project_start", &["project_start"], &[r#""earlier":null"#]);
    one(&format!("{a}task 2 | B | 1d | 1+1d"), "link", &["link"], &[r#""code":"link","at":4800,"id":1,"name":"A","on":2,"kind":"FS","lag":480,"elapsed":false,"pct":null"#, r#""gainDays":3"#]);
    one(&format!("{a}task 2 | B | 1d | 1SS+50%"), "link", &["link"], &[r#""kind":"SS","lag":0,"elapsed":false,"pct":50"#]);
    one(&format!("{a}task 2 | B | 1d | 1 | | | snet=2026-11-13"), "constraint", &["constraint"], &[r#""type":"snet","date":5760,"on":2"#, r#""gainDays":2,"next":{"code":"link""#]);
    one(&format!("{a}task 2 | B | 1d | 1 | | | mso=2026-11-13"), "constraint", &["link", "constraint"], &[r#""type":"mso""#, r#""gainDays":2"#]);
    one(&format!("{a}task 2 | B | 1d | 1 | | | manual=2026-11-13T08:00"), "manual", &["manual"], &[r#""gainDays":2"#]);
    one(&format!("{a}task 2 | B | 1d | 1 | | 50 | as=2026-11-09T08:00"), "actual", &["actual"], &[r#""earlier":null"#, r#""finished":false"#]);
    one(&format!("status 2026-11-12\n{a}task 2 | B | 1d"), "status", &["status"], &[r#""date":"2026-11-12""#]);
    one(&format!("status 2026-11-12\n{a}task 2 | B | 2d | | | 50 | as=2026-11-09T08:00"), "actual", &["actual"], &[r#""end":{"code":"status","resumes":6240}"#]);
    one(&format!("resource Bo | off 2026-11-11..2026-11-12\n{a}task 2 | B | 1d | 1 | Bo"), "person", &["link", "person"], &[r#""who":["Bo"],"off":true"#, r#""gainDays":2"#, r#""next":{"code":"link""#]);
    one(&format!("resource Bo | week Mon-Wed off\n{a}task 2 | B | 1d | 1 | Bo"), "person", &["link", "person"], &[r#""off":false"#]);
    one(&format!("calendar Late | week Mon-Fri 10:00-16:00\n{a}task 2 | B | 1d | 1 | | | cal=Late"), "task_calendar", &["link", "task_calendar"], &[r#""calendar":"Late""#]);
    one(&format!("{a}task 2 | B | 1d | 1 | | | split=2026-11-11"), "pause", &["link", "pause"], &[]);
    one(&format!("holiday 2026-11-11..2026-11-13 Fair\n{a}task 2 | B | 1d | 1"), "link", &["link", "calendar"], &[r#""days":5,"holidays":["Fair"]"#]);
    one(&format!("{a}task 2 | B | 1d | | | | alap"), "alap", &["project_start", "alap"], &[r#""gainDays":1"#]);
    one(&format!("{a}task 2 | B | 1d | | Ana | | delay=2d"), "leveling", &["project_start", "leveling"], &[r#""delay":960,"waitsFor":[{"id":1,"name":"A","who":"Ana"}]"#, r#""gainDays":2"#]);
    one("task 2 | P |\n  task 3 | X | 1d\n", "summary", &["summary"], &[r#""id":3"#]);
    let mut p = project("task 2 | B | 1d");
    p.tasks[0].ext.push(ExtLink { kind: Link::FS, lag: 0, es: p.start * DAY, ef: (p.start + 3) * DAY, label: "Other #7 “X”".into() });
    let (c, _, j) = why(&p, 2);
    assert_eq!(c, "external");
    has(&j, r#""label":"Other #7 “X”""#);
}

#[test]
fn the_chain_goes_back_to_the_start() {
    let p = project(
        "resource Ana | off 2026-11-13\ntask 1 | A | 2d\ntask 2 | Phase | | 1\n  task 3 | B | 2d | | \n  task 4 | C | 1d | 3 | Ana\ntask 5 | D | 1d | 2\ntask 6 | E | 1d | 5SS",
    );
    let pl = Plan::new(&p).unwrap();
    let ids: Vec<(u32, &str)> = pl.chain(pl.index(6).unwrap()).iter().map(|(i, d)| (p.tasks[*i].id, d.code)).collect();
    assert_eq!(ids, vec![(6, "link"), (5, "link"), (2, "summary_end"), (4, "person"), (3, "link"), (1, "project_start")]);
    // The link of B is written on its summary.
    has(&why(&p, 3).2, r#""on":2"#);
    // Through leveling it goes to whoever the person is busy with.
    let p = project("task 1 | A | 2d | | Ana\ntask 2 | B | 1d | | Ana | | delay=2d\ntask 3 | C | 1d | 2");
    let pl = Plan::new(&p).unwrap();
    let ids: Vec<u32> = pl.chain(2).iter().map(|x| p.tasks[x.0].id).collect();
    assert_eq!(ids, vec![3, 2, 1]);
    has(&pl.why_json(0), r#""code":"leveling","id":2,"name":"B","who":"Ana","drives":true"#);
}

#[test]
fn what_a_task_pushes() {
    let p = project("task 1 | P |\n  task 2 | A | 3d\n  task 3 | B | 1d\ntask 4 | C | 5d\ntask 5 | D | 1d | 1,4\ntask 6 | E | 1d | 1\ntask 7 | F | 1d | 2 | | | snet=2026-11-20");
    let j = why(&p, 2).2;
    has(&j, r#""code":"link","id":6,"name":"E","on":6,"drives":true,"gap":0"#);
    has(&j, r#""id":5,"name":"D","on":5,"drives":false,"gap":960"#);
    has(&j, r#""id":7,"name":"F","on":7,"drives":false"#);
    has(&why(&p, 3).2, r#""pushes":[]"#);
}

/// Progress without a start date doesn't hide what placed the task: `why` and `path` agree.
#[test]
fn drivers_agree_on_tasks_under_way() {
    let text = include_str!("../tests/fixtures/rich.plan");
    for p in [Project::parse(crate::DEMO).unwrap(), Project::parse(text).unwrap(), project("task 1 | A | 2d | | | 100\ntask 2 | B | 2d | 1 | | 50\ntask 3 | C | 1d | 2")] {
        let pl = Plan::new(&p).unwrap();
        for i in (0..p.tasks.len()).filter(|&i| !pl.run.s[i].summary) {
            let first = &pl.steps(i).0[0];
            if first.code == "link" {
                assert!((0..pl.pr.g.links.len()).any(|k| pl.pr.g.links[k].to == i && Some(pl.pr.g.links[k].from) == first.from && pl.drives(k)), "#{}", pl.id(i));
            }
        }
    }
}

#[test]
fn two_limits_at_once() {
    let j = why(&project("task 1 | A | 2d\ntask 2 | B | 2d\ntask 3 | C | 1d\ntask 4 | D | 1d | 1,2,3"), 4).2;
    has(&j, r#""also":[{"code":"link","at":3360,"id":2"#);
    has(&j, r#""gain":480,"gainDays":1,"next":{"code":"link","at":1920,"id":3"#);
}

#[test]
fn everything_between_two_tasks() {
    let p = project("task 1 | A | 2d\ntask 2 | B | 1d | 1\ntask 3 | C | 3d | 1\ntask 4 | P | | 2\n  task 5 | X | 1d\n  task 6 | Y | 1d | 5\ntask 7 | End | 0 | 4,3\ntask 8 | Aside | 1d | 1\ntask 9 | Off | 1d | 1 | | | inactive");
    let pl = Plan::new(&p).unwrap();
    let at = |id| pl.index(id).unwrap();
    let j = pl.path_json(at(1), at(7));
    check_json(&j);
    has(&j, r#""connected":true,"reversed":false"#);
    for id in [1, 2, 3, 5, 6, 7] {
        assert!(pl.between(at(1), at(7)).0.contains(&at(id)), "{id}");
    }
    assert!(!pl.between(at(1), at(7)).0.contains(&at(8)));
    has(&j, r#""driving":[1,2,5,6,4,7]"#);
    has(&pl.path_json(at(7), at(1)), r#""connected":true,"reversed":true"#);
    has(&pl.path_json(at(8), at(7)), r#""connected":false,"reversed":false,"tasks":[],"links":[],"driving":[]"#);
    has(&pl.path_json(at(1), at(4)), r#""connected":true"#);
}

fn fixes(p: &Project) -> Report {
    let r = report(p, None, None).unwrap();
    check_json(&fixes_json(p, &r).unwrap());
    r
}

fn of<'a>(r: &'a Report, code: &str) -> &'a (Problem, Vec<Fix>) {
    r.problems.iter().find(|x| x.0.code == code).unwrap_or_else(|| panic!("no {code} among {:?}", r.counts))
}

/// Applying a fix gives the plan its preview promised.
fn keeps_promises(p: &Project, r: &Report) {
    for (_, fx) in &r.problems {
        for f in fx {
            let mut q = p.clone();
            let note = apply(&mut q, &f.key).unwrap();
            assert!(!note.is_empty());
            let t = Totals::measure(&Project::parse(&crate::plan_text(&q).unwrap()).unwrap()).unwrap();
            if f.code.starts_with("level") {
                assert!((t.over, t.finish) <= (f.after.over, f.after.finish), "{}", f.key);
            } else {
                assert_eq!(t, f.after, "{}", f.key);
            }
        }
    }
}

#[test]
fn a_missed_deadline() {
    let p = project("resource Ana | group Eng\nresource Bo | group Eng\nresource Cy | group Art\ntask 1 | A | 6d | | Ana | | work=48h\ntask 2 | B | 4d | 1 | Ana\ntask 3 | C | 2d | 2 | Ana | | deadline=2026-11-20");
    let r = fixes(&p);
    let (pb, fx) = of(&r, "late");
    assert_eq!((pb.sev, pb.need), (2, 2 * 480));
    assert!(fx[0].solves && !fx[0].yields, "a real solution comes first");
    let keys: Vec<&str> = fx.iter().map(|f| f.key.as_str()).collect();
    assert!(keys.contains(&"add_person|1|Bo") && !keys.iter().any(|k| k.contains("Cy")), "{keys:?}");
    for k in ["overlap|2|1|960", "shorten|2|960", "move_deadline|3"] {
        assert!(keys.contains(&k), "{k} in {keys:?}");
    }
    assert_eq!(fx.last().filter(|f| f.solves).map(|f| f.code), None, "half measures come after full ones: {keys:?}");
    keeps_promises(&p, &r);
}

#[test]
fn dates_that_cannot_be_kept() {
    let p = project("task 1 | A | 5d\ntask 2 | B | 2d | 1 | | | mso=2026-11-11\ntask 3 | C | 2d | 1 | | | snlt=2026-11-12\ntask 4 | End | 0 | 2,3");
    let r = fixes(&p);
    assert_eq!(r.before.conflicts, vec![2, 3]);
    let of_task = |i| &r.problems.iter().find(|x| x.0.code == "conflict" && x.0.task == Some(i)).unwrap().1;
    let codes = |i| of_task(i).iter().map(|f| (f.code, f.solves)).collect::<Vec<_>>();
    for c in ["relax_constraint", "drop_constraint", "move_constraint"] {
        assert!(codes(1).contains(&(c, true)), "{c} in {:?}", codes(1));
    }
    assert!(!codes(2).iter().any(|x| x.0 == "relax_constraint") && codes(2).contains(&("drop_constraint", true)));
    assert!(of(&r, "negative_slack").0.args.contains(r#""tasks":[1"#));
    keeps_promises(&p, &r);
}

#[test]
fn an_over_booked_person() {
    let p = project("resource Ana | group Eng\nresource Bo | group Eng\ntask 1 | A | 3d | | Ana\ntask 2 | B | 3d | | Ana\ntask 3 | C | 1d | 1,2 | Bo\ntask 4 | L | 9d");
    let r = fixes(&p);
    let (pb, fx) = of(&r, "over_booked");
    assert_eq!(pb.who.as_deref(), Some("Ana"));
    assert!(fx.iter().any(|f| f.key == "reassign|1|Ana|Bo" && f.solves));
    assert!(fx.iter().any(|f| f.code == "level_slack" && f.solves && f.after.finish == r.before.finish));
    assert_eq!(fx[0].after.finish, r.before.finish);
    assert_eq!(fx[0].after.over, 0);
    keeps_promises(&p, &r);
}

#[test]
fn the_quieter_problems() {
    let p = project(
        "status 2026-11-18\ntask 1 | Start | 0\ntask 2 | A | 10d | 1 | Ana | 10 | as=2026-11-09T08:00\ntask 3 | Long | 60d | 2 | Ana\ntask 4 | Loose | 2d\ntask 5 | P | | 2\n  task 6 | X | 1d | | Bo\n  task 7 | Y | 1d | 6 | Bo\ntask 8 | End | 0 | 3,5",
    );
    let r = fixes(&p);
    for (code, task, key) in [
        ("behind", 2, "progress|2"),
        ("unassigned", 4, "assign|4|Bo"),
        ("no_predecessor", 4, "link|"),
        ("no_successor", 4, "link|4|8"),
        ("long", 3, "split_task|3|3"),
        ("summary_link", 5, "move_link|5"),
    ] {
        let (pb, fx) = r.problems.iter().find(|x| x.0.code == code && x.0.task.map(|i| p.tasks[i].id) == Some(task)).unwrap_or_else(|| panic!("{code} in {:?}", r.counts));
        assert!(pb.sev < 2);
        // Nothing ends before task 4 starts, so there's nothing sensible to link it after.
        if code == "no_predecessor" {
            continue;
        }
        assert!(fx.iter().any(|f| f.key.starts_with(key)), "{code}: {:?}", fx.iter().map(|f| &f.key).collect::<Vec<_>>());
    }
    keeps_promises(&p, &r);
    // Moving a summary's links to its first tasks changes no date.
    let mut q = p.clone();
    apply(&mut q, "move_link|5").unwrap();
    assert_eq!(schedule(&q).unwrap().tasks[5].es, schedule(&p).unwrap().tasks[5].es);
    assert!(q.tasks[4].deps.is_empty() && q.tasks[5].deps.len() == 1 && q.tasks[6].deps.len() == 1);
    // Three parts, and the end waits for the last one.
    let mut q = p.clone();
    apply(&mut q, "split_task|3|3").unwrap();
    assert_eq!(schedule(&q).unwrap().finish, schedule(&p).unwrap().finish);
    assert_eq!(q.tasks.iter().filter(|t| t.name.starts_with("Long (")).count(), 3);
}

#[test]
fn fix_keys_are_checked() {
    let p = project("task 1 | A | 3d\ntask 2 | B | 1d | 1");
    for bad in ["", "nope", "shorten", "shorten|1", "shorten|1|-5", "shorten|1|999999", "shorten|9|480", "overlap|1|2|480", "relax_constraint|1", "reassign|1|Ana|Bo", "link|1|2", "progress|1", "split_task|1", "move_link|1"] {
        assert!(apply(&mut p.clone(), bad).is_err(), "{bad}");
    }
}

#[test]
fn comparing_two_plans() {
    let a = project("resource Ana | rate 10\ntask 1 | A | 2d | | Ana\ntask 2 | B | 1d | 1\ntask 3 | Gone | 1d\ntask 4 | Same | 1d");
    let b = project("resource Ana | rate 10\ntask 1 | A | 4d | | Ana\ntask 2 | B | 1d | 1\ntask 4 | Same | 1d\ntask 5 | New | 1d");
    let j = compare_json(("current", &a), ("body", &b)).unwrap();
    check_json(&j);
    has(&j, r#""delta":{"finish":960,"finishDays":2,"cost":160,"work":960,"over":0},"added":1,"removed":1,"moved":2,"edited":1,"settings":false"#);
    has(&j, r#""id":1,"name":"A","change":"changed","edited":true,"summary":false,"start":[480,480],"finish":[2460,5340],"startDays":0,"finishDays":2"#);
    has(&j, r#""id":2,"name":"B","change":"changed","edited":false"#);
    has(&j, r#""id":3,"name":"Gone","change":"removed","edited":false,"summary":false,"start":[480,null]"#);
    has(&j, r#""id":5,"name":"New","change":"added""#);
    assert!(!j.contains("\"Same\""), "what didn't change isn't listed");
    has(&compare_json(("a", &a), ("a", &a)).unwrap(), r#""tasks":[]"#);
}

fn checks(p: &Project) -> HashMap<&'static str, (Option<bool>, Vec<u32>)> {
    let c = health(p).unwrap();
    assert_eq!(c.len(), 14);
    check_json(&health_json(&c));
    c.into_iter().map(|c| (c.code, (c.pass, c.tasks))).collect()
}

#[test]
fn a_healthy_and_a_sick_plan() {
    let c = checks(&project("task 1 | A | 3d | | Ana\ntask 2 | B | 3d | 1 | Ana\ntask 3 | C | 3d | 2 | Ana"));
    assert!(c.values().all(|x| x.0 != Some(false)), "{c:?}");
    assert_eq!((c["missed_tasks"].0, c["bei"].0, c["cpli"].0, c["invalid_dates"].0), (None, None, None, None));
    let c = checks(&project(
        "status 2026-11-20\ntask 1 | A | 3d | | Ana | 100 | as=2026-11-09T08:00; af=2026-11-27T17:00; base=2026-11-09T08:00/2026-11-11T17:00/0/0
task 2 | B | 60d | 1-1d | | | base=2026-11-12T08:00/2026-11-18T17:00/0/0
task 3 | C | 3d | 2SS+2d | Ana | | mso=2026-11-10
task 4 | D | 1d | | Ana | | deadline=2026-11-12\ntask 5 | E | 1d | 3 | Ana",
    ));
    for (code, tasks) in [
        ("logic", vec![4, 4, 5]),
        ("leads", vec![2]),
        ("lags", vec![3]),
        ("link_types", vec![3]),
        ("hard_constraints", vec![3]),
        ("long_tasks", vec![2]),
        ("resources", vec![2]),
        ("missed_tasks", vec![1, 2]),
        ("negative_slack", vec![4]),
        ("bei", vec![2]),
        ("cpli", vec![]),
    ] {
        assert_eq!(c[code].0, Some(false), "{code}: {c:?}");
        assert!(tasks.iter().all(|t| c[code].1.contains(t)), "{code}: {:?}", c[code]);
    }
    assert!(c["invalid_dates"].1.contains(&1), "finished in the future");
    // A date nailed down in the middle stops a delay from reaching the end.
    let c = checks(&project("task 1 | A | 3d\ntask 2 | B | 3d | 1 | | | mso=2026-11-12\ntask 3 | C | 3d | 2"));
    assert_eq!(c["critical_path"].0, Some(false));
}

/// Nothing can be asked that docs/API.md doesn't describe.
#[test]
fn every_endpoint_is_documented() {
    let docs = include_str!("../docs/API.md");
    for src in [include_str!("server.rs").split("#[cfg(test)]").next().unwrap(), include_str!("insight.rs"), include_str!("risk.rs")] {
        for (i, _) in src.match_indices(r#"T", "/api/"#).filter(|&(i, _)| src[..i].ends_with("(\"GE") || src[..i].ends_with("(\"POS")) {
            let path = src[i..].split('"').nth(2).unwrap();
            assert!(docs.contains(path), "{path} isn't in docs/API.md");
        }
    }
    for path in ["", "/open", "/update", "/rename", "/delete", "/apply"] {
        assert!(docs.contains(&format!("/api/scenarios{path}")), "{path}");
    }
    // And every code the engine can answer with.
    for code in include_str!("insight.rs").split("code: \"").skip(1).map(|x| x.split('"').next().unwrap()) {
        assert!(docs.contains(&format!("`{code}`")), "{code}");
    }
}

#[test]
fn over_http() {
    let c = ctx(crate::DEMO);
    let ok = |m: &str, u: &str, b: &str| {
        let (code, body) = call(&c, m, u, b);
        assert_eq!(code, 200, "{m} {u}: {body}");
        check_json(&body);
        body
    };
    let project = ok("GET", "/api/project", "");
    has(&project, r#""est":null"#);
    has(&project, r#""risk":{"range":null,"correlation":0}"#);
    has(&ok("GET", "/api/why?id=8", ""), r#""driver":{"code":"link""#);
    ok("GET", "/api/path?from=2&to=9", "");
    has(&ok("GET", "/api/risk?runs=200&seed=3&range=90-140&correlation=20&by=2026-12-11", ""), r#""runs":200"#);
    ok("GET", "/api/health", "");
    let all = ok("GET", "/api/fixes", "");
    has(&all, r#""code":"over_booked""#);
    assert!(!ok("GET", "/api/fixes?who=Ana", "").contains(r#""task":8,"name":"QA"#));
    let text = crate::DEMO.replace("Integration | 3d", "Integration | 5d");
    has(&ok("POST", "/api/whatif", &text), r#""finishDate""#);
    has(&ok("POST", "/api/compare", &text), r#""finishDays":2"#);
    has(&ok("POST", "/api/compare?a=body&b=body", &format!("{text}=====\n{}", crate::DEMO)), r#""finishDays":-2"#);
    let before = crate::store::read(c.path()).unwrap();
    assert_eq!(before, crate::DEMO, "none of that saves anything");
    has(&ok("POST", "/api/fix?preview=1&key=shorten%7C7%7C480", ""), r#""note":"Shortened"#);
    assert_eq!(crate::store::read(c.path()).unwrap(), before);
    ok("POST", "/api/fix?key=shorten%7C7%7C480", "");
    assert!(crate::store::read(c.path()).unwrap().contains("Integration | 2d"));
    ok("POST", "/api/compare?a=history:0&b=current", "");
    for (m, u, b) in [
        ("GET", "/api/why", ""),
        ("GET", "/api/why?id=99", ""),
        ("GET", "/api/path?from=1", ""),
        ("GET", "/api/risk?runs=many", ""),
        ("GET", "/api/risk?range=1-2", ""),
        ("POST", "/api/fix", ""),
        ("POST", "/api/fix?key=nope", ""),
        ("POST", "/api/whatif", "start 2026-11-09\ntask 1 | A | 1d | 2\ntask 2 | B | 1d | 1"),
        ("POST", "/api/compare?b=scenario:none", ""),
        ("POST", "/api/compare?a=body&b=body", "start 2026-11-09"),
    ] {
        let (code, body) = call(&c, m, u, b);
        assert_eq!(code, 400, "{u}: {body}");
        check_json(&body);
    }
}

#[test]
fn empty_odd_and_inactive_projects() {
    for body in ["", "task 1 | Only | 1d", "task 1 | M | 0", "task 1 | A | 1d | | | | inactive\ntask 2 | P | | | | | inactive\n  task 3 | B | 1d | 1", "task 1 | A | 1d | | | 100\ntask 2 | B | 1d | 1 | | 100"] {
        let p = project(body);
        let r = fixes(&p);
        assert!(r.problems.iter().all(|x| x.0.sev < 2), "{body}");
        checks(&p);
        for t in &p.tasks {
            why(&p, t.id);
        }
        check_json(&check_json_of(&p));
    }
    let text = include_str!("../tests/fixtures/rich.plan");
    let p = Project::parse(text).unwrap();
    p.tasks.iter().for_each(|t| {
        why(&p, t.id);
    });
    keeps_promises(&p, &fixes(&p));
    checks(&p);
}

fn check_json_of(p: &Project) -> String {
    super::check_json(p).unwrap().0
}

#[test]
fn quick_and_repeatable_on_large_plans() {
    let _turn = crate::clock::one_at_a_time();
    let p = crate::schedule::plan(500, 20, 11, |i| if i % 50 == 0 { "deadline=2026-12-20".into() } else { String::new() });
    let t = crate::clock::now_us();
    let a = fixes_json(&p, &report(&p, None, None).unwrap()).unwrap();
    let secs = (crate::clock::now_us() - t) as f64 / 1e6;
    println!("fixes for 500 tasks in {secs:.2} s");
    assert!(secs < 5.0, "{secs} s");
    assert_eq!(a, fixes_json(&p, &report(&p, None, None).unwrap()).unwrap());
    for n in [2000, 10_000] {
        let p = crate::schedule::plan(n, n / 50, 11, |_| String::new());
        let t = crate::clock::now_us();
        let pl = Plan::new(&p).unwrap();
        check_json(&pl.why_json(n - 1));
        check_json(&pl.path_json(0, n - 1));
        health(&p).unwrap();
        println!("{n}: why, path and health in {:.2} s", (crate::clock::now_us() - t) as f64 / 1e6);
        let t = crate::clock::now_us();
        report(&p, None, None).unwrap();
        println!("{n}: fixes in {:.2} s", (crate::clock::now_us() - t) as f64 / 1e6);
    }
}
