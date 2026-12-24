# The Gantt chart and the table

[All of the guide](README.md)

The left side is a table that works like a spreadsheet. The right side is the same tasks as bars. Drag the line between them to share the width.

## Bars

| Do this | To |
|---|---|
| Drag a bar sideways | move the task |
| Drag a bar up or down | change its place in the list |
| Drag an edge | change its start or its duration |
| Drag the progress inside a bar | say how much is done |
| Drag the ○ at the end onto another bar | link the two |
| Drag on an empty row at the end | add a task |
| Hold <kbd>Alt</kbd> while dragging | go by the hour instead of the day |
| Press <kbd>Esc</kbd> while dragging | leave everything as it was |
| Hold <kbd>Space</kbd> and drag | pan the chart |
| Right-click, or rest a finger | see everything you can do with the task |

**Moving a task that waits for another.** rplan asks what you mean: keep the link and add lag (or overlap), pin the task to that date, or remove the link. You can make one of them the answer for every time in the chart's **Show** menu.

**Colours.** Orange is critical: a delay there moves the finish. The Show menu also has the baseline, the progress line, slack and other ways to colour the bars, and there are five chart styles: Modern, Corporate, Classic, Executive and Black & white.

## Why this date?

Select a task and press <kbd>W</kbd>. The panel says what the start waits for, follows that back to the first cause, and tells you what would bring it forward and how far the task can slip.

## Cells

What you can type:

| Column | Examples |
|---|---|
| Dur | `3d`, `4h`, `30m`, `2w`, `2mo`, `0` for a milestone, `3ed` for calendar days |
| After | `4`, `4, 7`, `4SS+1d`, `4FF`, `4FS-4h`, `4FS+50%` |
| Who | `Elena`, `Elena, Marcus[50%]`, `Cement[20]`, `Travel[$400]` |

Links are finish-to-start unless you say otherwise: `SS` start together, `FF` finish together, `SF` start-to-finish. `+` adds lag and `-` overlaps.

**Columns.** Choose them in Show ▸ Columns: WBS, duration, start, finish, after, who, done, cost, slack, free slack, actual dates, baseline dates, slip, constraint, deadline, priority, type, earned value, CPI, notes and your own fields.

**Filter, sort and group** by status, person, phase or your own fields. The plan keeps its order; only the list changes.

## Details

<kbd>Alt</kbd>+<kbd>Enter</kbd> opens everything about a task:

- **Constraints:** as soon or as late as possible, start or finish no earlier or no later than a date, must start or must finish on a date.
- **Type:** fixed duration (the usual), fixed units (more work takes longer) or fixed work (more people take less time).
- **Pauses**, a calendar of its own, a manual start, and "inactive", which keeps the task but ignores it.
- **An estimate** with three durations, for [risk](risk-and-scenarios.md).

A deadline warns and never moves the task. A constraint does move it, so use as few as you can: a plan that lives on links corrects itself.

## Calendars

**Working calendar and settings** has the working week, the hours in a day, public holidays that repeat each year, one-off days off and extra working days, and named calendars, such as a night shift, for single tasks.

## Versions

**Version history** lists earlier versions of the project. Choose one to see what restoring it would change. Undo works too, for the changes since you opened it.

## Every shortcut

<kbd>?</kbd> shows this list in the app. On a Mac, <kbd>⌘</kbd> takes the place of <kbd>Ctrl</kbd>.

### Editing

