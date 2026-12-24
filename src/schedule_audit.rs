//! The engine against the documented behaviour of Microsoft Project on awkward cases.
//! 2026-11-09 is a Monday; the default day is 08:00-12:00 13:00-17:00.

use super::*;

const D: i64 = 480;

struct S(Project, Schedule);

impl S {
    fn new(body: &str) -> S {
        let p = Project::parse(&format!("start 2026-11-09\n{body}")).unwrap();
        let s = schedule(&p).unwrap_or_else(|e| panic!("{e}\n{body}"));
        S(p, s)
    }
    fn t(&self, id: u32) -> Sched {
        self.1.tasks[self.0.tasks.iter().position(|t| t.id == id).unwrap()]
    }
    /// "MM-DDTHH:MM MM-DDTHH:MM"
    fn at(&self, id: u32) -> String {
        let t = self.t(id);
        format!("{} {}", &fmt_datetime(t.es)[5..], &fmt_datetime(t.ef)[5..])
    }
}

#[track_caller]
fn dates(body: &str, want: &[(u32, &str)]) -> S {
    let s = S::new(body);
    for (id, w) in want {
        assert_eq!(s.at(*id), *w, "task {id} of\n{body}");
    }
    s
}

#[test]
fn every_link_type_with_lag_and_lead() {
    for (link, want) in [
        ("1", "11-12T08:00 11-13T17:00"),
        ("1+1d", "11-13T08:00 11-16T17:00"),
        ("1-1d", "11-11T08:00 11-12T17:00"),
        ("1-10d", "11-09T08:00 11-10T17:00"),
        ("1SS", "11-09T08:00 11-10T17:00"),
        ("1SS+2d", "11-11T08:00 11-12T17:00"),
        ("1SS+4h", "11-09T13:00 11-11T12:00"),
        ("1SS-1d", "11-09T08:00 11-10T17:00"),
        ("1FF", "11-10T08:00 11-11T17:00"),
        ("1FF+1d", "11-11T08:00 11-12T17:00"),
        ("1FF-1d", "11-09T08:00 11-10T17:00"),
        ("1SF+3d", "11-10T08:00 11-11T17:00"),
        // Percent lags are a share of the predecessor (3 days).
        ("1FS+100%", "11-17T08:00 11-18T17:00"),
        ("1SS+50%", "11-10T13:00 11-12T12:00"),
        ("1FS-50%", "11-10T13:00 11-12T12:00"),
        ("1FF-50%", "11-09T08:00 11-10T17:00"),
        // Elapsed lags run through nights and weekends.
        ("1FS+1ed", "11-13T08:00 11-16T17:00"),
        ("1FS+2ed", "11-16T08:00 11-17T17:00"),
        ("1SS+25eh", "11-10T09:00 11-12T09:00"),
    ] {
        dates(&format!("task 1 | A | 3d\ntask 2 | B | 2d | {link}"), &[(1, "11-09T08:00 11-11T17:00"), (2, want)]);
    }
}

#[test]
fn a_percent_lag_on_calendar_time_is_calendar_time() {
    // Curing takes 4 days round the clock; half of it is 2 days, not 6 working ones.
    dates("task 1 | Cure | 4ed\ntask 2 | B | 1d | 1SS+50%", &[(1, "11-09T08:00 11-13T08:00"), (2, "11-11T08:00 11-11T17:00")]);
}

#[test]
fn several_links_take_the_latest() {
    let s = dates("task 1 | A | 3d\ntask 2 | B | 5d\ntask 3 | C | 1d | 1,2SS+4d,1FF+3d", &[(3, "11-16T08:00 11-16T17:00")]);
    assert_eq!(s.t(1).slack, 0);
}

#[test]
fn constraints_against_links() {
    let after = |c: &str| format!("task 1 | A | 3d\ntask 2 | B | 2d | 1 | | | {c}");
    // "No earlier than" gives way to a later link and wins over an earlier one.
    dates(&after("snet=2026-11-10"), &[(2, "11-12T08:00 11-13T17:00")]);
    dates(&after("snet=2026-11-16"), &[(2, "11-16T08:00 11-17T17:00")]);
    dates(&after("snet=2026-11-14"), &[(2, "11-16T08:00 11-17T17:00")]);
    dates(&after("fnet=2026-11-17"), &[(2, "11-16T08:00 11-17T17:00")]);
    // "Must" dates win over the link, and what comes before turns up short of time.
    let s = dates(&after("mso=2026-11-11"), &[(2, "11-11T08:00 11-12T17:00")]);
    assert!(s.t(2).conflict && s.t(2).crit);
    assert_eq!(s.t(1).slack, -D);
    let s = dates(&after("mfo=2026-11-18"), &[(2, "11-17T08:00 11-18T17:00")]);
    assert!(!s.t(2).conflict);
    assert_eq!(s.t(1).slack, 3 * D, "until the date B must keep, not until the end of the project");
    // "No later than" never breaks a link: it's a conflict, with negative slack.
    let s = dates(&after("snlt=2026-11-11"), &[(2, "11-12T08:00 11-13T17:00")]);
    assert!(s.t(2).conflict);
    assert_eq!((s.t(1).slack, s.t(2).slack), (-D, -D));
    let s = dates(&after("fnlt=2026-11-12"), &[(2, "11-12T08:00 11-13T17:00")]);
    assert!(s.t(2).conflict);
    assert_eq!((s.t(1).slack, s.t(2).slack), (-D, -D));
}

