//! Tables of tasks: what a spreadsheet, a CSV file or a pasted block has in common.
//! Finds the header row, recognises the columns by name (English and Spanish, and the names other
//! programs use), and turns the rows into a project.

use super::json::Json;
use super::values::*;
use super::notes::{names, sample, Note};
use super::{finish, plural, Imported};
use crate::calendar::*;
use crate::model::*;
use crate::report::finish_day;
use crate::schedule::{loads, Schedule};
use std::collections::{HashMap, HashSet};

#[derive(Clone, Debug, PartialEq, Default)]
pub enum Val {
    #[default]
    Empty,
    Text(String),
    Num(f64),
    /// A number shown as a percentage: 50 for 50%.
    Pct(f64),
    /// Minutes since 1970.
    Date(i64),
    Bool(bool),
}

impl Val {
    pub fn is_empty(&self) -> bool {
        match self {
            Val::Empty => true,
            Val::Text(s) => s.trim().is_empty(),
            _ => false,
        }
    }
    /// As a person would read it.
    pub fn text(&self) -> String {
        match self {
            Val::Empty => String::new(),
            Val::Text(s) => s.trim().to_string(),
            Val::Num(n) => fmt_num(*n),
            Val::Pct(n) => format!("{}%", fmt_num(*n)),
            Val::Date(t) if t.rem_euclid(DAY) == 0 => fmt_date(t.div_euclid(DAY)),
            Val::Date(t) => fmt_datetime(*t).replace('T', " "),
            Val::Bool(b) => if *b { "yes" } else { "no" }.into(),
        }
    }
    fn num(&self) -> Option<f64> {
        match self {
            Val::Num(n) | Val::Pct(n) => Some(*n),
            Val::Text(s) => number(s),
            _ => None,
        }
    }
    fn yes(&self) -> Option<bool> {
        match self {
            Val::Bool(b) => Some(*b),
            Val::Num(n) => Some(*n != 0.0),
            Val::Text(s) => yes(s),
            _ => None,
        }
    }
}

#[derive(Clone, Debug, Default)]
pub struct Row {
    /// Row number in the sheet, counted from 1.
    pub num: usize,
    pub cells: Vec<Val>,
    /// Outline level of the row, or the indent of its text.
    pub indent: usize,
}

#[derive(Clone, Debug, Default)]
pub struct Grid {
    pub name: String,
    pub rows: Vec<Row>,
}

/// What a column holds: its code (as used in a mapping), its name in words, and the headers
/// that mean it, the clearest first. Headers are compared without accents or punctuation.
const ROLES: &[(&str, &str, &[&str])] = &[
    ("name", "Task name", &["task name", "nombre de tarea", "nombre de la tarea", "task", "tarea", "tareas", "tasks", "activity name", "nombre de actividad", "nombre de la actividad", "activity", "actividad", "actividades", "name", "nombre", "card name", "item name", "issue summary", "primary column", "primary", "title", "titulo", "item", "elemento", "subject", "asunto", "work item", "to do", "entregable", "deliverable", "summary", "resumen", "description", "descripcion", "concepto", "partida"]),
    ("id", "ID", &["id", "task id", "id de tarea", "#", "no", "n", "num", "nr", "number", "numero", "row", "row number", "row id", "fila", "item no", "item #", "task no", "task number", "issue key", "key", "clave", "activity id", "id de actividad", "card id", "codigo", "unique id", "id unico", "identificador"]),
    ("level", "Outline level", &["outline level", "nivel de esquema", "level", "nivel", "indent", "indentation", "hierarchy level"]),
    ("wbs", "WBS number", &["wbs", "edt", "outline number", "numero de esquema", "wbs code", "codigo edt", "wbs number", "ewbs", "structure", "item number"]),
    ("parent", "Parent task", &["parent task", "tarea principal", "tarea padre", "parent", "parent id", "padre", "parent key", "parent summary", "id padre", "parent issue"]),
    ("group", "Phase or section", &["section column", "section", "seccion", "list name", "list", "lista", "bucket name", "bucket", "deposito", "group", "grupo", "phase", "fase", "stage", "etapa", "milestone group", "epic name", "epic", "category", "categoria", "capitulo", "area"]),
    ("duration", "Duration", &["duration", "duracion", "dur", "duration days", "duracion dias", "days", "dias", "original duration", "planned duration", "duracion planificada", "working days", "plazo", "scheduled duration", "timeline duration", "lead time"]),
    ("start", "Start", &["start", "comienzo", "start date", "fecha de inicio", "fecha inicio", "inicio", "fecha de comienzo", "timeline start", "begin", "begin date", "planned start", "planned start date", "inicio planificado", "inicio previsto", "scheduled start", "from", "desde", "starts", "date", "fecha"]),
    ("finish", "Finish", &["finish", "fin", "finish date", "fecha de fin", "fecha fin", "end", "end date", "fecha final", "fecha de finalizacion", "fecha de termino", "termino", "final", "timeline end", "planned finish", "planned end", "planned end date", "fin planificado", "fin previsto", "scheduled finish", "target date", "completion date", "to", "until", "hasta", "ends"]),
    ("deadline", "Deadline", &["deadline", "fecha limite", "must finish by", "limite", "due date", "due", "fecha de vencimiento", "vencimiento", "fecha de entrega", "entrega"]),
    ("predecessors", "Predecessors", &["predecessors", "predecesoras", "predecessor", "predecesora", "predecesores", "after", "depends on", "depende de", "dependencies", "dependencias", "dependency", "dependent on", "blocked by", "blocked by dependencies", "bloqueada por", "waits for", "despues de", "precedentes", "precedencia"]),
    ("successors", "Successors", &["successors", "sucesoras", "successor", "sucesora", "blocking", "blocking dependencies", "blocks", "bloquea"]),
    ("resources", "People", &["resource names", "nombres de los recursos", "nombres de recursos", "resources", "recursos", "resource name", "resource", "recurso", "assigned to", "asignado a", "assignee", "assignees", "asignado", "responsable", "responsables", "owner", "owners", "members", "miembros", "person", "persona", "people", "personas", "who", "quien", "encargado", "responsible", "assigned", "equipo", "team", "lead", "persona asignada"]),
    ("percent", "% done", &["% complete", "% completado", "percent complete", "porcentaje completado", "% completada", "complete %", "% done", "% avance", "avance", "progress", "progreso", "% progress", "avance %", "porcentaje de avance", "% hecho", "completion", "% work complete", "done %", "%", "percentage", "porcentaje", "physical % complete", "complete", "completed", "completado", "completada", "done", "hecho", "completed at", "completed date", "terminado"]),
    ("status", "Status", &["status", "estado", "state", "situacion", "task status", "issue status", "estatus"]),
    ("note", "Notes", &["notes", "notas", "note", "nota", "comments", "comentarios", "comment", "comentario", "card description", "observaciones", "remarks", "details", "detalles", "description", "descripcion"]),
    ("priority", "Priority", &["priority", "prioridad", "importance", "importancia"]),
    ("cost", "Cost", &["fixed cost", "costo fijo", "coste fijo", "cost", "costo", "coste", "budget", "presupuesto", "total cost", "costo total", "coste total", "planned cost", "amount", "importe", "monto", "valor", "price", "precio"]),
    ("work", "Work", &["work", "trabajo", "work hours", "trabajo horas", "effort", "esfuerzo", "estimated hours", "horas estimadas", "hours", "horas", "estimate", "estimacion", "original estimate", "man hours", "horas hombre"]),
    ("constraint", "Constraint", &["constraint type", "tipo de restriccion", "constraint", "restriccion", "tipo de delimitacion"]),
    ("constraint_date", "Constraint date", &["constraint date", "fecha de restriccion", "fecha de delimitacion", "start no earlier than", "no comenzar antes del"]),
    ("actual_start", "Actual start", &["actual start", "comienzo real", "inicio real", "actual start date"]),
    ("actual_finish", "Actual finish", &["actual finish", "fin real", "actual end", "actual end date", "actual finish date"]),
    ("actual_cost", "Actual cost", &["actual cost", "costo real", "coste real", "spent", "gastado", "ejecutado"]),
    ("baseline_start", "Baseline start", &["baseline start", "comienzo de linea base", "comienzo previsto", "inicio linea base"]),
    ("baseline_finish", "Baseline finish", &["baseline finish", "fin de linea base", "fin linea base", "baseline end"]),
    ("milestone", "Milestone", &["milestone", "hito", "is milestone", "es hito"]),
    ("mode", "Task mode", &["task mode", "modo de tarea", "modo de programacion", "schedule mode"]),
    ("active", "Active", &["active", "activo", "activa"]),
];

/// Columns that rplan works out by itself.
const COMPUTED: &[&str] = &["critical", "critica", "critico", "slack", "slack days", "total slack", "free slack", "margen de demora total", "demora permisible", "holgura", "total float", "free float", "remaining duration", "remaining work", "summary task", "over allocated", "indicators", "indicadores", "late start", "late finish", "early start", "early finish", "calculated cost", "days late"];

pub fn role_codes() -> impl Iterator<Item = (&'static str, &'static str)> {
    ROLES.iter().map(|r| (r.0, r.1)).chain([("field", "Custom field"), ("ignore", "Leave out")])
}

/// What the person chose instead of what was detected.
#[derive(Clone, Debug, Default)]
pub struct Options {
    /// Column number (from 0) or header → role code.
    pub columns: Vec<(String, String)>,
    pub sheet: Option<String>,
    /// Header row number, from 1.
    pub header: Option<usize>,
    /// Dates like 3/4/2026 are day/month (`true`) or month/day.
    pub day_first: Option<bool>,
    /// Which project of a file with several: id or name.
    pub project: Option<String>,
}

