---
name: Metamodel library
description: Verified metamodels shipped with Symlit that every user can copy and own
---

**Decisions (2026-12-17):**
- The library is a set of **verified metamodels** shipped with Symlit:
  PPR (product, process, resource), Requirements and Process FMEA. It is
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
- Library entries are **not** listed among the project templates; they have
  their own dialog (Library on the project list, and a link in the New
  project dialog).
- **Verified** means: `server/metamodel-library.test.ts` copies each entry
  with its example, validates both (only the issues the example shows on
  purpose) and checks calculated values worked out by hand.

## Requirements (`server/metamodel-library.test.ts`, `e2e/metamodel-library.spec.ts`)
- **L1** The library lists each metamodel with its version, types (and
  what they calculate), relationships, rules and example.
- **L2** Library entries are not offered among the project templates.
- **L3** A copy is a metamodel of the user's, named as asked (the library
  name otherwise), recording the entry's id; its rules target its own types.
- **L4** Copies are independent of each other and of the library.
- **L5** An unknown entry is refused and creates nothing.
- **L6** With the example, the example model references the copy and opens.
- **V1-V3** Each metamodel validates; its example validates with only its
  deliberate issues; its calculations give the expected values.

## Not done yet
- Updating a copy to a newer library version (a diff and merge).
- Sheets (PR #232) on the FMEA and requirements entries, and the AIAG-VDA
  Action Priority table (PR #230), once those are merged.
- Publishing a user's own metamodel to the library.