#[test]
fn starting_on_the_last_allowed_day_is_not_a_conflict() {
    let s = S::new("task 1 | A | 1d\ntask 2 | B | 1d | 1 | | | snlt=2026-11-10\ntask 3 | C | 9d");
    assert!(!s.t(2).conflict);
    assert_eq!(s.t(2).slack, 0);
    let s = S::new("task 1 | A | 1d\ntask 2 | B | 1d | 1 | | | snlt=2026-11-10T07:00");
    assert!(!s.t(2).conflict, "before work starts that day is that day");
}

#[test]
fn a_date_that_must_be_kept_leaves_no_room() {
    let s = S::new("task 1 | A | 1d\ntask 2 | B | 1d | 1 | | | mso=2026-11-11\ntask 3 | C | 10d");
    assert_eq!((s.t(1).slack, s.t(2).slack), (D, 0));
    assert!(s.t(2).crit && !s.t(1).crit);
}

#[test]
fn as_late_as_possible_in_a_chain() {
    let s = dates(
        "task 1 | Long | 10d\ntask 2 | A | 2d | | | | alap\ntask 3 | B | 2d | 2 | | | alap\ntask 4 | End | 0 | 1,3",
        &[(2, "11-17T08:00 11-18T17:00"), (3, "11-19T08:00 11-20T17:00"), (4, "11-20T17:00 11-20T17:00")],
    );
    assert_eq!(s.t(2).slack, 0, "all its room is used");
    // Late already: it doesn't jump ahead of what it waits for.
    let s = dates("task 1 | A | 3d\ntask 2 | B | 2d | 1 | | | alap; deadline=2026-11-11", &[(2, "11-12T08:00 11-13T17:00")]);
    assert!(s.t(2).late);
    assert_eq!(s.t(2).slack, -2 * D);
}

#[test]
fn deadlines_and_negative_slack() {
    let s = S::new("task 1 | A | 3d\ntask 2 | B | 3d | 1 | | | deadline=2026-11-12\ntask 3 | C | 1d | 2\ntask 4 | D | 1d | | | | deadline=2026-11-11");
    assert_eq!((s.t(1).slack, s.t(2).slack, s.t(3).slack), (-2 * D, -2 * D, 0));
    assert!(s.t(2).late && !s.t(3).late && !s.t(1).late);
    assert_eq!(s.t(4).slack, 2 * D, "the deadline comes before the end of the project");
    // A deadline doesn't move anything.
    assert_eq!(s.at(2), "11-12T08:00 11-16T17:00");
    // On a summary it reaches the work inside.
    let s = S::new("task 1 | P | | | | | deadline=2026-11-10\n  task 2 | A | 3d\n  task 3 | B | 1d");
    assert_eq!((s.t(2).slack, s.t(3).slack), (-D, D));
    assert!(s.t(1).late);
}

#[test]
fn summaries_with_links_and_constraints() {
    // Everything inside waits for the summary's predecessor, and for its "no earlier than" date.
    dates(
        "task 1 | A | 2d\ntask 2 | P | | 1 | | | snet=2026-11-12\n  task 3 | B | 1d\n  task 4 | C | 1d | 3\ntask 5 | D | 1d | 2+1d",
        &[(2, "11-12T08:00 11-13T17:00"), (3, "11-12T08:00 11-12T17:00"), (4, "11-13T08:00 11-13T17:00"), (5, "11-17T08:00 11-17T17:00")],
    );
    // A "no later than" on the summary limits what's inside and shows when it's broken.
    let s = S::new("task 1 | P | | | | | fnlt=2026-11-10\n  task 2 | A | 3d\n  task 3 | B | 2d");
    assert!(s.t(1).conflict && !s.t(2).conflict);
    assert_eq!((s.t(2).slack, s.t(3).slack), (-D, 0));
    // Nested summaries pass their links all the way down.
    dates("task 1 | A | 2d\ntask 2 | P | | 1\n  task 3 | Q |\n    task 4 | B | 1d", &[(4, "11-11T08:00 11-11T17:00"), (3, "11-11T08:00 11-11T17:00")]);
}

#[test]
fn manual_tasks() {
    let s = dates(
        "task 1 | A | 5d\ntask 2 | B | 2d | 1 | | | manual=2026-11-10T08:00\ntask 3 | C | 1d | 2",
        &[(2, "11-10T08:00 11-11T17:00"), (3, "11-12T08:00 11-12T17:00")],
    );
    assert_eq!(s.t(3).slack, D);
    // What really happened wins over the manual date.
    dates("task 1 | A | 2d | | | | manual=2026-11-10T08:00; as=2026-11-11T08:00; af=2026-11-13T17:00", &[(1, "11-11T08:00 11-13T17:00")]);
}

#[test]
fn actuals_and_the_status_date() {
    // Half done, but behind: the rest resumes the day after the status date.
    dates("status 2026-11-13\ntask 1 | A | 4d | | | 50 | as=2026-11-09T08:00\ntask 2 | B | 1d | 1", &[(1, "11-09T08:00 11-17T17:00"), (2, "11-18T08:00 11-18T17:00")]);
    // Ahead of the status date: nothing is pulled or pushed.
    dates("status 2026-11-10\ntask 1 | A | 4d | | | 75 | as=2026-11-09T08:00", &[(1, "11-09T08:00 11-12T17:00")]);
    // Not started: it can't be in the past. On a Friday, that means Monday.
    dates("status 2026-11-13\ntask 1 | A | 1d\ntask 2 | M | 0", &[(1, "11-16T08:00 11-16T17:00"), (2, "11-16T08:00 11-16T08:00")]);
    // Started before its predecessor finished: it goes on, and stops waiting for it.
    let s = dates("task 1 | A | 5d\ntask 2 | B | 4d | 1 | | 25 | as=2026-11-10T08:00\ntask 3 | C | 9d", &[(2, "11-10T08:00 11-13T17:00")]);
    assert_eq!(s.t(1).slack, 4 * D);
    // An actual finish without a start: worked back from the duration.
    dates("task 1 | A | 3d | | | 100 | af=2026-11-13T17:00", &[(1, "11-11T08:00 11-13T17:00")]);
    // Finished work is never critical and holds nobody back.
    let s = S::new("task 1 | A | 3d\ntask 2 | B | 1d | 1 | | 100 | as=2026-11-09T08:00; af=2026-11-09T17:00");
    assert_eq!(s.t(1).slack, 0);
    assert!(!s.t(2).crit);
}