impl Options {
    /// `{"sheet":"Plan","header":3,"dates":"dmy","columns":{"0":"name","Start":"start"}}`,
    /// or only the columns.
    pub fn from_json(s: &str) -> Result<Options, String> {
        let j = super::json::parse(s).map_err(|e| format!("the column mapping can't be read: {e}"))?;
        let Json::Map(top) = &j else { return Err("the column mapping must be a JSON object, like {\"0\":\"name\",\"1\":\"start\"}".into()) };
        let mut o = Options::default();
        let nested = j.get("columns");
        let text = |v: &Json| v.str().map(String::from).or(v.num().map(fmt_num)).unwrap_or_default();
        if nested.is_some() || ["sheet", "header", "dates", "project"].iter().any(|k| j.get(k).is_some()) {
            o.sheet = j.get("sheet").map(text).filter(|s| !s.is_empty());
            o.project = j.get("project").map(text).filter(|s| !s.is_empty());
            o.header = j.get("header").and_then(Json::num).filter(|n| *n >= 1.0).map(|n| n as usize);
            o.day_first = match j.get("dates").and_then(Json::str) {
                Some("dmy") => Some(true),
                Some("mdy") => Some(false),
                Some("") | None => None,
                Some(x) => return Err(format!("dates must be dmy or mdy (not '{x}')")),
            };
        }
        let cols: &[(String, Json)] = match nested {
            Some(Json::Map(m)) => m,
            Some(_) => return Err("\"columns\" must be an object, like {\"0\":\"name\"}".into()),
            None if o.sheet.is_none() && o.header.is_none() && o.day_first.is_none() && o.project.is_none() => top,
            None => &[],
        };
        for (k, v) in cols {
            let role = v.str().unwrap_or("ignore");
            if !role_codes().any(|(c, _)| c == role) {
                return Err(format!("“{role}” isn't something a column can hold (use {})", role_codes().map(|r| r.0).collect::<Vec<_>>().join(", ")));
            }
            o.columns.push((k.clone(), role.to_string()));
        }
        Ok(o)
    }
}

#[derive(Clone, Debug)]
pub struct Column {
    pub index: usize,
    pub header: String,
    pub role: String,
    pub sample: Vec<String>,
}

/// How the table was read, for the person to check.
#[derive(Clone, Debug, Default)]
pub struct TableInfo {
    pub sheets: Vec<String>,
    pub sheet: String,
    pub header: usize,
    pub day_first: bool,
    /// Some dates could be read both ways and nothing in the file says which.
    pub unclear_dates: bool,
    pub columns: Vec<Column>,
}

/// The header in words, and what its parentheses say: `Duration (days)` → `duration`, `days`.
fn header(v: &Val) -> (String, String) {
    let Val::Text(s) = v else { return Default::default() };
    if s.chars().count() > 80 {
        return Default::default();
    }
    let (a, b) = s.split_once('(').unwrap_or((s, ""));
    let (a, b) = (norm(a), norm(b));
    if a.is_empty() { (norm(s), b) } else { (a, b) }
}

/// Role of each column in a header row, and how many were recognised.
fn detect(row: &Row) -> (Vec<Option<usize>>, usize) {
    let heads: Vec<(String, String)> = row.cells.iter().map(header).collect();
    let mut found: Vec<(usize, usize, usize)> = vec![];
    for (c, (h, _)) in heads.iter().enumerate().filter(|(_, h)| !h.0.is_empty()) {
        for (r, role) in ROLES.iter().enumerate() {
            if let Some(rank) = role.2.iter().position(|a| a == h) {
                found.push((rank, r, c));
            }
        }
    }
    found.sort();
    let mut out: Vec<Option<usize>> = vec![None; heads.len()];
    let mut used = vec![false; ROLES.len()];
    for (_, r, c) in found {
        if !used[r] && out[c].is_none() {
            used[r] = true;
            out[c] = Some(r);
        }
    }
    // Nothing matched exactly: the first header that mentions it ("Task / Activity", "Start (plan)").
    for (code, words) in [("name", &["task", "tarea", "activity", "actividad", "name", "nombre"][..]), ("start", &["start", "inicio", "comienzo"]), ("finish", &["finish", "end date", "fecha fin"])] {
        let r = role(code);
        if !used[r] {
            let hit = heads.iter().position(|(h, _)| words.iter().any(|w| h.split(' ').any(|x| x == *w) || (w.contains(' ') && h.contains(w))));
            if let Some(c) = hit.filter(|c| out[*c].is_none() && !COMPUTED.contains(&heads[*c].0.as_str())) {
                used[r] = true;
                out[c] = Some(r);
            }
        }
    }
    // A due date is the finish when there's no other.
    if !used[role("finish")] {
        if let Some(c) = out.iter().position(|x| *x == Some(role("deadline"))).filter(|c| !matches!(heads[*c].0.as_str(), "deadline" | "fecha limite" | "must finish by" | "limite")) {
            out[c] = Some(role("finish"));
        }
    }
    let n = out.iter().flatten().count();
    (out, n)
}

fn role(code: &str) -> usize {
    ROLES.iter().position(|r| r.0 == code).unwrap_or(0)
}

/// The best header row of a sheet: (row index, roles, score). It must name the tasks.
fn find_header(g: &Grid) -> Option<(usize, Vec<Option<usize>>, usize)> {
    let mut best: Option<(usize, Vec<Option<usize>>, usize)> = None;
    for (i, r) in g.rows.iter().take(60).enumerate() {
        let (roles, n) = detect(r);
        let named = roles.contains(&Some(role("name")));
        let filled = r.cells.iter().filter(|c| !c.is_empty()).count();
        if named && (n >= 2 || filled == 1) && best.as_ref().is_none_or(|b| n > b.2) {
            best = Some((i, roles, n));
        }
    }
    // A lone "Tasks" is a title unless it's the only thing above a list.
    best.filter(|(i, _, n)| *n >= 2 || (*i == 0 && g.rows.iter().all(|r| r.cells.iter().filter(|c| !c.is_empty()).count() <= 1)))
}

/// One row on its way to becoming a task.
#[derive(Default)]
struct Rec {
    row: usize,
    id: String,
    level: Option<usize>,
    wbs: String,
    parent: String,
    group: String,
    /// Outline of the row (or cell indent), and spaces before the name.
    indent: (usize, usize),
    /// A monday.com subitem.
    sub: bool,
    dur: Option<(i64, bool)>,
    work: Option<i64>,
    start: Option<(i64, bool)>,
    finish: Option<(i64, bool)>,
    links: String,
    next: String,
    who: String,
    /// Only a name in the row.
    bare: bool,
    heading: bool,
    t: Option<Task>,
}

impl Rec {
    fn heading(name: &str, dm: i64) -> Rec {
        Rec { heading: true, t: Some(Task::new(0, &clean(name), dm)), ..Default::default() }
    }
}

fn percent_of(v: &Val, fractions: bool) -> Option<f64> {
    match v {
        Val::Pct(n) => Some(*n),
        Val::Num(n) => Some(if fractions { n * 100.0 } else { *n }),
        Val::Bool(b) => Some(if *b { 100.0 } else { 0.0 }),
        Val::Date(_) => Some(100.0),
        Val::Text(s) => match yes(s) {
            Some(b) if number(s).is_none() => Some(if b { 100.0 } else { 0.0 }),
            _ if s.contains('%') => number(s),
            _ => match number(s) {
                Some(n) => Some(if fractions { n * 100.0 } else { n }),
                None if done_word(s) || date(s).is_some() => Some(100.0),
                None => None,
            },
        },
        Val::Empty => None,
    }
}

fn done_word(s: &str) -> bool {
    matches!(norm(s).as_str(), "done" | "complete" | "completed" | "closed" | "finished" | "resolved" | "hecho" | "hecha" | "listo" | "lista" | "completado" | "completada" | "completo" | "terminado" | "terminada" | "cerrado" | "cerrada" | "finalizado" | "finalizada")
}

fn constraint_of(s: &str) -> Option<&'static str> {
    let n = norm(s);
    Some(match n.as_str() {
        "asap" | "as soon as possible" | "lo antes posible" => "asap",
        "alap" | "as late as possible" | "lo mas tarde posible" => "alap",
        "snet" | "start no earlier than" | "no comenzar antes del" | "no comenzar antes de" => "snet",
        "snlt" | "start no later than" | "no comenzar despues del" | "no comenzar despues de" => "snlt",
        "fnet" | "finish no earlier than" | "no finalizar antes del" | "no finalizar antes de" => "fnet",
        "fnlt" | "finish no later than" | "no finalizar despues del" | "no finalizar despues de" => "fnlt",
        "mso" | "must start on" | "debe comenzar el" => "mso",
        "mfo" | "must finish on" | "debe finalizar el" => "mfo",
        _ => return None,
    })
}

fn constraint_words(c: &Constraint) -> &'static str {
    match c {
        Constraint::Asap => "As soon as possible",
        Constraint::Alap => "As late as possible",
        Constraint::Snet(_) => "Start no earlier than",
        Constraint::Snlt(_) => "Start no later than",
        Constraint::Fnet(_) => "Finish no earlier than",
        Constraint::Fnlt(_) => "Finish no later than",
        Constraint::Mso(_) => "Must start on",
        Constraint::Mfo(_) => "Must finish on",
    }
}

fn priority_of(v: &Val) -> Option<u32> {
    match v {
        Val::Num(n) if *n > 10.0 && *n <= 1000.0 => Some(*n as u32),
        Val::Text(s) => match norm(s).as_str() {
            "highest" | "urgent" | "critical" | "urgente" | "critica" | "muy alta" => Some(900),
            "high" | "important" | "alta" | "importante" => Some(700),
            "medium" | "normal" | "media" => Some(500),
            "low" | "baja" => Some(300),
            "lowest" | "muy baja" => Some(100),
            _ => number(s).filter(|n| *n > 10.0 && *n <= 1000.0).map(|n| n as u32),
        },
        _ => None,
    }
}

/// A person's or material's name without the characters the `.plan` format gives a meaning.
pub fn person(s: &str) -> String {
    clean(&s.replace([',', '[', ']'], " ")).split_whitespace().collect::<Vec<_>>().join(" ")
}

