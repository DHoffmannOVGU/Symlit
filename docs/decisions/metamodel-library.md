---
name: Metamodel library
description: Verified metamodels shipped with Symlit that every user can copy and own
---

**Decisions (2026-12-17):**
- The library is a set of **verified metamodels** shipped with Symlit:
  PPR (product, process, resource), Requirements, Process FMEA and, since
  January 2027, Fault tree and Hazard analysis. It is
  the "template library" left open in `project-templates.md`, for
  metamodels.
- An entry is a **project file** in `server/templates/library/` (the export
  format): its one referenced metamodel is the library metamodel, its main
  project an example model built with it. The template block marks it with
  `library: { version }`. Entries are written by `script/library/build.ts`
  (one file per metamodel); a change raises the version.
- The metamodel's **rules sit in the metamodel**, so a copy without the
  example brings them along.
- **Clone and own:** copying creates an ordinary metamodel of the user's
  (optionally with the example model, referencing the copy). Every created
  project records the entry's id as `template_id`; later versions never
  change a copy. Nothing is shared between users, so it works the same in
  the local and the hosted edition (each workspace copies for itself).
- The library is the **one place** for ready-made metamodels (2026-12-29,
  #514). It has its own dialog, reached from Library on the project list, the
  start screen and the New project dialog. The templates Process FMEA,
  Requirements fulfilment and Requirements baseline, which offered the same
  metamodels with other contents, are gone; their sheets and the action
  priority are in the entries.
- An entry's **sheets sit in the metamodel**, like its rules.
- An entry brings its **method's own notation** where there is one (David,
  2027-01-01: think of the entries as graphical domain-specific languages):
  symbols of its own (`notationSymbol` in `script/library/common.ts`), the
  shapes *Symbol* and *Name over symbol*, the lines of its relationships
  (`notation` in a `RelationDef`: line, ends, name left off; see
  `shared/line-notation.ts`), and an example laid out as the method draws it. What is drawn differently is a type of its own.
- A method that is a table and has no notation of its own, such as the hazard
  analysis, gets plain cards, tags for what must be readable (the ASIL) and
  its form as a sheet: no notation is invented for it.
- A rating that is missing is *open* all the way up, and never passes for a
  low one.
- **Verified** means: `server/metamodel-library.test.ts` copies each entry
  with its example, validates both (only the issues the example shows on
  purpose) and checks calculated values worked out by hand.

## Requirements (`server/metamodel-library.test.ts`, `e2e/metamodel-library.spec.ts`)
- **L1** The library lists each metamodel with its version, types (and
  what they calculate), relationships, rules, sheets and example.
- **L2** There is no list of templates beside the library.
- **L3** A copy is a metamodel of the user's, named as asked (the library
  name otherwise), recording the entry's id; its rules target its own types.
- **L4** Copies are independent of each other and of the library.
- **L5** An unknown entry is refused and creates nothing.
- **L6** With the example, the example model references the copy and opens.
- **V1-V3** Each metamodel validates; its example validates with only its
  deliberate issues; its calculations give the expected values.
- **V7-V8** The fault tree agrees with a published example (arXiv:2507.05509)
  and with adding up every combination of failures; it says where a tree
  cannot be calculated gate by gate.
- **V9** An event marked as occurred triggers the gates above it, in every
  combination of the basic events.
- **V10** The fault tree's lines are plain: no arrow heads, and models leave
  "has input" off them, also in Auto layout.
- **V11** The hazard analysis agrees with a published one (arXiv:1704.06140),
  and with the sum of the ratings in every cell of the table; a safety goal
  takes the highest ASIL.
- **V12** It says where an ASIL would not be right or is missing, and a rating
  that is missing leaves the goal's ASIL open.
- **V4-V6** An example shows its metamodel's sheets, also as Excel; its
  issues are counted per diagram; no rule sits in the example's diagrams.

## Not done yet
- Updating a copy to a newer library version (a diff and merge).
- Publishing a user's own metamodel to the library.
