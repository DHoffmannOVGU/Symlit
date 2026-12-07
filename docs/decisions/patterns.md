---
name: Patterns
description: What patterns are, where they live, and the rules for saving and inserting them
---

**Naming.** *Patterns* are reusable model snippets. *Project templates* are
what new projects are created from (see `project-templates.md`).

**Decisions (2026-11):**
- Patterns are snippets of **instance-level** elements: one or more
  elements, with or without relationships between them.
- Instance projects have their own patterns; **metamodels can ship a library
  of patterns**, offered to every project that references the metamodel,
  directly or through other metamodels (the **whole chain**).
- **Clone and own:** saving copies the selection, inserting copies the
  pattern again. Copies are independent.
- Copies **record where they came from** (`data.pattern`:
  `patternId`, `projectId`, `elementId`, `insertionId`) so a pattern can
  later be re-applied.
- **Types must be known**: every type a pattern uses must be known where it
  is saved and where it is inserted; otherwise the request is refused.

## Requirements (tested in `server/patterns.test.ts`)

Capturing
- **C1** Any selection of one or more elements can be saved as a pattern.
- **C2** A relationship is included only when both ends are in the pattern;
  the server rejects relationships (and nesting) pointing outside it.
- **C3** Types, labels, descriptions, attribute values, relationship types,
  sides, labels and the relative layout are kept.
- **C4** A pattern is a copy: editing the source does not change it, and
  editing the pattern does not change the source.
- **C5** Nesting is kept; nested elements stay relative to their parent.
- A pattern saved from inserted copies is a new pattern (origins dropped).

Where patterns live
- **L1** A project's own patterns are usable in all its diagrams.
- **L2** Patterns of every metamodel in the reference chain are listed (with
  the metamodel's name) and can be inserted, but not edited, from the
  instance project. Patterns of unrelated projects cannot be inserted.
- **L3** Pattern elements are not part of the model (element lists, types,
  validation, exports of the model).
- **L4** Deleting a pattern keeps the copies already made from it.

Inserting
- **I1** Each insert is a new copy with new ids, recording its origin; one
  insertion id per insert.
- **I2** The copy is centred where it is inserted, keeping the layout.
- **I3** Inserting keeps unsaved edits and is one undo step: the server only
  builds the copy (`POST /api/views/:viewId/patterns/:patternId/instantiate`),
  the editor adds it to the open diagram and saves it with the diagram.
- **I4** Types must be known (see above); type definitions cannot be put in
  patterns. Patterns are inserted into instance models only.

Libraries written in a metamodel (tested in `server/patterns.test.ts`,
`e2e/patterns.spec.ts`)
- **A1** An empty pattern can be created in any project
  (`POST /api/projects/:projectId/patterns/empty`) and opens as its own diagram.
- **A2** A metamodel's pattern is drawn as a model of that metamodel: the
  editor treats it as an instance model referencing the metamodel (its types,
  and those of the metamodels it builds on, are offered as elements), and
  Validate checks it that way. Its elements never become types; the
  metamodel's own diagrams are unchanged.
- **A3** Element names and descriptions may contain `{name}`. The pattern
  list says so (`asksForName`), inserting asks for a name and fills it in
  (`name` on instantiate); without a name the placeholder stays visible. The
  pattern itself keeps the placeholder.
- **A4** The pattern list gives each pattern's element names
  (`elementLabels`, `elementCount`) for the tooltip and the search box.

Slots (tested in `server/patterns.test.ts`, `e2e/pattern-slots.spec.ts`;
rules in `shared/patterns.ts`)
- **S1** A pattern element can be marked as a **slot** (`data.slot`, with an
  optional label such as "Input product"): it is usually there already. The
  pattern list names each pattern's slots and the type they need.
- **S2** Inserting can bind elements of the open diagram to slots
  (`bindings`). A bound slot is not copied; the pattern's relationships to it
  end at the bound element. Unbound slots are copied like other elements,
  without the slot mark. One element takes one slot.
- **S3** An element fits a slot when it has the slot's type or a type that
  specializes it (Generalization, or a type built on it). A slot without a
  type takes any element of its kind. Anything else is refused.
- **S4** The bound element's values win; only its empty attribute values are
  filled from the slot (attributes it does not have are not added).
- **S5** With an `anchor` slot, the copy is laid out around the bound
  element instead of around the drop point.
- **S6** In the editor: dropping a pattern onto an element binds it to the
  first slot it fits ("fits no slot" is said, and the pattern goes in next
  to it); "Complete with pattern" (toolbar, one element selected) lists the
  patterns with a slot it fits. A dialog asks for the name and for each other
  slot (an element of the diagram that fits, or a new copy) when there is
  something to choose. The insert is one undo step.

## Not done yet
- **Re-applying a pattern** to its copies (uses the recorded origin).
- **Partial match**: completing from elements that are already connected
  (Housing already has a Screwing process) adds everything again; slots are
  bound one by one.
- Companion patterns on types and variability in patterns: planned, in this order.
- **Import** of exported patterns (P1).