/// `Ana, Bo[50%]; Cement[20 bags]`, one per line, or separated by semicolons.
pub fn people(s: &str) -> Vec<Assign> {
    let mut parts: Vec<String> = vec![String::new()];
    let mut depth = 0;
    let semi = s.contains(';') || s.contains('\n');
    for c in s.chars() {
        match c {
            '[' => depth += 1,
            ']' => depth -= 1,
            _ => {}
        }
        if depth <= 0 && (c == ';' || c == '\n' || c == '|' || (c == ',' && !semi)) {
            parts.push(String::new());
        } else if let Some(p) = parts.last_mut() {
            p.push(c);
        }
    }
    let mut out: Vec<Assign> = vec![];
    for p in parts.iter().map(|p| p.trim()).filter(|p| !p.is_empty()) {
        let (name, inner) = p.split_once('[').map_or((p, ""), |(a, b)| (a, b.trim_end_matches(']').trim()));
        let name = person(name);
        if name.is_empty() || out.iter().any(|a| a.name == name) {
            continue;
        }
        let exact = parse_who(&format!("{name}[{}]", clean(inner))).ok().and_then(|v| v.into_iter().next());
        out.push(match (inner, exact) {
            ("", _) => Assign::person(&name, 100),
            (_, Some(a)) => a,
            // "20 bags"
            _ => match number(inner).or_else(|| inner.split(' ').next().and_then(number)).filter(|n| *n >= 0.0) {
                Some(n) if inner.contains('%') => Assign::person(&name, (n.round() as u32).clamp(1, 1000)),
                Some(n) => Assign { amount: n, form: Form::Qty, ..Assign::person(&name, 100) },
                None => Assign::person(&name, 100),
            },
        });
    }
    out
}

