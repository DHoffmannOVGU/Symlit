# Projects

The project list (`/projects`) shows every metamodel and model, when each was last edited, and
can be sorted.

## Creating a project

**New project** asks what you want to do, and nothing is chosen until you say so: a **metamodel** says which types of
things there are, a **model** holds the things themselves. Then it asks for the name. A model also asks which metamodel its types come from (the
built-in types if none). A metamodel offers every kind of type and relationship unless you narrow
them. The description is added later with **Edit** on the project's card.

While there is nothing to continue yet, the project list leads with the first tutorial and, beside
it, the same ways to start and the [library](#metamodel-library). Once you have projects they come first and the tutorials follow.

Empty projects get a first diagram called **Main** and open on it.

A metamodel card also offers **New model from this metamodel**.

## Metamodel library

**Library** on the project list (also *Copy a verified metamodel* in the New project dialog)
is the one place for metamodels that come with Symlit, ready to use:

| Metamodel | Types | Calculates |
| --- | --- | --- |
| PPR (product, process, resource) | product, process, resource, requirement | cost per part of each step, time per part of each resource |
| Requirements | stakeholder, need, system requirement, system element, verification | whether the elements keep a requirement's check, where each requirement stands, how far each need is fulfilled |
| Process FMEA | process step, failure mode, effect, cause, control, recommended action | severity, detection, RPN, action priority |
| Fault tree | AND, OR and 2 of 3 gate, basic event, undeveloped event, component | each probability, what an event contributes to the top event, which single failures are enough to cause it |
| Hazard analysis | function, malfunction, hazard, hazardous event, situation, safety goal | the ASIL of each hazardous event and the highest one of each goal, hazard, malfunction and function (ISO 26262) |

Each shows its types, its relationships, and the rules and [sheets](Import-and-Export#sheets) it
brings: Process FMEA the FMEA form, Requirements three tables of where the requirements stand, Fault tree the
basic events ranked by what to improve first. A fault tree is calculated gate by gate, so a basic event belongs
in one place of the tree; Validate names the gate where one comes in by two ways.
Set **occurred** to *yes* on a basic event to see what follows: every fault it triggers through the gates is
tagged *Occurred*, up to the top event.
A hazard analysis rates each hazardous event by severity, exposure and controllability; its sheets are the form of
the analysis, the safety goals with the highest ASIL first, and every function against the guide words, to see what
nobody has asked yet. An ASIL says *open* while a rating is missing. Where the situations have a **share of time**,
Validate names those that are split so finely that the ASIL drops.
**Copy to my projects** makes it one of your metamodels, named as you like, with its rules and
sheets; tick *Also create the example model* to get a small model built on your copy as well.
For a model of your own, untick it and choose **New model from this metamodel** on the copy's card. The copy is yours: change it as you need.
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