| Keys | What they do |
|---|---|
| <kbd>N</kbd> | New task |
| <kbd>Insert</kbd> | Insert a task above |
| <kbd>Ctrl</kbd>+<kbd>Enter</kbd> | Insert a task below |
| <kbd>F2</kbd> or <kbd>Enter</kbd> | Edit the cell |
| <kbd>Delete</kbd> | Empty the cell |
| <kbd>Ctrl</kbd>+<kbd>D</kbd> | Fill down |
| <kbd>Alt</kbd>+<kbd>Shift</kbd>+<kbd>→</kbd> or <kbd>←</kbd> | Indent or outdent. Also <kbd>Ctrl</kbd>+<kbd>]</kbd> and <kbd>[</kbd>, or <kbd>Alt</kbd>+<kbd>→</kbd> and <kbd>←</kbd> |
| <kbd>Alt</kbd>+<kbd>↑</kbd> or <kbd>↓</kbd> | Move the task up or down |
| <kbd>Ctrl</kbd>+<kbd>Delete</kbd> | Delete the selected tasks |
| <kbd>Ctrl</kbd>+<kbd>C</kbd>, <kbd>X</kbd>, <kbd>V</kbd> | Copy, cut and paste cells or rows, also with a spreadsheet |
| <kbd>Ctrl</kbd>+<kbd>Z</kbd> | Undo |
| <kbd>Ctrl</kbd>+<kbd>Y</kbd> or <kbd>Ctrl</kbd>+<kbd>Shift</kbd>+<kbd>Z</kbd> | Redo |

While typing in a cell: <kbd>Enter</kbd> and <kbd>Shift</kbd>+<kbd>Enter</kbd> go down and up, <kbd>Tab</kbd> and <kbd>Shift</kbd>+<kbd>Tab</kbd> go across, <kbd>↑</kbd> and <kbd>↓</kbd> choose from a list, and <kbd>Esc</kbd> cancels.

### With whole rows selected

Click a row number, or press <kbd>Shift</kbd>+<kbd>Space</kbd>.

| Keys | What they do |
|---|---|
| <kbd>Tab</kbd>, <kbd>Shift</kbd>+<kbd>Tab</kbd> | Indent, outdent |
| <kbd>Delete</kbd> or <kbd>Backspace</kbd> | Delete the tasks |
| <kbd>Enter</kbd> | Open the details |

### Moving around

| Keys | What they do |
|---|---|
| Arrows | Move between cells |
| <kbd>Shift</kbd>+arrows | Extend the selection |
| <kbd>Tab</kbd>, <kbd>Shift</kbd>+<kbd>Tab</kbd> | Next or previous cell that can be edited |
| <kbd>Shift</kbd>+<kbd>Space</kbd> or <kbd>Esc</kbd> | Go from a cell to its whole row |
| <kbd>Ctrl</kbd>+<kbd>A</kbd> | Select all |
| <kbd>Esc</kbd> | Clear the selection |
| <kbd>Alt</kbd>+<kbd>Enter</kbd> or <kbd>Shift</kbd>+<kbd>F2</kbd> | Open the details |
| <kbd>Shift</kbd>+<kbd>F10</kbd> | Menu of the task |
| <kbd>Ctrl</kbd>+<kbd>F</kbd> | Find in the list |

### The chart

| Keys | What they do |
|---|---|
| <kbd>W</kbd> | Why is the task on this date? |
| <kbd>C</kbd> | Focus the critical path |
| <kbd>T</kbd> | Go to today |
| <kbd>F</kbd> | Fit to window |
| <kbd>+</kbd>, <kbd>-</kbd> | Zoom in, zoom out |

### Views

Press the letters one after the other.

| Keys | View |
|---|---|
| <kbd>1</kbd> | Gantt |
| <kbd>2</kbd> | Network |
| <kbd>3</kbd> | WBS |
| <kbd>4</kbd> | Usage |
| <kbd>5</kbd> | People |
| <kbd>G</kbd> <kbd>O</kbd> | Overview |
| <kbd>G</kbd> <kbd>B</kbd> | Board. <kbd>N</kbd> adds a card |
| <kbd>G</kbd> <kbd>C</kbd> | Calendar. <kbd>N</kbd> adds a task on the chosen day; <kbd>Page Up</kbd> and <kbd>Page Down</kbd> go back and forward |
| <kbd>G</kbd> <kbd>H</kbd> | Home: your projects and templates |

### People

| Keys | What they do |
|---|---|
| <kbd>N</kbd> | Add people |
| <kbd>A</kbd> | Assign the task to… |
| <kbd>O</kbd> | Next over-booked day |
| <kbd>Alt</kbd>+<kbd>←</kbd> or <kbd>→</kbd> | Move the task a day earlier or later |
| <kbd>Alt</kbd>+<kbd>↑</kbd> or <kbd>↓</kbd> | Assign the task to the person above or below |

### The program

| Keys | What they do |
|---|---|
| <kbd>Ctrl</kbd>+<kbd>K</kbd> or <kbd>/</kbd> | Search tasks and commands |
| <kbd>Ctrl</kbd>+<kbd>O</kbd> | Open a project |
| <kbd>Ctrl</kbd>+<kbd>Alt</kbd>+<kbd>N</kbd> | New project |
| <kbd>Ctrl</kbd>+<kbd>Shift</kbd>+<kbd>S</kbd> | Save as |
| <kbd>Ctrl</kbd>+<kbd>P</kbd> | Print or save as PDF |
| <kbd>Ctrl</kbd>+<kbd>+</kbd>, <kbd>-</kbd>, <kbd>0</kbd> | Make the app larger, smaller, normal |
| <kbd>?</kbd> | Keyboard shortcuts |
