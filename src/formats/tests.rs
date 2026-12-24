use super::*;
use crate::DEMO;

const RICH: &str = include_str!("../../tests/fixtures/rich.plan");

fn fixture(name: &str) -> Vec<u8> {
    std::fs::read(format!("{}/tests/fixtures/formats/{name}", env!("CARGO_MANIFEST_DIR"))).unwrap()
}

fn read(name: &str) -> Imported {
    import(name, &fixture(name)).unwrap_or_else(|e| panic!("{name}: {e}"))
}

fn table(name: &str, text: &str) -> Imported {
    import(name, text.as_bytes()).unwrap_or_else(|e| panic!("{name}: {e}\n{text}"))
}

fn task<'a>(p: &'a Project, name: &str) -> &'a Task {
    p.tasks.iter().find(|t| t.name == name).unwrap_or_else(|| panic!("no task {name}: {}", p.serialize()))
}

/// First and last day of a task.
fn span(p: &Project, name: &str) -> String {
    let i = p.tasks.iter().position(|t| t.name == name).unwrap();
    let s = &schedule(p).unwrap().tasks[i];
    format!("{} {}", fmt_date(s.es.div_euclid(DAY)), fmt_date(crate::report::finish_day(s)))
}

fn deps(p: &Project, name: &str) -> String {
    fmt_deps(&task(p, name).deps, p.day_minutes)
}

fn who(p: &Project, name: &str) -> String {
    fmt_who(&task(p, name).who)
}

fn says(i: &Imported, words: &str) {
    assert!(i.notes.iter().any(|n| n.contains(words)), "no note says “{words}”: {:#?}", i.notes);
}

/// Every date of every task, to compare two versions of a plan.
fn dates(p: &Project) -> Vec<(String, i64, i64)> {
    let mut v: Vec<_> = schedule(p).unwrap().tasks.iter().zip(&p.tasks).map(|(s, t)| (t.name.clone(), s.es, s.ef)).collect();
    v.sort();
    v
}

fn there_and_back(p: &Project, format: &str) -> Imported {
    let f = export(p, format).unwrap();
    import(&f.name, &f.bytes).unwrap_or_else(|e| panic!("{format}: {e}"))
}

#[test]
fn the_demo_survives_every_format() {
    let p = Project::parse(DEMO).unwrap();
    for f in FORMATS.iter().filter(|f| f.import && f.export) {
        let i = there_and_back(&p, f.id);
        assert_eq!(i.format, f.id);
        assert_eq!(i.project.tasks.len(), p.tasks.len(), "{}", f.id);
        if matches!(f.id, "csv" | "tsv") {
            continue; // No holidays in a plain table.
        }
        assert_eq!(dates(&i.project), dates(&p), "{}: {:?}\n{}", f.id, i.notes, i.project.serialize());
    }
    for id in ["json", "plan"] {
        assert_eq!(there_and_back(&p, id).project.serialize(), p.serialize());
    }
}

#[test]
fn every_export_says_what_it_leaves_out() {
    let p = Project::parse(RICH).unwrap();
    for f in FORMATS.iter().filter(|f| f.export) {
        let x = export(&p, f.id).unwrap();
        assert_eq!(x.name, format!("Rich Fixture.{}", f.extensions[0]));
        assert!(!x.bytes.is_empty());
        if matches!(f.id, "xlsx" | "csv" | "xer" | "gan") {
            assert!(x.notes[0].starts_with("Not in this file") && x.notes[0].contains("pauses"), "{}: {:?}", f.id, x.notes);
        }
    }
    assert!(export(&p, "pod").unwrap_err().contains("not write"));
    assert!(export(&p, "doc").unwrap_err().contains("can't write “doc”"));
}

