//! What an import or export has to say. Each remark is a code with its details, so the interface
//! can say it in the person's language (`src/ui/notes.js`); here is the English of the command line.

/// Code, text, and the text for more than one when the first detail is a count.
type Entry = (&'static str, &'static str, &'static str);

#[rustfmt::skip]
const CATALOG: &[Entry] = &[
    // ---------- any file ----------
    ("encoding", "The file isn't UTF-8, so it was read as {0}. Check names with accents.", ""),
    ("ids-repeated", "{0} task had an id that was already used and got a new one.", "{0} tasks had an id that was already used and got a new one."),
    ("links-invalid", "{0} link was left out because a task can't wait for itself, for its own phase or for something that isn't there: {1}.", "{0} links were left out because a task can't wait for itself, for its own phase or for something that isn't there: {1}."),
    ("links-loop", "{0} link was left out because the tasks waited for each other in a loop: {1}.", "{0} links were left out because the tasks waited for each other in a loop: {1}."),
    ("dates-later", "{0} task starts later than the links ask for. That date was kept as “start no earlier than”.", "{0} tasks start later than the links ask for. That date was kept as “start no earlier than”."),
    ("no-place", "Not in this file, because the format has no place for them: {0}.", ""),
    // ---------- tables ----------
    ("table-headless", "No header row was recognised, so only the task names were read. Add a first row with names like Task, Start, Finish, Duration, or choose the columns yourself.", ""),
    ("table-dates-dmy", "Dates were read as day/month, so {0} is {1}. Nothing in the file says which way round they are: choose the other order if this is wrong.", ""),
    ("table-dates-mdy", "Dates were read as month/day, so {0} is {1}. Nothing in the file says which way round they are: choose the other order if this is wrong.", ""),
    ("table-no-parent", "{0} task names a parent that isn't in the file, so it was put at the top level.", "{0} tasks name a parent that isn't in the file, so they were put at the top level."),
    ("table-rows-phases", "{0} row has only a name and became the phase for the tasks below.", "{0} rows have only a name and became the phases for the tasks below."),
    ("table-grouped", "Tasks were grouped under {0} phase from the column “{1}”.", "Tasks were grouped under {0} phases from the column “{1}”."),
    ("table-links-missing", "{0} link points to tasks that aren't in the file and was left out: {1}.", "{0} links point to tasks that aren't in the file and were left out: {1}."),
    ("table-backwards", "{0} task finishes before it starts: only the start was used.", "{0} tasks finish before they start: only the start was used."),
    ("table-days-off", "{0} task falls entirely on days off, so it was fixed to those dates (manually scheduled).", "{0} tasks fall entirely on days off, so they were fixed to those dates (manually scheduled)."),
    ("table-only-due", "{0} task has only a due date: it is one day long, finishing that day, with the date as deadline.", "{0} tasks have only a due date: they are one day long, finishing that day, with the date as deadline."),
    ("table-no-dates", "There are no dates in the file, so the plan starts on {0}.", ""),
    ("table-dates-kept", "The file has dates but no links between tasks, so the dates were kept: {0} task has “start no earlier than” its date. Link the tasks and remove those dates to let rplan move the plan for you.", "The file has dates but no links between tasks, so the dates were kept: {0} tasks have “start no earlier than” their date. Link the tasks and remove those dates to let rplan move the plan for you."),
    ("table-unread-dates", "{0} cell couldn't be understood as a date and was left out.", "{0} cells couldn't be understood as a date and were left out."),
    ("table-unread-durations", "{0} cell couldn't be understood as a duration.", "{0} cells couldn't be understood as a duration."),
    ("table-nameless", "{0} row without a task name was skipped.", "{0} rows without a task name were skipped."),
    ("table-shares", "On {0} task the hours didn't fill the dates, so people were set to the share of their time that matches.", "On {0} tasks the hours didn't fill the dates, so people were set to the share of their time that matches."),
    ("table-fields", "Kept as custom field: {1}.", "Kept as custom fields: {1}."),
    ("table-too-wide", "Too many columns to keep; left out: {0}.", ""),
    ("table-sheets", "Tasks were read from the sheet “{0}”. Not read: {1}.", ""),
    ("table-moved", "{0} task starts on a different day than in the file, because of links, days off or progress: {1}.", "{0} tasks start on a different day than in the file, because of links, days off or progress: {1}."),
    ("table-week-7", "The dates in the file only fit if people work every day of the week, so the working week was set that way.", ""),
    ("table-week-6", "The dates in the file only fit if people work Monday to Saturday, so the working week was set that way.", ""),
    ("table-hours", "Working hours were set to {0}, as in the file.", ""),
    // ---------- Primavera ----------
    ("xer-largest", "The file has {0} projects. “{1}” was imported, the largest one. Not imported: {2}.", ""),
    ("xer-picked", "The file has {0} projects. “{1}” was imported. Not imported: {2}.", ""),
    ("xer-holidays", "Holidays come from the calendar “{0}”, used by most activities. These calendars have other holidays, which weren't kept: {1}.", ""),
    ("xer-empty-wbs", "{0} WBS element was without activities and left out.", "{0} WBS elements were without activities and left out."),
    ("xer-no-activities", "The project has no activities.", ""),
    ("xer-loe", "{0} level-of-effort or WBS summary activity was kept with the duration in the file; P6 stretches it with the work around it.", "{0} level-of-effort or WBS summary activities were kept with the duration in the file; P6 stretches them with the work around them."),
    ("xer-two-links", "“{0}” had two links from “{1}”; the {2} one was left out.", ""),
    ("xer-outside", "{0} relationship was to activities of other projects and left out.", "{0} relationships were to activities of other projects and left out."),
    ("xer-resource-calendars", "Some activities follow their resources' calendars in P6. Here they follow the activity's calendar: set each person's days off in People if they matter.", ""),
    ("xer-other-finish", "P6 had the project finishing on {0}; rplan calculates {1}. Calendars, leveling and progress rules aren't exactly the same in both.", ""),
    ("xer-phase-links", "P6 can't link phases (WBS elements), so those links were written between their activities.", ""),
    ("xer-phase-links-last", "P6 can't link phases (WBS elements), so those links were written between their activities; for the largest phases, only from the activity that finishes last.", ""),
    ("xer-utf8", "Some names have letters outside the Western European set, so the file was written in UTF-8. If P6 shows them wrong, set its character set to UTF-8.", ""),
    // ---------- GanttProject and calendars ----------
    ("gan-costs", "Costs typed by hand became fixed costs; rplan adds people's rates on top of them.", ""),
    ("gan-whole-days", "GanttProject plans in whole days: shorter durations and lags were rounded.", ""),
    ("ics-events", "{0} event is in the calendar file.", "{0} events are in the calendar file."),
    // ---------- Microsoft Project ----------
    ("ms-edited", "This plan was changed in another program after rplan exported it. What was changed there comes from that program; everything else is as rplan saved it.", ""),
    ("ms-edited-lost", "This plan was changed in another program after rplan exported it, so details only rplan has couldn't be put back.", ""),
    ("ms-hours-joined", "Some working hours overlapped each other; they were joined.", ""),
    ("ms-weeks", "Weeks with other working hours were kept as dated days: {0}.", ""),
    ("ms-midnight", "Special working days that run past midnight stop at midnight: {0}.", ""),
    ("ms-exceptions", "These calendar exceptions repeat in a way that can't be kept; all their days count: {0}.", ""),
    ("ms-repeating", "Repeating calendar exceptions were kept as dated days, for the project's years only: {0}.", ""),
    ("ms-week-length", "A week of duration means 5 days here and a month means 20; the file had other lengths. Durations are the same, only written differently.", ""),
    ("ms-backwards", "The file was scheduled backwards from its finish date; rplan schedules from the start date.", ""),
    ("ms-document", "Details about the document aren't kept: {0}.", ""),
    ("ms-no-hours", "The project calendar had no working hours; the usual Monday to Friday week is used.", ""),
    ("ms-calendar-empty", "Calendars without any weekly working hours were left out: {0}.", ""),
    ("ms-calendar-holidays", "Calendars share the project's holidays here, so their own days off were left out: {0}.", ""),
    ("ms-calendar-shared", "These calendars have the project's holidays too, which they didn't in the file: {0}.", ""),
    ("ms-people-fields", "Custom fields of people and assignments aren't kept, only those of tasks: {0}.", ""),
    ("ms-formulas", "Formulas in custom fields aren't kept, only the values they gave: {0}.", ""),
    ("ms-outline-codes", "Outline codes are written with dots between their levels: {0}.", ""),
    ("ms-characters", "These names had characters a .plan file can't hold (such as commas or brackets): {0}.", ""),
    ("ms-same-name", "Two people had the same name, so one was renamed: {0}.", ""),
    ("ms-note-lines", "Notes with several lines were joined into one line.", ""),
    ("ms-people-details", "Codes and links of people aren't kept: {0}.", ""),
    ("ms-not-available", "Times when a person isn't available at all became days off: {0}.", ""),
    ("ms-rate-table", "Only the first rate table (A) of each person is kept: {0}.", ""),
    ("ms-rate-one", "Overtime rates and costs per use have one value here; the first one was kept: {0}.", ""),
    ("ms-extra-days", "Extra working days of one person aren't kept, only their days off: {0}.", ""),
    ("ms-person-no-hours", "These people had no working hours at all; they have the project's: {0}.", ""),
    ("ms-twice", "Somebody was on the same task twice; it was added up: {0}.", ""),
    ("ms-same-number", "Two tasks had the same number, so one got a new one: {0}.", ""),
    ("ms-estimated", "Estimated durations (“3 days?”) are kept as plain durations: {0}.", ""),
    ("ms-long-milestone", "Marked as milestones but with a duration, which was kept: {0}.", ""),
    ("ms-task-calendar", "These tasks use a calendar that couldn't be kept; they follow the project's: {0}.", ""),
    ("ms-sub", "Sub-projects are read from .plan files next to this one: import each of them too: {0}.", ""),
    ("ms-manual-undated", "Manually scheduled without a date, so they follow their links: {0}.", ""),
    ("ms-manual-summary", "Manually scheduled summary tasks follow their subtasks here: {0}.", ""),
    ("ms-ignored-calendars", "People keep their own hours on every task, also on these that ignored them: {0}.", ""),
    ("ms-lag-elapsed", "Lags as a percent of calendar time count working time here: {0}.", ""),
    ("ms-cross", "Links to other projects point to .plan files next to this one: import each of them too: {0}.", ""),
    ("ms-cross-lag", "Lags of links to other projects count working time here: {0}.", ""),
    ("ms-links-missing", "Links to tasks that aren't in the file were left out: {0}.", ""),
    ("ms-unknown-fields", "Values of unknown custom fields were left out: {0}.", ""),
    ("ms-columns", "These columns became custom fields: {0}.", ""),
    ("ms-status-date", "The status date ({0}) was left out: with it, rplan would move the unfinished work after that day, away from the dates in the file.", ""),
    ("ms-other-dates", "These tasks get other dates here than in the file (the file's are in brackets): {0}.", ""),
    ("ms-double-peak", "Double-peak work is spread evenly here: {0}.", ""),
    ("ms-by-day", "Hours typed in day by day are spread evenly here: {0}.", ""),
    ("ms-percent", "Nobody can be on a task for more than 1000 %: {0}.", ""),
    ("ms-materials", "Materials used up over time are kept as their total amount: {0}.", ""),
    ("ms-summary-people", "People on summary tasks don't count in rplan: put them on the subtasks: {0}.", ""),
    ("ms-overtime", "Overtime is the same for everybody on a task here, so it was shared out: {0}.", ""),
    ("ms-fixed-duration", "Their length didn't match their work and people, so they have a fixed duration now: {0}.", ""),
    ("ms-adapted", "Some people's percent on the task was adapted to keep its hours and its length: {0}.", ""),
    ("ms-own-summary", "Links between a task and its own summary were left out: {0}.", ""),
    ("ms-loop", "Tasks waited on each other in a loop, so some links were left out: {0}.", ""),
    // ---------- things a note can list ----------
    ("task-calendars", "calendars for single tasks", ""),
    ("pauses", "pauses", ""),
    ("assignment-details", "each person's own start, hours or contour on a task", ""),
    ("fixed-work", "fixed-work tasks (their duration is written instead)", ""),
    ("dated-rates", "rates and capacities that change by date", ""),
    ("extra-baselines", "extra baselines", ""),
    ("project-links", "links to other projects", ""),
    ("overtime", "overtime", ""),
    ("leveling", "resource leveling delays (the dates include them)", ""),
    ("people-calendars", "people's own calendars", ""),
    ("phase-details", "notes, dates, costs and fields of phases", ""),
    ("inactive", "that a task is inactive (it's written as a normal one)", ""),
    ("deadlines", "deadlines", ""),
    ("constraints", "constraints other than “start no earlier than”", ""),
    ("materials", "materials and one-off costs as such (they became people)", ""),
    ("subject", "subject", ""),
    ("category", "category", ""),
    ("company", "company", ""),
    ("manager", "manager", ""),
    ("author", "author", ""),
];

fn entry(code: &str) -> &'static Entry {
    let e = CATALOG.iter().find(|e| e.0 == code);
    debug_assert!(e.is_some(), "no text for the note “{code}”");
    e.unwrap_or(&("", "", ""))
}

