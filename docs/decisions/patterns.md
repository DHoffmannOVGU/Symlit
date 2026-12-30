---
name: Patterns
description: What patterns are, where they live, and the rules for saving and inserting them
---

**Naming.** *Patterns* are reusable model snippets. *Project templates* are
what the tutorials' projects are created from (see `project-templates.md`).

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
  editing the pattern does not change the source by itself. A source that is
  the first copy (F1) is offered the pattern's changes for review.
- **C5** Nesting is kept; nested elements stay relative to their parent.
- A pattern saved from inserted copies is a new pattern (origins dropped).

First copy (decided 2026-12-25, #536; tested in `server/patterns.test.ts`,
`e2e/pattern-first-copy.spec.ts`)
- **F1** The Save pattern dialog asks, ticked at first, whether the saved
  elements are the pattern's first copy. If so they and the relationships
  between them record the pattern as their origin, exactly as an insert would
  (I1, U1). Saving answers with these origins (`origins`); the editor sets them
  in the open diagram as one undo step, stored when the diagram is saved.
- **F2** An element has one origin. One that already is a copy of a pattern
  that still exists keeps it, and the dialog says so. The new pattern treats
  it like an element bound to a slot (`bound`): never changed or offered
  again, but relationships new in the pattern reach it.
- **F4** The dialog asks what the drawn elements are called ("North", #517;
  `shared/copy-names.ts`, optional). The pattern gets `{name}` where that name
  stands in a part's name, and on the same side of the others (at the end
  when no part has it); names with `{name}` already are left alone. The first
  copy's parts take the name, and it is recorded as the copy's `{name}`
  (`copyName` on create), so an update neither renames them nor leaves
  `{name}` in new ones. A word that every part begins or ends with is offered,
  never filled in by itself: it may be a kind ("screw") and not a name.
- **F5** In a pattern's diagram, a line names the parts without `{name}` when
  fewer than half lack it, with a button that adds it. Slots, options, shared
  elements and elements nobody has named yet do not count. Nothing is added
  silently: a pattern may name only some parts on purpose.
- **F3** Not asked in a pattern's own diagram, where copies are not updated,
  or when every element follows a pattern already.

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
- **A3** Element names, descriptions and values may contain `{name}`. The pattern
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

Update from pattern (tested in `server/patterns.test.ts`, `e2e/pattern-updates.spec.ts`;
rules in `shared/pattern-updates.ts`)
- **U1** Every copy records in `data.pattern`, besides where it came from, the
  `{name}` it got, a fingerprint of its content as the pattern had it (of the
  whole, and in `parts` of each part: name, description, type and each
  attribute, `shared/pattern-parts.ts`), the
  ids of the pattern's elements and relationships at the time (`members`) and
  the slots bound on insert (`bound`). An unchanged pattern offers nothing.
- **U2** Content is an element's name, description, type and attribute
  values, and a relationship's type, name, description, multiplicity, roles
  and attribute values. Layout and look (position, size, colours, line style)
  stay the modeller's and are never compared or changed. A change made only
  in the pattern is offered and ticked.
