# Models

A model is built from elements typed by the metamodels it references. A model can reference
more than one metamodel.

## Adding elements

The **Add elements** tab lists all types of the referenced metamodels at once, grouped and
searchable. Click a type to place an element of it, or drag it to where you want it.

Double-click an element to set its attribute values.

## Relationships

Drag from a side handle to another element, or onto empty canvas to create a new element
there. Symlit offers the relationships the metamodel allows between the two types.
When the metamodel has them only the other way round, the line is turned to that direction and a
message says so. When it has none, the line stays, and Validate reports it. **Reverse** on the line's
bar turns it later and gives it the name it has in that direction.

## Several diagrams

A project can have several diagrams. An element is stored once and can appear in more than
one diagram, so each diagram can show a different aspect of the same model. To show an existing
element in the open diagram, open the **Diagrams** tab, list the elements of the diagram it is
in (the arrow next to the diagram's name) and press the arrow next to the element. Its name and
values are the same everywhere; its position belongs to each diagram.

A relationship can be shown in several diagrams too. When an element is shown in a diagram, Symlit
offers the relationships it has in other diagrams to elements already there (**Show**). Until they
are shown, a **+N hidden** badge under the element says how many there are; click it to show them.
A relationship shown in two diagrams is one relationship: changing its name or values in one
diagram changes it in the others when you save, while its line (colour, style, route) stays each
diagram's own. Formulas, rules, multiplicity, the relationships CSV and the Ecore export count it
once. Deleting it in one diagram only hides it there. Two relationships drawn separately, each in
its own diagram, stay two relationships.

## Several metamodels

The metamodel selector in the header (*1 Metamodel selected*) chooses which metamodels a model
uses. Each adds a group of types to the palette. A relationship between elements of two
metamodels is allowed when one of them defines it, for which it has to build on the other and
show its type.

## Processes

A process is modelled like anything else: steps (Behaviors and Events) as elements, and a relationship
such as *followed by* from each step to the next, with a `share` attribute where it branches. Symlit
calculates over that structure; it does not play or simulate it.

- The expected time from a step to the end is a Related Formula that reads the next steps' own:
  `[duration] + sum([share] * [time to end] of "followed by") / 100`.
- The share of cases that stay within a limit is
  `share(sum([duration]) <= 240 along "followed by" by [share])`: it follows every route to its end
  and lists the ones that fail. See [Metamodels](Metamodels) for both.
- A step that decides how the sequence goes on is marked as a **Decision** (in its panel). Each
  relationship that leaves it then gets an **Outcome** (in the relationship's panel): a condition on the
  decision's own values, such as `[remaining] >= 3970`, or `otherwise` for when no other outcome holds.
  The line shows the outcome. Symlit works out which outcome holds and follows only that relationship:
  - Steps that no followed relationship leads to are **not reached**. They are drawn faded, their
    Related Formulas stay empty (with the reason), and they add nothing to what other elements add up
    along that relationship, so a budget carried along *followed by* needs no helper attributes for
    "which way did it go". Where two ways come together again, the step after counts as reached when
    one of them is followed.
  - `reached()` in a formula gives 1 for an element that is reached and 0 for one that is not, for
    example to say whether a flight landed: `max([reached] of "lands with")` with `reached` being
    the Derived Formula `reached()`.
  - Alone, `reached()` is a condition: `if(reached(), [flow], 0)`.
  - Model rules leave values of steps that are not reached alone instead of reporting that they could
    not be checked.
  - Validate names a decision without outcomes, an outcome that cannot be read or reads an attribute
    the decision does not have, a relationship beside the outcomes that has none, several outcomes
    that hold at once, and a decision where none holds and no `otherwise` exists.
  - A decision works along the relationship its outcomes are on (by name); other relationships of
    the same elements, such as *performed by*, are not affected. An outcome on a relationship that
    does not leave a decision is not read, and Validate says so.
- What depends on queues, on resources being busy or on the time of day is a question for a
  simulation tool; a model exports its elements, relationships and values for one.

## Balance spaces

A **balance space** draws a boundary around elements of a model and adds up what crosses it: what a
process takes in and gives off, whatever goes round inside. **Balance spaces** in the sidebar lists
them. Mark the elements in the diagram, choose **New balance space**, name it and say what it
balances: attributes by name, such as `mass flow`.

- Every relationship with one end inside and one outside crosses the edge. One that points in carries
  the quantity in, one that points out carries it out. The value is read from the relationship itself,
  else from the element at its outside end, else from the one at its inside end (the first that has an
  attribute of that name). A relationship where nothing has the attribute does not count.
- A quantity marked **conserved** (mass, energy, atoms) must come out as it goes in. Validate reports a
  space where it does not, with how much appears or is lost inside. Leave the mark off for something
  made or used up inside (a product of a reaction): the space then says how much.
- A balance that cannot be trusted says why: a value is missing at the edge, or the values have
  different units.
- In a diagram the space is a dashed frame around its elements, each of them tinted, with the balance
  above it. The frame is not an element: it follows its elements and changes nothing about them. A
  click on its label opens the space.
- What is held inside can change: name the attribute that says how much is **held** beside the quantity
  (`water` beside `flow`), and the balance counts what comes in, goes out and stays.

### Over time

The balance is added up from the model as saved. While the diagram has changes that are not saved, the
dialog says so and offers to save them.

Time passes only in a balance space, and only when it has a time span. **Edit** a space, choose **Over
a time span**, and give the span, its unit and how often a value is shown. The
[Stocks](Metamodels#stocks-amounts-that-change) of the elements inside are followed over the span, and
everything calculated from them changes with them, on relationships and elements outside too.

- **Curves** lists the attributes to draw. Curves with the same unit share a chart; pointing at one
  shows the values at that moment in it and marks the moment in all of them. **Show as table** gives the
  numbers.
- Outside the curves (panels, table, sheets, exports) a value that changes is the one at the **end** of the
  span. Another moment is asked for in a formula, as in `[level] at 6 h` or `max([level] over time)`.
- Validate looks at the whole span: a rule, a range or a conserved quantity is reported with the
  first moment at which it is broken ("At 5 h, 12071000 m³ is above its range").
- Without a span the space is **at rest**: each Stock has the amount at which nothing changes any more.
- Spaces that read each other's Stocks are followed together and need the same span. An element outside
  is in the time of the space it is related to.
- A space whose Stocks cannot be followed says why, and leaves the values that need them empty: a
  Stock without a start, an amount that grows without limit, or something that switches on and off at
  a level without end (a pump that stops when full and starts when not). Close such a valve over a small
  band instead: `[flow] * max(0, min(1, ([limit] - [level]) / 0.001))`.
- A schedule is a Lookup table attribute, a row for each change, read with `step([day], time in h, "price")`
  (see [Lookup tables](Metamodels#lookup-tables)).
- Stocks are followed to about one part in a million. Steps in time (`if(time in h >= 2, …)`) are met
  exactly.
- A decision (above) is taken anew at every moment: a relationship is followed while its outcome holds,
  so a valve marked as a decision sends the flow elsewhere once a tank is full. An outcome that compares
  the time (`time < 6`) turns exactly then. A Stock whose rate needs its step to be reached keeps its
  amount while it is not, and a balance counts nothing across a relationship that is not followed. The
  diagram fades what is not reached at the end of the span; `total(reached() over time in h)` says how
  long a step was reached.
- Large models take longer: a loop with five Stocks over a day takes about half a second to calculate.

- Stored with the model (`projects.balanceSpaces`); project files and duplicates carry them. API:
  `GET /api/projects/:id/balance-spaces`, `POST …/balance-spaces/preview`.

## Checking the model

**Validate** checks elements and relationships against the metamodel and your model rules and
lists what to fix in a panel beside the canvas. See
[Patterns, rules and validation](Patterns-Rules-and-Validation).