#[test]
fn effort_driven_changes() {
    let dur = |who: &str, a: &str| S::new(&format!("task 1 | A | 5d | | {who} | | {a}")).t(1).dur;
    assert_eq!(dur("Ana", "work=80h"), 10 * D);
    assert_eq!(dur("Ana,Bo", "work=80h"), 5 * D, "adding people shortens it");
    assert_eq!(dur("Ana,Bo[50%]", "work=60h"), 5 * D);
    assert_eq!(dur("Ana[200%]", "work=80h"), 5 * D);
    assert_eq!(dur("Ana", "work=80h; type=units"), 10 * D);
    assert_eq!(dur("Ana,Bo", ""), 5 * D, "a fixed duration doesn't move");
    assert_eq!(dur("Ana", "work=48h; ot=8h"), 5 * D, "overtime takes work out of the days");
}

/// (length, work, cost, each person's minutes on a task), which have to tell the same story.
fn effort(body: &str) -> (i64, i64, f64, Vec<i64>) {
    let p = Project::parse(&format!("start 2026-11-09\nresource Ana | rate 60\nresource Bo | rate 60\n{body}")).unwrap();
    let s = schedule(&p).unwrap();
    let t = s.tasks[0];
    let each: Vec<i64> = assignment_usage(&p, &s).unwrap()[0].iter().map(|x| x.1.iter().map(|d| d.1).sum()).collect();
    let ls = loads(&p, &s);
    assert_eq!(each.iter().sum::<i64>(), t.work, "{body}: days and total");
    assert_eq!(ls.iter().map(|l| l.work).sum::<i64>(), t.work, "{body}: people and total");
    assert!((ls.iter().map(|l| l.cost).sum::<f64>() - t.cost).abs() < 0.01, "{body}: people's cost and total");
    assert!((task_usage(&p, &s).unwrap()[0].iter().map(|d| d.1).sum::<i64>() - t.work).abs() <= 1, "{body}");
    (t.dur, t.work, t.cost, each)
}

/// A fixed duration stays, however few hours people put in; more than fit make it longer.
#[test]
fn own_hours_on_a_fixed_duration() {
    assert_eq!(effort("task 1 | A | 5d | | Ana[work=8h]"), (5 * D, D, 480.0, vec![D]));
    assert_eq!(effort("task 1 | A | 5d | | Ana[work=8h],Bo[work=16h]"), (5 * D, 3 * D, 1440.0, vec![D, 2 * D]));
    assert_eq!(effort("task 1 | A | 2d | | Ana[work=24h]"), (3 * D, 3 * D, 1440.0, vec![3 * D]));
    assert_eq!(effort("task 1 | A | 5d | | Ana[50% delay=1d work=8h]").0, 5 * D);
}

/// People's own hours are part of the task's work, and the others share the rest.
#[test]
fn own_hours_on_effort_driven_work() {
    // Everybody has their own: they add up to the task's work, whatever it said.
    assert_eq!(effort("task 1 | A | 1d | | Bo[work=6h] | | work=8h"), (360, 360, 360.0, vec![360]));
    assert_eq!(effort("task 1 | A | 1d | | Bo[50% delay=4h work=6h contour=bell] | | work=8h; type=units").0, 960);
    // Ana 8 of the 40 hours, Bo the other 32.
    assert_eq!(effort("task 1 | A | 1d | | Ana[work=8h],Bo | | work=40h"), (4 * D, 5 * D, 2400.0, vec![D, 4 * D]));
    // Ana takes longer than Bo, who doesn't go on working just because of that.
    assert_eq!(effort("task 1 | A | 1d | | Ana[work=32h],Bo | | work=40h"), (4 * D, 5 * D, 2400.0, vec![4 * D, D]));
    // Without own hours nothing changes.
    assert_eq!(effort("task 1 | A | 1d | | Ana,Bo | | work=40h"), (1200, 5 * D, 2400.0, vec![1200, 1200]));
}

#[test]
fn people_and_task_calendars_together() {
    // Ana's Thursday and Friday off.
    dates("resource Ana | week Thu-Fri off\ntask 1 | A | 4d | | Ana", &[(1, "11-09T08:00 11-16T17:00")]);
    // With a calendar on the task, both have to agree: Ana (mornings) on the early shift.
    let both = "calendar Early | week Mon-Fri 06:00-10:00\nresource Ana | week Mon-Fri 08:00-12:00\n";
    dates(&format!("{both}task 1 | A | 4h | | Ana | | cal=Early"), &[(1, "11-09T08:00 11-10T10:00")]);
    // Nothing in common: the task's calendar decides, but days off still count.
    let never = "calendar Night | week Mon-Fri 20:00-24:00\nresource Ana | week Mon-Fri 08:00-12:00 | off 2026-11-10\n";
    dates(&format!("{never}task 1 | A | 8h | | Ana | | cal=Night"), &[(1, "11-09T20:00 11-12T00:00")]);
    // A person's day off that falls on the start.
    dates("resource Ana | off 2026-11-09\ntask 1 | A | 1d | | Ana\ntask 2 | B | 1d | 1SS", &[(1, "11-10T08:00 11-10T17:00"), (2, "11-10T08:00 11-10T17:00")]);
}