/// Turns the tables of a file into a project.
pub fn import(grids: &[Grid], opt: &Options, stem: &str, format: &'static str) -> Result<Imported, String> {
    let mut notes: Vec<Note> = vec![];
    // ---------- which sheet, which row ----------
    let find = |n: &str| grids.iter().position(|g| norm(&g.name) == norm(n));
    let heads: Vec<_> = grids.iter().map(find_header).collect();
    let pick = match &opt.sheet {
        Some(s) => find(s).ok_or_else(|| format!("there's no sheet called “{s}” in this file (it has {})", grids.iter().map(|g| g.name.as_str()).collect::<Vec<_>>().join(", ")))?,
        None => {
            let side = |g: &Grid| matches!(norm(&g.name).as_str(), "resources" | "recursos" | "assignments" | "asignaciones" | "summary" | "resource table" | "assignment table" | "resource table1" | "assignment table1");
            let score = |i: usize| heads[i].as_ref().map_or((0, 0, 0), |h| (!side(&grids[i]) as usize, h.2, grids[i].rows.len()));
            (0..grids.len()).rev().max_by_key(|&i| (score(i), grids[i].rows.len().min(1))).ok_or("the file has no sheets with data")?
        }
    };
    let g = &grids[pick];
    if g.rows.is_empty() {
        return Err(if grids.len() > 1 { format!("the sheet “{}” is empty", g.name) } else { "the file is empty: there are no tasks to import".into() });
    }
    let width = g.rows.iter().map(|r| r.cells.len()).max().unwrap_or(0);
    let head: Option<(usize, Vec<Option<usize>>)> = match opt.header {
        Some(n) => {
            let i = g.rows.iter().position(|r| r.num == n).ok_or(format!("row {n} is empty, so it can't be the header row"))?;
            Some((i, detect(&g.rows[i]).0))
        }
        None => heads[pick].clone().map(|(i, r, _)| (i, r)),
    };
    let mut cols: Vec<Column> = vec![];
    let mut roles: Vec<Option<usize>>;
    let (first, headless) = match head {
        Some((i, r)) => {
            roles = r;
            roles.resize(width, None);
            for (c, v) in g.rows[i].cells.iter().enumerate() {
                let label = if matches!(v, Val::Date(_)) { String::new() } else { v.text() };
                cols.push(Column { index: c, header: label, role: String::new(), sample: vec![] });
            }
            (i + 1, false)
        }
        // A plain list of names is a fine start for a plan.
        None => {
            roles = vec![None; width];
            let texts = |c: usize| g.rows.iter().filter(|r| matches!(r.cells.get(c), Some(Val::Text(s)) if s.contains(char::is_alphabetic) && date(s).is_none())).count();
            let c = (0..width).max_by_key(|&c| (texts(c), std::cmp::Reverse(c))).filter(|&c| texts(c) > 0).ok_or("no task names were found: the table needs a header row with a column such as “Task”, “Name” or “Tarea”")?;
            if opt.columns.is_empty() && width > 1 && g.rows.iter().filter(|r| r.cells.iter().filter(|c| !c.is_empty()).count() > 1).count() * 2 > g.rows.len() {
                notes.push(Note::plain("table-headless"));
            }
            if opt.columns.is_empty() {
                roles[c] = Some(role("name"));
            }
            (0, true)
        }
    };
    while cols.len() < width {
        cols.push(Column { index: cols.len(), header: String::new(), role: String::new(), sample: vec![] });
    }
    // ---------- what the person chose ----------
    let mut forced: HashMap<usize, &str> = HashMap::new();
    for (key, code) in &opt.columns {
        let c = key.parse::<usize>().ok().filter(|c| *c < width).or_else(|| cols.iter().position(|x| !x.header.is_empty() && norm(&x.header) == norm(key)));
        let c = c.ok_or_else(|| format!("there's no column “{key}” in this table"))?;
        roles[c] = None;
        if let Some(r) = ROLES.iter().position(|r| r.0 == code) {
            roles.iter_mut().filter(|x| **x == Some(r)).for_each(|x| *x = None);
            roles[c] = Some(r);
        }
        forced.insert(c, code);
    }
    let col = |code: &str| roles.iter().position(|r| *r == Some(role(code)));
    let name_col = col("name").ok_or("choose which column has the task names")?;
    let hint = |code: &str| col(code).map(|c| header(&Val::Text(cols[c].header.clone()))).map(|(a, b)| format!("{a} {b}")).unwrap_or_default();
    let head_names: Vec<String> = cols.iter().map(|c| norm(&c.header)).collect();
    let body = &g.rows[first..];

    // ---------- the working week, if the file says so ----------
    let mut p = Project { name: stem.to_string(), start: 0, ..Default::default() };
    let own = grids.iter().find(|x| x.name == "Summary").is_some_and(|x| read_summary(x, &mut p));

    // ---------- dates: day/month or month/day ----------
    let date_cols: Vec<usize> = ["start", "finish", "deadline", "constraint_date", "actual_start", "actual_finish", "baseline_start", "baseline_finish"].iter().filter_map(|r| col(r)).collect();
    let raw = |r: &Row, c: usize| match r.cells.get(c) {
        Some(Val::Text(s)) => date(s),
        _ => None,
    };
    let mut written: Vec<RawDate> = vec![];
    let mut pairs = vec![];
    for r in body {
        written.extend(date_cols.iter().filter_map(|&c| raw(r, c)));
        if let (Some(a), Some(b)) = (col("start").and_then(|c| raw(r, c)), col("finish").and_then(|c| raw(r, c))) {
            pairs.push((a, b));
        }
    }
    let spanish = cols.iter().any(|c| c.header.contains(['á', 'é', 'í', 'ó', 'ú', 'ñ'])) || head_names.iter().any(|h| ["tarea", "nombre", "inicio", "comienzo", "fin", "fecha inicio", "fecha fin", "actividad", "responsable"].contains(&h.as_str()));
    let (guess, sure) = day_first(&written, &pairs, spanish);
    let dmy = opt.day_first.unwrap_or(guess);
    let unclear_dates = opt.day_first.is_none() && !sure && written.iter().any(RawDate::unclear);
    if unclear_dates {
        let d = written.iter().find(|d| d.unclear()).and_then(|d| d.day(dmy)).unwrap_or(0);
        let (_, m, day) = civil_from_days(d);
        notes.push(Note::new(if dmy { "table-dates-dmy" } else { "table-dates-mdy" }, vec![(if dmy { format!("{day}/{m}") } else { format!("{m}/{day}") }).into(), fmt_date(d).into()]));
    }
    let mut unread_dates = 0;
    let mut when = |r: &Row, c: Option<usize>| -> Option<(i64, bool)> {
        let v = r.cells.get(c?)?;
        let got = match v {
            Val::Date(t) => Some((*t, t.rem_euclid(DAY) != 0)),
            Val::Text(s) => date(s).and_then(|d| Some((d.day(dmy)? * DAY + d.time.unwrap_or(0), d.time.is_some()))),
            // A date typed into a column formatted as a number.
            Val::Num(n) if (30_000.0..80_000.0).contains(n) => Some((((n - 25_569.0) * 1440.0).round() as i64, n.fract() != 0.0)),
            _ => None,
        };
        if got.is_none() && !v.is_empty() && !matches!(norm(&v.text()).as_str(), "na" | "n a" | "nod" | "tbd" | "none" | "") {
            unread_dates += 1;
        }
        got.filter(|(t, _)| (0..=121_000 * DAY).contains(t))
    };

    // ---------- rows ----------
    let fractions = {
        let v: Vec<f64> = col("percent").map(|c| body.iter().filter_map(|r| match r.cells.get(c) {
            Some(Val::Num(n)) => Some(*n),
            Some(Val::Text(s)) if !s.contains('%') => number(s),
            _ => None,
        }).collect()).unwrap_or_default();
        !v.is_empty() && v.iter().all(|x| *x <= 1.0) && v.iter().any(|x| *x > 0.0)
    };
    let dm = p.day_minutes;
    let in_hours = |h: &str| h.split(' ').any(|w| matches!(w, "hours" | "horas" | "hrs" | "h" | "hour"));
    let dur_unit = {
        let h = hint("duration");
        if in_hours(&h) { 60.0 } else if h.contains("week") || h.contains("semana") { dm as f64 * 5.0 } else { dm as f64 }
    };
    let work_unit = { let h = hint("work"); if h.contains("days") || h.contains("dias") { dm as f64 } else { 60.0 } };
    let mut field_cols: Vec<usize> = vec![];
    let mut left_out: Vec<String> = vec![];
    for c in 0..width {
        let filled = || body.iter().any(|r| r.cells.get(c).is_some_and(|v| !v.is_empty()));
        if roles[c].is_some() || matches!(forced.get(&c), Some(&"ignore")) {
            continue;
        }
        let label = clean_field(&cols[c].header);
        if forced.get(&c) == Some(&"field") || (!label.is_empty() && !headless && !COMPUTED.contains(&header(&Val::Text(cols[c].header.clone())).0.as_str()) && filled()) {
            if field_cols.len() < 40 {
                field_cols.push(c);
            } else {
                left_out.push(label);
            }
        }
    }
    let mut recs: Vec<Rec> = vec![];
    let mut sub: Option<Vec<Option<usize>>> = None;
    let mut nameless = 0;
    let mut odd_durations = 0;
    // monday.com and others put a group's name above its own copy of the header.
    if !headless && first >= 2 {
        let r = &g.rows[first - 2];
        let repeated = body.iter().any(|x| x.cells.get(name_col).is_some_and(|v| norm(&v.text()) == head_names[name_col]));
        if repeated && r.cells.iter().filter(|c| !c.is_empty()).count() == 1 {
            recs.push(Rec::heading(&r.cells.iter().map(Val::text).collect::<String>(), dm));
        }
    }
    let base = if headless { 0 } else { g.rows[first - 1].num };
    for r in body {
        let filled = r.cells.iter().filter(|c| !c.is_empty()).count();
        if filled == 0 {
            continue;
        }
        let same = |c: usize| r.cells.get(c).is_some_and(|v| norm(&v.text()) == head_names[c]);
        if !headless && same(name_col) && (0..width).filter(|&c| roles[c].is_some() && same(c)).count() >= 2.min(roles.iter().flatten().count()) {
            if let Some(l) = recs.last_mut().filter(|l| l.bare) {
                l.heading = true;
            }
            sub = None;
            continue;
        }
        let lead = r.cells.iter().find(|c| !c.is_empty()).map(|c| norm(&c.text())).unwrap_or_default();
        if matches!(lead.as_str(), "subitems" | "subelementos") && filled > 1 {
            sub = Some(detect(r).0);
            continue;
        }
        let main = r.cells.get(name_col).is_none_or(Val::is_empty);
        if !main {
            sub = None;
        }
        let map: &[Option<usize>] = sub.as_deref().unwrap_or(&roles);
        let at = |code: &str| map.iter().position(|x| *x == Some(role(code)));
        let cell = |code: &str| at(code).and_then(|c| r.cells.get(c)).unwrap_or(&Val::Empty);
        let (name, lead) = if headless {
            let i = r.cells.iter().position(|c| !c.is_empty()).unwrap_or(0);
            if width > 1 && i > name_col { (r.cells[i].text(), i - name_col) } else { (r.cells.get(name_col).map(Val::text).unwrap_or_default(), 0) }
        } else {
            (cell("name").text(), 0)
        };
        let name = clean(&name).split_whitespace().collect::<Vec<_>>().join(" ");
        if name.is_empty() {
            nameless += 1;
            continue;
        }
        let spaces = match r.cells.get(name_col) {
            Some(Val::Text(s)) => s.chars().take_while(|c| *c == ' ' || *c == '\t' || *c == '\u{a0}').map(|c| if c == '\t' { 4 } else { 1 }).sum(),
            _ => 0,
        };
        let mut t = Task::new(0, &name, dm);
        t.note = clean(&cell("note").text());
        t.priority = priority_of(cell("priority")).unwrap_or(500);
        let status = cell("status").text();
        t.pct = percent_of(cell("percent"), fractions).unwrap_or(if done_word(&status) { 100.0 } else { 0.0 }).clamp(0.0, 100.0).round() as u8;
        t.cost = cell("cost").num().unwrap_or(0.0).max(0.0);
        t.actual_cost = cell("actual_cost").num().filter(|c| *c > 0.0);
        t.deadline = when(r, at("deadline")).map(|d| d.0.div_euclid(DAY));
        t.actual_start = when(r, at("actual_start")).map(|d| d.0);
        t.actual_finish = when(r, at("actual_finish")).map(|(d, exact)| if exact { d } else { d + 17 * 60 });
        if let (Some(s), Some(f)) = (when(r, at("baseline_start")), when(r, at("baseline_finish"))) {
            t.baselines[0] = Some(Baseline { start: s.0, finish: if f.1 { f.0 } else { f.0 + 17 * 60 }, cost: 0.0, work: 0 });
        }
        let cdate = when(r, at("constraint_date"));
        if let Some(c) = constraint_of(&cell("constraint").text()) {
            let ends = matches!(c, "fnet" | "fnlt" | "mfo");
            t.constraint = Constraint::from_code(c, cdate.map(|(d, exact)| if ends && !exact { d + 17 * 60 } else { d })).unwrap_or(Constraint::Asap);
        } else if let Some((d, _)) = cdate {
            t.constraint = Constraint::Snet(d);
        }
        t.inactive = cell("active").yes() == Some(false);
        if norm(&cell("mode").text()).contains("manual") {
            t.manual = Some(0);
        }
        let length = |v: &Val, unit: f64| match v {
            Val::Num(n) if *n >= 0.0 && *n * unit <= 1e10 => Some(((n * unit).round() as i64, false)),
            Val::Text(s) => duration(s, dm, unit),
            _ => None,
        };
        let dur = length(cell("duration"), dur_unit);
        odd_durations += (dur.is_none() && !cell("duration").is_empty()) as usize;
        let dur = if cell("milestone").yes() == Some(true) { Some((0, false)) } else { dur };
        if sub.is_none() {
            for &c in &field_cols {
                if let Some(v) = r.cells.get(c).filter(|v| !v.is_empty()) {
                    t.fields.push((clean_field(&cols[c].header), clean(&v.text())));
                }
            }
        }
        if !status.is_empty() {
            t.fields.push(("Status".into(), clean(&status)));
        }
        let start = when(r, at("start"));
        let finish = when(r, at("finish"));
        let level = cell("level").num().filter(|n| (0.0..1000.0).contains(n)).map(|n| n as usize);
        recs.push(Rec {
            row: r.num - base,
            id: if sub.is_some() { String::new() } else { cell("id").text() },
            level: if at("level").is_some() { level } else { None },
            wbs: cell("wbs").text(),
            parent: cell("parent").text(),
            group: cell("group").text(),
            dur,
            work: length(cell("work"), work_unit).map(|w| w.0).filter(|w| *w > 0),
            start,
            finish,
            links: cell("predecessors").text(),
            next: if col("predecessors").is_none() { cell("successors").text() } else { String::new() },
            who: cell("resources").text(),
            bare: filled == 1,
            sub: sub.is_some(),
            heading: false,
            indent: if sub.is_some() { (0, 0) } else { (r.indent + lead, spaces) },
            t: Some(t),
        });
    }
    if recs.is_empty() {
        return Err(format!("no tasks were found under the header row{}", if grids.len() > 1 { format!(" of “{}”", g.name) } else { String::new() }));
    }
    // Row 0 of a Microsoft Project export is the project itself.
    if recs.len() > 1 && recs[0].id == "0" && recs[0].level.unwrap_or(0) == 0 && recs[1..].iter().all(|r| r.level != Some(0)) {
        p.name = recs[0].t.take().map(|t| t.name).unwrap_or_default();
        recs.remove(0);
    }

    // ---------- the outline ----------
    let dotted = |s: &str| !s.is_empty() && s.trim_end_matches('.').split('.').all(|x| !x.is_empty() && x.len() < 8 && x.bytes().all(|b| b.is_ascii_digit()));
    let n = recs.len();
    let mut levels = vec![0usize; n];
    let mut order: Vec<usize> = (0..n).collect();
    let mut grouped = false;
    if recs.iter().any(|r| r.level.is_some_and(|l| l > 0)) {
        let mut last = 0;
        let low = recs.iter().filter_map(|r| r.level).min().unwrap_or(0);
        for (l, r) in levels.iter_mut().zip(&recs) {
            last = r.level.map_or(last, |x| x - low);
            *l = last;
        }
        grouped = true;
    } else if recs.iter().any(|r| !r.parent.is_empty()) {
        let mut by: HashMap<String, usize> = HashMap::new();
        for (i, r) in recs.iter().enumerate() {
            if let Some(t) = &r.t {
                by.entry(norm(&t.name)).or_insert(i);
            }
        }
        for (i, r) in recs.iter().enumerate().filter(|(_, r)| !r.id.is_empty()) {
            by.insert(norm(&r.id), i);
        }
        let mut kids: Vec<Vec<usize>> = vec![vec![]; n];
        let mut roots = vec![];
        let mut lost = 0;
        for (i, r) in recs.iter().enumerate() {
            match by.get(&norm(&r.parent)).filter(|j| **j != i && !r.parent.is_empty()) {
                Some(&j) => kids[j].push(i),
                None => {
                    lost += !r.parent.is_empty() as usize;
                    roots.push(i);
                }
            }
        }
        order.clear();
        let mut seen = vec![false; n];
        // A second round picks up tasks that are each other's parents.
        for start in [roots, (0..n).collect()] {
            for r in start {
                let mut stack = vec![(r, 0)];
                while let Some((i, l)) = stack.pop() {
                    if !std::mem::replace(&mut seen[i], true) {
                        levels[i] = l;
                        order.push(i);
                        stack.extend(kids[i].iter().rev().map(|&k| (k, l + 1)));
                    }
                }
            }
        }
        if lost > 0 {
            notes.push(Note::new("table-no-parent", vec![lost.into()]));
        }
    } else if recs.iter().filter(|r| dotted(&r.wbs)).count() * 2 > n && recs.iter().any(|r| r.wbs.trim_end_matches('.').contains('.')) {
        let depth = |r: &Rec| dotted(&r.wbs).then(|| r.wbs.trim_end_matches('.').split('.').count());
        let low = recs.iter().filter_map(depth).min().unwrap_or(1);
        let mut last = 0;
        for (l, r) in levels.iter_mut().zip(&recs) {
            last = depth(r).map_or(last, |d| d - low);
            *l = last;
        }
        grouped = true;
    } else if recs.iter().any(|r| r.indent != recs[0].indent) {
        // The indent of the rows, or spaces before the names. Any step counts as one level.
        let by_row = recs.iter().any(|r| r.indent.0 != recs[0].indent.0);
        let mut stack: Vec<usize> = vec![];
        for (l, r) in levels.iter_mut().zip(&recs) {
            let v = if by_row { r.indent.0 } else { r.indent.1 };
            while stack.last().is_some_and(|s| *s >= v) {
                stack.pop();
            }
            *l = stack.len();
            stack.push(v);
        }
        grouped = true;
    } else if recs.iter().any(|r| r.sub || r.heading) {
        let mut under = 0;
        for i in 0..n {
            if recs[i].heading {
                under = 1;
            } else {
                levels[i] = under + recs[i].sub as usize;
            }
        }
        grouped = true;
    } else if !headless && !recs.iter().any(|r| !r.group.is_empty()) && recs[0].bare && n > 2 {
        // Rows with only a name above rows with dates: phases, as people write them by hand.
        let dated = |r: &Rec| r.dur.is_some() || r.start.is_some() || r.finish.is_some();
        let fine = (0..n).all(|i| if recs[i].bare { recs.get(i + 1).is_some_and(dated) } else { dated(&recs[i]) });
        if fine {
            for i in 0..n {
                recs[i].heading = recs[i].bare;
                levels[i] = !recs[i].bare as usize;
            }
            grouped = true;
            let k = recs.iter().filter(|r| r.heading).count();
            notes.push(Note::new("table-rows-phases", vec![k.into()]));
        }
    }
    let group_name = col("group").map(|c| clean_field(&cols[c].header)).unwrap_or_default();
    if recs.iter().any(|r| !r.group.is_empty()) {
        if grouped {
            for r in recs.iter_mut().filter(|r| !r.group.is_empty()) {
                let v = clean(&r.group);
                if let Some(t) = &mut r.t {
                    t.fields.push((group_name.clone(), v));
                }
            }
        } else {
            // One phase per section, in the order they appear; subtasks stay with their task.
            let mut names: Vec<String> = vec![];
            let mut index: HashMap<String, usize> = HashMap::new();
            let mut parts: Vec<Vec<usize>> = vec![vec![]];
            let mut now = 0;
            for &i in &order {
                if levels[i] == 0 {
                    let k = norm(&recs[i].group);
                    now = if k.is_empty() { 0 } else {
                        *index.entry(k).or_insert_with(|| {
                            names.push(clean(&recs[i].group));
                            parts.push(vec![]);
                            names.len()
                        })
                    };
                }
                parts[now].push(i);
            }
            order.clear();
            for (k, part) in parts.into_iter().enumerate() {
                if k > 0 {
                    order.push(recs.len());
                    levels.push(0);
                    recs.push(Rec::heading(&names[k - 1], dm));
                    part.iter().for_each(|&i| levels[i] += 1);
                }
                order.extend(part);
            }
            notes.push(Note::new("table-grouped", vec![names.len().into(), cols[col("group").unwrap_or(0)].header.as_str().into()]));
        }
    }
    let mut slots: Vec<Option<Rec>> = recs.into_iter().map(Some).collect();
    let mut recs: Vec<Rec> = vec![];
    for &i in &order {
        if let Some(mut r) = slots[i].take() {
            if let Some(t) = &mut r.t {
                t.level = levels[i];
            }
            recs.push(r);
        }
    }

    // ---------- ids and links ----------
    let ids: Vec<Option<u32>> = recs.iter().map(|r| r.id.parse::<u32>().ok().filter(|i| *i > 0)).collect();
    let unique: HashSet<u32> = ids.iter().flatten().copied().collect();
    let with_id = recs.iter().filter(|r| !r.id.is_empty()).count();
    let keep_ids = with_id > 0 && unique.len() == with_id && ids.iter().flatten().all(|i| *i < 1_000_000_000);
    let mut next = if keep_ids { unique.iter().max().copied().unwrap_or(0) } else { 0 };
    let id_name = col("id").map(|c| clean_field(&cols[c].header)).unwrap_or_default();
    let words = recs.iter().any(|r| r.id.contains(char::is_alphabetic));
    let mut tasks: Vec<Task> = Vec::with_capacity(recs.len());
    for (r, id) in recs.iter_mut().zip(&ids) {
        let mut t = r.t.take().unwrap_or_else(|| Task::new(0, "Untitled", dm));
        t.id = match id {
            Some(i) if keep_ids => *i,
            _ => {
                next += 1;
                next
            }
        };
        if words && !r.id.is_empty() {
            // Keys like PRJ-12 are how people find the task in the other program.
            t.fields.push((id_name.clone(), clean(&r.id)));
        }
        tasks.push(t);
    }
    p.tasks = tasks;
    p.normalize();
    let mut by_id: HashMap<String, usize> = HashMap::new();
    let mut by_wbs: HashMap<String, usize> = HashMap::new();
    let mut by_name: HashMap<String, usize> = HashMap::new();
    let mut by_row: HashMap<String, usize> = HashMap::new();
    for (i, r) in recs.iter().enumerate() {
        by_name.entry(norm(&p.tasks[i].name)).or_insert(i);
        if !r.id.is_empty() {
            by_id.entry(norm(&r.id)).or_insert(i);
        }
        if !r.wbs.is_empty() {
            by_wbs.entry(norm(r.wbs.trim_end_matches('.'))).or_insert(i);
        }
        if with_id == 0 && r.row > 0 {
            by_row.insert(r.row.to_string(), i);
        }
    }
    let use_wbs = with_id == 0 && recs.iter().any(|r| !r.wbs.is_empty()) && recs.iter().any(|r| links(&r.links, dm).iter().any(|l| dotted(&l[0].target) && l[0].target.contains('.')));
    let look = |s: &str| {
        let k = norm(s);
        let row = || by_row.get(&k).copied();
        by_id.get(&k).copied().or_else(|| if use_wbs { None } else { row() }).or_else(|| by_wbs.get(&k).copied()).or_else(row).or_else(|| by_name.get(&k).copied())
    };
    let mut lost: Vec<String> = vec![];
    for i in 0..recs.len() {
        for (text, back) in [(std::mem::take(&mut recs[i].links), false), (std::mem::take(&mut recs[i].next), true)] {
            if text.is_empty() {
                continue;
            }
            // The whole cell may be one name with commas of its own.
            let ways = if look(&text).is_some() { vec![vec![RawLink { target: text, kind: Link::FS, lag: 0, elapsed: false, pct: None }]] } else { links(&text, dm) };
            for w in ways {
                let Some((j, l)) = w.iter().find_map(|l| Some((look(&l.target)?, l))) else {
                    lost.push(w[0].target.clone());
                    continue;
                };
                let (to, from) = if back { (j, i) } else { (i, j) };
                let id = p.tasks[from].id;
                if to != from && !p.tasks[to].deps.iter().any(|d| d.id == id) {
                    p.tasks[to].deps.push(Dep { id, kind: l.kind, lag: l.lag, elapsed: l.elapsed, pct: l.pct });
                }
            }
        }
    }
    if !lost.is_empty() {
        notes.push(Note::new("table-links-missing", vec![lost.len().into(), sample(&lost)]));
    }

    // ---------- people ----------
    if let Some(r) = grids.iter().enumerate().find(|(i, x)| *i != pick && matches!(norm(&x.name).as_str(), "resources" | "recursos" | "resource table" | "resource table1")) {
        read_people(r.1, &mut p);
    }
    let mut known: HashSet<String> = p.resources.iter().map(|r| r.name.clone()).collect();
    for i in 0..recs.len() {
        let who = people(&recs[i].who);
        for a in &who {
            if known.insert(a.name.clone()) {
                let mut r = Resource::new(&a.name);
                r.kind = match a.form {
                    Form::Pct => ResKind::Work,
                    Form::Qty => ResKind::Material,
                    Form::Money => ResKind::Cost,
                };
                p.resources.push(r);
            }
        }
        p.tasks[i].who = who;
    }
    if recs.iter().all(|r| r.who.is_empty()) {
        if let Some(a) = grids.iter().find(|x| matches!(norm(&x.name).as_str(), "assignment table" | "assignment table1" | "assignments" | "asignaciones")) {
            read_assignments(a, &mut p, &by_name);
        }
    }

    // ---------- dates and durations ----------
    let summary = p.summary_flags();
    if !own {
        guess_week(&recs, &summary, &mut p, &mut notes);
    }
    let first_day = recs.iter().zip(&p.tasks).flat_map(|(r, t)| [r.start.map(|s| s.0), r.finish.map(|s| s.0).filter(|_| r.start.is_none()), t.actual_start]).flatten().min().map(|t| t.div_euclid(DAY));
    p.start = match (own.then_some(p.start), first_day) {
        (Some(a), Some(b)) => a.min(b),
        (a, b) => a.or(b).unwrap_or_else(crate::today),
    };
    let cal = p.calendar()?;
    let (mut only_due, mut pinned, mut fixed, mut backwards) = (0, 0, 0, 0);
    for (i, r) in recs.iter_mut().enumerate() {
        let t = &mut p.tasks[i];
        if summary[i] {
            t.manual = None;
            continue;
        }
        let mut f = r.finish.map(|(f, exact)| if exact { f } else { f + DAY });
        if let (Some((s, _)), Some(e)) = (r.start, f) {
            if e < s {
                backwards += 1;
                f = None;
                r.finish = None;
            }
        }
        if let Some((d, e)) = r.dur {
            (t.dur, t.elapsed) = (d, e);
        }
        match (r.start, f) {
            (Some((s, _)), Some(f)) if r.dur.is_none() => {
                let w = cal.work_between(s, f);
                if w > 0 {
                    t.dur = w;
                } else if f == s {
                    t.dur = 0;
                } else {
                    // Entirely on days off: only calendar time can keep it there.
                    (t.dur, t.elapsed, t.manual) = ((f - s).max(1), true, Some(s));
                    fixed += 1;
                }
            }
            (None, Some(f)) => {
                let len = if t.elapsed { t.dur } else { t.dur.max(1) };
                let s = if t.elapsed { f - len } else if r.dur.is_some_and(|d| d.0 == 0) { f - DAY } else { cal.sub(f, len) };
                r.start = Some((s.max(p.start * DAY), true));
                only_due += r.dur.is_none() as usize;
                if r.dur.is_none() {
                    t.deadline = t.deadline.or(Some((f - 1).div_euclid(DAY)));
                }
            }
            _ => {}
        }
        if t.manual == Some(0) {
            t.manual = r.start.map(|s| if s.1 { s.0 } else { cal.next_work(s.0) });
        }
    }
    // A listed start later than what the links ask for was somebody's decision: keep it.
    let parents = p.parents();
    let at: HashMap<u32, usize> = p.tasks.iter().enumerate().map(|(i, t)| (t.id, i)).collect();
    let listed_end = |j: usize| recs[j].finish.map(|(f, e)| if e { f } else { f + DAY }).or_else(|| recs[j].start.filter(|_| !summary[j]).map(|s| cal.add(cal.next_work(s.0), p.tasks[j].dur)));
    let mut pins: Vec<(usize, i64)> = vec![];
    let any_links = p.tasks.iter().any(|t| !t.deps.is_empty());
    for (i, r) in recs.iter().enumerate() {
        let t = &p.tasks[i];
        let Some((s, exact)) = r.start.filter(|_| !summary[i] && t.manual.is_none() && t.actual_start.is_none() && t.constraint == Constraint::Asap) else { continue };
        let mut earliest = Some(cal.next_work(p.start * DAY));
        let mut up = Some(i);
        while let Some(j) = up {
            for d in &p.tasks[j].deps {
                let from = at.get(&d.id).copied();
                let e = from.and_then(|k| {
                    let lag = d.pct.map_or(d.lag, |x| p.tasks[k].dur * x as i64 / 100);
                    let shift = |x: i64| if d.elapsed { x + lag } else if lag >= 0 { cal.add(x, lag) } else { cal.sub(x, -lag) };
                    Some(match d.kind {
                        Link::FS => shift(listed_end(k)?),
                        Link::SS => shift(recs[k].start?.0),
                        Link::FF => cal.sub(shift(listed_end(k)?), t.dur.max(0)),
                        Link::SF => cal.sub(shift(recs[k].start?.0), t.dur.max(0)),
                    })
                });
                earliest = match (earliest, e) {
                    (Some(a), Some(b)) => Some(a.max(b)),
                    // The other task has no dates: nothing to compare with.
                    _ => None,
                };
            }
            up = parents[j];
        }
        let Some(e) = earliest else { continue };
        // A milestone stays at the end of the day before; work moves on to the next morning.
        let (want, have) = if t.dur == 0 { (s, e) } else { (cal.next_work(s), cal.next_work(e)) };
        if if exact { want > have } else { want.div_euclid(DAY) > have.div_euclid(DAY) } {
            pins.push((i, if exact { s } else { s.div_euclid(DAY) * DAY }));
        }
    }
    for (i, s) in pins {
        p.tasks[i].constraint = Constraint::Snet(s);
        pinned += 1;
    }
    if backwards > 0 {
        notes.push(Note::new("table-backwards", vec![backwards.into()]));
    }
    if fixed > 0 {
        notes.push(Note::new("table-days-off", vec![fixed.into()]));
    }
    if only_due > 0 {
        notes.push(Note::new("table-only-due", vec![only_due.into()]));
    }
    let dated = recs.iter().any(|r| r.start.is_some());
    if !dated {
        notes.push(Note::new("table-no-dates", vec![fmt_date(p.start).into()]));
    } else if !any_links && pinned > 0 {
        notes.push(Note::new("table-dates-kept", vec![pinned.into()]));
    } else if pinned > 0 {
        notes.push(Note::new("dates-later", vec![pinned.into()]));
    }
    if unread_dates > 0 {
        notes.push(Note::new("table-unread-dates", vec![unread_dates.into()]));
    }
    if odd_durations > 0 {
        notes.push(Note::new("table-unread-durations", vec![odd_durations.into()]));
    }
    if nameless > 0 {
        notes.push(Note::new("table-nameless", vec![nameless.into()]));
    }

    // ---------- work and money ----------
    let mut shares = 0;
    for (i, r) in recs.iter().enumerate() {
        let t = &mut p.tasks[i];
        let Some(w) = r.work.filter(|_| !summary[i]) else { continue };
        let folk = t.who.iter().filter(|a| a.form == Form::Pct).count() as i64;
        if r.dur.is_none() && (r.start.is_none() || r.finish.is_none()) {
            t.dur = if folk > 1 { w / folk } else { w };
        } else if folk > 0 && t.dur > 0 && !t.elapsed && t.who.iter().all(|a| a.form != Form::Pct || (a.units == 100 && !a.detailed())) {
            let u = (w * 100 + t.dur * folk / 2) / (t.dur * folk);
            if u != 100 && (1..=1000).contains(&u) {
                t.who.iter_mut().filter(|a| a.form == Form::Pct).for_each(|a| (a.units, a.amount) = (u as u32, u as f64));
                shares += 1;
            }
        }
    }
    if shares > 0 {
        notes.push(Note::new("table-shares", vec![shares.into()]));
    }
    // A summary's total repeats its tasks' costs.
    let mut has_cost = vec![false; p.tasks.len()];
    for i in (0..p.tasks.len()).rev() {
        if summary[i] && has_cost[i] {
            p.tasks[i].cost = 0.0;
        }
        if let Some(j) = parents[i] {
            has_cost[j] |= has_cost[i] || p.tasks[i].cost > 0.0;
        }
        if summary[i] {
            p.tasks[i].pct = 0;
            p.tasks[i].actual_start = None;
            p.tasks[i].actual_finish = None;
            p.tasks[i].actual_cost = None;
        }
    }

    // ---------- custom fields ----------
    let mut seen: Vec<String> = vec![];
    let mut values: HashMap<String, Vec<&str>> = HashMap::new();
    for (k, v) in p.tasks.iter().flat_map(|t| &t.fields) {
        values.entry(k.clone()).or_insert_with(|| {
            seen.push(k.clone());
            vec![]
        }).push(v);
    }
    let kinds: HashMap<String, &str> = seen
        .iter()
        .map(|k| {
            let v = &values[k];
            let kind = if v.iter().all(|x| yes(x).is_some() && x.parse::<f64>().is_err()) { "flag" } else if v.iter().all(|x| parse_num(x).is_some()) { "number" } else if v.iter().all(|x| parse_date(x).is_ok()) { "date" } else { "text" };
            (k.clone(), kind)
        })
        .collect();
    for t in &mut p.tasks {
        t.fields.iter_mut().filter(|(k, _)| kinds[k] == "flag").for_each(|(_, v)| *v = if yes(v) == Some(true) { "yes".into() } else { String::new() });
        t.fields.retain(|(k, v)| !v.is_empty() && !k.is_empty());
    }
    let shown: Vec<String> = seen.iter().filter(|k| !k.is_empty()).cloned().collect();
    p.fields = shown.iter().map(|k| FieldDef { name: k.clone(), kind: kinds[k].into(), values: vec![] }).collect();
    if !shown.is_empty() {
        notes.push(Note::new("table-fields", vec![shown.len().into(), names(&shown, 99)]));
    }
    if !left_out.is_empty() {
        notes.push(Note::new("table-too-wide", vec![sample(&left_out)]));
    }
    if grids.len() > 1 && !own {
        let others: Vec<String> = grids.iter().enumerate().filter(|(i, x)| *i != pick && !x.rows.is_empty() && !matches!(norm(&x.name).as_str(), "resources" | "recursos" | "resource table" | "resource table1" | "assignment table" | "assignment table1" | "assignments")).map(|(_, x)| x.name.clone()).collect();
        if !others.is_empty() {
            notes.push(Note::new("table-sheets", vec![g.name.as_str().into(), sample(&others)]));
        }
    }

    // ---------- check it against the file ----------
    let sched = finish(&mut p, &mut notes)?;
    if dated {
        let moved: Vec<String> = recs
            .iter()
            .zip(&p.tasks)
            .zip(&sched.tasks)
            .filter(|((r, t), s)| !s.summary && !t.inactive && r.start.is_some_and(|(x, _)| x.div_euclid(DAY) != s.es.div_euclid(DAY) && cal.next_work(x).div_euclid(DAY) != cal.next_work(s.es).div_euclid(DAY)))
            .map(|((_, t), _)| t.name.clone())
            .collect();
        if !moved.is_empty() {
            notes.push(Note::new("table-moved", vec![moved.len().into(), sample(&moved)]));
        }
    }
    for c in &mut cols {
        c.role = match roles[c.index] {
            Some(r) => ROLES[r].0,
            None if field_cols.contains(&c.index) => "field",
            None => "ignore",
        }
        .into();
        c.sample = body.iter().filter_map(|r| r.cells.get(c.index)).filter(|v| !v.is_empty()).take(3).map(|v| v.text().chars().take(60).collect()).collect();
    }
    // Without a name in the header: the weeks of a chart, or a stray cell.
    cols.retain(|c| !c.header.is_empty() || headless || c.role != "ignore");
    let info = TableInfo { sheets: grids.iter().map(|g| g.name.clone()).collect(), sheet: g.name.clone(), header: if headless { 0 } else { g.rows[first - 1].num }, day_first: dmy, unclear_dates, columns: cols };
    Ok(Imported { project: p, notes, format, table: Some(info), choices: vec![] })
}

