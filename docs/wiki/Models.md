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
To change which one it is later, double-click the line and choose another under **Relationship**.
When the metamodel has them only the other way round, the line is turned to that direction and a
message says so. When it has none, the line stays, and Validate reports it. **Reverse** on the line's
bar turns it later and gives it the name it has in that direction.

When a relationship leads somewhere else now, such as a bike that stands at another station, select its line and drag
the round handle at its end onto the other element. Its values, label and look come along. If the metamodel has
another relationship between the two types, and only one, it becomes that one; if it does not allow it there, a message says
so and Validate reports it.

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
Moved to another element, it is moved in every diagram that shows both elements; a diagram without one of them no longer shows it.

## Interfaces

Where the metamodel has [interfaces](Metamodels#interfaces), such as the cable and the network port of a charger, a
new part comes with them. They are elements like any other, but a diagram shows them **folded into their part**: the
relationship from one interface to another is drawn from part to part, and two parts connected in two places have two lines.

- **1 open** under a part says that one of its interfaces must be connected and is not. An interface that can stay
  unconnected is not marked. One connected in another diagram counts as connected.
- Select the part to see its interfaces: what each is connected to, and for an open one what in the model fits it.
  **Connect** draws the relationship, also to a part that is so far only in another diagram.
- **Unfold** draws the interfaces beside the part, as elements with values and relationships. **− Fold** under the
  part puts them back. Each diagram keeps its own choice for each part.
- Draw a line from part to part as usual: while you do, the parts with a free interface that fits are outlined. Where several
  would fit, Symlit asks which. When all are taken, it says so.
- To give a part one more interface, drag from it onto empty canvas and choose the interface's type.
- Copying, deleting or placing a part in another diagram takes the folded interfaces along.

## Totals

Once an element is connected to others that have the same number, its form offers **Sum of** it. One click adds the total,
with the formula written for the lines as they are drawn, and the form says which elements it was made of. It follows them from
then on. The offer stays away where a plain sum would be wrong: when the units differ, or a line carries a quantity. Other
calculations are written as a Related Formula, under **Add attribute**, **Kind**.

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
  attribute of that name). A relationship where nothing has the attribute does not count. The space
  names those relationships, and so does Validate when the balance is off: a value that was forgotten
  looks like a loss otherwise.
- A quantity marked **conserved** (mass, energy, atoms) must come out as it goes in. Validate reports a
  space where it does not, with how much appears or is lost inside. Leave the mark off for something
  made or used up inside (a product of a reaction): the space then says how much.
- A balance that cannot be trusted says why: a value is missing at the edge, or the values have
  different units.
- In a diagram the space is a dashed frame around its elements, each of them tinted, with the balance
  above it. The frame is not an element: it follows its elements and changes nothing about them. A
  click on its label opens the space. A space around another has its frame outside the other's, and
  labels that would cover each other stand one above the other.
- What is held inside can change: name the attribute that says how much is **held** beside the quantity
  (`water` beside `flow`), and the balance counts what comes in, goes out and stays.

### Over time

The balance is added up from the model as saved, which follows a change within a moment. The dialog says so
when the latest changes could not be saved.

Time passes only in a balance space, and only when it has a time span. **Edit** a space, choose **Over
a time span**, and give the span, its unit and how often a value is shown. The
[Stocks](Metamodels#stocks-amounts-that-change) of the elements inside are followed over the span, and
everything calculated from them changes with them, on relationships and elements outside too.

A Stock whose element is in no balance space has no value yet. **Follow it over time** beside that message applies and
saves the element, and opens a new space with it inside, over a time span in the unit of its rate.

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
- Large models take longer: a loop with five Stocks over a day takes about half a second to calculate.

- Stored with the model (`projects.balanceSpaces`); project files and duplicates carry them. API:
  `GET /api/projects/:id/balance-spaces`, `POST …/balance-spaces/preview`.

## Checking the model

**Validate** checks elements and relationships against the metamodel and your model rules and
lists what to fix in a panel beside the canvas. See
[Patterns, rules and validation](Patterns-Rules-and-Validation).
