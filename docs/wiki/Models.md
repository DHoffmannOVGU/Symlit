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

## Checking the model

**Validate** checks elements and relationships against the metamodel and your model rules and
lists what to fix in a panel beside the canvas. See
[Patterns, rules and validation](Patterns-Rules-and-Validation).