/// Works out from the dates whether people work on Saturdays and Sundays, and the usual hours.
fn guess_week(recs: &[Rec], summary: &[bool], p: &mut Project, notes: &mut Vec<Note>) {
    let spans: Vec<(i64, i64, Option<i64>)> = recs
        .iter()
        .zip(summary)
        .filter(|(_, s)| !**s)
        .filter_map(|(r, _)| Some((r.start?.0, r.finish?.0, r.dur.filter(|d| !d.1 && d.0 > 0).map(|d| d.0))))
        .filter(|(a, b, _)| b >= a && b - a < 2000 * DAY)
        .collect();
    let days = |a: i64, b: i64, off: usize| (a.div_euclid(DAY)..=b.div_euclid(DAY)).filter(|d| !matches!((weekday(*d), off), (0, 1 | 2) | (6, 2))).count() as i64;
    let fits = |off: usize| spans.iter().filter(|(a, b, d)| d.is_some_and(|d| days(*a, *b, off) == (d + p.day_minutes - 1) / p.day_minutes)).count();
    let with_dur = spans.iter().filter(|s| s.2.is_some()).count();
    let mut off = 2;
    if with_dur > 0 {
        let (f2, f1, f0) = (fits(2), fits(1), fits(0));
        if f0 > f2 && f0 >= f1 && f0 * 2 > with_dur {
            off = 0;
        } else if f1 > f2 && f1 * 2 > with_dur {
            off = 1;
        }
    } else if spans.len() >= 5 {
        let on = |w: usize| spans.iter().filter(|(a, b, _)| weekday(a.div_euclid(DAY)) == w || weekday(b.div_euclid(DAY)) == w).count() * 7 > spans.len();
        off = if on(0) { 0 } else if on(6) { 1 } else { 2 };
    }
    let work = p.week[1].clone();
    if off < 2 {
        p.week[6] = work.clone();
        if off == 0 {
            p.week[0] = work;
        }
        notes.push(Note::plain(if off == 0 { "table-week-7" } else { "table-week-6" }));
    }
    // The usual start and end of the day, when the file has times.
    let mode = |v: Vec<i64>| -> Option<i64> {
        let mut n: HashMap<i64, usize> = HashMap::new();
        v.iter().for_each(|x| *n.entry(*x).or_default() += 1);
        n.into_iter().max_by_key(|(k, c)| (*c, -k)).filter(|(_, c)| v.len() >= 3 && *c * 10 >= v.len() * 6).map(|x| x.0)
    };
    let times = |f: fn(&Rec) -> Option<(i64, bool)>| mode(recs.iter().filter_map(f).filter(|x| x.1).map(|x| x.0.rem_euclid(DAY)).collect());
    if let (Some(a), Some(b)) = (times(|r| r.start), times(|r| r.finish)) {
        if (a, b) != (480, 1020) && b - a >= 240 {
            let (a16, b16) = (a as u16, b as u16);
            let (hours, len) = if b - a == 540 { (vec![(a16, a16 + 240), (a16 + 300, b16)], 480) } else { (vec![(a16, b16)], b - a) };
            p.week.iter_mut().filter(|h| !h.is_empty()).for_each(|h| *h = hours.clone());
            p.day_minutes = len;
            notes.push(Note::new("table-hours", vec![fmt_hours(&hours).into()]));
        }
    }
}