- **U3** Three-way, part by part (#527): a change made only in the copy offers
  nothing. What only the pattern changed is one ticked change per copy that
  leaves the copy's own changes alone: a cylinder adapted to 80 mm takes over
  a new required force and keeps its 80 mm. A part changed in both is a
  conflict, offered by itself but not ticked (ticking it replaces that part
  of the copy). An attribute is the same one by its id, or else by its name.
  Calculated values are not compared, formulas are. Copies made before the
  parts were recorded are compared as a whole until their next update; those
  from before fingerprints existed count as changed where they differ.
- **U4** Elements and relationships new in the pattern are added, placed
  relative to the copy (nested ones in their parent's copy), and ticked.
  Ones the modeller deleted from the copy (they are in `members`) are offered
  but not ticked.
- **U5** Elements and relationships removed from the pattern are offered for
  removal, ticked only when the copy is unchanged.
- **U6** Applying the review, whatever was ticked, makes the pattern as it is
  now the base of every reviewed copy: declined changes are not offered again.
  The update is one undo step. **Detach** makes an insert's copies ordinary
  elements.
- **U7** Elements bound to slots are never changed by an update (their values
  win, S4); relationships new in the pattern reach them.
- In the editor: **Update from pattern** (toolbar, when the diagram has copies)
  reviews the inserts of the selected copies, or all of them without a
  selection. Nothing is changed on the server until the diagram is saved.

Companions and shared elements (tested in `server/patterns.test.ts`,
`e2e/pattern-companions.spec.ts`; rules in `shared/patterns.ts`)
- **K1** A metamodel type names companion patterns in `data.companions`
  (pattern, and the concern diagram the content goes into). The pattern needs
  a slot the type fits. Elements of types that specialize it bring them too.
  `GET /api/projects/:projectId/companions` lists them for a model.
- **K2** Companions are added on demand, from the element's panel ("Add ICS
  requirements"), never automatically (no surprises on paste or import).
  Content arrives accepted, with no proposal step (decision 3a).
- **K3** With a concern diagram (decision 2a), the server adds the content
  there and saves it: the diagram is found by name or created, the element is
  placed in it (to the right of what it holds) and takes the slot, `{name}`
  is filled with the element's name. The open diagram is saved first, since
  the element must be stored. Without one, it is an ordinary insert into the
  open diagram with the element in the slot.
- **K4** A companion is added once per element; adding it again is refused.
- **K5** Only stored elements of a fitting type take a companion.
- **K6** A pattern element marked **shared** (decision 1a: catalog content
  such as a standard requirement) is copied by the first insert into a model;
  later inserts, from companions or anywhere else, link to that element
  instead of copying it. Unmarked elements (failure modes, notes) are copied
  per insert. The editor also links to a shared copy that is not saved yet.
- **K7** Update from pattern treats a shared element as part of every insert
  that links to it: it is not offered again as missing.

Options in patterns (tested in `shared/variability.test.ts`,
`server/patterns.test.ts`, `e2e/pattern-options.spec.ts`; rules in
`shared/variability.ts`)
- **V1** A pattern's feature model is drawn in the pattern itself (decision
  4a, as ordinary elements): an element marked as an **option**
  (`data.feature = { link }`, link mandatory, optional, alternative or or) is
  a feature named by its label. A relationship from one option to another
  makes the second refine the first; relationships named "requires" or
  "excludes" are constraints. Options without a parent hang below the pattern
  itself. Options and the relationships between them are never copied. The
  pattern list carries the feature model.
- **V2** Elements and relationships may carry a **condition** over option
  names (`data.presence`): `and`, `or`, `not`, parentheses, names with spaces
  in quotes, case ignored. Without one they are always copied. A broken
  condition is refused, naming the element.
- **V3** Inserting takes a configuration (the chosen options); without one,
  the starting configuration: mandatory options and the first of each
  alternative or or group. Only what the configuration keeps is copied:
  relationships to left-out elements and elements nested in them go too.
  Copies carry no conditions; their origin records the configuration.
- **V4** Configurations the feature model does not allow are refused: an
  option without its parent, a missing mandatory option, not exactly one
  alternative, no member of an or group, a broken requires or excludes.
- **V5** Update from pattern compares each insert with the pattern as
  configured for it (decision 5a: configure on insert; no 150% models).
- **V6** In the editor: the pattern element panel marks an option and how it
  is chosen, or sets the element's condition (checked as it is typed); the
  relationship panel sets a relationship's condition. Badges show options
  and conditions. Inserting a pattern with options always asks: options as a
  tree, alternatives exclude each other, unticking an option unticks what
  refines it, and the problems are listed before Insert is allowed. Slots the
  chosen options leave out take no element.
- **V7** Options set values and counts (#134). An element's "Values by
  option" lists `[attribute] = value if <condition>` (one per line, or
  separated by `;`), and "Repeat" lists `count if <condition>` (whole numbers
  0 to 500); the first entry whose condition holds counts, an entry without
  `if` always holds. A repeated element is copied that many times, with its
  nested elements and its relationships (paired one to one when both ends
  repeat equally often); `{n}` in its name is the copy's number, otherwise
  the number is added when there is more than one. Setting an attribute the
  element does not have is refused. Slots are never repeated. Update from
  pattern compares with the copies as configured.
- **V8** What differs from insert to insert without being an option is a
  **blank** (#379): any other word in braces, such as `{level}`, in an
  element's name, description or values, in "Values by option"
  (`[level] = {level}`, the way into a number attribute) or as a count in
  "Repeat" (`{apartments}`). The pattern list names the blanks and what kind
  of value they take (`blanks`), inserting asks for them (`values` on
  instantiate), and each copy's origin records the answers, so that Update
  from pattern compares every insert with the pattern filled in as it was.
  An entry whose blank is left empty does not hold: the next one counts, or
  the pattern's own value stays; in a name the blank stays visible, like
  `{name}`. `{n}` also works in a repeated element's values.

## Not done yet
- **Choosing options again**, or other answers for its blanks, for an insert that exists (today: insert again).
- **Relationship "mandatory/optional" field**: to be folded into
  multiplicity (decision 6), separately.
- **Companions on create**: adding a type's companions automatically when an
  element is created (on demand only for now, K2).
- **Companions from other metamodels**: a security metamodel attaching a
  companion to the PPR metamodel's PLC type (U3.3).
- **Rewired relationships**: a pattern relationship moved to other ends is not
  moved in the copies (delete and redraw it in the pattern instead).
- **Partial match**: completing from elements that are already connected
  (Housing already has a Screwing process) adds everything again; slots are
  bound one by one.
- Companion patterns on types and variability in patterns: planned, in this order.
- **Import** of exported patterns (P1).
