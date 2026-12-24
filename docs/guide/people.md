# People, workload and leveling

[All of the guide](README.md)

Press <kbd>5</kbd> for the People view. It has three ways to look at the team.

## Planner

One lane for each person with their tasks, days off and free time. Tasks without anybody wait in the first lane.

- **Drag a task to another lane** to give it to that person. Before you drop it, rplan says whether they have time available and how the finish date changes.
- **Drag it sideways** to move it in time.
- <kbd>O</kbd> goes to the next over-booked day.
- <kbd>A</kbd> asks who to assign the selected task to, and shows who is available on those dates.

## Workload

Hours assigned and hours available, by day, week, month or quarter. Click a cell to see which tasks it is made of.

## List

Everyone as a table to type in: rate, team, capacity. Open a person for the rest:

- **Rates:** per hour, overtime and per use, and new rates from a date.
- **Capacity:** 100% is full time and 50% is half time. It can change from a date too.
- **Working week and days off** of their own.
- **When the cost counts:** as the work is done, at the start or at the end.
- **Materials** have a price per unit (`Cement[20]` uses 20) and **costs** are money without hours (`Travel[$400]`).

Write teams as `Engineering/Backend` to group people and see the teams as a tree.

## How much of a person

`Elena[50%]` is half of Elena's time on that task. In the task's details each person can also have:

- a later start than the task
- their own number of hours
- a shape for their hours: even, more at the start, more at the end, more in the middle and others

**When several people share a task, it advances only while all of them work.** If one is away on Friday, the task waits until Monday. Split the task if that isn't what happens in real life.

## Over-booked

A day is over-booked when somebody has more work than hours. rplan offers ways out and shows what each one does before you accept it: give the task to someone who is available, move it, or level.

## Leveling

**Level resources** delays the work that clashes until nobody has more than their hours. You see the new finish and every task that moves before you apply it.

| Option | What it does |
|---|---|
| Only within slack | Doesn't change the finish date. Some over-booked days may stay. |
| Can pause work under way | Can split a task instead of delaying all of it. |
| Which task moves first | By priority and slack, by priority alone, or by task number. |

Priority goes from 0 to 1000; a higher one keeps its dates. Leveling adds delays, never links, and **Clear leveling** takes them away.

## The same people on several projects

A shared team file is a `.plan` file with the people in it. Projects in the same folder that use it add up their hours, so you see when somebody is over-booked across all of them. Set it in the project's settings, or with a `pool` line.

## Usage

Press <kbd>4</kbd> for hours, cost or percent over time, by person or by task. It copies to a spreadsheet and saves as CSV.