#[test]
fn material_and_cost_resources() {
    let s = S::new(
        "resource Cement | type material | rate 10 | peruse 5\nresource Permit | type cost\nresource Ana | rate 20
task 1 | A | 2d | | Cement[30],Permit[$250] | | cost=100\ntask 2 | B | 2d | | Ana,Cement[1]\ntask 3 | M | 0 | | Permit[$40]",
    );
    assert_eq!((s.t(1).cost, s.t(1).work, s.t(1).dur), (100.0 + 305.0 + 250.0, 0, 2 * D));
    assert_eq!(s.t(2).cost, 320.0 + 15.0);
    assert_eq!(s.1.cost, 655.0 + 335.0 + 40.0);
    assert!(loads(&s.0, &s.1).iter().all(|l| l.name == "Ana"), "only people have a workload");
}

#[test]
fn contours_keep_the_work_and_shape_the_days() {
    for c in Contour::ALL {
        let s = S::new(&format!("task 1 | A | 10d | | Ana[100% contour={}]", c.code()));
        let l = &loads(&s.0, &s.1)[0];
        assert_eq!(l.work, 10 * D, "{}", c.code());
        assert_eq!(l.days.len(), 10);
        assert_eq!(s.at(1), "11-09T08:00 11-20T17:00");
    }
}

#[test]
fn splits() {
    let s = dates("task 1 | A | 4d | | Ana | | split=2026-11-11..2026-11-12\ntask 2 | B | 1d | 1", &[(1, "11-09T08:00 11-16T17:00"), (2, "11-17T08:00 11-17T17:00")]);
    assert_eq!(loads(&s.0, &s.1)[0].days.len(), 4, "nobody works on it while it's paused");
    // Paused from the very first day: it starts after the pause.
    dates("task 1 | A | 1d | | | | split=2026-11-09", &[(1, "11-10T08:00 11-10T17:00")]);
}

#[test]
fn milestones_on_day_boundaries() {
    // After work it stays at the end of that day, and the next task starts the next morning.
    let s = dates("task 1 | A | 2d\ntask 2 | M | 0 | 1\ntask 3 | B | 1d | 2", &[(2, "11-10T17:00 11-10T17:00"), (3, "11-11T08:00 11-11T17:00")]);
    assert_eq!((s.t(1).slack, s.t(2).slack), (0, 0));
    // A date means that day, not the midnight before it.
    dates("task 1 | M | 0 | | | | snet=2026-11-11", &[(1, "11-11T08:00 11-11T08:00")]);
    dates("task 1 | M | 0 | | | | mso=2026-11-11", &[(1, "11-11T08:00 11-11T08:00")]);
    dates("task 1 | M | 0 | | | | snet=2026-11-14", &[(1, "11-16T08:00 11-16T08:00")]);
    dates("task 1 | M | 0 | | | | fnet=2026-11-11", &[(1, "11-11T17:00 11-11T17:00")]);
    dates("task 1 | M | 0 | | | | mfo=2026-11-11", &[(1, "11-11T17:00 11-11T17:00")]);
    dates("task 1 | M | 0 | | | | mso=2026-11-11T17:00", &[(1, "11-11T17:00 11-11T17:00")]);
    let s = S::new("task 1 | A | 3d\ntask 2 | M | 0 | 1 | | | deadline=2026-11-11");
    assert!(!s.t(2).late);
    assert_eq!(s.t(2).slack, 0);
}

#[test]
fn night_shifts() {
    let night = "calendar Night | week Mon-Fri 00:00-04:00 22:00-24:00 | week Sat 00:00-04:00 | week Sun off\n";
    // Mon 22:00-24:00, Tue 00:00-04:00 and 22:00-24:00 make a day of 8 hours.
    dates(&format!("{night}task 1 | A | 1d | | | | cal=Night; snet=2026-11-09T12:00\ntask 2 | B | 1d | 1"), &[(1, "11-09T22:00 11-11T00:00"), (2, "11-11T08:00 11-11T17:00")]);
    // A day job and a night job on the same date don't collide.
    let s = S::new(&format!("{night}task 1 | Day | 2d | | Ana\ntask 2 | Night | 2h | | Ana | | cal=Night; snet=2026-11-09T12:00"));
    assert_eq!(loads(&s.0, &s.1)[0].over_days, 0);
}

#[test]
fn elapsed_work_that_ends_in_the_night_is_still_critical() {
    let s = dates("task 1 | Pour | 4d\ntask 2 | Cure | 3ed | 1\ntask 3 | Build | 1d | 2", &[(2, "11-12T17:00 11-15T17:00")]);
    assert_eq!((s.t(1).slack, s.t(2).slack), (0, 0));
    assert!(s.t(2).crit);
}

#[test]
fn free_slack() {
    let s = S::new("task 1 | A | 1d\ntask 2 | B | 3d\ntask 3 | C | 1d | 1,2\ntask 4 | D | 8d");
    assert_eq!((s.t(1).free_slack, s.t(1).slack), (2 * D, 6 * D));
    assert_eq!((s.t(2).free_slack, s.t(2).slack), (0, 4 * D));
    assert_eq!(s.t(3).free_slack, 4 * D, "nothing follows: until the end of the project");
    // What follows the summary follows the task that ends it.
    let s = S::new("task 1 | P |\n  task 2 | A | 1d\n  task 3 | B | 3d\ntask 4 | X | 1d | 1\ntask 5 | L | 10d");
    assert_eq!((s.t(2).free_slack, s.t(3).free_slack), (2 * D, 0));
}

