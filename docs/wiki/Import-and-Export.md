# Import and export

## Export

- **JSON:** the whole project (elements, relationships, diagrams). This is the *project file*
  format; it is also what Duplicate uses.
- **Model elements (Excel):** a list to read or pass on. A row for each element with its name, type,
  description and diagram, and a column for each attribute, headed with its name and unit. Numbers are
  numbers. An element shown in several diagrams is one row.
- **CSV:** elements and relationships as tables. The elements have the same columns as the Excel list;
  ids, positions and the attributes as JSON follow at the end, for programs.
- **Ecore (EMF, MOF):** a metamodel as an [Ecore](https://eclipse.dev/emf/) model, the EMOF
  dialect of OMG's Meta Object Facility that Eclipse EMF and many modelling tools read. From a
  model, this exports the metamodel it uses. See below.
- **XMI:** a model as an XMI file whose elements are instances of the Ecore export of its
  metamodel. Export the metamodel as Ecore too to open the model in EMF.
- **Screenshot:** the current diagram as an image.
- **Sheets (Excel):** a table the metamodel defines, such as an FMEA form, filled in from the
  model. See [Sheets](#sheets).

A project file holds the model as it is, not its [timeline](Timeline): an imported or duplicated
project starts a timeline of its own.

## Sheets

A sheet is a table that a metamodel defines for the models that use it: an FMEA form, a list of
requirements with what satisfies them. **Sheets** in the sidebar shows them, filled in from the
model as saved, over all its diagrams, and **Excel** downloads the table as you see it (`.xlsx`,
merged cells included, numbers as numbers).

A row of a sheet is not an element but a path through the model. The sheet has a **spine**: a
chain of levels, each a type, each reached from the level before over a relationship.

```
Process step  →  can fail as  →  Failure mode  →  caused by  →  Cause  →  mitigated by  →  Recommended action
```

There is one row per end of the spine (per cause, or per action when a cause has several). The
cells of the levels above are merged over the rows below them. An element with nothing below it
keeps its row, with the rest empty: a failure mode without a cause shows as one.

Rows start at the first level. An element of a later level that nothing in the sheet leads to, such
as a requirement that no system element satisfies, has no row. It is named above the table with the
relationship that is missing, and under the table in the Excel file.

What lies **beside** the spine is not a level but a column of the level it hangs on. Each level
has columns, and a column shows one of:

- `name`, `type` or `description` of the level's element;
- an attribute, `[severity]`, as it is (a number, a date, a chosen option, a calculated value);
- a formula as in a [Related Formula](Metamodels#calculated-over-related-elements):
  `list([name] of "leads to")` for the effects of a failure mode,
  `max([severity] of "leads to")` for the worst of them, `count(of "detected by")`;
- a formula that reads a level above in the same row: `above [severity] * [occurrence]`.

`above [severity]` takes the nearest level above that has the attribute, itself or on the
relationship that leads to it. A cause shared by two failure modes so has a risk under each, worked
out with the severity of that row; an attribute of the cause can only hold one value for both. When
the nearest level that has the attribute has no value yet, the cell stays empty. Only a sheet's
column can read `above`, and the value exists in the sheet and its Excel file only: a rule on the
cause still reads the cause's own attributes.

A column that names an attribute the element does not have reads it from the relationship that
leads to the element along the spine: what a system element contributes to a requirement is
said on their *satisfied by* relationship, and `[contribution]` shows it per row.

So effects and controls, of which a failure mode or a cause can have several, are lists and
totals in one cell, and the table never multiplies rows by them.

**Defining a sheet.** Open **Sheets**, then **New sheet** or **Edit**. The definition is edited
beside the table and the table follows as you type, before anything is saved. Types and
relationships are given by name; a type takes in the types that specialize it; **reached
against** follows a relationship from its target back to its source. A level's elements are
ordered by name (2 before 10), or by the value given under the type, such as `[id]`; the button beside it puts the
largest first. A sheet defined in a
metamodel is offered in every model that uses it; a model can also have sheets of its own. Open
a model to see a metamodel's sheet filled in: the metamodel itself has no elements to show.
What cannot be shown as defined (a type the model does not have, a formula that does not read)
is listed above the table.

**Charts.** The chart button of a column, in the sheet's editor, draws its numbers above the table, as a line or as bars.
The rows, in their order, are the horizontal axis, so order the level by what they follow, such as `[hour]` or
`[chainage]`. Columns of one level with the same unit share a chart: the power of each hour as bars and the limit as a line across them.
A line stops at an empty cell and where the level above changes. Point at the chart, or use the arrow keys, to read the
values of one row. A column whose values are in different units is not drawn, and the sheet says so. The Excel file has the
table only.

Sheets are part of the project: a project file, a duplicate and a workspace backup carry them.
An Ecore or XMI export keeps them as annotations.

Two metamodels of the [library](Projects#metamodel-library) are worked examples, each with an example model. **Requirements** works out where every system
requirement stands (not allocated, not verified, in verification, verified, failed) and has three
sheets over the same model: fulfilment by stakeholder need, down to each verification and what
it measured; allocation by system element, read against *satisfied by*; and the requirements alone, with
what satisfies them, for a model without stakeholder needs. **Process FMEA**: its metamodel calculates the severity of a
failure mode from its worst effect, the detection of a cause from its best control (10 while
nothing detects it), the RPN and the action priority (looked up in the cause's AP table, see
[Lookup tables](Metamodels#lookup-tables)), and its sheet is the FMEA form,
with the RPN and the action priority of each row.

A formula of a type that gives nothing (as opposed to a value not entered yet) is listed above
the table with its reason, instead of leaving an unexplained empty cell.

**From a sheet to its elements.** A click on a cell opens the element it is about, in the open diagram
or in the first one that shows it; there its values are changed. The elements named above the table as left out
open in the same way.

Limits for now: the sheet reads the model as saved, which follows a change within a moment; values are changed in the
elements, not in the table; a cause shared by two failure modes has one occurrence value for both.

## Ecore and XMI

| In Symlit | In Ecore |
| --- | --- |
| Metamodel | `EPackage`; the metamodels it references are sub-packages |
| Type | `EClass`; **Abstract** gives `abstract="true"`; Generalization gives `eSuperTypes` |
| Text, Number, Yes/No, Date | `EAttribute` of `EString`, `EDouble`, `EBoolean`, `EDate` |
| Choice, Multiselect | `EAttribute` typed by a generated `EEnum`, one value or many |
| Derived and Related Formula | derived attribute (derived, volatile, transient, not changeable) |
| Relationship | `EReference` from the source type, named after the target end's role name (else the label); Composition is containment; the multiplicity gives the bounds; a source role name or source multiplicity adds the opposite reference |
| Relationship attributes | also a link class (association class) with `source`, `target` and the attributes |
| Description | GenModel `documentation`, which EMF tools show |

Every class specializes a generated class `Element` with `name` and `description`, which every
Symlit element has. What Ecore has no place for is kept in annotations whose source starts with
`urn:symlit:`: which diagram shows what and where, sheets, lists and patterns, kinds, style, units, formulas, ranges, **Unique within the type**, metadata (source, author), the
date or lookup table an attribute starts with, relationship kinds (Aggregation, Dependency,
Realization), Same as, and model rules with their condition, outcome and tag colour. Names become valid
identifiers (`lead time` → `leadTime`); the original name is kept in an annotation when it differs.

In the XMI file, an element that is part of another by Composition is written inside it.
Elements without a type of the metamodel are written as `Element`. What XMI has no place for follows the
elements, as `EAnnotation` objects whose source starts with `urn:symlit:`: the diagrams and what each shows
where, balance spaces, the metadata, ranges and formulas of an element that differ from its type's, and the values and
relationships the metamodel does not define, such as a second whole of a part. EMF reads these annotations and
keeps them when it saves the file, but only Symlit makes something of them; comments at the top of the file count the
values and relationships that other tools will miss.

A metamodel that came from another tool's Ecore file keeps that file's namespace (`nsURI`) and prefix, its names where they
are valid, the data types of its numbers (`EInt`, `EFloat`), and its options as they were written. A model of it, exported as
XMI, is then an instance of the original metamodel, and the program it came from can read it. This holds as long as the
types, attributes and relationships keep their names, and for what the original metamodel defines. A value that its
attribute cannot hold (2.5 in an `EInt`), or a name for an element whose class has none, is kept in the annotations.

You can change the files in another tool in between. The elements in the file count: one that was deleted there
is gone from the diagrams too, and one that was added goes below the others in the first diagram.

The file holds the value for each entry of a list as an attribute of its own (`flowForH2`); an import into Symlit
makes one attribute of them again. The timeline is not in these files, as it is not in any export.

### Importing Ecore and XMI

**Import** on the project list also takes Ecore and XMI files:

- An **Ecore file** becomes metamodels: one per package. A file Symlit exported comes back as it
  was: types with their kinds, style, diagrams and positions, attributes with units and
  formulas, relationships with their kinds, multiplicities and role names, and model rules. An
  Ecore model from another tool works too: its classes become Object types, attributes and
  references take their kind from their Ecore type (or from the Java class of a data type of its own), two
  opposite references become one relationship, and the diagram is laid out. An attribute `name` or `description`
  is the name or description every element in Symlit has. Operations, and references to classes in other files,
  are left out.
- An **XMI file** becomes a model. When the workspace has the metamodel the file names (the one it
  was exported from), the model uses it. Otherwise, choose the Ecore file together with the XMI
  file; its metamodels are imported as well. Models that Eclipse EMF saved work with or without
  `xmi:id`: references by position (`//@books.0`) or by an ID attribute are followed. EMF tools often give models
  an ending of their own, such as `city.library`: choose such a file together with its Ecore file. An element
  without a name is called after its title, label or id.

As in EMF, a value that the XMI file does not give is the attribute's default; one that the model
leaves empty is written as `xsi:nil="true"`. In another tool's model, a number of a Java type such as `int` that is not
given is 0, a yes/no is no, and a choice is its first option, as EMF has them. What cannot be carried over is listed when the import is
done.

`npm run check:ecore` checks the export with Eclipse EMF itself: every metamodel that comes with Symlit must
pass EMF's validation, and every example model must load as instances of it and pass too.
Then EMF saves them again, and Symlit must read EMF's files back to the same export.

## Import

On the project list, **Import** opens a JSON export (or [Ecore and XMI](#importing-ecore-and-xmi) files) as a **new project**. Nothing existing is
overwritten. A project whose name is taken already, by the project the file was exported from for
example, is marked **(imported)** so that the two can be told apart.

A model can only be opened together with the metamodels it uses. **Referenced metamodels** in the
export dialog is ticked by default (and `includeReferencedMetamodels` defaults to `true` in the
API): the file then brings the metamodels along, and importing creates them as new projects next
to the model. Untick it only for a file that will not be imported again.

When your workspace already has a metamodel the file brings along, Symlit asks which to use. **Use
mine** puts the imported model on your metamodel, together with your other models: they share its
types, patterns and rules. **Add a copy** creates the file's own. Yours is offered when it has the
same name and defines everything the file's does, in the same way; it may define more, and look
different. If it differs, the message after the import says in what. In the API, `POST
/api/projects/import/check` compares and `POST /api/projects/import?useOwnMetamodels=true` uses yours.

## Backing up and moving a workspace

**Back up all** on the project list downloads every project of the workspace in one file
(`symlit-workspace-<date>.json`, also `GET /api/workspace/backup`): diagrams, patterns, rules and
symbols, each project once, with the metamodels of others that your models build on. **Import**
reads the file back: every project in it becomes a new project, as with a project file, and the
references between them are kept. An import can have up to 100 MB, and each project in it up to 12 MB;
Symlit warns when it writes a backup that is larger.

You can also copy the database: the `./data/` folder for the embedded database (with the server
stopped), or a dump of your PostgreSQL database. That keeps the timeline too, which a backup
file does not.
