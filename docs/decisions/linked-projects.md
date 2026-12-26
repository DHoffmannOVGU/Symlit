---
name: Linked projects
description: Splitting a model into several projects that stay one model
---

**Problem.** A model of a whole machine holds parts, functions, requirements, failure modes, signals
and control steps in one project. It gets hard to work in, but its diagrams share elements, and its
formulas and rules count relationships drawn in any of them. Two independent copies would drift
apart; two unrelated projects could not calculate together.

**Decisions (2026-12-24):**
- Projects can be **linked**: parts of one model, each with its own diagrams, timeline, patterns,
  sheets and balance spaces. Linked is what a set of projects is to each other, not a direction:
  they carry the same `projects.link_group`. A part split off again joins the same group.
- **An element has one home**, the project it belongs to (`nodes.project_id`, as before). The others
  can place it, relate it and calculate with it, and show it read-only. No copy, so nothing drifts.
- **They calculate as one model.** Formulas, rules, multiplicities, sheets, balance spaces and
  exports read the diagrams of all of them, in the order they were made (`modelDataOf`), so that no
  value changes when a model is split. Validate reports only on the project's own diagrams.
- **A rule applies to the whole model** (#530), so in all linked projects, whichever diagram it is
  stored with, and can be changed from any of them. It stays with the model when that project is
  deleted, and a duplicate of one project takes the rules of the others along.
- **The metamodels are the same** in all of them: changing them in one changes them in the others.
  Different ones would give an element different values depending on where it is looked at.
- **Splitting moves diagrams** (`moveDiagrams`), to a new project or one that is linked already. The
  latter also puts a model together again. A diagram keeps its id, relationships and rules. An
  element only the moved diagrams show goes along; one that both sides show stays at home. A balance
  space goes along when all its elements do.
- **An element is never left without a diagram at home.** When its home stops showing it (taken off,
  diagram deleted, project deleted, an earlier state restored) and a linked project shows it, that
  project becomes its home (`rehomeElements`).
- A relationship shown in several linked projects is one, as between diagrams (#130): it counts once
  and a change reaches every copy. It has no home and can be edited where it is shown.
- **Timeline:** a move is listed in the project the diagrams leave, but cannot be undone from there:
  move them back instead. Looking back at a project calculates with the linked ones as they are now.
- **Files:** a project file brings the linked projects along (`linkedProjects`); import links them to
  each other, never to what they were exported from. Without them, and in a duplicate or a copy by
  share link, the elements shown from them become the project's own. A backup keeps the links.
- Only models are linked. Metamodels build on each other instead (`referencedMetamodels`).

**Not chosen:** independent copies (they drift apart); a reference from one project to another as
between models and metamodels (a value in the original also needs what was split off, so the
reference would have to run both ways); making shared elements editable everywhere (nobody could
tell which project a change belongs to, and its timeline could not hold it).

**Known limits:** a pattern slot filled with a linked project's element does not add the slot's
attributes to it. Elements cannot be given another home by hand, and linked projects cannot be
unlinked other than by duplicating or deleting.

Tests: `server/linked-projects.test.ts`, `e2e/linked-projects.spec.ts`.
