# Risk, scenarios and schedule health

[All of the guide](README.md)

## How likely is it to finish on time?

One finish date is the answer if every estimate is exactly right. rplan can play the project out 2,000 times, with each unfinished task taking a bit more or less each time, and count how often it ends on each day.

1. Open **How likely is it to finish on time?** from <kbd>Ctrl</kbd>+<kbd>K</kbd>.
2. The first time, say how far off your estimates usually are.
3. Read the chance of making the deadline, and the date to promise for a 90% chance of making it. Drag the line to check another date.

**Tasks with the most influence** lists the tasks to take care of first: those that often determine the finish date and whose estimate is wide.

### Better estimates

In a task's details, give three durations: optimistic, most likely and pessimistic. The plan keeps using the task's own duration; the three are only for this question.

### What it does and doesn't cover

- Each task's length is drawn from a PERT-beta curve through your three numbers, and the plan is scheduled again with links, calendars and constraints.
- When one task is late, the others are likely to be late too. That is the correlation, 30% if you don't change it.
- The same plan always gives the same answer.
- Very large plans get fewer runs. The answer says how many.
- It covers how long tasks take. It doesn't know about a supplier that goes out of business. Add a task or a scenario for that.

## Fixes

For a missed deadline, an over-booked person or a task that is behind, rplan tries several changes on the real schedule and shows the finish, the cost and the over-booked days each would leave. Nothing changes until you apply one, and you can undo it.

## Scenarios: what if…

A scenario is a copy of the plan to try things in.

1. Open **Scenarios…**, give it a name and create it.
2. Change whatever you want. A bar at the top reminds you that you are not in the plan.
3. **Compare with the plan** shows the finish, the cost, the over-booked days, the work, and each task that moves.
4. **Apply to the plan** if it is better. The earlier plan stays in the version history. Or leave it; the plan was never touched.

**Compare versions** puts any two side by side: the plan, a baseline, a scenario or an earlier version.

On the desktop, scenarios are `.plan` files in a folder called `.rplan-scenarios` next to the project.

## Quality of the plan

A forecast is only as good as the plan under it. The check runs 14 tests inspired by the DCMA 14-point assessment, a common reference for reviewing schedules. A test that doesn't apply is left out.

| Test | Passes when |
|---|---|
| Every task is linked | at most 5% have nothing before or after them |
| Linked tasks don't overlap | no link has negative lag |
| Few links have a lag | at most 5% of links have lag |
| Most links are finish to start | at most 10% are of another kind |
| Few fixed dates | at most 5% have a constraint that can hold back the schedule |
| No task has too much slack | at most 5% have more than 44 days of slack |
| There is enough time for every task | no task has negative slack |
| Tasks are short enough to track | at most 5% last more than 44 days |
| Actual dates are in the past and planned dates in the future | none is on the wrong side of the status date |
| Every task has people assigned | every task with a duration has people or a cost |
| Tasks finish on their baseline dates | at most 5% of those due are later than the baseline |
| A delay on the critical path changes the finish date | delaying a critical task delays the project |
| The committed date can be met (CPLI) | at least 0.95 |
| Tasks are finished at the planned pace (BEI) | at least 0.95 |

In a terminal, use [`rplan risk`, `rplan compare` and `rplan check`](command-line.md#answers).
