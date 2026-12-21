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
- Stored with the model (`projects.balanceSpaces`); project files and duplicates carry them. API:
  `GET /api/projects/:id/balance-spaces`, `POST …/balance-spaces/preview`.

## Checking the model

**Validate** checks elements and relationships against the metamodel and your model rules and
lists what to fix in a panel beside the canvas. See
[Patterns, rules and validation](Patterns-Rules-and-Validation).
