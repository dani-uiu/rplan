# The `.plan` format

[All of the guide](README.md)

A project is a text file in UTF-8. Each line is a setting, a person or a task, with its parts separated by `|`. You can write it by hand; rplan reads it again when it changes on disk.

rplan writes the whole file when it saves. Lines that start with `#` are ignored and **are not kept**: put remarks in a task's `note`.

```text
project Website Launch
start 2026-11-09
status 2026-11-18
week Mon-Fri 08:00-12:00 13:00-17:00
week Sat,Sun off
holiday 2026-11-26 Thanksgiving
holiday every 12-25 observed Christmas
calendar Night | week Mon-Fri 22:00-24:00 | week Sat,Sun off
resource Elena | rate 85 | rate 95 from 2027-01-01 | group Eng/Backend | off 2026-11-20
resource Cement | type material | unit bags | rate 9.5
field Dept | code | Eng, Eng.Backend, Sales
risk default 90%-130% correlation 30%
# id | name | duration | predecessors | resources | % done | attributes
task 10 | Design phase |
  task 2 | Requirements | 3d | | Elena | 100 | as=2026-11-09T08:00; af=2026-11-11T17:00
  task 3 | UX design | 5d | 2FS+1d | Elena[50%], Cement[20] | 60 | deadline=2026-11-27
task 4 | Review | 2d | 3FS+50% | Marcus[50% delay=4h contour=bell] | | x:Dept=Eng.Backend
task 5 | Launch | 0 | 10,4
```

Dates are `2026-11-09`; with an hour, `2026-11-09T08:00`.

## Project lines

| Line | Meaning |
|---|---|
| `project`, `start` | name and first day |
| `status` | status date |
| `currency` | symbol for costs |
| `week <days> <hours>` or `week <days> off` | working week. Without any, Monday to Friday, 8 to 12 and 13 to 17 |
| `dayhours` | hours in one "day" of duration |
| `holiday <date> name`, `holiday <date>..<date> name` | days off |
| `holiday every …` | a day off each year, see below |
| `workday <date> [hours] [name]` | an extra working day |
| `calendar <name> \| week …` | a named calendar for single tasks |
| `pool <file>` | shared team file |
| `resource` | a person, material or cost |
| `field <name> \| <kind> \| <values>` | custom field: `text`, `number`, `date`, `flag` or `code` |
| `leveling` | `slack`, `split`, and `order=standard`, `order=priority` or `order=id` |
| `risk` | how far off estimates are, for tasks without their own |

**Holidays that repeat:** `12-25` for a fixed day, `3rd Mon Jan` for a weekday of a month, `easter-2` for days before or after Easter. Add `observed`, `monday` or `substitute` to move one that falls on a weekend.

## People, materials and costs

`resource <name> | …` with any of:

| Part | Meaning |
|---|---|
| `type material`, `type cost` | something other than a person |
| `rate 85`, `rate 95 from 2027-01-01` | cost per hour or per unit |
| `overtime`, `peruse` | overtime rate, cost each time it is used |
| `capacity 50`, `capacity 50 from <date>` | percent of full time |
| `week`, `off <date>..<date>` | own working week, days off |
| `accrue start`, `accrue end`, `accrue prorated` | when its cost counts |
| `group`, `initials`, `email`, `note`, `unit` | details |

## Tasks

`task <id> | <name> | <duration> | <predecessors> | <resources> | <% done> | <attributes>`

The id is a number that never changes, so links survive when tasks move. Two spaces of indent for each level; the task above becomes a summary. Empty parts at the end can be left out.

**Durations:** `30m`, `4h`, `3d`, `2w`, `2mo` (a month is 20 working days). `0` is a milestone. An `e` in front counts calendar time, nights and weekends included: `3ed`, `12eh`.

**Predecessors:** `3` is finish-to-start. `3SS`, `3FF` and `3SF` are the others. Then a lag: `3FS+2d`, `3-4h`, `3+12eh`, or a share of the predecessor, `3FS+50%`. Separate several with commas.

**Resources:** `Elena`, `Marcus[50%]`, `Cement[20]`, `Travel[$400]`, and details inside the brackets: `Elena[50% delay=1d work=16h contour=back]`.

**Attributes**, separated by `;`:

| Attribute | Meaning |
|---|---|
| `snet`, `snlt` | start no earlier, no later than |
| `fnet`, `fnlt` | finish no earlier, no later than |
| `mso`, `mfo` | must start on, must finish on |
| `alap` | as late as possible |
| `deadline` | warn when it finishes later |
| `est=2d/3d/6d` | three durations: good, likely, bad |
| `type=units`, `type=work` | fixed units, fixed work. Without it, fixed duration |
| `work` | hours of effort |
| `cost` | fixed cost |
| `as`, `af`, `ac` | actual start, finish and cost |
| `ot` | overtime per person |
| `split` | pauses |
| `delay`, `lsplit` | what leveling added |
| `manual` | start by hand |
| `inactive` | keep it but ignore it |
| `priority` | 0 to 1000, for leveling |
| `cal` | a named calendar |
| `sub` | the task stands for another `.plan` file |
| `ext=Other.plan#5FS+1d` | waits for a task of another project |
| `x:Name` | value of a custom field |
| `base`, `base1` to `base10` | baselines: start/finish/cost/work |
| `note` | free text |

## In Git

One line for each task means one line for each change. Next to a project on the desktop, rplan keeps `.rplan-history` (earlier versions) and `.rplan-scenarios`. With Git you will probably want:

```
# .gitignore
.rplan-history/
```

To fail a build when a deadline is missed, run `rplan check project.plan`.