#[test]
fn excel_keeps_the_whole_plan() {
    let p = Project::parse(RICH).unwrap();
    let i = there_and_back(&p, "xlsx");
    let q = &i.project;
    assert_eq!((&q.name, &q.currency, q.start, q.status, q.day_minutes), (&p.name, &p.currency, p.start, p.status, p.day_minutes));
    assert_eq!((&q.week, &q.exceptions, &q.recurring), (&p.week, &p.exceptions, &p.recurring));
    for t in &p.tasks {
        let u = task(q, &t.name);
        assert_eq!((u.id, u.level, u.priority, &u.deps, fmt_who(&u.who), u.pct, u.cost, u.actual_cost, u.deadline, u.manual, u.inactive, &u.note), (t.id, t.level, t.priority, &t.deps, fmt_who(&t.who), t.pct, t.cost, t.actual_cost, t.deadline, t.manual, t.inactive, &t.note));
        assert_eq!(u.actual_start, t.actual_start);
        assert_eq!(u.fields, t.fields);
    }
    let (a, b) = (p.resource("Ana"), q.resource("Ana"));
    assert_eq!((a.rate, a.capacity, a.per_use, a.overtime, &a.week, &a.off, &a.email, &a.group), (b.rate, b.capacity, b.per_use, b.overtime, &b.week, &b.off, &b.email, &b.group));
    assert_eq!(q.resource("Cement").kind, ResKind::Material);
}

/// A workbook the way other programs write them.
fn workbook(sheet: &str, shared: &str, styles: &str, book: &str) -> Vec<u8> {
    zip::write(&[
        ("xl/workbook.xml", format!("<workbook xmlns:r=\"r\">{book}<sheets><sheet name=\"Plan\" sheetId=\"1\" r:id=\"rId9\"/></sheets></workbook>").into_bytes()),
        ("xl/_rels/workbook.xml.rels", b"<Relationships><Relationship Id=\"rId9\" Target=\"/xl/worksheets/data.xml\"/></Relationships>".to_vec()),
        ("xl/worksheets/data.xml", format!("<worksheet><sheetData>{sheet}</worksheet>").into_bytes()),
        ("xl/sharedStrings.xml", format!("<sst>{shared}</sst>").into_bytes()),
        ("xl/styles.xml", format!("<styleSheet>{styles}</styleSheet>").into_bytes()),
    ])
}

#[test]
fn excel_from_other_programs() {
    // Shared, rich and inline strings, a formula's cached value, a custom date format, merged
    // phase cells and an error.
    let styles = r#"<numFmts><numFmt numFmtId="170" formatCode="[$-C0A]d\ &quot;de&quot;\ mmm;@"/></numFmts><cellXfs><xf numFmtId="0"/><xf numFmtId="170"/><xf numFmtId="9"/></cellXfs>"#;
    let shared = "<si><t>Etapa</t></si><si><r><t>Tar</t></r><r><t>ea</t></r><rPh><t>x</t></rPh></si>";
    let sheet = r#"<row r="2"><c r="A2" t="s"><v>0</v></c><c r="B2" t="s"><v>1</v></c><c r="C2" t="inlineStr"><is><t>Inicio</t></is></c><c r="D2" t="inlineStr"><is><t>Fin</t></is></c><c r="E2" t="inlineStr"><is><t>Avance</t></is></c><c r="F2" t="inlineStr"><is><t>Costo</t></is></c></row>
<row r="3"><c r="A3" t="inlineStr"><is><t>Dise&#241;o</t></is></c><c r="B3" t="str"><f>"Pla"&amp;"nos"</f><v>Planos</v></c><c r="C3" s="1"><v>46335</v></c><c r="D3" s="1"><f>C3+2</f><v>46337</v></c><c r="E3" s="2"><v>0.5</v></c><c r="F3"><v>120.5</v></c></row>
<row r="4"><c r="B4" t="inlineStr"><is><t>Maqueta</t></is></c><c r="C4" s="1"><v>46338</v></c><c r="D4" s="1"><v>46339</v></c><c r="F4" t="e"><v>#REF!</v></c></row></sheetData><mergeCells><mergeCell ref="A3:A4"/></mergeCells>"#;
    let i = import("obra.xlsx", &workbook(sheet, shared, styles, "")).unwrap();
    let p = &i.project;
    assert_eq!(p.name, "obra");
    assert_eq!(p.tasks.iter().map(|t| (t.level, t.name.as_str())).collect::<Vec<_>>(), [(0, "Diseño"), (1, "Planos"), (1, "Maqueta")]);
    assert_eq!(span(p, "Planos"), "2026-11-09 2026-11-11");
    assert_eq!(span(p, "Maqueta"), "2026-11-12 2026-11-13");
    assert_eq!((task(p, "Planos").pct, task(p, "Planos").cost), (50, 120.5));
    says(&i, "no links between tasks");
    // The same numbers counted from 1904.
    let i = import("mac.xlsx", &workbook(&sheet.replace("463", "448").replace("44835", "44873").replace("44837", "44875").replace("44838", "44876").replace("44839", "44877"), shared, styles, "<workbookPr date1904=\"1\"/>")).unwrap();
    assert_eq!(span(&i.project, "Planos"), "2026-11-09 2026-11-11");
}

