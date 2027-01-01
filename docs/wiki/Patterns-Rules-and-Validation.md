# Patterns, rules and validation

## Patterns

A pattern is a reusable snippet of elements and relationships.

- **Save:** select one or more elements and save the selection as a pattern.
- **New pattern:** the + next to *Patterns* (sidebar, *Diagrams* tab) creates an empty pattern that
  opens as its own diagram; draw what it should insert. Or draw it in a model and click **Save
  pattern** in the toolbar: it takes the selected elements, or the whole diagram when you choose so or
  nothing is selected.
- **Insert:** pick the pattern and insert it into a diagram; you get new copies of its elements.
  The list shows each pattern's elements on hover, and a search box once it is long.
- **A name for each copy:** when you save a pattern, **What is the one you drew called?** takes the name of the
  station, kiosk or line you drew, such as *North*. It goes on the name of every part (*Pump North*), or stays where
  it is when the parts have it already, and each copy you insert asks for its own name. In the pattern `{name}`
  stands in its place. A part you add there later needs it too: the pattern's diagram says when one lacks it, with a
  button that adds it. In a pattern you draw from scratch, write `{name}` yourself, in names or descriptions (for
  example `Screwing {name}`).
- **A value for each copy:** any other word in braces is asked for as well, such as `Storey {level}` in a name. To
  set a number, write `[level] = {level}` under **Values by option or insert** in the element's panel; to copy an
  element a different number of times, write `{apartments}` under **Repeat**. What you leave empty stays as the
  pattern has it. **Update from pattern** remembers what you typed: a storey inserted with 3 apartments is not
  offered 3 more.
- **Slots:** in a pattern, mark an element as a *slot* (element panel) when it is usually there
  already, such as the input product of a joining step. Drag the pattern from the sidebar onto an
  element of the slot's type (or a type that specializes it): that element is used instead of a
  copy, and the pattern's relationships end at it. Its own values stay; only its empty attribute
  values are filled from the slot. With one element selected, **Complete with pattern** in the
  toolbar lists the patterns it fits; when it fits none, it lists them all and inserts a copy beside
  it. When a pattern has other slots, you choose for each an
  element of the diagram or a new copy.
- **The first copy:** when you save a pattern, the tick **These elements are the first copy** makes
  the elements you drew follow the pattern like the copies you insert, so that **Update from pattern**
  offers them its changes too. Untick it for a drawing that should stay as it is. Elements that already
  follow another pattern keep following that one.
- **Update from pattern:** copies remember the pattern they came from. After the pattern changed,
  select a copy (or nothing, for all copies in the diagram) and click **Update from pattern** in
  the toolbar. The review lists what changed in the pattern: renamed elements, new values, new or
  removed elements and relationships. Each value is compared on its own: a copy you adapted, such as
  a cylinder with a larger bore, takes over a new force from the pattern and keeps its bore. A value
  changed in both is listed separately and not ticked, so yours stays unless you choose otherwise. Layout is never changed. What you leave unticked is not
  offered again. **Detach** turns an insert's copies into ordinary elements.
- **What a type brings along:** in a metamodel, write a pattern whose slot is the type (for
  example a PLC with its IEC 62443 requirements), then open the type's panel and add it under
  **Brings along**, with the diagram it goes into ("Security"). In a model, the panel of every
  element of that type (or of a type that specializes it) offers **Add ICS requirements**. The
  content goes into the Security diagram, created if needed, where the PLC is placed as well.
- **Options:** a pattern can hold variants, for example screwing or welding, with an optional
  quality check. Draw the options as elements in the pattern and mark them as **Option** in their
  panel, choosing how each is picked (mandatory, optional, alternative, or). A relationship from
  one option to another makes the second a refinement of the first; name it *requires* or
  *excludes* for a constraint. Then give the other elements a **condition**, such as
  `Welding and not Manual` (names with spaces in quotes). When the pattern is inserted, you tick
  the options; only the matching elements are copied, and options are never copied themselves.
  Of alternatives, the one drawn furthest left (or topmost) is ticked to start with.
- **Shared elements:** in a pattern, mark an element as **shared** when it is the same wherever
  the pattern is used, such as a standard requirement. A model then holds it once: the first
  insert copies it, later ones draw their relationships to it. Elements not marked shared, such
  as failure modes to rate per process, are copied every time.
- **Libraries:** a metamodel can ship patterns for the models that use it. Open the metamodel,
  create a pattern there and draw it as a model of the metamodel: *Add elements* then offers the
  metamodel's types as elements. Models that use the metamodel list the pattern with its name.

## Model rules

A model rule has a condition. When it holds for an element, the rule either **tags** the
element or **reports an issue**. Rules are defined in the rules panel. Tags show on the cards
and in the table as long as the condition holds; issues are listed when you validate.

### Writing a rule

A rule is one line of text: which elements it looks at, and when its outcome applies.

