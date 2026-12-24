# Getting started

[En español](getting-started.es.md) · [All of the guide](README.md)

In about ten minutes you will have a plan with dates you can explain.

## Open rplan

- **In the browser:** go to [rplan.daniui.dev/app](https://rplan.daniui.dev/app/). There is nothing to install.
- **On the desktop:** [install it](../../README.md#install), then open it from your programs or type `rplan app`.

rplan always opens on **Home**: your projects, each with a small picture of its plan, and eight templates. The first time it offers a two-minute **tour** with a sample project, where you make real changes and nothing is saved. You can take it again whenever you like.

Choose **New project**. On the left are an empty project and the templates; the plan of the one you choose appears beside them, complete, before anything is created. Write a name and the start date, and pick your country if you want its public holidays (Colombia, Spain, Mexico, the UK and the US are included).

From a project, the **Home** button at the top left (or <kbd>G</kbd> <kbd>H</kbd>) goes back. Nothing is lost: every change is already saved.

## 1. Write what has to be done

Press <kbd>N</kbd>, type a name and press <kbd>Enter</kbd>. Keep going: one row for each thing.

If the list is already in a spreadsheet, copy its rows there and press <kbd>Ctrl</kbd>+<kbd>V</kbd> here.

Group the tasks into phases: write the phase above its tasks, select them by their row numbers and press <kbd>Tab</kbd>. The phase takes its dates from what is inside it.

## 2. Say how long each one takes

In the **Dur** column, type `3d` for three working days, `4h` for four hours or `2w` for two weeks. `0` makes a milestone, a moment instead of work: "Permit granted".

## 3. Say what waits for what

In **After**, type the number of the task that has to finish first. `2, 5` waits for both. `2FS+3d` waits for 2 and three more days.

This is the step that makes it a plan. Without links, you have to move every date by hand. With them, a change moves whatever depends on it.

The tasks in orange are the **critical path**: the chain that decides the finish. If one of them slips a day, so does the project. The others have some room, called slack.

## 4. Say who does it

In **Who**, type names separated by commas: `Elena, Marcus`. `Elena[50%]` gives half of Elena's time.

When somebody has two things at once, rplan marks them as over-booked. Press <kbd>5</kbd> to see each person's lane and hand a task to someone else.

## 5. Set the date that matters

Open the last task with <kbd>Alt</kbd>+<kbd>Enter</kbd> and give it a **Deadline**. A deadline doesn't move anything; it tells you when you are going to miss it.

Press <kbd>G</kbd> and then <kbd>O</kbd>. The Overview says whether you will make it, and lists what needs your attention.

## 6. Keep a copy before you start

Choose **Save baseline** in the Baseline menu. It is a photo of the plan as promised. From then on rplan can tell you how far you have drifted.

## When the work begins

- Drag the edge of the progress inside a bar, or type a number in **Done**.
- Set the **status date** to today: work that should be done and isn't moves after it.
- When a date surprises you, select the task and press <kbd>W</kbd>.

## Where your project is

On the desktop, it is a `.plan` file in the folder you chose, and every change is saved in it. Copy it, mail it or keep it in Git.

In the browser, it is in that browser. **Share** has a way to save it as a file, and in Edge and Chrome a project can stay in sync with a file on your disk. Do one of the two for anything you care about: clearing the browser's data deletes what is only there.

Next: [the Gantt chart and the table](gantt.md).
