# rplan

**Project planning, free in your browser. Plan your project and understand every date.**

[Español](README.es.md) · [Website](https://rplan.daniui.dev/) · [Guide](docs/guide/README.md) · [What's new](CHANGELOG.md)

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="web/static/media/gantt-en-dark.webp">
  <img src="web/static/media/gantt-en-light.webp" alt="rplan with the plan of a library being rebuilt: a table of tasks, their bars in a Gantt chart and the critical path in orange">
</picture>

rplan lets you plan projects on a Gantt chart. It calculates the dates from the links, the calendars and the people, and explains why each task falls on its day. It also calculates your chances of finishing on time and lets you compare solutions before you apply them. It opens files from Microsoft Project (as XML), ProjectLibre, Excel, Primavera P6 and GanttProject. Each project is saved as a text file you can open with any editor.

It is one small program written in Rust: a desktop app for Windows, macOS and Linux, a command line, and a version that runs entirely inside your browser. The interface is in English and Spanish.

## Try it now

**[Open rplan in the browser](https://rplan.daniui.dev/app/?sample)** with a sample plan. You don't need an account and your projects are never uploaded: everything is calculated and saved in your browser.

## Install

The complete web version is free and needs no installing. For the desktop app, you can build it yourself for free, also for work. Ready-made installers for Windows, macOS and Linux will be sold for a single payment; they aren’t on sale yet.

### Build it

You need [Rust](https://rustup.rs) 1.82 or newer.

```
git clone https://github.com/dani-uiu/rplan.git
cd rplan
cargo install --path .
rplan install
```

`cargo install` builds the program and puts it in your `PATH`. `rplan install` adds it to your programs menu and opens `.plan` files with a double-click, for your user only and without administrator rights. `rplan uninstall` undoes that and leaves your projects alone. [More about installing, and how to check a download](docs/guide/installing.md).

| System | What it needs |
|---|---|
| Windows 10 or 11 | Nothing else. The window uses WebView2, which comes with Windows; without it, rplan opens in Edge or Chrome. |
| macOS 11 or newer | Nothing else. To get a proper app, run `sh scripts/macos-app.sh` instead of `rplan install` and drag `rplan` from the `.dmg` it makes to Applications. |
| Linux | Chrome, Chromium or Edge for an app window. Otherwise it opens in your default browser. |

## A tour in 60 seconds

```
rplan demo sample.plan
rplan app sample.plan
```

1. **Write a task.** Press <kbd>N</kbd> and type a name. The table works like a spreadsheet: arrows move, typing replaces, <kbd>Enter</kbd> confirms.
2. **Link it.** Type the number of another task in **After**, or drag the ○ at the end of one bar onto another.
3. **Move it.** Drag a bar. If the task depends on another, you decide whether to keep the link or fix the date.
4. **See why it falls on that date.** Press <kbd>W</kbd> and rplan shows what decides it, task by task.
5. **Share out the work.** Press <kbd>5</kbd> to see each person's tasks and available time, and drag a task to someone else.
6. **Open the Overview.** Press <kbd>G</kbd> and then <kbd>O</kbd> for the finish date, the problems and how to solve them.

<kbd>Ctrl</kbd>+<kbd>Z</kbd> undoes anything, <kbd>Ctrl</kbd>+<kbd>K</kbd> finds any command and <kbd>?</kbd> lists the shortcuts.

## The guide

- [Getting started](docs/guide/getting-started.md)
- [The Gantt chart and the table, with every shortcut](docs/guide/gantt.md)
- [People, workload and leveling](docs/guide/people.md)
- [Progress, baselines and earned value](docs/guide/tracking.md)
- [Risk, scenarios and schedule health](docs/guide/risk-and-scenarios.md)
- [Reports, printing and sharing](docs/guide/reports-and-sharing.md)
- [Opening and saving other formats](docs/guide/import-and-export.md)
- [The `.plan` format](docs/guide/plan-format.md)
- [Command line](docs/guide/command-line.md)

## The file

One line for each setting, person or task. Two spaces of indent make a subtask.

```text
project Riverside Library
start 2027-01-11
holiday 2027-03-26 Good Friday
resource Elena | rate 58 | group Building
resource Marcus | rate 62 | group Building
# id | name | duration | predecessors | resources | % done | attributes
task 1 | Building work |
  task 2 | Walls and ceiling | 8d | | Marcus | 50 | est=7d/8d/12d
  task 3 | Painting | 5d | 2 | Elena
  task 4 | Oak floor | 5d | 3FS+1d | Marcus[50%] | | deadline=2027-02-26
task 5 | Library reopens | 0 | 4
```

It reads well in a diff, so a plan can live in Git next to what it plans. [The full format](docs/guide/plan-format.md).

## The command line

Everything the engine knows, for terminals and scripts. This is real output:

```
$ rplan why library.plan 12
#12 Painting starts 2027-03-16 08:00 and finishes 2027-03-22 17:00
  because waits for #11 Walls and ceiling (FS)  → 2027-03-16 08:00
Without that it could start 2027-02-25 08:00 (13d earlier); then: unstarted work can't be before the status date
```

`why`, `risk`, `check`, `compare` and `show` take `--json`. `rplan check` ends with exit code 1 when a deadline is missed, so it can guard a plan in CI. [All commands](docs/guide/command-line.md).

## Privacy

There is no account, no tracking and no server that receives plans.

- **Desktop:** projects are files in your own folders. The app talks only to itself, on `127.0.0.1`, and checks every request.
- **Browser:** projects stay in that browser's storage, or in a file on your disk that you choose. It works offline after the first visit. Clearing the browser's data deletes what is only there, so keep a copy.
- **Links to a plan** carry the whole plan after the `#`, the part of an address that browsers don't send. Whoever has the link can read it all.

To report a vulnerability, see [SECURITY.md](SECURITY.md).

## How it compares

| | rplan | Microsoft Project (desktop) | ProjectLibre Desktop |
|---|---|---|---|
| Price | Free in the browser or built by you; paid installers, not on sale yet | [US$679.99 once](https://www.microsoft.com/en-us/microsoft-365/p/project-standard-2024/cfq7ttc0prmx) (Standard 2024, one PC) or [US$30 per user a month](https://www.microsoft.com/en-us/microsoft-365/planner/project-plan-3) | Free |
| Licence | [Source-available](LICENSE) | Proprietary | [CPAL 1.0](https://sourceforge.net/projects/projectlibre/) |
| Runs on | Windows, macOS, Linux, browser | Windows | [Windows, macOS, Linux](https://sourceforge.net/projects/projectlibre/), [with Java](https://projectlibre.com/projectlibre-documentation/overview/) |
| Its own file | Plain text | `.mpp` | `.pod` |
| Opens `.mpp` | No, only its XML | Yes | [Yes](https://projectlibre.com/) |

Taken from their makers' public pages on 23 December 2026.

Choose another program if you exchange `.mpp` files every day, if several people must edit the same plan at the same moment, or if you need a vendor with a support contract.

## Development

```
cargo build --release
cargo test --release                              # the engine
node tests/ui_test.mjs target/release/rplan.exe   # the interface, in headless Edge or Chrome (Node 22+)
node web/build.mjs && node tests/web_test.mjs     # the web version and the site
```

- [CONTRIBUTING.md](CONTRIBUTING.md): how to propose a change
- [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md): how the pieces fit
- [docs/API.md](docs/API.md): the JSON, and how dates are worked out
- [docs/WEB.md](docs/WEB.md): the web version and the site
- [docs/DESIGN.md](docs/DESIGN.md): how it looks and why

## Licence

Source-available, not open source: you can read the code, build it, change it and use it, also at work, but not share or sell copies or host it for others. The full terms are in [LICENSE](LICENSE). Copies of 0.2.1 and earlier were published under MIT or Apache-2.0 and keep those licences. Third-party parts are listed in [THIRD-PARTY-NOTICES.md](THIRD-PARTY-NOTICES.md).
