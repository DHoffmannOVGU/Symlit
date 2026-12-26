# Projects

The project list (`/projects`) shows every metamodel and model, when each was last edited, and
can be sorted.

## Creating a project

**New project** asks for little: whether it is a **metamodel**, a **model** or a project
**from a template**, and its name. A model also asks which metamodel its types come from (the
built-in types if none). A metamodel offers every kind and relationship type unless you narrow
them. The description is added later with **Edit** on the project's card.

While there is nothing to continue yet, the project list leads with the first tutorial and, beside
it, the same ways to start. Once you have projects they come first and the tutorials follow.

Empty projects get a first diagram called **Main** and open on it.

A metamodel card also offers **New model from this metamodel**.

## Templates

Templates are example projects you can start from. A template can bring its metamodel along;
the confirmation names the metamodels it will create. Templates use the same JSON format as
the [export](Import-and-Export).

## Metamodel library

**Library** on the project list (also *Copy a verified metamodel* in the New project dialog)
offers metamodels that come with Symlit, ready to use:

| Metamodel | Types | Calculates |
| --- | --- | --- |
| PPR (product, process, resource) | product, process, resource, requirement | cost per part of each step, time per part of each resource |
| Requirements | stakeholder, need, system requirement, system element, verification | whether the elements keep a requirement's check, where each requirement stands, how far each need is fulfilled |
| Process FMEA | process step, failure mode, effect, cause, control, recommended action | severity, detection, RPN |

Each shows its types, relationships and the rules it brings. **Copy to my projects** makes it
one of your metamodels, named as you like, with its rules; tick *Also create the example model*
to get a small model built on your copy as well. The copy is yours: change it as you need.
Later versions of the library never change it. In a hosted Symlit every workspace copies the
library metamodels for itself.

*Verified* means Symlit's tests copy every library metamodel with its example on each build,
validate both, and check its calculations against values worked out by hand.

## Duplicate

Duplicating a project copies its elements, relationships and diagrams. A duplicated model
keeps using the same metamodels as the original.

Of a [linked project](#splitting-a-project), the duplicate is a model by itself: the elements it
shows of the others are copied too.

## Splitting a project

A model that has become too big to work in can be split. **Split project** in the sidebar asks which
diagrams to move and what the new project is called. The elements that only those diagrams show move
with them, and so do their relationships and rules.

The two projects stay **linked**. They are still one model:

- An element both show has one home, the project it was in. The other shows it read-only: change it
  at home and the change shows in both.
- Formulas, rules, sheets and balance spaces count the elements and relationships of both, so
  splitting changes no value. Validate reports on the diagrams of the project you are in.
- **Linked projects** in the sidebar (under *Diagrams*) lists the other project's diagrams. Click one to
  open it, or unfold it to place its elements in your diagram and connect them to yours.
- Both use the same metamodels: changing them in one changes them in the other.

A model can be split into as many projects as you like. **Split project** can also move diagrams to a
project that is linked already, which is how to put a model together again.

Deleting a linked project keeps the elements the others show; they move there.

## Import

**Import** on the project list opens a JSON export as a new project. See
[Import and export](Import-and-Export).

## Deleting

Deleting a metamodel warns you about the models that use it.