#[derive(Debug, Clone, PartialEq)]
pub enum Arg {
    Count(usize),
    Text(String),
    /// Some names, and how many more there are.
    Names(Vec<String>, usize),
    /// Codes of things in the catalog.
    Things(Vec<&'static str>),
}

impl From<usize> for Arg {
    fn from(n: usize) -> Arg {
        Arg::Count(n)
    }
}
impl From<&str> for Arg {
    fn from(s: &str) -> Arg {
        Arg::Text(s.into())
    }
}
impl From<String> for Arg {
    fn from(s: String) -> Arg {
        Arg::Text(s)
    }
}

/// The first names of a list, each cut to a sensible length.
pub fn sample(v: &[String]) -> Arg {
    names(v, 5)
}

pub fn names(v: &[String], most: usize) -> Arg {
    Arg::Names(v.iter().take(most).map(|x| x.chars().take(90).collect()).collect(), v.len().saturating_sub(most))
}

impl Arg {
    fn english(&self) -> String {
        match self {
            Arg::Count(n) => n.to_string(),
            Arg::Text(s) => s.clone(),
            Arg::Names(v, 0) => v.join(", "),
            Arg::Names(v, more) => format!("{} and {more} more", v.join(", ")),
            Arg::Things(v) => v.iter().map(|c| entry(c).1).collect::<Vec<_>>().join("; "),
        }
    }
    fn json(&self) -> String {
        let js = crate::server::js;
        let list = |v: Vec<String>| v.join(",");
        match self {
            Arg::Count(n) => n.to_string(),
            Arg::Text(s) => js(s),
            Arg::Names(v, more) => format!(r#"{{"names":[{}],"more":{more}}}"#, list(v.iter().map(|x| js(x)).collect())),
            Arg::Things(v) => format!(r#"{{"things":[{}]}}"#, list(v.iter().map(|x| js(x)).collect())),
        }
    }
}

/// Reads like its English text: `note.contains("loop")`.
#[derive(Debug, Clone, PartialEq)]
pub struct Note {
    pub code: &'static str,
    pub args: Vec<Arg>,
    text: String,
}

impl Note {
    pub fn new(code: &'static str, args: Vec<Arg>) -> Note {
        let e = entry(code);
        let form = if !e.2.is_empty() && args.first() != Some(&Arg::Count(1)) { e.2 } else { e.1 };
        // Piece by piece: what a person typed may have braces too.
        let mut text = String::new();
        let mut rest = form;
        while let Some(i) = rest.find('{') {
            text.push_str(&rest[..i]);
            let k = rest.as_bytes()[i + 1] - b'0';
            text.push_str(&args.get(k as usize).map(Arg::english).unwrap_or_default());
            rest = &rest[i + 3..];
        }
        text.push_str(rest);
        Note { code, args, text }
    }
    pub fn plain(code: &'static str) -> Note {
        Note::new(code, vec![])
    }
    pub fn json(&self) -> String {
        format!(r#"{{"code":"{}","args":[{}]}}"#, self.code, self.args.iter().map(Arg::json).collect::<Vec<_>>().join(","))
    }
}

impl std::ops::Deref for Note {
    type Target = str;
    fn deref(&self) -> &str {
        &self.text
    }
}
impl std::fmt::Display for Note {
    fn fmt(&self, f: &mut std::fmt::Formatter) -> std::fmt::Result {
        f.write_str(&self.text)
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn notes_say_one_and_many() {
        let n = Note::new("links-loop", vec![1.into(), sample(&["a {1}".into()])]);
        assert_eq!(&*n, "1 link was left out because the tasks waited for each other in a loop: a {1}.");
        let v: Vec<String> = (0..7).map(|i| i.to_string()).collect();
        let n = Note::new("links-loop", vec![7.into(), sample(&v)]);
        assert!(n.starts_with("7 links were") && n.ends_with("0, 1, 2, 3, 4 and 2 more."));
        assert_eq!(n.json(), r#"{"code":"links-loop","args":[7,{"names":["0","1","2","3","4"],"more":2}]}"#);
        assert!(Note::new("no-place", vec![Arg::Things(vec!["pauses", "overtime"])]).ends_with("pauses; overtime."));
    }

    /// Every note, format and column has its words in Spanish, with the same details in them.
    #[test]
    fn everything_said_is_translated() {
        let ui = include_str!("../ui/notes.js");
        let line = |key: &str| ui.lines().find(|l| l.trim_start().starts_with(&format!("'{key}': "))).unwrap_or_else(|| panic!("src/ui/notes.js has no “{key}”"));
        for (code, one, many) in CATALOG {
            let l = line(code);
            for k in ["{0}", "{1}", "{2}"] {
                assert_eq!(one.contains(k) || many.contains(k), l.contains(k), "{code}: {k}");
            }
            assert_eq!(!many.is_empty(), l.contains("': ['"), "{code} needs one text, or one and many");
        }
        for f in super::super::list() {
            line(&format!("format:{}", f.id));
            line(&format!("about:{}", f.id));
        }
        for (role, _) in super::super::table::role_codes() {
            line(&format!("role:{role}"));
        }
        for l in ui.lines().map(str::trim_start).filter(|l| l.starts_with('\'')) {
            let key = l[1..].split('\'').next().unwrap_or("");
            assert!(key.contains(':') || CATALOG.iter().any(|e| e.0 == key), "“{key}” is translated but never said");
        }
    }
}