#[test]
fn inactive_work_affects_nobody() {
    // Inside an inactive summary; a summary with nothing active; an inactive successor in a hurry.
    dates("task 1 | P | | | | | inactive\n  task 2 | A | 5d\ntask 3 | B | 1d | 2", &[(3, "11-09T08:00 11-09T17:00")]);
    dates("task 1 | P |\n  task 2 | A | 5d | | | | inactive\ntask 3 | B | 1d | 1", &[(3, "11-09T08:00 11-09T17:00")]);
    let s = S::new("task 1 | A | 2d\ntask 2 | B | 2d | 1 | | | inactive; deadline=2026-11-09\ntask 3 | C | 4d");
    assert_eq!((s.t(1).slack, s.t(1).free_slack), (2 * D, 2 * D));
}

#[test]
fn empty_and_all_inactive_projects() {
    let s = S::new("");
    assert_eq!((s.1.finish, s.1.cost), (s.1.start, 0.0));
    let s = S::new("task 1 | A | 5d | | | | inactive");
    assert_eq!(s.1.finish, s.1.start);
    assert!(s.1.critical.is_empty());
}

#[test]
fn indexed_calendars_match_walking() {
    let p = Project::parse(
        "start 2026-11-09\nweek Mon-Thu 08:00-12:00 13:00-17:00\nweek Fri 00:00-03:00 22:00-24:00\nholiday every 12-25 X\nholiday 2026-11-20..2026-11-29 Y\nworkday 2026-12-05 09:00-13:00 Z",
    )
    .unwrap();
    let slow = p.calendar().unwrap();
    let fast = Cal::new(slow.clone(), p.start - 40, 400);
    for k in 0..20_000u64 {
        let t = (p.start - 60) * DAY + (mix(1, k) % (450 * DAY as u64)) as i64;
        let t = if k % 3 == 0 { t / 60 * 60 } else { t };
        let m = (mix(2, k) % 60_000) as i64 * if k % 5 == 0 { 60 } else { 1 } % 60_000;
        assert_eq!(fast.next_work(t), slow.next_work(t), "next_work {}", fmt_datetime(t));
        assert_eq!(fast.prev_work(t), slow.prev_work(t), "prev_work {}", fmt_datetime(t));
        assert_eq!(fast.add(t, m), slow.add(t, m), "{} + {m}", fmt_datetime(t));
        assert_eq!(fast.sub(t, m), slow.sub(t, m), "{} - {m}", fmt_datetime(t));
        let u = t + (m - 30_000);
        assert_eq!(fast.work_between(t, u), slow.work_between(t, u));
    }
}

// ---------- leveling ----------

/// A repeatable plan of `n` tasks: chains with cross links, `people` to share them.
pub(crate) fn plan(n: usize, people: usize, seed: u64, extra: impl Fn(usize) -> String) -> Project {
    let mut t = String::from("project Big\nstart 2026-11-09\nholiday every 12-25 Christmas\n");
    for i in 1..=n {
        let r = |k: u64| mix(seed, i as u64 * 16 + k);
        let mut deps = vec![];
        if i > 1 && r(0) % 10 < 7 {
            deps.push(format!("{}", i - 1 - (r(1) as usize % (i - 1).min(12))));
        }
        if i > 20 && r(2) % 10 < 3 {
            let d = format!("{}", i - 13 - (r(3) as usize % 7));
            if !deps.contains(&d) {
                deps.push(d);
            }
        }
        let units = [100, 100, 50][r(4) as usize % 3];
        t.push_str(&format!("task {i} | Task {i} | {}d | {} | P{}[{units}%] | 0 | {}\n", 1 + r(5) % 8, deps.join(","), r(6) as usize % people, extra(i)));
    }
    Project::parse(&t).unwrap()
}

fn crowded(p: &Project) -> usize {
    loads(p, &schedule(p).unwrap()).iter().map(|l| l.over_days).sum()
}

/// What settling clashes one by one (the only method there used to be) would do.
fn one_by_one(p: &Project) -> i64 {
    let mut pr = Prep::new(p).unwrap();
    let people = Booked::people(&pr);
    let f0 = pr.passes().finish;
    level_steps(&mut pr, &people, f0, usize::MAX).unwrap();
    pr.passes().finish
}

#[test]
fn leveling_is_never_worse_than_settling_clashes_one_by_one() {
    let mut gained = 0;
    for seed in 0..12 {
        let mut p = plan(40 + seed as usize * 5, 4 + seed as usize % 4, seed, |_| String::new());
        let old = one_by_one(&p);
        assert!(crowded(&p) > 0);
        let a = level(&mut p).unwrap();
        assert_eq!(crowded(&p), 0, "seed {seed}");
        let f = schedule(&p).unwrap().finish;
        assert!(f <= old, "seed {seed}: {} after {}", fmt_datetime(f), fmt_datetime(old));
        gained += (f < old) as usize;
        assert_eq!(level(&mut p).unwrap(), a, "the same plan gives the same answer");
    }
    assert!(gained >= 6, "better in only {gained} of 12");
}

#[test]
fn leveling_respects_priorities() {
    for seed in 0..8 {
        let mut p = plan(60, 4, 100 + seed, |i| if i % 9 == 0 { "priority=900".into() } else { String::new() });
        // Only tasks that wait for nothing: any delay they have comes from leveling alone.
        for t in p.tasks.iter_mut().filter(|t| t.priority == 900) {
            t.deps.clear();
        }
        let before = schedule(&p).unwrap();
        level(&mut p).unwrap();
        assert_eq!(crowded(&p), 0);
        let after = schedule(&p).unwrap();
        for (i, t) in p.tasks.iter().enumerate().filter(|(_, t)| t.priority == 900) {
            // Whoever holds the person just before it starts is as important as it is.
            if after.tasks[i].es > before.tasks[i].es {
                let blockers: Vec<u32> = p.tasks.iter().enumerate().filter(|(k, o)| *k != i && o.who[0].name == t.who[0].name && after.tasks[*k].es < after.tasks[i].es && after.tasks[*k].ef > before.tasks[i].es).map(|(_, o)| o.priority).collect();
                assert!(blockers.contains(&900), "seed {seed}: task {} waits only for less important work", t.id);
            }
        }
    }
}

