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

## Flow mode: playing a behaviour

A diagram that shows behaviour is marked as a **flow diagram** in its settings (the gear beside
the diagram in the sidebar, then *Flow diagram*). Only flow diagrams get flow mode and the flow
checks; a model without behaviour never sees them.

**Flow** in the header of a flow diagram switches to flow mode; pressing it again or **Back to editing** leaves it. Select an
element and **Mark Start**, another and **Mark End**, then **Start Flow**, or step forward and back.

- Flow mode follows relationships with a **Behavior** or **Event** element at one end: Behavior to
  Behavior is control flow, Behavior to Object to Behavior is an object flow (a passenger or a train
  handed from one step to the next). Relationships between two Objects fade and are not followed.
- An element takes the number in its **duration** attribute. Without one, a Behavior takes 1 and an
  Object or Event takes 0. The next element starts when this one finishes; over a relationship whose
  flow type is **Info** it starts at the same time. The duration can be a formula.
- An element with several incoming flows **waits for all of them** that the run reaches. An input
  that comes back round a loop does not hold it up, and an element runs at most 5 times, so a loop
  ends.
- Each element shows when it started (`t = 0, 34`); the flow card shows the time and when the end
  element is done, in the unit of the durations.

Flow mode has no decisions with conditions, no swimlanes, and does not count items; it is a way of
looking at the model, and changes nothing in it except the start and end marks.

**Validate** on a flow diagram also checks the flow:

- a Behavior or Event that no relationship connects to the flow;
- a flow that begins in several places (a run starts from one; the others run only where a flow
  reaches them). An Object handed in at the start does not count;
- steps on a loop that no start leads to;
- a step that flows to itself (flow mode ignores it);
- a `duration` that is not a number, or is empty while other steps have one.

## Checking the model

**Validate** checks elements and relationships against the metamodel and your model rules and
lists what to fix in a panel beside the canvas. See
[Patterns, rules and validation](Patterns-Rules-and-Validation).