#[test]
fn microsoft_project_tables() {
    let i = read("msproject-es.csv");
    let p = &i.project;
    says(&i, "Windows-1252");
    assert_eq!(p.tasks.iter().map(|t| t.level).collect::<Vec<_>>(), [0, 1, 2, 2, 1, 2, 2, 2, 1]);
    assert_eq!((deps(p, "Pintura"), who(p, "Planos versión final")), ("7+1d".into(), "Ana Gómez,Luis[50%]".into()));
    assert_eq!(span(p, "Pintura"), "2026-12-02 2026-12-07");
    assert_eq!((task(p, "Eléctrico").cost, task(p, "Obra").cost), (2_000_000.0, 0.0), "a phase's total isn't counted twice");
    assert!(p.tasks.iter().all(|t| t.constraint == Constraint::Asap), "{}", p.serialize());
    assert!(!i.notes.iter().any(|n| n.contains("different day")), "{:?}", i.notes);

    let i = read("msproject-en.csv");
    let p = &i.project;
    assert_eq!((deps(p, "Tests"), who(p, "Build"), task(p, "Nice to have").inactive), ("3".into(), "Ana[50%],Bo".into(), true));
    assert_eq!(task(p, "Wireframes").note, "First draft, then review");
    assert_eq!(span(p, "Tests"), "2026-11-20 2026-11-20");
    assert_eq!(p.start, parse_date("2026-11-09").unwrap(), "month first");
    assert!(p.tasks.iter().all(|t| t.constraint == Constraint::Asap), "{}", p.serialize());
}

