# Projects

The project list (`/projects`) shows every metamodel and model, when each was last edited, and
can be sorted.

## Creating a project

**New project** asks in two steps:

1. **What to start from:** an empty metamodel, an empty model, or a template.
2. **Only what applies:** name and description; for a metamodel its purpose (which kinds and
   relationships it uses); for a model the metamodel it is based on.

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
| Requirements | stakeholder, need, system requirement, system element, verification | where each requirement stands, how far each need is fulfilled |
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

## Import

**Import** on the project list opens a JSON export as a new project. See
[Import and export](Import-and-Export).

## Deleting

Deleting a metamodel warns you about the models that use it.