/// The settings on the Summary sheet of a workbook written by rplan.
fn read_summary(g: &Grid, p: &mut Project) -> bool {
    let mut lines = String::new();
    let mut own = false;
    for r in &g.rows {
        let (Some(Val::Text(k)), Some(v)) = (r.cells.first(), r.cells.get(1)) else { continue };
        let v = clean(&v.text());
        match k.as_str() {
            "Project" => p.name = v,
            "Project start" => {
                if let Ok(d) = parse_date(v.get(..10).unwrap_or("")) {
                    p.start = d;
                    own = true;
                }
            }
            "Status date" => p.status = v.get(..10).and_then(|d| parse_date(d).ok()),
            "Currency" => p.currency = v,
            "Hours per day" => lines.push_str(&format!("dayhours {v}\n")),
            "Working time" => lines.push_str(&format!("week {v}\n")),
            "Day off" => lines.push_str(&format!("holiday {v}\n")),
            "Extra working day" => lines.push_str(&format!("workday {v}\n")),
            _ => {}
        }
    }
    if own {
        // One line at a time: somebody may have edited one of them.
        for l in lines.lines() {
            if l.starts_with("week") {
                let all: String = fmt_week(&p.week).iter().map(|w| format!("week {w}\n")).collect();
                if let Ok(x) = Project::parse(&format!("{all}{l}\n")) {
                    p.week = x.week;
                }
            } else if let Ok(x) = Project::parse(l) {
                p.exceptions.extend(x.exceptions);
                p.recurring.extend(x.recurring);
                if l.starts_with("dayhours") {
                    p.day_minutes = x.day_minutes;
                }
            }
        }
    }
    own
}