```
for Drone where [range] < 15
for Component where [single source] is true and [criticality] = "high"
for Process where none of incoming "executes"
for Assembly where all of "consists of" have [status] = "released"
for Print job where [price] < [total cost]
for Machine where count(of "consists of") < 2
for Street network where sum([power] of "consists of") > 2000
```

- `for` a type, or `for all elements`. Without `where`, the rule applies to every element of the type,
  including elements of types that specialize it (Generalization): a rule `for Offshore platform` also
  looks at an Offshore substation. `type = "…"` naming a type matches its specializations the same way.
- Attributes go in square brackets, texts in quotes; `name`, `description` and `type` are the element's own.
- Compare with `=`, `!=`, `<`, `>`, `<=`, `>=` or `contains`; check with `is set`, `is not set`,
  `is true`, `is false`. Combine with `and`, `or`, `not` and parentheses.
- An empty value is not smaller or larger than anything: `<`, `>`, `<=` and `>=` do not hold for it, on
  either side (it is not read as 0). Check for it with `is not set`.
- Dates compare in time when both sides are ISO dates, as a date attribute stores them:
  `[commissioned] > "2022-01-01"`, `[end] >= [start]`. A time may follow (`2022-01-01T08:30`; UTC
  unless it says otherwise).
- A rule's condition is written in the same language as a formula's `if(…)` and `where`. Both sides of
  a comparison can be values or calculations, including aggregates over related elements as in a
  Related Formula: `[mass] + sum([mass] of "consists of") > [max mass]`. A Yes/No attribute alone is a
  condition: `[refrigerated] and [temperature] < 8`.
- Related elements are checked with `any of`, `all of` or `none of`, then the relationship as in a
  Related Formula (`"consists of"`, `incoming "executes"`, `all`, `all outgoing`), `where` to keep some of
  them, and `has` (or `have`) for what they must meet. `where` and `has` take one comparison, which may
  calculate (`has [capacity] * [count] < own [range] / 2`); several go
  in parentheses: `has ([capacity] < 100 and [mass] > 1)`. An `and` after them is about the element itself
  again. `all of` needs at least one related element.
- A **limit for several elements together** (at most 2000 W for all streets) needs an element for the whole,
  since a rule looks at one element at a time: add a Street network, relate it to each street, and give it
  the rule `sum([power] of "consists of") > 2000`. `sum([power])` alone is only the element's own power, and
  `of all` means all *related* elements; where a rule can only be such a mix-up, the panel and Validate say so.
- `any along`, `all along` and `none along` look at the elements any number of steps away, each once:
  `for Supply zone where any along incoming "feeds" has [nitrate] > 50` finds the zones that water over the
  limit gets to, through whatever reservoirs and mains (see *Calculated over related elements*).
- A number can have its **unit**: `[suction] > 125 mmHg` also finds a pump of 18 kPa, because the number is converted
  to the unit of each value it is compared with. Without a unit the bare numbers compare; where the elements use
  different units, the panel and Validate say so. A total or calculation (`sum([mass] of "loads") > 2 t`) is not converted;
  units that do not fit there are named.
- In `where` and `has`, `own [attribute]` is the element's own value, to compare a related element's with:
  `any of "includes" where type = "HV component" has [voltage rating] < own [max voltage]`. When the element
  has no such value, the comparison does not hold.

The rules panel builds the common cases with lists: a comparison of the element's own field with a value,
or "Incoming from · none · Resource · exists" for related elements, optionally by one relationship
("Incoming “executes” from"). The comparisons offered fit the attribute (numbers, yes/no, lists), and a
Choice attribute suggests its options. The text and the lists edit the same rule and always show it the same
way; a condition the lists cannot show (two values compared, a calculation, `not`) is edited as text. The
outcome (tag and colour, or issue, severity and message) is chosen in its lists.

Rules look at the relationships of **all diagrams of the project**, each once, like Related Formulas. Like a
formula, a rule stores the attributes, relationships and types it names by id where a name stands for one of
them, so it keeps working when they are renamed. Rules saved before rules had text are read as before and
are written as text when they are next changed.

On a Multiselect attribute a condition looks at the chosen options: *equals* holds when one of
them is the value, *contains* when one of them contains it, *is set* when at least one is chosen.
An element without the attribute only meets *is not set*.

A rule in a **metamodel** applies to every model built from it; in the model it is listed under
*Rules from metamodels* (as its text) and cannot be changed there. In the metamodel itself it is listed with
the diagram it was written in, and is not checked on the types, which have no values of their own: Validate there only
names a rule that looks at a type, an attribute or a relationship that does not exist.

A rule in a **model** applies to all diagrams of that model, whichever diagram it was written in; the rules
panel lists the same *Rules of this model* in each. A rule that was written into several diagrams counts once.
Deleting a diagram keeps the model's rules, as long as another diagram is left. A rule in a pattern applies to
that pattern only.

