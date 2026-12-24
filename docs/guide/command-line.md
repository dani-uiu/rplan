# Command line

[All of the guide](README.md)

`rplan --help` shows all of this in short. Commands that change a project write its `.plan` file.

## Open

| Command | What it does |
|---|---|
| `rplan app [<file>]` | Opens the app. Without a file, on Home: your projects and the templates. |
| `rplan <file.plan>` | The same, shorter. |
| `rplan ui [<file>] [--port 7878] [--no-open]` | The same editor in a browser tab, or only the local server. |
| `rplan install`, `rplan uninstall` | Windows and Linux: add rplan to your programs and open `.plan` files with a double-click, or undo it. |

## Projects

| Command | What it does |
|---|---|
| `rplan init <file> "<name>" <date>` | New project. |
| `rplan demo <file>` | Sample project. |
| `rplan import <in> <file.plan>` | Reads [another format](import-and-export.md). `--sheet <name>` chooses a sheet, `--project <id or name>` a project, `--map <json>` the columns. |
| `rplan export <file> <out>` | Writes `.xlsx`, `.csv`, `.tsv`, `.xml`, `.xer`, `.gan`, `.ics`, `.mmd`, `.md`, `.json` or `.html`, by the extension. |
| `rplan html <file> <out.html>` | A page with the Gantt. |

## Tasks

```
rplan add office.plan "Paint" 3d --after 4 --who "Elena[50%]" --under 2
rplan set office.plan 7 --dur 5d --done 40 --deadline 2027-03-12
rplan rm office.plan 7
rplan indent office.plan 8
rplan outdent office.plan 8
```

`set` takes `--name`, `--dur`, `--after`, `--who`, `--done`, `--snet`, `--deadline`, `--cost` and `--note`. `--snet none` and `--deadline none` remove the date. `rm` also removes the subtasks.

## Calendar and people

```
rplan week office.plan Mon-Fri 08:00-12:00 13:00-17:00
rplan week office.plan Sat off
rplan dayhours office.plan 8
rplan holiday office.plan 2027-03-26 "Good Friday"
rplan workday office.plan 2027-04-03 08:00-12:00
rplan holidays office.plan CO
rplan resource office.plan Elena --rate 58 --capacity 50 --off 2027-04-05..2027-04-09
```

`holidays` knows CO, ES, MX, UK and US.

## Tracking

| Command | What it does |
|---|---|
| `rplan status <file> <date, today or none>` | Sets the status date. |
| `rplan progress <file>` | Progress as planned up to the status date. |
| `rplan baseline <file> [0-10] [clear]` | Saves or clears a baseline. 0 is the main one. |
| `rplan level <file>`, `rplan unlevel <file>` | Levels resources, or takes the delays away. |

## Answers

`rplan show`, `rplan gantt` and `rplan resources` print the plan. These answer a question:

| Command | Question |
|---|---|
| `rplan why <file> <id>` | Why does this task start when it does? |
| `rplan risk <file> [--by <date>]` | How likely is it to finish on time? Also `--runs`, `--seed`, `--range 90%-130%` and `--correlation 30`. |
| `rplan check <file>` | What is wrong, what would fix it, and how good is the plan? |
| `rplan compare <a> <b>` | What moved between two plans? |

```
$ rplan risk library.plan --by 2027-04-26
80% sure by 2027-04-26  (the plan says 2027-04-20; 20% sure)
```

## In scripts

`show`, `why`, `risk`, `check` and `compare` take `--json`. [The JSON is described here](../API.md).

`rplan check` ends with exit code 1 when a deadline is missed. In GitHub Actions, with rplan installed:

```yaml
- run: rplan check project.plan
```

To compare with the version of the last commit:

```
git show HEAD:project.plan > before.plan
rplan compare before.plan project.plan
```