/// A sheet of people: rates, capacity, group and so on.
fn read_people(g: &Grid, p: &mut Project) {
    const HEAD: &[(&str, &[&str])] = &[
        ("name", &["name", "nombre", "resource name", "nombre del recurso", "resource", "recurso"]),
        ("type", &["type", "tipo"]),
        ("rate", &["rate", "standard rate", "std rate", "tarifa", "tasa estandar", "tarifa estandar"]),
        ("overtime", &["overtime rate", "ovt rate", "tasa horas extra", "tarifa horas extra"]),
        ("peruse", &["cost per use", "cost use", "costo por uso", "costo uso", "coste por uso"]),
        ("capacity", &["capacity", "max units", "capacidad", "capacidad maxima", "maximum units"]),
        ("unit", &["unit", "material label", "unidad", "etiqueta de material"]),
        ("group", &["group", "grupo"]),
        ("initials", &["initials", "iniciales"]),
        ("email", &["email", "email address", "correo", "e mail"]),
        ("accrue", &["accrue", "accrue at", "acumular", "acumulacion"]),
        ("week", &["working time"]),
        ("off", &["days off"]),
        ("note", &["notes", "notas"]),
    ];
    for (i, r) in g.rows.iter().take(20).enumerate() {
        let cols: Vec<Option<&str>> = r.cells.iter().map(|v| { let h = header(v).0; HEAD.iter().find(|(_, a)| a.contains(&h.as_str())).map(|x| x.0) }).collect();
        let Some(nc) = cols.iter().position(|c| *c == Some("name")).filter(|_| cols.iter().flatten().count() >= 2) else { continue };
        let mut seen = HashSet::new();
        for r in g.rows[i + 1..].iter().take(20_000) {
            let name = person(&r.cells.get(nc).map(Val::text).unwrap_or_default());
            if name.is_empty() || !seen.insert(name.clone()) {
                continue;
            }
            let get = |k: &str| cols.iter().position(|c| *c == Some(k)).and_then(|c| r.cells.get(c)).unwrap_or(&Val::Empty);
            let money = |k: &str| match get(k) {
                // "$85.00/hr"
                Val::Text(s) => s.split_once('/').map_or(number(s), |(a, unit)| number(a).map(|v| match norm(unit).chars().next() {
                    Some('d') => v * 60.0 / p.day_minutes as f64,
                    Some('w' | 's') => v * 12.0 / p.day_minutes as f64,
                    Some('m') if !unit.starts_with("min") => v * 3.0 / p.day_minutes as f64,
                    Some('m') => v * 60.0,
                    _ => v,
                })),
                v => v.num(),
            }.filter(|v| *v >= 0.0).unwrap_or(0.0);
            let mut x = Resource::new(&name);
            x.kind = match norm(&get("type").text()).as_str() {
                "material" => ResKind::Material,
                "cost" | "costo" | "coste" => ResKind::Cost,
                _ => ResKind::Work,
            };
            (x.rate, x.overtime, x.per_use) = (money("rate"), money("overtime"), money("peruse"));
            x.capacity = match get("capacity") {
                Val::Num(n) if *n <= 20.0 => (n * 100.0).round() as u32,
                v => v.num().unwrap_or(100.0).round() as u32,
            }.clamp(1, 100_000);
            let text = |k: &str| clean(&get(k).text());
            (x.unit, x.group, x.initials, x.email, x.note) = (text("unit"), text("group"), text("initials"), text("email"), text("note"));
            x.accrue = match norm(&get("accrue").text()).as_str() {
                "start" | "comienzo" => Accrue::Start,
                "end" | "fin" => Accrue::End,
                _ => Accrue::Prorated,
            };
            // Hours and days off as rplan writes them.
            let mut line = format!("resource {name}");
            if !get("week").is_empty() {
                line.push_str(&get("week").text().split(';').map(|w| format!(" | week {}", clean(w))).collect::<String>());
            }
            if !get("off").is_empty() {
                line.push_str(&format!(" | off {}", text("off")));
            }
            if let Some(y) = Project::parse(&line).ok().and_then(|q| q.resources.into_iter().next()) {
                (x.week, x.off) = (y.week, y.off);
            }
            p.resources.push(x);
        }
        return;
    }
}

/// Microsoft Project's separate sheet of assignments: task name, resource name, units.
fn read_assignments(g: &Grid, p: &mut Project, by_name: &HashMap<String, usize>) {
    for (i, r) in g.rows.iter().take(20).enumerate() {
        let col = |names: &[&str]| r.cells.iter().position(|c| names.contains(&header(c).0.as_str()));
        let (Some(t), Some(w)) = (col(&["task name", "nombre de tarea", "task"]), col(&["resource name", "nombre del recurso", "resource"])) else { continue };
        let u = col(&["units", "assignment units", "unidades", "unidades de asignacion"]);
        let mut known: HashSet<String> = p.resources.iter().map(|r| r.name.clone()).collect();
        for r in &g.rows[i + 1..] {
            let text = |c: usize| r.cells.get(c).map(Val::text).unwrap_or_default();
            let (Some(&k), name) = (by_name.get(&norm(&text(t))), person(&text(w))) else { continue };
            if name.is_empty() || p.tasks[k].who.iter().any(|a| a.name == name) {
                continue;
            }
            let units = match u.and_then(|u| r.cells.get(u)) {
                Some(Val::Num(n)) if *n > 0.0 && *n <= 10.0 => n * 100.0,
                Some(v) => v.num().unwrap_or(100.0),
                None => 100.0,
            };
            p.tasks[k].who.push(Assign::person(&name, (units.round() as u32).clamp(1, 1000)));
            if known.insert(name.clone()) {
                p.resources.push(Resource::new(&name));
            }
        }
        return;
    }
}

// ---------- export ----------

pub struct OutCol {
    pub title: String,
    pub width: f64,
    pub cells: Vec<Val>,
}

/// A finish at midnight belongs to the day that ends.
pub fn end_of(es: i64, ef: i64) -> i64 {
    if ef > es && ef.rem_euclid(DAY) == 0 { ef - 1 } else { ef }
}

fn days(mins: i64, dm: i64) -> f64 {
    (mins as f64 / dm as f64 * 1e4).round() / 1e4
}

