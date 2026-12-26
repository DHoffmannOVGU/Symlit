# Modeling timeline

Along the bottom of a project runs its **timeline**: every saved change as a step, in the order it
was made, for all diagrams of the project. It answers "how did this model come to be", lets you
look at any earlier state, and brings one back when you need it.

## Steps

A step is one change: an element added, renamed or removed, a relationship drawn, a diagram
created or deleted. Steps appear when a diagram is **saved** (or saved automatically).

- Each changed element or relationship is its own step. More than five changes of the same kind
  in one save (a paste, a pattern, an import) are one step with a count.
- Moving elements is one step per arrangement, however many saves it took. The lines Auto layout redraws
  belong to it.
- Quick changes to the same element (a name typed with auto-save on) become one step; a change
  that takes the last step back removes it.
- Hover a step to read what it was, in which diagram and when. Steps made in another diagram than
  the open one are shown paler.

Patterns have no timeline: they are libraries, edited apart from the model.

## Looking back

Click a step, or use the arrow buttons, to move the **marker**. The canvas then shows the open
diagram as it was after that step; the steps after the marker are greyed out.

- The earlier state is read-only. Save your changes first: the timeline shows saved states.
- **Click an element** to read its description and values as they were then. Calculated values
  (Derived and Related Formulas) are worked out for that point, over every diagram as it was.
  **Table** lists every element of the diagram with its values; a row opens the element.
- With the timeline focused, `←` and `→` move the marker one step, `Home` goes before the first
  step, and `End` or `Esc` return to now.
- If the open diagram did not exist yet at that point, the canvas says so. The diagram a step was
  made in can be opened from the step's description.

## Restoring

**Restore to here** makes the project what it was at the marker: the later steps are undone in
all diagrams. A diagram that was deleted since comes back; one created since is removed.

Nothing is lost by restoring. The restore is added to the timeline as a step, so restoring to the
step before it brings everything back.

Restoring a **metamodel** reaches the models made from it the way saving it does: elements that still have
the type's formula, unit or range take the restored one, and relationships take the restored name.

## Sessions

The lane above the steps shows **sessions**: stretches of work. A new session starts by itself
when you continue after a break of 30 minutes. You can also start one yourself and give it a name
("Design review"); click a session on the timeline to rename it.

### Moving steps to another session

A step belongs to the session it was made in, but that is not always where it belongs: the last
changes before lunch were already part of the review, say.

1. Click **Choose steps** (the checklist button next to the arrows), then click the steps.
   `Shift`-click takes everything from the last chosen step to the clicked one. `Ctrl`-click
   (`Cmd` on a Mac) on a step starts choosing right away.
2. **Move to session** and pick the session, or **A new session** and give it a name.

The steps keep their place in the timeline and the model does not change; only the session they
count to does. A closed session that loses all its steps disappears.

### Grouping sessions

Several sessions can be put under one name, for example the sessions of a workshop week. In the
**session menu**, tick the sessions, enter a name and choose **Group**. Groups appear as a lane of
their own above the sessions.

- A session is in one group at a time. Click a session on the timeline to move it to another group
  or take it out.
- Click a group to rename it or to **Ungroup**. Ungrouping keeps the sessions and their steps.
- New sessions start outside any group.

## Domain phases

The top lane shows **domain phases**: the engineering domain the work belongs to, for example
*Conceptual* first and *Mechanical* once the mechanical model is integrated.

- **Phase** starts the next phase; the one before ends. *Conceptual*, *Mechanical*, *Electrical*,
  *Software* and *Automation* are suggested, and any other name works.
- Noticed too late that the concept was finished three steps ago? Move the marker to the step
  where the new phase began and choose **Start a phase here**: that step and every step after it
  move into the new phase.
- Click a phase on the timeline to rename or recolour it, end it, or remove it. Removing a phase
  keeps its steps.

## Good to know

- The timeline starts with the first change after it was introduced. What a project contained
  before is the state "before the first step".
- A project file (JSON export) carries the model, not its timeline. An imported or duplicated
  project starts a timeline of its own.
- The timeline lists the newest 1000 steps. Older ones stay stored.
- Hide the timeline with the arrow at its right end; the choice is remembered in the browser.
- In the projects of a guided tutorial the timeline is not shown while the tutorial is running:
  the lesson has the screen to itself. Its steps are recorded all the same.