#[test]
fn tables_from_other_tools() {
    let i = read("smartsheet.csv");
    let p = &i.project;
    assert_eq!(p.tasks.iter().map(|t| t.level).collect::<Vec<_>>(), [0, 1, 1, 1, 1]);
    assert_eq!((deps(p, "Rehearsal"), task(p, "Catering").pct, task(p, "Catering").note.as_str()), ("3,4+3d".into(), 25, "Ask for a vegan menu"));
    assert_eq!(span(p, "Rehearsal"), "2026-11-26 2026-11-27");

    let i = read("asana.csv");
    let p = &i.project;
    assert_eq!(p.tasks.iter().map(|t| (t.level, t.name.as_str())).collect::<Vec<_>>(), [(0, "To do"), (1, "Research"), (0, "Doing"), (1, "Write copy"), (2, "Headline"), (1, "Publish")]);
    assert_eq!((task(p, "Research").pct, deps(p, "Publish"), who(p, "Headline")), (100, fmt_deps(&[Dep { id: task(p, "Write copy").id, kind: Link::FS, lag: 0, elapsed: false, pct: None }], 480), "Bo".into()));

    let i = read("trello.csv");
    let p = &i.project;
    assert_eq!((task(p, "Order cake").level, who(p, "Order cake")), (1, "ana,bo".into()));
    assert_eq!(task(p, "Book room").deadline, parse_date("2026-11-13").ok());
    says(&i, "only a due date");

    let i = read("handmade.csv");
    let p = &i.project;
    assert_eq!(p.tasks.iter().map(|t| t.level).collect::<Vec<_>>(), [0, 1, 1, 0, 1, 1]);
    assert_eq!((span(p, "Descapote"), who(p, "Excavación")), ("2026-11-06 2026-11-10".into(), "Jorge,Marta".into()));
    let t = i.table.unwrap();
    assert_eq!((t.header, t.day_first, t.unclear_dates), (3, true, false));

    // monday.com: a name above each group, its own header, and subitems with theirs.
    let i = table("board.csv", "Board\n\nBackend\nName,Subitems,Owner,Status,Timeline - Start,Timeline - End\nAPI,Schema,Ana,Done,2026-11-09,2026-11-11\nSubitems,Name,Owner,Status,Date\n,Schema,Bo,Done,2026-11-09\nLogin,,Bo,,2026-11-12,2026-11-13\n\nDesign\nName,Subitems,Owner,Status,Timeline - Start,Timeline - End\nLogo,,Cy,,2026-11-09,2026-11-10\n");
    assert_eq!(i.project.tasks.iter().map(|t| (t.level, t.name.as_str())).collect::<Vec<_>>(), [(0, "Backend"), (1, "API"), (2, "Schema"), (1, "Login"), (0, "Design"), (1, "Logo")]);
}

#[test]
fn pasted_text_and_plain_lists() {
    let p = table("", "Task\tDays\tAfter\nDig\t2\t\nPour\t3\tDig\nDry\t1 week\tPour\n").project;
    assert_eq!((deps(&p, "Dry"), task(&p, "Dry").dur), ("2".into(), 2400));
    let i = table("ideas.txt", "Buy paint\nPaint the wall\nClean up\n");
    assert_eq!(i.project.tasks.len(), 3);
    says(&i, "no dates");
    // Links to a row number, a name with a comma, and one that isn't there.
    let i = table("x.csv", "Name,Duration,Depends on\n\"Dig, deep\",1d,\nPour,1d,\"Dig, deep\"\nDry,1d,Magic\n");
    assert_eq!(deps(&i.project, "Pour"), "1");
    says(&i, "Magic");
}