/// The tasks as columns. Columns nobody uses are left out, except the everyday ones.
pub fn task_columns(p: &Project, s: &Schedule) -> Vec<OutCol> {
    let (dm, wbs) = (p.day_minutes, p.wbs());
    let mut out: Vec<OutCol> = vec![];
    let mut add = |title: &str, width: f64, always: bool, f: &dyn Fn(usize, &Task) -> Val| {
        let cells: Vec<Val> = p.tasks.iter().enumerate().map(|(i, t)| f(i, t)).collect();
        if always || cells.iter().any(|c| *c != Val::Empty) {
            out.push(OutCol { title: title.into(), width, cells });
        }
    };
    let text = |s: &str| if s.is_empty() { Val::Empty } else { Val::Text(s.to_string()) };
    let sc = |i: usize| &s.tasks[i];
    let some = |b: bool, v: Val| if b { v } else { Val::Empty };
    add("ID", 6.0, true, &|_, t| Val::Num(t.id as f64));
    add("WBS", 8.0, true, &|i, _| Val::Text(wbs[i].clone()));
    add("Outline level", 8.0, true, &|_, t| Val::Num(t.level as f64 + 1.0));
    add("Task name", 42.0, true, &|_, t| Val::Text(t.name.clone()));
    add("Duration (days)", 10.0, true, &|i, t| {
        if sc(i).summary {
            Val::Num(days(sc(i).span, dm))
        } else if t.elapsed && t.dur > 0 {
            Val::Text(fmt_dur_e(t.dur, true, dm))
        } else {
            Val::Num(days(sc(i).dur, dm))
        }
    });
    add("Start", 12.0, true, &|i, _| Val::Date(sc(i).es));
    add("Finish", 12.0, true, &|i, _| Val::Date(end_of(sc(i).es, sc(i).ef)));
    add("% complete", 10.0, true, &|i, _| Val::Pct(sc(i).pct.round()));
    add("Predecessors", 14.0, true, &|_, t| text(&fmt_deps(&t.deps, dm)));
    add("Resources", 22.0, true, &|_, t| text(&fmt_who(&t.who)));
    add("Critical", 8.0, true, &|i, _| some(sc(i).crit, Val::Text("Yes".into())));
    add("Slack (days)", 9.0, true, &|i, _| Val::Num(days(sc(i).slack, dm)));
    add("Work (hours)", 9.0, false, &|i, _| some(sc(i).work > 0, Val::Num((sc(i).work as f64 / 60.0 * 100.0).round() / 100.0)));
    add("Calculated cost", 13.0, false, &|i, _| some(sc(i).cost > 0.0, Val::Num((sc(i).cost * 100.0).round() / 100.0)));
    add("Fixed cost", 11.0, false, &|_, t| some(t.cost > 0.0, Val::Num(t.cost)));
    add("Actual cost", 11.0, false, &|_, t| t.actual_cost.map_or(Val::Empty, Val::Num));
    add("Deadline", 12.0, false, &|_, t| t.deadline.map_or(Val::Empty, |d| Val::Date(d * DAY)));
    add("Constraint", 22.0, false, &|_, t| some(t.constraint != Constraint::Asap, Val::Text(constraint_words(&t.constraint).into())));
    add("Constraint date", 12.0, false, &|_, t| t.constraint.date().map_or(Val::Empty, Val::Date));
    add("Actual start", 12.0, false, &|_, t| t.actual_start.map_or(Val::Empty, Val::Date));
    add("Actual finish", 12.0, false, &|_, t| t.actual_finish.map_or(Val::Empty, Val::Date));
    add("Baseline start", 12.0, false, &|_, t| t.baseline().map_or(Val::Empty, |b| Val::Date(b.start)));
    add("Baseline finish", 12.0, false, &|_, t| t.baseline().map_or(Val::Empty, |b| Val::Date(end_of(b.start, b.finish))));
    add("Task mode", 17.0, false, &|_, t| some(t.manual.is_some(), Val::Text("Manually scheduled".into())));
    add("Active", 8.0, false, &|_, t| some(t.inactive, Val::Text("No".into())));
    // Up to 10 it would read back as somebody's own 1–5 scale.
    add("Priority", 8.0, false, &|_, t| some(t.priority != 500, Val::Num(t.priority as f64)));
    for f in &p.fields {
        add(&f.name, 14.0, false, &|_, t| match (t.field(&f.name), f.kind.as_str()) {
            (None | Some(""), _) => Val::Empty,
            (Some(v), "number") => parse_num(v).map_or(Val::Text(v.into()), Val::Num),
            (Some(v), "date") => parse_date(v).map_or(Val::Text(v.into()), |d| Val::Date(d * DAY)),
            (Some(v), _) => Val::Text(v.into()),
        });
    }
    add("Notes", 40.0, false, &|_, t| text(&t.note));
    out
}

/// People, materials and costs as columns.
pub fn people_columns(p: &Project, s: &Schedule) -> Vec<OutCol> {
    let all = p.all_resources();
    let loads: HashMap<String, _> = loads(p, s).into_iter().map(|l| (l.name.clone(), l)).collect();
    let mut out: Vec<OutCol> = vec![];
    let mut add = |title: &str, width: f64, always: bool, f: &dyn Fn(&Resource) -> Val| {
        let cells: Vec<Val> = all.iter().map(f).collect();
        if always || cells.iter().any(|c| *c != Val::Empty) {
            out.push(OutCol { title: title.into(), width, cells });
        }
    };
    let text = |s: &str| if s.is_empty() { Val::Empty } else { Val::Text(s.to_string()) };
    let money = |x: f64| if x == 0.0 { Val::Empty } else { Val::Num(x) };
    add("Name", 26.0, true, &|r| Val::Text(r.name.clone()));
    add("Type", 10.0, true, &|r| Val::Text(match r.kind { ResKind::Work => "Person", ResKind::Material => "Material", ResKind::Cost => "Cost" }.into()));
    add("Group", 18.0, false, &|r| text(&r.group));
    add("Capacity", 10.0, true, &|r| if r.kind == ResKind::Work { Val::Pct(r.capacity as f64) } else { Val::Empty });
    add("Rate", 11.0, true, &|r| money(r.rate));
    add("Overtime rate", 11.0, false, &|r| money(r.overtime));
    add("Cost per use", 11.0, false, &|r| money(r.per_use));
    add("Unit", 10.0, false, &|r| text(&r.unit));
    add("Accrue", 10.0, false, &|r| if r.accrue == Accrue::Prorated { Val::Empty } else { Val::Text(r.accrue.code().into()) });
    add("Tasks", 8.0, true, &|r| Val::Num(p.tasks.iter().filter(|t| t.who.iter().any(|a| a.name == r.name)).count() as f64));
    add("Work (hours)", 10.0, true, &|r| loads.get(&r.name).map_or(Val::Empty, |l| Val::Num((l.work as f64 / 60.0 * 100.0).round() / 100.0)));
    add("Cost of work", 13.0, false, &|r| loads.get(&r.name).map_or(Val::Empty, |l| money((l.cost * 100.0).round() / 100.0)));
    add("Over-booked days", 12.0, false, &|r| loads.get(&r.name).filter(|l| l.over_days > 0).map_or(Val::Empty, |l| Val::Num(l.over_days as f64)));
    add("Initials", 8.0, false, &|r| text(&r.initials));
    add("Email", 26.0, false, &|r| text(&r.email));
    add("Working time", 30.0, false, &|r| r.week.as_ref().map_or(Val::Empty, |w| Val::Text(fmt_week(w).join("; "))));
    add("Days off", 24.0, false, &|r| text(&r.off.iter().map(|(a, b)| fmt_range(*a, *b)).collect::<Vec<_>>().join(", ")));
    add("Notes", 40.0, false, &|r| text(&r.note));
    out
}

/// Who works on what.
pub fn assignment_columns(p: &Project, s: &Schedule) -> Vec<OutCol> {
    let mut rows: Vec<[Val; 9]> = vec![];
    for (t, sc) in p.tasks.iter().zip(&s.tasks) {
        for a in &t.who {
            let work = match a.form {
                Form::Pct if p.resource(&a.name).kind == ResKind::Work => Val::Num(((a.work.unwrap_or(sc.dur * a.units as i64 / 100) + t.overtime) as f64 / 60.0 * 100.0).round() / 100.0),
                _ => Val::Empty,
            };
            let only = |f: Form, v: Val| if a.form == f { v } else { Val::Empty };
            rows.push([
                Val::Num(t.id as f64),
                Val::Text(t.name.clone()),
                Val::Text(a.name.clone()),
                only(Form::Pct, Val::Pct(a.units as f64)),
                only(Form::Qty, Val::Num(a.amount)),
                only(Form::Money, Val::Num(a.amount)),
                work,
                Val::Date(sc.es),
                Val::Date(end_of(sc.es, sc.ef)),
            ]);
        }
    }
    let heads = [("Task ID", 8.0), ("Task name", 42.0), ("Resource name", 26.0), ("Units", 9.0), ("Quantity", 10.0), ("Amount", 11.0), ("Work (hours)", 10.0), ("Start", 12.0), ("Finish", 12.0)];
    let mut out: Vec<OutCol> = heads.iter().map(|(h, w)| OutCol { title: h.to_string(), width: *w, cells: vec![] }).collect();
    for r in rows {
        for (c, v) in out.iter_mut().zip(r) {
            c.cells.push(v);
        }
    }
    out
}

/// "Finishes Fri 15 Jan 2027, 22% done."
pub fn verdict(p: &Project, s: &Schedule) -> String {
    let last = (s.finish - 1).div_euclid(DAY).max(p.start);
    let (y, m, d) = civil_from_days(last);
    let late = p.tasks.iter().zip(&s.tasks).filter(|(_, x)| x.late).map(|(t, x)| (t, finish_day(x))).collect::<Vec<_>>();
    let mut o = format!("Finishes {} {d} {} {y}, {:.0}% done.", WEEKDAYS[weekday(last)], MONTHS[(m - 1) as usize], s.progress);
    if let [(t, f)] = late[..] {
        o.push_str(&format!(" “{}” is {} late against its deadline.", t.name, plural((f - t.deadline.unwrap_or(f)).max(1) as usize, "day", "days")));
    } else if !late.is_empty() {
        o.push_str(&format!(" {} tasks miss their deadlines.", late.len()));
    }
    o
}
