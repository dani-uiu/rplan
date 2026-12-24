# Design

How rplan should look, feel and behave, and why. Read this before you touch the interface.

## Who it is for

1. **The planner** builds and defends a schedule: a site engineer, a PMO analyst, a studio
   producer. Lives in the Gantt for hours, thinks in rows and keys, comes from MS Project or
   ProjectLibre. Needs speed, exact control and trust in the numbers.
2. **The lead** opens the plan twice a week to ask "are we going to make it, and what do I do
   about it?". Does not know what free slack is and should not have to.
3. **The newcomer** needs a plan by this afternoon and has never used a scheduler.

A feature is done when all three are served: the newcomer finds it, the lead understands its
answer, the planner can do it without the mouse.

## Principles

1. **The chart is the product.** Chrome above the chart is at most 112 px. Every permanent
   control has to earn its place; the rest lives in the command palette and in menus.
2. **Answer, then evidence.** Lead with the sentence a person would say ("Finishes Fri 15 Jan,
   3 days late, because QA waits for Ana"), then show the figures behind it.
3. **Never change something silently.** If dragging a bar would add a constraint, say so and
   offer the alternative. Everything can be undone, and the message says what happened.
4. **Direct first, form second.** Drag it, type into it, paste into it. The panel is for detail.
5. **Explain at the point of use.** Technical terms carry a one-line explanation where they
   appear. Errors say what to do next.
6. **Plain text stays plain.** The `.plan` file stays readable and diffable by people.
7. **Same app everywhere.** Windows, macOS, Linux and the web share one interface. The web
   version keeps files in the browser: no account, no upload.

## Look

Quiet, exact, instrument-like: a drafting table, not a landing page. Flat surfaces, hairline
rules, tabular figures. Colour is reserved for meaning, so the critical path is the loudest thing
on screen.

Do not use: gradients, glows, glass, coloured shadows, emoji as icons, uppercase micro-labels
with wide tracking, a card around every number, pill-shaped everything, or centred marketing copy.

### Colour

| Token | Light | Dark | Use |
|---|---|---|---|
| `--bg` | `#F1F3F4` | `#0D1113` | behind panels |
| `--panel` | `#FFFFFF` | `#14191C` | main surfaces |
| `--panel2` | `#F7F8F9` | `#1A2024` | headers, hovered rows |
| `--panel3` | `#E9EDEF` | `#242C31` | pressed, wells |
| `--line` / `--line2` | `#D9DFE3` / `#E7EBEE` | `#2C363C` / `#20282D` | rules / row rules |
| `--ctl` | `#7C8891` | `#66747E` | borders of inputs (3:1) |
| `--fg` / `--mut` / `--dim` | `#12181D` / `#4E5A64` / `#626E78` | `#E7ECEF` / `#A3B0B9` / `#8795A0` | text |
| `--acc` / `--acc-ink` | `#0B6776` / `#FFFFFF` | `#4DBDCD` / `#04252B` | focus, selection, primary action |
| `--bar` / `--bar-done` | `#1A7F8F` / `#0C5563` | `#1D7F8F` / `#0F4F5A` | task bar / part done |
| `--crit` / `--crit-done` | `#C8460C` / `#8F2F06` | `#C94F14` / `#7E2C07` | critical path |
| `--crit-text` | `#B23D08` | `#FF9A66` | critical as text |
| `--err` | `#B5123A` | `#FF7A90` | errors, over-booked, late |
| `--warn` | `#855500` | `#F0B64A` | needs attention |
| `--good` | `#1B7340` | `#55C78E` | on track, done |

- **Critical is orange, wrong is crimson.** Being critical is a fact, not a mistake. An error also
  has an icon and words, never colour alone.
- Text and its background reach 4.5:1; control borders, bars and icons reach 3:1.
- The theme follows the system until the person picks one.

### Type and space

System UI font (`"Segoe UI Variable Text","Segoe UI",-apple-system,system-ui,sans-serif`), 13 px
base, 12 px secondary, never below 11 px. Weights 400, 550 and 650. `font-variant-numeric:
tabular-nums` on every figure. Spacing is 4, 8, 12, 16, 24. Radius is 4 px for bars and inputs,
6 px for buttons and menus, 10 px for dialogs. One shadow, for things that float. Sentence case.

### Icons

Stroke icons on a 24 px grid from `ICON` in `icons.js`, drawn with `ic('name')`. An icon-only
button has an `aria-label` and a tooltip that includes its shortcut.

### Motion

120–180 ms, ease-out, only to explain a change of place. Nothing moves under
`prefers-reduced-motion`.

## Layout

```
header   44  mark · Home · project ▾ · views · ······ · search/command (Ctrl K) · problems · share · more
toolbar  40  the current view's own tools, most used first; overflow goes into "More"
facts    28  Finish Fri 15 Jan · 34 days · 22 % · $24,500 · 3 critical · Ana over-booked
view         the chart, the board, …                                  | details panel (360)
status   24  file · saved · zoom
```

Facts are text, not cards; each one that has a reason behind it is a button that shows it.
Below 700 px the views move to a bar at the bottom, the details panel becomes a full-height sheet,
and the Gantt shows names or bars with one tap between them. Targets are at least 40 px there.

## Function by function

| Function | The person wants | Decision |
|---|---|---|
| Grid | to type a plan as fast as in a spreadsheet | A cell cursor: arrows, Enter, Tab, F2, type to replace, Ctrl+D fill down, paste a block anywhere. Columns resize and reorder from the header. Two modes, told apart by the frame: with a framed cell, Tab goes to the next cell and Delete empties it; with a whole row (its number, Shift+Space or Esc), Tab indents, Delete deletes and letters are shortcuts. |
| Table/chart split | to see names or dates | A splitter that remembers its place; the chart never gets under 45 % by default. |
| Bars | to move, stretch, start late | Move, both edges, progress handle; a live label with the new dates. Moving a linked task asks once: keep the link and add lag, or pin the date. |
| Links | to say "this waits for that" | Drag from either end; drop on a bar; a small popover sets type and lag. |
| Critical path | to know what matters | On by default as colour. The toggle dims the rest. |
| "Why this date?" | to defend the date | Every start names its driver and the chain back to the project start. |
| Problems | to fix, not to read | Each problem offers its fixes as buttons and previews the result. |
| Leveling | nobody double-booked | A preview says how the finish date changes before anything is applied. |
| Baseline | to compare with the promise | "vs baseline" is a sentence first; numbered baselines are under More. |
| Overview | "are we going to make it?" | One page: verdict, what is late and why, next two weeks, who is overloaded, money. |
| Risk | a date I can promise | Three-point estimates and a simulation; the answer is "an 80 % chance of finishing by 29 Jan". |
| What-if | to try without fear | Scenarios are copies; the comparison shows what moved. |
| Board | to run the week | Not started, in progress, done; drag to update. |
| Calendar view | when things happen | A month with tasks and days off. |
| Team | to balance work | One lane per person; drag a task to another person or day. |
| Reports | something to send | Every report opens with a written conclusion. |
| Import | not to lose anything | Round trips are lossless. What cannot be represented is listed, never dropped in silence. |
| Home | to go on, or to begin without facing a blank page | The first thing on every start, and one button away from any project. Projects and templates are cards with a real chart of their plan: names, bars, today. One row of projects, so that the templates are in sight. What one does (new, open, import, tour, sample) stays on the left. |
| New project | to know what a template brings before choosing it | The templates are all in sight, not in a list to open; the chosen one is drawn whole, with names and months, beside the name and calendar. |
| Tour | to learn by doing, once | Nine steps on the real interface with a sample that belongs to nobody. In three of them the person does it (types, drags, asks), and the text says what changed. "Do it for me" always works, Esc always leaves, and it is offered once. |

## Accessibility

WCAG 2.2 AA. Everything works from the keyboard with a visible `:focus-visible` ring. The grid is
`role="treegrid"`; bars have text alternatives; dialogs trap and return focus; live messages use
`role="status"`. Colour is never the only signal.

## Words

English source, Spanish translation, both written by someone who plans work. Verbs on buttons
("Save baseline"). No exclamation marks. A message says what happened and how to go back:
"Moved “Backend API” to 23 Nov. Ctrl+Z undoes it."

### Words we use

One word for one thing, everywhere. Say what it is or what the person gets, in short complete
sentences: no metaphors, no riddles. A label is a noun, a button is a verb, an error says what
happened and what to do. Spanish is the Spanish of Mexico, with "tú".

| English | Spanish | Notes |
|---|---|---|
| start / finish date | comienzo / fecha de fin | Not "the finish moves": the finish date changes, or the project is late. Not "el final". |
| critical path | ruta crítica | |
| slack | holgura | Not "room" or "margen". Days ahead of a deadline: "días de anticipación". |
| late, behind | atraso, atrasarse | Missing its deadline: "fuera de plazo". |
| lag, lead | retraso, adelanto | "Retraso" is only the lag of a link. |
| overlap | traslape, traslaparse | |
| later / earlier | después / antes | "3 días después" |
| level, leveling | redistribuir, redistribución | What it does to a task is "posponer". |
| over-booked | con sobrecarga | |
| available | disponible, tiempo disponible | Not "free" or "libre"; "día libre" is a day off. |
| assign | asignar | Not "give". |
| working day / holiday | día laborable / día festivo | |
| calendar time | tiempo natural, días naturales | |
| baseline | línea base | |
| planned / actual | planeado / real | |
| progress, % done | avance, % de avance | |
| not started, in progress, done | sin empezar, en curso, terminado | |
| milestone, phase, summary task | hito, fase, tarea de resumen | |
| predecessor, constraint, deadline | predecesora, restricción, fecha límite | |
| finish by a date | terminar a más tardar el… | |
| simulations, chance | simulaciones, probabilidad | "2,000 simulaciones" |
| budget, forecast, earned value | presupuesto, pronóstico, valor ganado | |
| scenario | escenario | |
| report | reporte | |
| add, press, mouse | agregar, presionar, mouse | |

Names of people, tasks and files go in “ ”, in both languages.
