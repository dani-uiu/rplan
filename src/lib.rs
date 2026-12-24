//! rplan — a fast, plain-text project scheduler.
//!
//! - `calendar`: dates, working hours, holidays and working-time math
//! - `model`:    the project model and the `.plan` text format
//! - `schedule`: critical path scheduling, workloads, leveling, baselines
//! - `external`: shared teams, sub-projects and links between projects
//! - `history`:  earlier versions of a project
//! - `mspdi`:    Microsoft Project XML import/export (ProjectLibre-compatible)
//! - `formats`:  every other file format: Excel, CSV, Primavera, GanttProject, calendars…
//! - `report`:   terminal reports and HTML export
//! - `insight`:  why a date is what it is, problems and their fixes, schedule health, comparisons
//! - `risk`:     Monte Carlo simulation of the finish and the cost
//! - `scenarios`: named what-if copies of a project
//! - `server`:   what the interface asks for, as HTTP requests and answers
//! - `start`:    templates, new projects and how the recent ones are doing
//! - `host`:     the local web server and the desktop window (not in the browser)
//! - `desktop`, `install`: recent projects, file dialogs and settings; `rplan install`
//! - `store`, `clock`: files and time, on a computer or in a browser

// The schedule passes hand around plain tuples; naming each one wouldn't make them clearer.
#![allow(clippy::type_complexity)]

pub mod calendar;
pub mod clock;
#[cfg(not(target_arch = "wasm32"))]
pub mod desktop;
pub mod external;
pub mod files;
pub mod formats;
pub mod history;
#[cfg(not(target_arch = "wasm32"))]
pub mod host;
pub mod insight;
#[cfg(not(target_arch = "wasm32"))]
pub mod install;
pub mod model;
pub mod mspdi;
pub mod page;
pub mod pod;
pub mod report;
pub mod risk;
pub mod scenarios;
pub mod schedule;
pub mod server;
pub mod start;
pub mod store;
#[cfg(any(windows, target_os = "macos"))]
mod window;

use calendar::*;
use model::*;

pub const DEMO: &str = "project Website Launch
start 2026-11-09
week Mon-Fri 08:00-12:00 13:00-17:00
week Sat,Sun off
holiday 2026-11-26 Thanksgiving
resource PM | rate 95
resource Ana | rate 85
resource Bo | rate 70
resource Cy | rate 60 | off 2026-11-30
task 1 | Kickoff | 0 | | PM | 100
task 10 | Planning & design |
  task 2 | Requirements | 3d | 1 | Ana | 100
  task 3 | UX design | 5d | 2 | Bo | 60
task 11 | Build |
  task 4 | Backend API | 8d | 2 | Ana | 20
  task 5 | Frontend | 6d | 3 | Bo | 0
  task 6 | Content writing | 4d | 2 | Ana | 0
  task 7 | Integration | 3d | 4,5 | Ana | 0
task 8 | QA & fixes | 4d | 7,6+1d | Cy | 0 | deadline=2026-12-11
task 9 | Launch | 0 | 8 | PM | 0
";

/// The project as `.plan` text, refusing anything that can't be scheduled or read back,
/// so a bad change never reaches the file.
pub fn plan_text(p: &Project) -> Result<String, String> {
    schedule::schedule(p)?;
    let text = p.serialize();
    Project::parse(&text).map_err(|e| format!("this change would make the file unreadable ({e})"))?;
    Ok(text)
}

/// Today's local date as a day number.
pub fn today() -> i64 {
    local_today()
}

/// An empty project named after its file (`My Project.plan` → "My Project"), starting today.
pub fn blank_project(path: &str) -> Project {
    let stem = std::path::Path::new(path).file_stem().and_then(|s| s.to_str()).unwrap_or("New project");
    let name = clean(stem);
    Project { name: if name.is_empty() { "New project".into() } else { name }, start: today(), ..Default::default() }
}