#[test]
fn leveling_within_slack_never_moves_the_finish() {
    for seed in 0..8 {
        let mut p = plan(80, 6, 200 + seed, |_| String::new());
        p.leveling.slack_only = true;
        let (f0, c0) = (schedule(&p).unwrap().finish, crowded(&p));
        level(&mut p).unwrap();
        let s = schedule(&p).unwrap();
        assert_eq!(s.finish, f0);
        assert!(s.tasks.iter().all(|t| t.slack >= 0));
        assert!(crowded(&p) < c0);
    }
}

#[test]
fn leveling_with_pauses_and_orders() {
    for (split, order) in [(true, LevelOrder::Standard), (false, LevelOrder::Id), (false, LevelOrder::Priority), (true, LevelOrder::Id)] {
        let mut p = plan(50, 5, 7, |_| String::new());
        p.leveling = LevelOpts { slack_only: false, split, order };
        let a = level(&mut p).unwrap();
        assert_eq!(crowded(&p), 0, "{split} {order:?}");
        assert_eq!(level(&mut p).unwrap(), a);
    }
}

#[test]
fn leveling_large_plans() {
    let _turn = crate::clock::one_at_a_time();
    let mut p = plan(2000, 40, 3, |_| String::new());
    let t = crate::clock::now_us();
    level(&mut p).unwrap();
    let secs = (crate::clock::now_us() - t) as f64 / 1e6;
    assert_eq!(crowded(&p), 0);
    assert!(secs < 20.0, "{secs} s");
    println!("2,000 tasks leveled in {secs:.2} s");
}

#[test]
fn schedules_ten_thousand_tasks() {
    let _turn = crate::clock::one_at_a_time();
    let p = plan(10_000, 100, 5, |_| String::new());
    let t = crate::clock::now_us();
    let s = schedule(&p).unwrap();
    let secs = (crate::clock::now_us() - t) as f64 / 1e6;
    println!("10,000 tasks scheduled in {secs:.3} s");
    assert!(s.finish > s.start && secs < 3.0, "{secs} s");
}

// ---------- slack, against brute force ----------

/// A small plan with a bit of everything that moves dates.
fn small_plan(seed: u64) -> String {
    let mut k = 0;
    let mut n = |m: u64| {
        k += 1;
        mix(seed, k) % m
    };
    let date = |d: u64| fmt_date(parse_date("2026-11-09").unwrap() + d as i64);
    let mut s = String::from("start 2026-11-09\nholiday 2026-11-18\ncalendar Night | week Mon-Fri 20:00-24:00 | week Sat,Sun off\ncalendar Late | week Mon-Sat 10:00-16:00 | week Sun off\nresource Cy | week Mon-Wed 08:00-17:00 | week Thu-Sun off\n");
    if n(2) == 0 {
        s += &format!("status {}\n", date(1 + n(12)));
    }
    let mut level = 0;
    for i in 1..=(4 + n(6)) {
        level = n(3).min(level + 1);
        let mut links = vec![];
        for j in 1..i {
            if n(3) == 0 {
                let lag = ["", "", "", "+1d", "+3h", "-4h", "-1d", "+50%", "+1ed", "-10eh"][n(10) as usize];
                links.push(format!("{j}{}{lag}", ["FS", "FS", "FS", "SS", "FF", "SF"][n(6) as usize]));
            }
        }
        let dur = ["0", "1d", "2d", "3d", "5h", "1d", "4d", "2ed", "30eh"][n(9) as usize];
        let pct = [0, 0, 0, 0, 30, 60, 90, 100][n(8) as usize];
        let mut more = vec![];
        if pct > 0 && n(2) == 0 {
            more.push(format!("as={}T{:02}:00", date(n(8)), 8 + n(4)));
        }
        match n(16) {
            0 => more.push(format!("deadline={}", date(2 + n(14)))),
            1 => more.push(format!("deadline={}", date(2 + n(14)))),
            2 => more.push(format!("{}={}", ["snlt", "fnlt", "mso", "mfo"][n(4) as usize], date(1 + n(14)))),
            3 => more.push(format!("{}={}", ["snet", "fnet"][n(2) as usize], date(1 + n(14)))),
            4 => more.push("alap".into()),
            5 => more.push(format!("manual={}T09:00", date(n(10)))),
            6 => more.push("cal=Night".into()),
            7 => more.push("cal=Late".into()),
            8 => more.push(format!("delay={}h", 1 + n(12))),
            9 => more.push("inactive".into()),
            _ => {}
        }
        s += &format!("{}task {i} | T{i} | {dur} | {} | {} | {pct} | {}\n", "  ".repeat(level as usize), links.join(","), if n(6) == 0 { "Cy" } else { "" }, more.join("; "));
    }
    s
}

