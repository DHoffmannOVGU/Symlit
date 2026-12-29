---
name: Modeling timeline
description: How steps are recorded, how an earlier state is computed and restored, and what the timeline does not cover
---

**What it is.** A per-project history of saved changes ("steps"), with a marker that shows and
restores earlier states, and two kinds of groups over the steps: sessions and domain phases. User
documentation: `docs/wiki/Timeline.md`.

**Decisions (2026-12):**

- **Steps hold invertible operations, not snapshots.** A step stores what it did
  (`TimelineOp[]` in `shared/timeline.ts`: create/update/delete an element, add/move/remove a
  placement, add/update/remove a relationship, create/delete a diagram), each with what was there
  before. An earlier state is **the present with the later steps undone, newest first**. Nothing
  has to be known about the time before the first step, so projects that existed before the
  timeline (and imported ones) need no baseline.
- **Steps are derived from a save, on the server.** `syncFlow` reads the diagram before and after
  it writes and records the difference in the same transaction (`diffView`). The client sends
  whole diagrams as before; nothing can be recorded that was not stored, and a refused save
  records nothing.
- **One code path for looking and restoring.** `timelineFlowAt` and `restoreTimeline` both load
  the project into memory and run `applyOps` over the inverted operations; restoring then writes
  the operations that took effect. What the timeline shows for a step is what restoring gives.
- **A restore is a step.** Its operations are the ones that took effect, so it is undone like any
  other step, and the timeline never loses history.
- **Applying is tolerant.** The model can move on without a step: an element of a referenced
  metamodel is deleted with its project, another project takes an id, data is repaired by hand.
  An operation that no longer fits is left out, and a removal records what was really there. The
  result always keeps the editor's rules (relationships connect elements of their diagram, an
  element exists exactly as long as it is placed somewhere, ids are unique). A stored operation
  that cannot be read is passed over.
- **What is not a step.** What the editor does not count as an edit is not a step either:
  recalculated attribute values, the style an element shows because its type has it, and display
  settings the editor fills in on a relationship that has none. Patterns (`viewType: "pattern"`)
  have no timeline. Renaming a diagram, its model rules, and project settings are not recorded;
  a deleted diagram's row is, so that it comes back whole.
- **Granularity.** One step per changed element or relationship; more than
  `STEP_BULK_THRESHOLD` of a kind in one save are one step. Layout is one step per save and
  merges with a preceding layout step; a change to the same element or relationship within
  `STEP_MERGE_WINDOW_MS` merges too, and a merge that ends where it began removes the step.
- **Groups.** Every step belongs to one session and at most one domain phase; both are rows of
  `timeline_groups`. Sessions roll over on the server after `SESSION_IDLE_MS` without a step.
  Domain phases are sequential: starting one ends the one before, optionally from an earlier step.
- **Two kinds of groups are enough (#580).** Session groups and moving single steps were removed: a phase
  takes any name and spans several sessions. Migration 0016 puts a group's name in front of the names
  of its sessions.
- **Where a session begins is bookkeeping, not history.** A session can be started at an earlier step:
  it takes the steps from there to the next session, so later sessions keep their names (a phase
  takes every later step). A session can also be made to begin at a step of the session before it.
  Only the `session_id` of steps changes: their order is their `id`, so every earlier state stays what it
  was. A closed session left without steps is removed in the same transaction.
- **Looking back replaces the editor.** While the marker is moved back, `ProjectView` renders
  `TimelinePreviewCanvas` (its own diagram store, nothing editable) instead of `DiagramCanvas`,
  and asks for unsaved changes to be saved first. The editor remounts from the stored diagram on
  return, so there is no hidden editor that keyboard shortcuts could still reach.

**Not done (yet):** exporting a timeline with a project file; pruning old steps; steps for
changes that bypass a save (relabelling model relationships after a metamodel rename).

## Requirements

Tested in `server/services/timeline-engine.test.ts` (pure), `server/services/timeline.test.ts`
(database), `server/app.test.ts` (API), `shared/timeline.test.ts` and `e2e/timeline.spec.ts`.

- **T1** Every stored change of a diagram appears as steps in the order made; a save that changes
  nothing, is refused, or only rewrites derived data adds none.
- **T2** After every step the model is valid, and for every step the timeline shows the diagrams
  exactly as they were stored then.
- **T3** Restoring to any step gives exactly that state, in all diagrams, including diagrams
  created or deleted since; restoring to the step before a restore undoes it exactly.
- **T4** Looking back never changes the model or the timeline.
- **T5** A restore never touches another project and never fails because the model moved on
  outside the timeline; what cannot be restored is left out.
- **T6** Every step has exactly one session; a break of `SESSION_IDLE_MS` starts a new one.
- **T7** At most one domain phase is open; a phase can begin at an earlier step; removing a phase
  keeps its steps.
- **T8** Requests for steps, groups or diagrams of another project answer 403/404 and change
  nothing.
- **T9** Starting a session at an earlier step, or letting one begin there, changes neither the order of
  the steps nor the model nor any earlier state, and leaves later sessions as they are.
