# Changelog

What changes in rplan for the people who use it. The format follows [Keep a Changelog](https://keepachangelog.com/en/1.1.0/), and versions follow [Semantic Versioning](https://semver.org/).

## [Unreleased]

### License

- **rplan is now source-available** instead of open source. The web version stays complete and free, and you can still build the desktop app for yourself or your work. Ready-made installers will be sold. Copies of 0.2.1 and earlier keep MIT or Apache-2.0. [The terms](LICENSE).

### Added

- **Home**, the first thing you see every time you open rplan: your projects as cards with a picture of their plan, the templates, and what you can do. On a Mac and in the browser too, where the last project used to come back by itself. Opening a `.plan` file still goes straight to it.
- **A Home button** beside the project's name, and `G` `H`, to go back at any moment.
- **A two-minute tour** of the app with a sample project. You change a duration, drag a bar and ask why a date is what it is, and nothing is saved. It is offered the first time and is always on Home.

### Changed

- **New project** shows all the templates at once, and beside them the whole plan of the one you choose, with names and months. They used to be a list to open, seen only after choosing.

### Fixed

- **Right click in the app's window**: where rplan has no menu of its own, the web view's (Back, Reload, Save as…) no longer comes up. Text fields and selected text keep theirs, to cut, copy and paste.
- **App zoom** above 100%: the header, the menus and the chart are laid out for the space there really is, so nothing is left outside the window.

## 0.2.1 - 2026-12-24

The first version meant for everybody. Projects made with 0.1.0 open as they are.

### Added

- **rplan in the browser**, at [rplan.daniui.dev/app](https://rplan.daniui.dev/app/). The same engine runs inside the page, offline too, and plans stay on your device. A project can be tied to a file on disk, sent as a link or saved with all the others in a zip.
- **A start screen** with recent projects, a new project with its holidays, and eight templates.
- **Why this date?** Press `W` on a task to read what its date waits for, back to the first cause, and what would bring it forward.
- **How sure is the finish?** A simulation of 2,000 runs gives the chance of meeting a date and the tasks that decide it. Tasks can have three durations.
- **Fixes you can see first.** For missed deadlines, over-booked people and late work, rplan tries changes and shows the finish, the cost and the workload each would leave.
- **Scenarios**: copies of the plan to try things in, compare and apply.
- **Compare versions**: the plan, baselines, scenarios and earlier versions, any two of them.
- **Schedule health**: 14 checks of whether the plan can be trusted.
- **Overview, board and calendar** views.
- **A planner for people**, with a lane for each one. Dragging a task to someone says whether they have room, and what it does to the finish, before you drop it.
- **More formats**: Excel, CSV, Primavera P6 (`.xer`), GanttProject (`.gan`) and JSON in both directions, ProjectLibre `.pod` files in, and calendars, Markdown and Mermaid out. Imports show what is in the file and what will change before anything happens.
- **Pictures of the Gantt** in SVG and PNG, and a web page to share without costs or notes.
- **New reports**: project status, this week and next, late and at risk, critical tasks, milestones, and what changed.
- **Commands** `why`, `risk`, `check`, `compare`, `export`, `install` and `uninstall`, with `--json` for scripts. `check` ends with exit code 1 when a deadline is missed.
- **A guide**, and this website and README in English and Spanish.

### Changed

- **The table works like a spreadsheet**: arrows, typing over a cell, fill down, and copy and paste of blocks, also with Excel.
- **Moving a task that waits for another asks** whether to keep the link and add lag, pin the date or remove the link.
- **Leveling shows its result before it is applied.**
- **A new look** in light and dark, and a layout for phones.
- **Large plans are faster**: only the rows on screen are drawn.
- **rplan is open source**, under MIT or Apache-2.0 (this version and earlier ones).

## 0.1.0

The first private version: the desktop app for Windows and macOS, the command line, the Gantt chart with critical path, calendars, resources and leveling, baselines and earned value, version history, printing, Microsoft Project XML, and the interface in English and Spanish.