/// The forward pass with leaf `i` finishing `x` of its own minutes later than it did.
fn pushed(pr: &Prep, r: &Run, i: usize, x: i64) -> Vec<Sched> {
    let mut s = vec![Sched::default(); r.s.len()];
    for &k in &pr.g.order {
        s[k] = if pr.g.summary[k] { pr.wrap(k, &s) } else { pr.place(k, &s, pr.delay[k], r.pins.get(&k).copied()) };
        if k == i && x > 0 {
            // A start that happened stays; everything else moves as a whole.
            if pr.p.tasks[k].actual_start.is_none() {
                s[k].es = pr.snap(k, pr.adv(k, s[k].es, x));
            }
            s[k].ef = if s[k].started { pr.adv(k, s[k].ef, x) } else { pr.adv(k, s[k].es, pr.eff[k]) };
        }
    }
    s
}

/// Does `b` finish later than `a`, or break a limit by more? With `strict`, only if there's
/// working time in between: slack is working time, so a night or a weekend isn't harm.
fn harm(pr: &Prep, a: &[Sched], b: &[Sched], strict: bool) -> bool {
    let (p, g) = (pr.p, &pr.g);
    let base = &pr.cals.base;
    let finish = pr.finish(a);
    (0..a.len()).filter(|&i| !g.inactive[i]).any(|i| {
        let (t, x, y) = (&p.tasks[i], &a[i], &b[i]);
        let later = |from: i64, to: i64| to > from && (!strict || base.work_between(from, to) > 0 || (!g.summary[i] && !t.elapsed && pr.cals.task[i].work_between(from, to) > 0));
        let wanted = |s: &[Sched]| {
            let mut at = i64::MIN;
            pr.bounds(i, s, |_, fin, m| at = at.max(if fin { pr.start_for(i, m) } else { m }));
            pr.snap(i, at)
        };
        (!g.summary[i] && later(finish, y.ef))
            || t.deadline.is_some_and(|d| later(x.ef.max((d + 1) * DAY), y.ef))
            || match t.constraint {
                Constraint::Snlt(m) => later(x.es.max(if g.summary[i] { base.next_work(m) } else { pr.date_start(i, m) }), y.es),
                Constraint::Mso(m) if g.summary[i] => later(x.es.max(base.next_work(m)), y.es),
                Constraint::Fnlt(m) => later(x.ef.max(end_of_day(m)), y.ef),
                Constraint::Mfo(m) if g.summary[i] => later(x.ef.max(end_of_day(m)), y.ef),
                // It stays on its date, so harm is what comes before it asking for a later one.
                Constraint::Mso(_) | Constraint::Mfo(_) if !dated(t) => later(x.es, y.es) || later(pr.undelayed(i, x.started, x.es).max(wanted(a)), wanted(b)),
                _ => false,
            }
    })
}

/// Where slack is on purpose less than what a delay of this one task would allow:
/// - `broken`: it leads to a limit that is already broken for another reason. Slack then says
///   when the task has to be done for the limit to be kept, not that it's all the same now.
/// - `summary`: it leads out of a summary by its start or by a share of its length. The start
///   moves only if all the first tasks do, but each of them carries the limit (or none of them
///   would be critical); and a task that starts and ends it moves both.
fn definition(pr: &Prep, s: &[Sched], i: usize) -> Option<&'static str> {
    let (p, g) = (pr.p, &pr.g);
    let (mut todo, mut seen, mut found) = (vec![i], HashSet::new(), None);
    while let Some(k) = todo.pop().filter(|_| found != Some("broken")) {
        if !seen.insert(k) || g.inactive[k] {
            continue;
        }
        let t = &p.tasks[k];
        if s[k].conflict || t.deadline.is_some_and(|d| s[k].ef > (d + 1) * DAY) {
            found = Some("broken");
        }
        if g.summary[k] && matches!(t.constraint, Constraint::Snlt(_) | Constraint::Mso(_)) {
            found = found.or(Some("summary"));
        }
        for l in g.outgoing[k].iter().map(|&l| &g.links[l]).filter(|l| !pr.released(l)) {
            if g.summary[k] && (l.pct.is_some() || matches!(l.kind, Link::SS | Link::SF)) {
                found = found.or(Some("summary"));
            }
            todo.push(l.to);
        }
        todo.extend(g.parents[k]);
    }
    found
}

fn dump(p: &Project, s: &[Sched]) -> String {
    p.tasks.iter().zip(s).map(|(t, x)| format!("  #{} {} {}  late {} {}  slack {}\n", t.id, fmt_datetime(x.es), fmt_datetime(x.ef), fmt_datetime(x.ls), fmt_datetime(x.lf), x.slack)).collect()
}