#[test]
fn a_person_can_correct_the_columns() {
    let csv = "A,B,C\nDig,3/4/2026,5/4/2026\nPour,6/4/2026,8/4/2026\n";
    let opt = Options::from_json(r#"{"header":1,"dates":"dmy","columns":{"0":"name","B":"start","2":"finish"}}"#).unwrap();
    let i = import_with("x.csv", csv.as_bytes(), &opt).unwrap();
    assert_eq!(span(&i.project, "Pour"), "2026-04-06 2026-04-08");
    let i = import_with("x.csv", csv.as_bytes(), &Options { day_first: Some(false), ..opt }).unwrap();
    assert_eq!(span(&i.project, "Dig").get(..10), Some("2026-03-04"));
    assert!(Options::from_json(r#"{"0":"bananas"}"#).unwrap_err().contains("bananas"));
    assert!(import_with("x.csv", csv.as_bytes(), &Options::from_json(r#"{"9":"name"}"#).unwrap()).unwrap_err().contains("no column “9”"));
    // Two readings and nothing to settle it: say so.
    let i = table("x.csv", "Task,Date\nDig,3/4/2026\n");
    says(&i, "Nothing in the file says");
    assert!(i.table.unwrap().unclear_dates);
}

#[test]
fn primavera() {
    let i = read("bridge.xer");
    let p = &i.project;
    assert_eq!((p.name.as_str(), p.currency.as_str(), p.day_minutes), ("Puente peatonal", "€", 480));
    assert_eq!((fmt_date(p.start), p.status.map(fmt_date)), ("2026-11-09".into(), Some("2026-11-15".into())));
    assert_eq!(fmt_hours(&p.week[1]), "07:00-12:00 13:00-16:00");
    assert_eq!(p.exceptions.iter().map(|e| (fmt_date(e.from), e.hours.len())).collect::<Vec<_>>(), [("2026-11-16".into(), 0), ("2026-11-21".into(), 1)]);
    assert_eq!(p.tasks.iter().map(|t| (t.level, t.name.as_str())).collect::<Vec<_>>(), [(0, "Inicio"), (0, "Cimentación"), (1, "Excavación"), (1, "Zapatas"), (1, "Fraguado"), (0, "Superestructura"), (1, "Vigas"), (1, "Entrega")]);
    let (dig, foot, beam) = (task(p, "Excavación"), task(p, "Zapatas"), task(p, "Vigas"));
    assert_eq!((dig.pct, foot.pct, task(p, "Inicio").pct), (100, 40, 100));
    assert_eq!((deps(p, "Zapatas"), deps(p, "Entrega")), (format!("{}SS+4d", dig.id), format!("{}+1d", beam.id)));
    assert_eq!((who(p, "Zapatas"), who(p, "Vigas")), ("Cuadrilla A,Concreto[12.5]".into(), "Cuadrilla A[200%]".into()));
    assert_eq!((beam.constraint.clone(), beam.deadline), (Constraint::Snet(parse_datetime("2026-11-30T07:00").unwrap()), parse_date("2026-12-11").ok()));
    assert_eq!((beam.field("Contrato"), dig.field("Frente"), beam.field("Activity ID"), beam.note.as_str()), (Some("C-014"), Some("Margen norte"), Some("A2000"), "Grúa & permiso"));
    assert_eq!(task(p, "Fraguado").cal.as_deref(), Some("Fraguado 7 días"));
    let r = p.resource("Cuadrilla A");
    assert_eq!((r.rate, r.capacity, r.rates.clone()), (45.5, 200, vec![(parse_date("2026-12-01").unwrap(), 50.0)]));
    assert_eq!(p.resources.len(), 2, "only the people in this project");
    assert_eq!(dig.baseline().map(|b| fmt_date(b.finish.div_euclid(DAY))), Some("2026-11-12".into()));
    says(&i, "2 projects");
    says(&i, "other projects");
    says(&i, "without activities");
    let i = import_with("bridge.xer", &fixture("bridge.xer"), &Options { project: Some("road".into()), ..Default::default() }).unwrap();
    assert_eq!((i.project.name.as_str(), i.choices.len()), ("Road", 2));
    // And out again.
    let j = there_and_back(p, "xer");
    assert_eq!(dates(&j.project), dates(p), "{:?}", j.notes);
    assert_eq!((fmt_hours(&j.project.week[1]), task(&j.project, "Vigas").field("Contrato").map(String::from)), ("07:00-12:00 13:00-16:00".into(), Some("C-014".into())));
}

#[test]
fn primavera_gets_links_between_phases() {
    let p = Project::parse("project P\nstart 2026-11-09\ntask 1 | One\n  task 2 | A | 2d\n  task 3 | B | 3d\ntask 4 | Two |  | 1\n  task 5 | C | 1d\n  task 6 | D | 1d | 5\n").unwrap();
    let f = export(&p, "xer").unwrap();
    let i = import("p.xer", &f.bytes).unwrap();
    assert_eq!(dates(&i.project), dates(&p));
    assert_eq!(deps(&i.project, "C").split(',').count(), 2);
    assert!(f.notes.iter().any(|n| n.contains("can't link phases")));
    let p = Project::parse("project 日本\nstart 2026-11-09\ntask 1 | 設計 | 2d\n").unwrap();
    let f = export(&p, "xer").unwrap();
    assert_eq!(import("p.xer", &f.bytes).unwrap().project.tasks[0].name, "設計");
}

#[test]
fn ganttproject() {
    let i = read("house.gan");
    let p = &i.project;
    assert_eq!(p.tasks.iter().map(|t| (t.id, t.level)).collect::<Vec<_>>(), [(1, 0), (2, 1), (3, 1), (4, 0), (5, 0)], "ids start at 1");
    assert_eq!((deps(p, "Pour"), deps(p, "Walls"), who(p, "Walls")), ("2".into(), "3+2d".into(), "Marta[50%]".into()));
    assert_eq!((span(p, "Walls"), span(p, "Handover").get(..10).map(String::from)), ("2026-11-23 2026-11-27".into(), Some("2026-11-27".into())));
    assert_eq!((task(p, "Dig").note.as_str(), task(p, "Dig").field("Zone"), task(p, "Dig").field("Permit"), task(p, "Pour").priority), ("Mind the pipe & the cable", Some("North"), Some("yes"), 700));
    assert_eq!((p.resource("Marta").rate, p.resource("Marta").off.len(), p.exceptions[0].name.as_str(), p.recurring.len()), (50.0, 1, "Independencia de Cartagena", 1));
    assert!(task(p, "Dig").baseline().is_some());
    let j = there_and_back(p, "gan");
    assert_eq!(dates(&j.project), dates(p), "{:?}", j.notes);
}

#[test]
fn calendars_and_text() {
    let p = Project::parse("project Plan; one\nstart 2026-11-09\ntask 1 | Phase\n  task 2 | Dig: deep, wide | 2d |  | Ana | 50 | deadline=2026-11-20\n  task 3 | A|B | 0\n".replace("A|B", "A #1").as_str()).unwrap();
    let s = schedule(&p).unwrap();
    let ics = String::from_utf8(ics::export(&p, &s, 1_794_000_000, &Want::default()).unwrap().0).unwrap();
    assert!(ics.lines().all(|l| l.len() <= 75) && ics.matches("BEGIN:VEVENT").count() == 3 && !ics.contains("VALARM"), "{ics}");
    assert!(ics.contains("SUMMARY:Dig: deep\\, wide\r\n") && ics.contains("DTSTART;VALUE=DATE:20261109\r\nDTEND;VALUE=DATE:20261111\r\n"), "{ics}");
    assert!(ics.contains("SUMMARY:Deadline: Dig") && ics.contains("DTSTART;VALUE=DATE:20261120"));
    let uid = |t: &str| t.lines().filter(|l| l.starts_with("UID")).map(String::from).collect::<Vec<_>>();
    assert_eq!(uid(&ics), uid(&String::from_utf8(ics::export(&p, &s, 1_894_000_000, &Want::default()).unwrap().0).unwrap()), "the same events every time");
    let m = text::mermaid(&p, &s);
    assert!(m.starts_with("gantt\n    title Plan, one\n") && m.contains("    section Phase\n") && m.contains("milestone, t3, 2026-11-09, 0d"), "{m}");
    assert!(m.lines().skip(4).all(|l| l.matches(':').count() <= 1), "{m}");
    let m = text::markdown(&p, &s, false);
    assert!(m.contains("| &nbsp;&nbsp;Dig: deep, wide | Ana | 2026-11-09 | 2026-11-10 | 50% |"), "{m}");
}

#[test]
fn microsoft_project_and_projectlibre_files() {
    let xml = include_str!("../../tests/fixtures/projectlibre.xml");
    let i = import("x.xml", xml.as_bytes()).unwrap();
    let mut wide = vec![0xFF, 0xFE];
    wide.extend(xml.replace("UTF-8", "UTF-16").encode_utf16().flat_map(u16::to_le_bytes));
    let mut pod = b"\xAC\xED\0\x05sr \xFF@@@@@@@@@@ProjectLibreSeparator_MSXML@@@@@@@@@@".to_vec();
    pod.extend(xml.as_bytes());
    for (b, f) in [(wide, "xml"), (pod, "pod")] {
        let j = import("x", &b).unwrap();
        assert_eq!((j.format, j.project.serialize()), (f, i.project.serialize()));
    }
    // What the reader couldn't keep reaches the person.
    let ms = include_str!("../../tests/fixtures/msproject.xml");
    let (_, notes) = mspdi::import_with_notes(ms).unwrap();
    let j = import("x.xml", ms.as_bytes()).unwrap();
    assert!(!notes.is_empty() && notes.iter().all(|n| j.notes.contains(n)), "{notes:?} {:?}", j.notes);
    let p = Project::parse(RICH).unwrap();
    assert_eq!(there_and_back(&p, "xml").project.serialize(), p.serialize(), "nothing is lost on the way");
}

#[test]
fn loops_and_wrong_links_are_cut() {
    let i = table("x.csv", "ID,Task,Duration,Predecessors\n1,A,1d,3\n2,B,1d,\"1,2,99\"\n3,C,1d,2\n");
    says(&i, "loop");
    assert_eq!(i.project.tasks.iter().map(|t| t.deps.len()).sum::<usize>(), 2);
    let i = table("x.csv", "ID,Level,Task,Duration,Predecessors\n1,1,Phase,,3\n2,2,A,1d,1\n3,1,B,1d,2\n3,1,Twin,1d,\n");
    says(&i, "own phase");
    says(&i, "loop");
    schedule(&i.project).unwrap();
}

#[test]
fn the_wrong_file_gets_a_clear_answer() {
    let e = |n: &str, b: &[u8]| import(n, b).unwrap_err();
    assert_eq!(e("x.csv", b" \n"), "the file is empty");
    assert!(e("x.pod", b"\xAC\xED\0\x05sr").contains("ProjectLibre"));
    assert!(e("x.mpp", b"\xD0\xCF\x11\xE0abc").contains("XML"));
    assert!(e("x.xls", b"\xD0\xCF\x11\xE0abc").contains(".xlsx"));
    assert!(e("x.xls", b"<html><table></table></html>").contains("web page"));
    assert!(e("x.pdf", b"%PDF-1.7").contains("PDF"));
    assert!(e("x.zip", &zip::write(&[("a.txt", b"hi".to_vec())])).contains("zip"));
    assert!(e("x.ods", &zip::write(&[("content.xml", b"hi".to_vec())])).contains("OpenDocument"));
    assert!(e("x.xml", b"<APIBusinessObjects/>").contains("XER"));
    assert!(e("x.xml", b"<svg/>").contains("<svg>"));
    assert!(e("x.json", b"{\"a\":1}").contains("JSON"));
    assert!(e("x.bin", b"abc\0\0\x01\x02").contains("binary"));
    assert!(e("x.xer", b"ERMHDR\t8\n%E").contains("no project"));
    assert!(e("x.gan", b"<project name='x'/>").contains("no tasks"));
    assert!(e("x.csv", b"1,2,3\n4,5,6\n").contains("header row"));
    // By content, whatever the name says.
    let p = Project::parse(DEMO).unwrap();
    for f in ["xlsx", "xer", "gan", "xml", "json", "plan"] {
        assert_eq!(import("mystery.dat", &export(&p, f).unwrap().bytes).unwrap().format, f);
    }
}

/// Damaged files may fail, but never crash, and always with a sentence.
#[test]
fn damaged_files_never_crash() {
    let p = Project::parse(RICH).unwrap();
    let mut seed = 7u64;
    let mut rnd = move |n: usize| {
        seed = seed.wrapping_mul(6_364_136_223_846_793_005).wrapping_add(1_442_695_040_888_963_407);
        (seed >> 33) as usize % n
    };
    let mut files: Vec<(String, Vec<u8>)> = ["bridge.xer", "house.gan", "asana.csv", "msproject-es.csv", "handmade.csv"].iter().map(|n| (n.to_string(), fixture(n))).collect();
    files.extend(["xlsx", "xer", "gan", "csv"].map(|f| (format!("rich.{f}"), export(&p, f).unwrap().bytes)));
    let try_it = |n: &str, b: &[u8]| {
        if let Err(e) = import(n, b) {
            assert!(e.len() > 10 && !e.contains("Err("), "{n}: {e}");
        }
    };
    for (n, b) in &files {
        for _ in 0..25 {
            try_it(n, &b[..rnd(b.len())]);
        }
        for _ in 0..60 {
            let mut c = b.clone();
            for _ in 0..1 + rnd(6) {
                let at = rnd(c.len());
                match rnd(4) {
                    0 => c[at] = rnd(256) as u8,
                    1 => c[at] = b"0987654321|()<>&;\t\n\",.-"[rnd(23)],
                    2 => {
                        let to = (at + rnd(80)).min(c.len());
                        c.drain(at..to);
                    }
                    _ => {
                        let to = (at + rnd(80)).min(c.len());
                        let part = c[at..to].to_vec();
                        c.splice(at..at, part);
                    }
                }
                if c.is_empty() {
                    break;
                }
            }
            try_it(n, &c);
        }
    }
    // The parts of a workbook, damaged before they are zipped.
    let x = export(&p, "xlsx").unwrap().bytes;
    let z = zip::Archive::open(&x).unwrap();
    let names = ["xl/workbook.xml", "xl/_rels/workbook.xml.rels", "xl/worksheets/sheet1.xml", "xl/worksheets/sheet2.xml", "xl/worksheets/sheet3.xml", "xl/worksheets/sheet4.xml", "xl/styles.xml", "xl/sharedStrings.xml"];
    let parts: Vec<(&str, Vec<u8>)> = names.iter().map(|n| (*n, z.read(n).unwrap().unwrap())).collect();
    for _ in 0..150 {
        let mut q = parts.clone();
        let k = rnd(q.len());
        for _ in 0..1 + rnd(4) {
            let c = &mut q[k].1;
            let at = rnd(c.len());
            if rnd(3) == 0 { c.truncate(at.max(1)) } else { c[at] = b"0987654321<>&\"/ZA"[rnd(17)] }
        }
        try_it("x.xlsx", &zip::write(&q));
    }
    // A cell far away must not make a sheet of that size.
    try_it("far.xlsx", &workbook("<row r=\"1048576\"><c r=\"XFD1048576\"><v>1</v></c></row></sheetData><mergeCells><mergeCell ref=\"A1:XFD1048576\"/></mergeCells>", "", "", ""));
}

#[test]
fn big_files_are_quick() {
    let mut csv = String::from("ID,Outline Level,Task,Duration,Start,Predecessors,Assigned to\n");
    for i in 1..=50_000 {
        let l = if i % 50 == 1 { 1 } else { 2 };
        csv += &format!("{i},{l},Task {i},{}d,2026-11-{:02},{},P{}\n", i % 5 + 1, i % 28 + 1, if l == 2 && i % 50 > 2 { (i - 1).to_string() } else { String::new() }, i % 40);
    }
    let clock = std::time::Instant::now();
    let i = table("big.csv", &csv);
    assert_eq!(i.project.tasks.len(), 50_000);
    eprintln!("50,000 rows of CSV: {:?}", clock.elapsed());
    assert!(clock.elapsed().as_secs() < 30);
    let mut p = i.project;
    p.tasks.truncate(2000);
    let clock = std::time::Instant::now();
    let f = export(&p, "xlsx").unwrap();
    eprintln!("2,000 tasks to Excel: {:?}, {} KB", clock.elapsed(), f.bytes.len() / 1024);
    assert!(clock.elapsed().as_secs() < 5);
    assert_eq!(import("big.xlsx", &f.bytes).unwrap().project.tasks.len(), 2000);
}
