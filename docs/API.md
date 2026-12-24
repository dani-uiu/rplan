# The rplan API

The interface talks to the engine through these requests: over HTTP on the desktop, through a web
worker on the web. Both reach the same `route` in `src/server.rs`.

- [Conventions](#conventions)
- [The project](#the-project) · [Changes with one click](#changes-with-one-click) · [Files](#files) · [History](#history) · [Export](#export)
- [Why this date](#get-apiwhy) · [Path between two tasks](#get-apipath)
- [Risk](#get-apirisk)
- [What-if](#post-apiwhatif) · [Compare](#post-apicompare) · [Scenarios](#scenarios)
- [Problems and fixes](#get-apifixes) · [Schedule health](#get-apihealth)
- [Command line](#command-line)

## Conventions

**Access.** The server listens on `127.0.0.1` only. Every `/api/` request needs the session token, in
the `X-Rplan-Token` header or as `?token=` (for downloads). A wrong `Host`, `Origin` or token gets 403.

**Answers** are JSON. Success is `200` with `"ok":true`; a failure is
`{"ok":false,"error":"there's no task 99"}` with `400` (bad request), `403`, `404` or `409`.
Error texts are English.

**Conflicts.** Requests that write accept `X-Rplan-Rev`, the `rev` the page last saw. If the file
changed since, nothing is written and the answer is `409`. Marked **writes** below.

**Working inside a scenario.** With the header `X-Rplan-Scenario: Plan%20B` (the name, encoded), or
`?scenario=` for downloads, a request reads and writes that scenario's file instead of the plan, with its
own history. `path` is still the project's and `scenario` says the name (`null` in the plan). If the
scenario isn't there any more the answer is `410`. Requests about the folder (`/api/files`, `/api/open`,
`/api/create`, `/api/scenarios`) ignore it.

**The tour's plan.** `POST /api/start/practice?lang=en` writes a sample that is nobody's project and answers with it, like
`/api/project`. With the header `X-Rplan-Practice: 1` (or `?practice=1` for downloads) a request reads and writes that plan. It is never listed.
`POST /api/start/practice-end` deletes it, and after that the header gets `410`. Requests about the folder ignore it.

**Units**, everywhere unless a field says otherwise:

| What | Unit |
|---|---|
| moments (`start`, `finish`, `at`, `es`, `ef`, `t`…) | minutes since midnight of the project's start day |
| day numbers (`deadline` in the project, days of a load) | days since the project's start day |
| dates in quotes | `YYYY-MM-DD` |
| durations, lags, slack, work, gaps, gains | working minutes (of the clock when `elapsed` is true) |
| `…Days` | working days, with decimals |
| `chance`, `criticality` | 0 to 1 |
| `units`, `capacity`, `pct` | percent |

A finish is the moment work stops: 17:00, not midnight of the next day.

**Codes, not sentences.** The engine explains itself with codes and figures; the interface puts them
into words. New codes may be added, so show something sensible for one you don't know.

Examples use the sample project (`rplan demo`), shortened with `…`.

## The project

### GET /api/project

The whole project, scheduled. Most requests that change it answer with the same thing (called
*project JSON* below), often with a `note` that says what was done.

```json
{"ok":true,"path":"C:/plans/web.plan","scenario":null,"rev":"1794211200000","name":"Website Launch","start":"2026-11-09",
 "status":null,"currency":"$","dayMinutes":480,"startT":480,"finish":42780,"finishDate":"2026-12-08",
 "leveling":{"slack":false,"split":false,"order":"standard"},"risk":{"range":null,"correlation":0},
 "cost":20320,"work":15840,"critical":[1,2,3,5,7,8,9],"text":"project Website Launch\n…",
 "resources":[…],"loads":[…],"tasks":[…]}
```

| Field | Meaning |
|---|---|
| `week`, `exceptions`, `recurring`, `holidays`, `calendars` | working time as written; `holidays` are the resulting `[day, name]` |
| `warnings` | what couldn't be read (linked files, mostly) |
| `fields` | custom fields: `name`, `kind`, `values` |
| `risk` | the `risk` line: `range` `[90,130]` or `null`, and `correlation` |
| `resources` | people, materials and costs, with `declared` (has a line of its own) and `pooled` |
| `loads` | per person: `work`, `cost`, `over` (days over capacity), `days` as `[day, percent, minutes, [task ids]]`, `caps` |
| `otherLoads` | the same people's load in other projects of the pool |
| `ev` | earned value: `bac`, `pv`, `ev`, `ac` |
| `text` | the `.plan` text |

Each task has what's written in the file (`id`, `name`, `level`, `dur`, `elapsed`, `work`, `deps`,
`who`, `pct`, `constraint` as `{type, at}`, `deadline`, `fixed`, `delay`, `baselines`, `note`, `as`, `af`,
`ac`, `ot`, `splits`, `lsplits`, `manual`, `priority`, `cal`, `sub`, `xdeps`, `fixedUnits`, `x`) and what
the engine worked out:

| Field | Meaning |
|---|---|
| `est` | `[optimistic, likely, pessimistic]` duration, or `null`; elapsed minutes if the task is `elapsed` |
| `es`, `ef`, `ls`, `lf` | early and late start and finish |
| `slack`, `free` | total and free slack; negative when the plan is short of time |
| `crit`, `late`, `conflict` | on the critical path; past its deadline; its constraint can't be met |
| `edur`, `span`, `workT`, `cost`, `pctR` | effective duration, length, total work, total cost, percent rolled up |
| `summary`, `inactive`, `started`, `done`, `wbs` | state and outline number |
| `bac`, `pv`, `ev`, `acv` | earned value |
| `slip` | working minutes later than the baseline |

### POST /api/save

**Writes.** Body: the `.plan` text. `?note=` describes the edit for the history. Quick edits share
one entry; `?keep=1` gives this one its own. Answers with project JSON. A plan that can't be scheduled is refused and the file stays as it was.

```
POST /api/save?note=Move%20Launch        start 2026-11-09\ntask 1 | A | 1d | 2\ntask 2 | B | 1d | 1
→ 400 {"ok":false,"error":"these tasks wait on each other in a loop: 1, 2"}
```

### GET /api/rev

`{"rev":"1794211200000"}`: changes when the file does. Cheap enough to poll.

### GET /api/ping

`{"ok":true}`: keeps the server alive while a page is open.

### GET /api/usage

Work per day: `{"ok":true,"tasks":[[2,[[0,480],[1,480],[2,480]]]],"people":[{"name":"Ana","tasks":[[4,[[3,480]]]]}],"costs":[[2,[[0,480.5]]]]}`.
`tasks` and `people` are `[task id, [[day, minutes]…]]`, `costs` is `[task id, [[day, money]…]]`.

### GET /api/holidays

Public holidays by country, as rules for a `holiday every …` line:
`{"ok":true,"countries":[{"code":"CO","name":"Colombia","rules":["01-01 Año Nuevo","easter-2 Viernes Santo",…]},…]}`.

## Changes with one click

All **write**, keep the previous version in the history and answer with project JSON plus `note`.
They take no body.

| Request | Does |
|---|---|
| `POST /api/level` | delays or splits work until nobody is over-booked, by the project's `leveling` options |
| `POST /api/unlevel` | removes leveling delays and splits |
| `POST /api/progress` | marks progress as planned up to the status date |
| `POST /api/baseline?n=0` | saves baseline `n` (0–10) |
| `POST /api/baseline/clear?n=0` | clears it |
| `POST /api/new` | starts an empty project in the same file |
| `POST /api/sample?lang=es` | loads the sample project, with its names in English or, with `lang=es`, in Spanish |

Example: `POST /api/level` → `{"ok":true,…,"note":"Leveled: delayed 1 task(s) so nobody is over-booked"}`

## Files

| Request | Body | Answer |
|---|---|---|
| `GET /api/files` | | `{"ok":true,"dir":"C:/plans","current":"web.plan","files":[{"file":"web.plan","name":"Website Launch","modified":1794211200000}]}` |
| `POST /api/open` | a file name in the same folder: `office.plan` | project JSON of that file, which is now the open one |
| `POST /api/create` | the new project's name: `Office move` | project JSON of the new file |
| `POST /api/import?name=plan.xlsx` (**writes**) | the bytes of the file, of any format in `/api/formats` | project JSON plus what is listed below; replaces the open project |

`GET /api/formats` lists the formats: `id`, `label`, `extensions`, and whether each can be imported and exported.

`/api/import` also takes:

- `preview=1`: saves nothing and answers with what the file holds.
- `as=new`: makes a new project next to the open one instead of replacing it.
- `project=1`: which project, when the file has several (`projects` in the answer lists them).
- `map={"0":"name","2":"start"}`: the role of each column of a table; `table` in the answer has the detected roles, samples, sheets and date order.

The answer carries `format`, `notes` (what was changed or left out, in English) and `noteCodes`, the same notes
as codes with their values, for translating. The codes are in `src/formats/notes.rs` and their Spanish in `src/ui/notes.js`.

## History

Versions are numbered from 0 as `GET /api/history` lists them.

| Request | Answer |
|---|---|
| `GET /api/history` | `{"ok":true,"entries":[{"n":0,"ms":1794211200000,"note":"Edit","name":"Website Launch","tasks":11,"size":812}]}` |
| `GET /api/history/diff?n=0` | `{"ok":true,"added":["#12 Extra"],"removed":[],"changed":[{"task":"#7 Integration","fields":["duration"]}],"settings":false,"text":"…"}`; `added` is what restoring would remove |
| `POST /api/history/restore?n=0` (**writes**) | project JSON |

## Export

Downloads; the token usually goes in the address: `GET /api/export.plan?token=…`

| Request | File |
|---|---|
| `GET /api/export.plan` | the `.plan` file |
| `GET /api/export.xml` | Microsoft Project XML |
| `GET /api/export.html` | a standalone page with the chart (`&lang=es` in Spanish) |
| `GET /api/export/<id>` | any format of `/api/formats`: `xml`, `xlsx`, `csv`, `xer`, `gan`, `ics`, `md`, `mermaid`, `json`… |

`/api/export/<id>` takes `lang=es` (documents), and for calendars `who=Ana` or `only=milestones`. What the
format can't hold comes in the headers `X-Rplan-Notes` (English) and `X-Rplan-Note-Codes`, both percent-encoded JSON.

## GET /api/why

Why task `id` starts when it does. `GET /api/why?id=8`:

```json
{"ok":true,"id":8,"name":"QA & fixes","start":35040,"finish":42780,"slack":0,"crit":true,
 "driver":{"code":"link","at":35040,"id":7,"name":"Integration","on":8,"kind":"FS","lag":0,"elapsed":false,"pct":null},
 "steps":[{"code":"link","at":35040,"id":7,…}],
 "also":[],
 "end":{"code":"duration"},
 "earlier":{"without":[{"code":"link","id":7,…}],"start":14880,"gain":4320,"gainDays":9,
            "next":{"code":"link","at":14880,"id":6,"name":"Content writing","lag":480,…}},
 "chain":[{"id":8,"name":"QA & fixes","start":35040,"finish":42780,"driver":{…}},
          {"id":7,"name":"Integration",…},…,{"id":1,"name":"Kickoff",…,"driver":{"code":"project_start","at":480}}],
 "pushes":[{"code":"link","id":9,"name":"Launch","on":9,"drives":true,"gap":0,"kind":"FS","lag":0,"elapsed":false,"pct":null}]}
```

| Field | Meaning |
|---|---|
| `driver` | the reason that decides |
| `steps` | everything that placed it, in order: “Integration ends” and then “Bo is off until Thursday” |
| `also` | other limits that say exactly the same date |
| `end` | what sets the finish: `duration`, `summary` (its last task), `actual`, or `status` with `resumes` (what's left continues after the status date) |
| `earlier` | what would bring it forward: without `without` it would start at `start`, `gain` earlier, and `next` would decide. `null` if nothing would (it has a recorded start, is a summary, or starts with the project) |
| `chain` | the drivers back to the start of the project, this task first |
| `pushes` | the tasks that wait for this one. `drives`: it decides their start. `gap`: how much it could slip before it does in this task's own working time (`null` if that task no longer waits: it has dates of its own, recorded or set by hand) |

**Driver codes.** All have `at`, the start each one allows.

| Code | Meaning | Figures |
|---|---|---|
| `project_start` | nothing else holds it | |
| `link` | waits for another task | `id`, `name` of the predecessor; `on`: the task the link is written on (a summary above, sometimes); `kind` `FS` `SS` `FF` `SF`; `lag` (negative = lead), `elapsed`; `pct`: lag as a percentage of the predecessor, or `null` |
| `external` | waits for a task of another project | `label`, `kind`, `lag` |
| `constraint` | a date constraint | `type` (`snet` `fnet` `mso` `mfo`), `date`, `on`: the task that has it |
| `status` | unstarted work can't be before the status date | `date` |
| `actual` | it really started then | `finished` |
| `manual` | its start was set by hand | |
| `alap` | as late as possible | |
| `leveling` | delayed so nobody is over-booked | `delay`; `waitsFor`: `[{id, name, who}]`, the tasks that keep its people busy right before |
| `person` | its people don't work before then | `who`; `off`: true for days off, false for their working hours; `from`, `to` |
| `task_calendar` | the task's own calendar has no time before then | `calendar`, `from`, `to` |
| `pause` | a split falls right there | `from`, `to` |
| `calendar` | days without work in between (never the `driver`) | `days`, `holidays` (names), `from`, `to` |
| `summary` | a summary starts with its first task | `id`, `name` |
| `summary_end` | in `chain` only: a summary ends with its last task | `id`, `name` |

In `pushes`, `code` is `link` (with the figures of a link) or `leveling` (with `who`).

## GET /api/path

Everything between two tasks. `GET /api/path?from=2&to=7`:

```json
{"ok":true,"from":2,"to":7,"connected":true,"reversed":false,"tasks":[2,3,4,5,7],
 "links":[{"from":2,"to":3,"on":3,"drives":true,"gap":null,"kind":"FS","lag":0,"elapsed":false,"pct":null},…],
 "driving":[2,3,5,7]}
```

`tasks` come in schedule order. `driving` is the chain that decides the date of the later task, if it
goes through both (otherwise empty). `reversed` is true when the links go from `to` to `from`.

## GET /api/risk

Simulates the plan many times with durations drawn between the optimistic and the pessimistic
estimate (a PERT-beta curve with its peak at the likely one), and schedules every run for real.

| Parameter | Default | |
|---|---|---|
| `runs` | 2000 | up to 100,000; very large plans get fewer (`runs` in the answer; `asked` is what you asked for) |
| `seed` | 1 | the same seed gives the same answer, on any machine |
| `range` | the `risk` line | `90-130`: for tasks without `est`, percent of the duration |
| `correlation` | the `risk` line | 0–100: how much tasks run late together |
| `by` | | a date to give the odds for |

`GET /api/risk?range=85-140&by=2026-12-11`:

```json
{"ok":true,"runs":2000,"asked":2000,"seed":1,"range":[85,140],"correlation":0,"estimated":0,"defaulted":6,
 "finish":{"plan":42780,"planDate":"2026-12-08","chance":0.2135,"mean":44053,
   "percentiles":[{"p":10,"t":42598,"date":"2026-12-08"},…,{"p":80,"t":45284,"date":"2026-12-10"},…],
   "histogram":[{"from":"2026-12-08","to":"2026-12-08","n":409},…]},
 "by":{"date":"2026-12-11","chance":0.9975},
 "cost":{"plan":20320,"chance":0.163,"mean":20991.15,"percentiles":[{"p":10,"cost":20131},…],"histogram":[{"from":19095.42,"to":19299.5,"n":5},…]},
 "marks":[{"id":8,"name":"QA & fixes","plan":42780,"deadline":"2026-12-11","chance":0.9975,"percentiles":[…]}],
 "tasks":[{"id":5,"name":"Frontend","criticality":0.9995,"sensitivity":0.7412,"impact":0.7433,"mean":3000,"estimated":false},…]}
```

| Field | Meaning |
|---|---|
| `estimated`, `defaulted` | tasks with an `est` of their own, and tasks using the range. Both 0: nothing is uncertain, ask for estimates |
| `finish.chance`, `cost.chance` | odds of doing as well as the plan says |
| `percentiles` | P10 to P90 in tens, and P95: “80% sure by…” |
| `marks` | milestones and tasks with a deadline; `chance` is the odds of meeting it, `null` without one |
| `tasks` | uncertain tasks, the one to worry about first. `criticality`: share of runs in which it was on the critical path. `sensitivity`: correlation of its duration with the finish (−1 to 1). `impact`: both together, the order of the list. `mean`: average duration |

What's done doesn't vary, and what has started varies only in what's left. Leveling delays stay as
they are in the plan: runs aren't leveled again.

## POST /api/whatif

Body: `.plan` text. Answers with the project JSON it would have, without saving anything.

## POST /api/compare

What differs between two plans. `?a=` and `?b=` say which:

| Value | Plan |
|---|---|
| `current` (default for `a`) | the project as saved |
| `body` (default for `b`) | the `.plan` text in the request |
| `scenario:Name` | a scenario |
| `history:3` | version 3 of the history |

With `a=body&b=body` the request carries both texts, with a line `=====` between them.

```json
{"ok":true,"start":"2026-11-09",
 "a":{"name":"current","finish":42780,"finishDate":"2026-12-08","cost":20320,"work":15840,"over":4,"overWho":["Ana"],"late":[],"conflicts":[],"tasks":11},
 "b":{"name":"Plan B","finish":44220,"finishDate":"2026-12-09","cost":20320,"work":15840,"over":0,"overWho":[],"late":[],"conflicts":[],"tasks":11},
 "delta":{"finish":480,"finishDays":1,"cost":0,"work":0,"over":-4},
 "added":0,"removed":0,"moved":4,"edited":2,"settings":false,
 "tasks":[{"id":6,"name":"Content writing","change":"changed","edited":true,"summary":false,"start":[4800,22080],"finish":[12540,31260],
           "startDays":8,"finishDays":8,"dur":[1920,1920],"cost":[2720,2720],"work":[1920,1920],"crit":[false,false]},…]}
```

- **Totals** (`a`, `b`): `over` is person-days over capacity; `late` and `conflicts` are ids of tasks past
  their deadline and with a constraint that can't be met. The same fields appear in scenarios and fixes.
- **`tasks`** has only what changed. Pairs are `[in a, in b]`, with `null` on the side where the task doesn't
  exist (`change` is `added` or `removed`). `edited` means someone changed the task itself; without it, it
  only moved because of others.
- `moved` doesn't count summaries. `settings` is true if something other than tasks changed (calendar, people…).
- Moments on both sides count from the start day of `a`, given in `start`.

## Scenarios

Named copies of the project, kept as `.rplan-scenarios/<file>/<name>.plan` next to it.

| Request | Body | Does |
|---|---|---|
| `GET /api/scenarios` | | lists them |
| `GET /api/scenarios/open?name=Plan B` | | project JSON of one, to look at |
| `POST /api/scenarios?name=Plan B` | `.plan` text, or empty for the current plan | creates one; refused if the name is taken |
| `POST /api/scenarios/update?name=Plan B` | the same | replaces its plan |
| `POST /api/scenarios/rename?name=Plan B&to=Fast` | | renames it |
| `POST /api/scenarios/delete?name=Fast` | | deletes it; the answer has `deleted: {name, text}`, so it can be created again |
| `POST /api/scenarios/apply?name=Fast` (**writes**) | | makes it the project; the old plan goes to the history. Project JSON plus `note` |

Creating, updating, renaming and deleting answer with the new list:

```json
{"ok":true,"current":{"finish":42780,"finishDate":"2026-12-08","cost":20320,"over":4,…},
 "scenarios":[{"name":"Plan B","modified":1794211200000,"finish":44220,"finishDate":"2026-12-09","cost":20320,"over":0,…,
               "finishDays":1,"costDelta":0,"overDelta":-4},
              {"name":"Broken","modified":1794211200000,"error":"line 1: …"}]}
```

Totals are those of [compare](#post-apicompare); `finishDays`, `costDelta` and `overDelta` are against the
current plan. Characters a file name can't hold are replaced: use the names from the answer.

## GET /api/fixes

What's wrong with the plan, and changes that would help, each tried on the real scheduler.
`?task=8` or `?who=Ana` asks only about one task or person.

```json
{"ok":true,"before":{"finish":42780,"cost":20320,"over":4,…},"counts":{"over_booked":1},"cut":false,
 "problems":[{"code":"over_booked","sev":2,"who":"Ana","days":4,"first":"2026-11-12","last":"2026-11-17","tasks":[4,6],
   "fixes":[{"code":"reassign","key":"reassign|6|Ana|Cy","task":6,"name":"Content writing","from":"Ana","to":"Cy","sameGroup":false,
             "solves":true,"yields":false,"finishDays":0,"costDelta":-800,"overDelta":-4,"after":{"finish":42780,"cost":19520,"over":0,…}},
            {"code":"level","key":"level","solves":true,"yields":false,"finishDays":1,…}]}]}
```

Problems come worst first: `sev` 2 = the plan fails, 1 = needs attention, 0 = worth a look. At most ten of
each kind are listed; `counts` has them all. `cut` is true when some ideas weren't tried, to answer
quickly: ask about the task or person to get them.

| Problem | Meaning | Figures (besides `task`, `name`) |
|---|---|---|
| `late` | past its deadline | `deadline`, `finish`, `by` (minutes) |
| `conflict` | its constraint can't be met | `type`, `date`, `by` |
| `negative_slack` | tasks without enough time for what comes after; `task` is the worst | `by`, `tasks` |
| `over_booked` | someone has more work than hours | `who`, `days`, `first`, `last`, `tasks` |
| `behind` | less done than it should be at the status date | `done`, `expected` (percent) |
| `unassigned` | nobody does it (only in projects with people) | |
| `long` | longer than 44 days | `dur` |
| `no_predecessor`, `no_successor` | loose ends | |
| `summary_link` | a summary has predecessors of its own | `from` (ids) |

Fixes come best first: those that solve the problem, then those that don't just give way to it
(`yields`), then the earliest finish. `after` has the plan's totals with the fix.

| Fix | Does | Figures |
|---|---|---|
| `level`, `level_slack` | levels everyone; the second never changes the finish date | |
| `reassign` | gives the task to someone free | `task`, `name`, `from`, `to`, `sameGroup` |
| `add_person` | adds someone free to effort-driven work | `task`, `name`, `who`, `sameGroup` |
| `assign` | gives it someone | `task`, `name`, `who`, `sameGroup` |
| `overlap` | starts before its predecessor ends | `task`, `name`, `with`, `withName`, `minutes` |
| `shorten` | cuts the duration | `task`, `name`, `minutes` |
| `relax_constraint` | “must start on” becomes “no earlier than” | `task`, `name`, `type` |
| `drop_constraint` | removes it | `task`, `name`, `type` |
| `move_constraint` | moves its date to what the plan reaches | `task`, `name`, `type` |
| `move_deadline` | moves the deadline to what the plan reaches | `task`, `name`, `date` |
| `progress` | marks what was expected as done | `task`, `name` |
| `link` | links two tasks finish-to-start | `from`, `fromName`, `to`, `toName` |
| `split_task` | cuts a long task into parts in a row | `task`, `name`, `parts` |
| `move_link` | moves a summary's links to its first tasks | `task`, `name` |

Leveling is tried with a quick search here and a thorough one when applied, so the result can be better
than announced.

### POST /api/fix

**Writes.** `?key=` is a fix's `key` (encoded: `shorten%7C7%7C480`). Answers with project JSON
and a `note` in English. With `&preview=1` nothing is saved: send the answer's `text` to `/api/save` to keep it.
A preview can also carry a `.plan` text in its body, to try the fix on that instead of the saved plan.

`POST /api/fix?key=shorten%7C7%7C480` → `{"ok":true,…,"note":"Shortened “Integration” by 1d"}`

## GET /api/health

Fourteen checks of the plan's quality, inspired by the public DCMA 14-point assessment.

```json
{"ok":true,"passed":10,"failed":1,"skipped":3,
 "checks":[{"code":"lags","value":11.11,"limit":5,"op":"<=","unit":"pct","pass":false,"count":1,"total":9,"tasks":[8]},…]}
```

`pass` is `null` when there's nothing to measure. `count` of `total` items fail, on `tasks`.

| Code | Checks | Limit |
|---|---|---|
| `logic` | open tasks without a predecessor or a successor (except the first and the last) | ≤ 5% |
| `leads` | links with a negative lag | 0% |
| `lags` | links with a lag | ≤ 5% |
| `link_types` | links that aren't finish-to-start | ≤ 10% |
| `hard_constraints` | must start/finish on, no later than | ≤ 5% |
| `high_slack` | more than 44 days of slack | ≤ 5% |
| `negative_slack` | not enough time | 0% |
| `long_tasks` | longer than 44 days | ≤ 5% |
| `invalid_dates` | actuals after the status date, or unstarted work before it (needs a status date) | 0% |
| `resources` | tasks without people or cost | 0% |
| `missed_tasks` | should have finished by the status date, and didn't or were late (needs a baseline) | ≤ 5% |
| `critical_path` | how much of a 100-day delay on the critical path reaches the finish | ≥ 0.99 |
| `cpli` | critical path length index: is the time left enough for the baseline's finish, or the last deadline? | ≥ 0.95 |
| `bei` | baseline execution index: finished tasks against those due (`tasks`: the ones missing) | ≥ 0.95 |

## Command line

The same answers in a terminal; with `--json`, exactly as above.

| Command | JSON |
|---|---|
| `rplan show <file> --json` | project JSON |
| `rplan why <file> <id> --json` | `/api/why` |
| `rplan risk <file> [--runs N] [--seed N] [--range 90%-130%] [--correlation N] [--by DATE] --json` | `/api/risk` |
| `rplan compare <a> <b> --json` | `/api/compare` |
| `rplan check <file> --json` | `{"ok":false,"deadlinesMissed":true,"fixes":{…},"health":{…}}` |

`rplan check` ends with exit code 1 when a deadline is missed, so it can guard a plan in CI. The `ok` of its
JSON says the same. Warnings go to the error output.

## How dates are worked out

**Which links hold.** A task moves with its predecessors until it has dates of its own: an actual start or
finish, or a start set by hand. Progress alone (60 % and no actual start) isn't a date, so those tasks still
wait, and what comes before them can be critical. A "must" date doesn't move either, but limits what comes before it.

**Slack** is how much later a task can be, in its own working time, without moving the finish or breaking a
limit (deadline, "no later than", "must" date); critical means none is left. Tests compare it with really delaying
each task of hundreds of small plans. It differs on purpose in these cases:

- *Nights and weekends aren't room.* Slack counts working time, so work in calendar time (`3ed`) that could slip
  through a weekend still has 0.
- *Limits already broken.* Slack says when the task has to be done for the limit to be kept, even if something else
  breaks it anyway.
- *Links out of a summary by its start* (`SS`, `SF`), or a "no later than" or "must" start on one. The summary starts
  with the first of its tasks, so delaying only one of several moves nothing, but each carries the limit: otherwise none would be critical.
- *A percent lag after a summary* grows with the summary. A task that both starts and ends it moves it without making it longer, and
  still gets the slack of one that makes it longer.
- *Must and as-late-as-possible tasks* have no slack: they are where they have to be.
- *What waits for the status date.* When what's left of a task resumes after the status date, an earlier start wins nothing,
  so what comes before it doesn't get the task's negative slack.

Where rplan and Microsoft Project may differ:

- “No later than” constraints never break a link: the task keeps its real date and gets `conflict`.
- A lag counts working time of the project calendar.
- A fixed duration stays as it is when people have their own hours (`work=`) on the task; it only grows if
  someone's hours don't fit.
- On effort-driven tasks, people's own hours are part of the task's work and the others share the rest. If
  everyone has their own, those add up to the work (`workT`), whatever the task's `work=` says.
- When several people share a task, it advances only while all of them work.