/// Slack is what a brute force finds: a task can be that late without harm, and no later. It is
/// critical exactly when the smallest delay does harm.
#[test]
fn slack_is_what_delaying_really_allows() {
    let (mut plans, mut leaves, mut wrong) = (0, 0, vec![]);
    let mut on_purpose: HashMap<&str, usize> = HashMap::new();
    for seed in 0..3000 {
        let text = small_plan(seed);
        let p = Project::parse(&text).unwrap_or_else(|e| panic!("{e}\n{text}"));
        let Ok(pr) = Prep::new(&p) else { continue };
        plans += 1;
        let r = pr.passes();
        let done = schedule(&p).unwrap();
        for i in (0..p.tasks.len()).filter(|&i| !pr.g.summary[i] && !pr.g.inactive[i] && !r.s[i].done) {
            leaves += 1;
            let sc = r.s[i];
            assert_eq!(sc.crit, sc.slack <= 0);
            if sc.slack > 0 && harm(&pr, &r.s, &pushed(&pr, &r, i, sc.slack), true) {
                wrong.push(format!("task {} has less than {} min\n{text}{}", p.tasks[i].id, sc.slack, dump(&p, &r.s)));
            }
            // One minute more, in the time its slack is counted in.
            let mut x = sc.slack.max(0) + 1;
            while p.tasks[i].elapsed && pr.cals.base.work_between(sc.ef, sc.ef + x).min(if p.tasks[i].actual_start.is_some() { i64::MAX } else { pr.cals.base.work_between(sc.es, sc.es + x) }) <= sc.slack.max(0) {
                x += 1;
            }
            if !harm(&pr, &r.s, &pushed(&pr, &r, i, x), false) {
                match definition(&pr, &r.s, i) {
                    Some(why) => *on_purpose.entry(why).or_default() += 1,
                    None => wrong.push(format!("task {} has more than {} min\n{text}{}", p.tasks[i].id, sc.slack, dump(&p, &r.s))),
                }
            }
            let free = done.tasks[i].free_slack;
            let after = pushed(&pr, &r, i, free);
            if let Some(k) = (0..p.tasks.len()).find(|&k| k != i && !pr.g.summary[k] && !pr.g.inactive[k] && after[k].es != r.s[k].es) {
                wrong.push(format!("task {} moves task {} within its free slack of {free}\n{text}{}", p.tasks[i].id, p.tasks[k].id, dump(&p, &r.s)));
            }
        }
    }
    println!("{plans} plans, {leaves} tasks, less on purpose: {on_purpose:?}, {} wrong", wrong.len());
    wrong.sort_by_key(|w| w.len());
    assert!(wrong.is_empty(), "{}", wrong.iter().take(12).cloned().collect::<Vec<_>>().join("\n"));
}

/// Progress without a recorded start: the task still moves with what comes before it, so that
/// is critical too.
#[test]
fn progress_without_dates_keeps_its_links() {
    let mut p = Project::parse(crate::DEMO).unwrap();
    p.status = Some(parse_date("2026-11-17").unwrap());
    let at = |p: &Project, id: u32| p.tasks.iter().position(|t| t.id == id).unwrap();
    let (req, ux) = (at(&p, 2), at(&p, 3));
    (p.tasks[req].pct, p.tasks[ux].pct) = (40, 60);
    let s = schedule(&p).unwrap();
    assert_eq!(s.tasks[ux].es, s.tasks[req].ef, "it starts when the other ends");
    // The deadline of QA is missed, and that reaches all the way back here.
    let qa = s.tasks[at(&p, 8)].slack;
    assert!(qa < 0 && s.tasks[req].slack == qa && s.tasks[ux].slack == qa && s.critical.contains(&2));
    let parent = p.parents()[req].unwrap();
    assert!(s.tasks[parent].crit, "and so does its summary show");
    for t in &mut p.tasks {
        t.deadline = None;
    }
    let s = schedule(&p).unwrap();
    assert!(s.tasks[req].crit && s.tasks[req].slack == 0, "it drives the finish");
    // With recorded starts, the two that waited for it go on by themselves.
    let api = at(&p, 4);
    for i in [ux, api] {
        p.tasks[i].actual_start = Some(parse_date("2026-11-12").unwrap() * DAY + 480);
    }
    let s = schedule(&p).unwrap();
    assert!(s.tasks[req].slack > 0 && !s.tasks[req].crit);
}

#[test]
fn limits_go_back_through_work_under_way() {
    // One day short, all the way back.
    let s = S::new("task 1 | A | 2d\ntask 2 | B | 2d | 1 | | 50\ntask 3 | C | 2d | 2 | | | deadline=2026-11-13");
    assert_eq!([1, 2, 3].map(|i| s.t(i).slack), [-D; 3]);
    let s = S::new("task 1 | A | 2d\ntask 2 | B | 2d | 1 | | 50 | as=2026-11-11T08:00\ntask 3 | C | 2d | 2 | | | deadline=2026-11-13");
    assert_eq!((s.t(2).slack, s.t(3).slack), (-D, -D));
    assert!(s.t(1).slack > 0, "a start that happened asks for nothing");
    // What's left of B waits for the status date: A can be late until that matters.
    let s = S::new("status 2026-11-13\ntask 1 | A | 1d | | | 50\ntask 2 | B | 4d | 1 | | 25\ntask 3 | C | 1d | 2");
    assert_eq!(s.at(2), "11-16T13:00 11-20T12:00", "A resumes after the status date too");
    assert_eq!((s.t(1).slack, s.t(2).slack), (0, 0));
    // Finished without dates still sits after its predecessor; with dates it doesn't.
    let s = S::new("task 1 | A | 3d\ntask 2 | B | 1d | 1 | | 100\ntask 3 | C | 1d | 2");
    assert!(s.t(1).crit && s.t(3).crit && !s.t(2).crit);
    // A summary with one task under way (dated) and one that still waits.
    let s = S::new("task 1 | A | 2d\ntask 2 | P | | 1\n  task 3 | B | 1d | | | 50 | as=2026-11-09T08:00\n  task 4 | C | 1d\ntask 5 | D | 5d");
    assert_eq!((s.t(1).slack, s.t(4).slack), (2 * D, 2 * D));
    // Finish links stop holding a task that really started.
    let s = S::new("task 1 | A | 3d\ntask 2 | B | 2d | 1FF | | 50 | as=2026-11-09T08:00\ntask 3 | C | 4d");
    assert_eq!((s.t(1).slack, s.t(2).slack), (D, 2 * D));
    // A leveling delay isn't room for what comes before it, nor does a manual date hold it.
    let s = S::new("task 1 | A | 1d\ntask 2 | B | 1d | 1 | | | delay=2d");
    assert_eq!((s.t(1).slack, s.t(1).free_slack), (0, 0));
    let s = S::new("task 1 | A | 1d\ntask 2 | B | 1d | 1 | | | manual=2026-11-13T08:00");
    assert_eq!(s.t(1).slack, 4 * D);
}
