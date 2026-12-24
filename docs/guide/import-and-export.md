# Opening and saving other formats

[All of the guide](README.md)

| Format | Opens | Saves |
|---|---|---|
| Microsoft Project XML (`.xml`) | yes | yes |
| ProjectLibre (`.pod`) | yes | no: save as Project XML, which ProjectLibre opens |
| Excel (`.xlsx`) | yes | yes |
| CSV and TSV | yes | yes |
| Primavera P6 (`.xer`) | yes | yes |
| GanttProject (`.gan`) | yes | yes |
| JSON | yes | yes |
| Calendar (`.ics`), Markdown, Mermaid, web page | no | yes |
| Microsoft Project (`.mpp`) | **no**, see below | no |

Choose **Import a plan…**, or drop the file on the window. You see its tasks, and a list of what changes when importing, before anything happens. Then open it as a new project or replace the one you are in. Files can be up to 60 MB. On the way out, rplan also lists what the format has no place for.

## I have an .mpp file

`.mpp` is Microsoft Project's own format and rplan can't read it. Either:

- **With Microsoft Project:** File ▸ Save As, choose **XML Format (\*.xml)**, and import that file. Nothing important is lost.
- **Without it:** the free program [ProjectLibre](https://www.projectlibre.com/) opens `.mpp` files. Save from there and import its `.pod` file.

## Will the dates be the same?

Often, but not always: programs differ in some rules, and [these are rplan's](../API.md#how-dates-are-worked-out). When a task gets another date than in the file, the import lists it with both dates.

## Microsoft Project XML and ProjectLibre

**Kept:** tasks and outline, links of the four types with lag, constraints, deadlines, calendars and holidays, people, materials and costs, rates that change, progress, actual dates, baselines, task fields and notes.

**Changes on the way in:**

- a project scheduled backwards from its finish is scheduled from its start
- estimated durations ("3 days?") become plain durations
- "double peak" work and hours typed day by day are spread evenly
- weeks with special hours and holidays with unusual repetitions become dated days
- a week is written as 5 days and a month as 20; the durations themselves are the same

**Not kept:** a person's second and later rate tables, custom fields of people and assignments, formulas (their values are kept), and document details such as author and company.

A plan that rplan exported and another program changed comes back with rplan's own details where they still fit.

## Excel and CSV

Any table with a header row works. rplan recognises the columns in English and Spanish, and you can correct what each one is.

- Without a duration, it uses the start and the finish.
- If dates can be read both ways (03/04), it says how it read them and lets you choose.
- If there are dates but no links, tasks keep their dates as "start no earlier than". Link them and remove those dates to let the plan move by itself.
- Columns it doesn't know become custom fields.
- You can also paste a table straight from a spreadsheet.

The Excel file it saves has the tasks, the people and a Gantt drawn in cells. Its dates are values: changing one in Excel doesn't move the others.

## Primavera P6

Reads and writes `.xer`.

- If the file has several projects, you choose one. The command line takes the largest unless you say `--project`.
- P6 can let activities follow the calendar of their resources. Here they follow the activity's calendar.
- Level-of-effort activities keep the duration in the file; P6 stretches them.
- P6 can't link phases, so on the way out those links are written between their activities.
- Deadlines have no place in an `.xer` file.

## GanttProject

Reads and writes `.gan`. GanttProject plans in whole days, so shorter durations and lags are rounded. Costs typed by hand come in as fixed costs.

## From a terminal

```
rplan import budget.xlsx office.plan --sheet Tasks
rplan export office.plan office.xml
```