**Move to metamodel** on a model's rule makes it a rule of a metamodel the model uses: it then applies to every
model that uses the metamodel, also in other projects. Before it moves, Symlit names the other models it will be
checked in. A rule that reads something the metamodel does not have (an attribute added to one element, a
relationship or a type of another metamodel) cannot be moved there, and the dialog says what is missing.

## Validation

**Validate** checks:

- that every element has a type from a referenced metamodel,
- that every relationship is allowed between the types of its two ends,
- that every element has as many relationships as the multiplicity asks for; an [interface](Models#interfaces) with too few
  is named as open, with the part that has it,
- that every element has the attributes its type (and the types it specializes) defines and that a
  Related Formula or a rule reads; an element without one, for example from an import, is left out
  by them (the element's panel offers **Add**),
- the [checks](Metamodels#checks-what-a-requirement-demands) of requirements: a broken one is reported with the
  requirement, its limit and the value of each element that breaks it; one that cannot be decided with what it waits for,
- your model rules, and that each is for a type there is: a rule for a relationship, or for a
  misspelt or deleted type, checks nothing and is named, as is a rule that asks for a relationship nothing here has,
- that every attribute is of a kind Symlit knows (a file can hold any),
- in a metamodel, that no entered attribute takes the place of one the type inherits as a
  calculation; its elements would hold, and the rules read, whatever is entered,
- that no formula adds up an element once that stands for many (`×116` on the relationship to its
  whole) over a relationship that does not say how many; the message gives the formula that counts them all, with
  [`instances`](Metamodels#calculated-over-related-elements),
- that a formula which looks for an element by its name (`where name = own [doing]`) can find one: a name that
  no element of the model has, misspelt in a Table or changed since, would count as 0. Over a time span the first
  moment it happens is named,
- that a number, entered or calculated, of an element or a relationship, lies within the range given
  for it (and that its lowest value is not above its highest),
- that no two elements of a type share a value of an attribute marked **Unique within the type**
  (in the type's attribute editor, for Text, Number, Date and Choice attributes). Elements of the
  types that specialize it count too, in all diagrams of the model; texts compare without case and
  empty values are not compared. Each element with a shared value is reported, naming the others.
- that no calculated value is left empty by a loop of formulas that does not settle (a Related Formula that, through its
  relationships, ends up reading itself). Each attribute in the loop, and each one that depends on it,
  is reported with the loop's path. The loop is one entry naming the values in it; what depends on it
  is one more entry listing those values.
- that no number attribute holds text (`78 Ah`; the unit goes in the attribute's unit), and which
  calculated values that leaves empty. A rule treats a value that cannot be calculated as not set:
  "is not set" holds for it, and no other comparison does, nor the comparison with `not` in front.
- that every rule could be checked. When a value the rule reads, or a calculation in the rule itself
  (`[heating power] / [ohmic power] > 5` with an ohmic power of 0), has no result, the rule does not
  hold for the element, and Validate says that it could not be checked and why. The same goes for a
  comparison by size that has no answer (`[far limit] > 100` where it is "infinity"). Not so when another
  part of the condition decides it (`[ohmic power] > 0 and …`), or when an entered value is merely
  empty: that is a value a rule can test (`is set`).

An element without a value that a rule compares by size (`[noise level] > 85` where nobody has entered the noise
level) is no issue, but the rule says nothing about it either. In a model, Validate then does not claim that all
rules are followed: it names the rule, the attribute and the elements, and **Show** leads to them. This is not
said when the rest of the condition decides the rule, as in `[noise level] is set and [noise level] > 85`, nor
of values of related elements. The API's answer lists issues only.

A relationship drawn with Symlit's suggestion records which metamodel relationship it is. When that
relationship is renamed in the metamodel, saving the metamodel renames the models' relationships made
from it too; the confirmation says how many. A relationship renamed in a model is its own and keeps its
name.

Validate checks the open diagram, with changes that are not saved yet, and says so. When other
diagrams of the project have issues, it names them with their number and opens them on a click; those
are checked as last saved.

In a model without a metamodel, elements have the built-in types, and any relationship between them
is allowed.

Pressed while the metamodel is still loading, Validate waits for it. When the diagram is changed while
the list of issues is open, the list says that it is from before the change.

The results appear in a panel beside the canvas, so you can fix things while the list stays open.

The same checks run without the editor: `POST /api/views/:id/validate` returns the issues the editor
lists for that diagram (rules of the metamodels and the model, structure, attributes, loops of
formulas), so a script or CI can check a model. `POST /api/projects/:id/validate` does it for all of
a model's diagrams at once and lists each issue once, and `GET /api/projects/:id/diagram-issues` counts them per diagram. `GET /api/projects/:id/graph` returns a model's
elements with their calculated values.

`PATCH /api/projects/:id/model-rules` changes a model's rules: `rules` are added or, by their id, replaced,
`removed` lists ids to take out, and the others stay.

The server applies the same checks when saving: elements and relationships that do not fit
the stored format are refused with a message rather than stored.
