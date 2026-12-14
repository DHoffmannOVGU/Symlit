# Import and export

## Export

- **JSON:** the whole project (elements, relationships, diagrams). This is the *project file*
  format; it is also what templates and Duplicate use.
- **CSV:** elements and relationships as tables, for spreadsheets.
- **Ecore (EMF, MOF):** a metamodel as an [Ecore](https://eclipse.dev/emf/) model, the EMOF
  dialect of OMG's Meta Object Facility that Eclipse EMF and many modelling tools read. From a
  model, this exports the metamodel it uses. See below.
- **XMI:** a model as an XMI file whose elements are instances of the Ecore export of its
  metamodel. Export the metamodel as Ecore too to open the model in EMF.
- **Screenshot:** the current diagram as an image.

A project file holds the model as it is, not its [timeline](Timeline): an imported or duplicated
project starts a timeline of its own.

## Ecore and XMI

| In Symlit | In Ecore |
| --- | --- |
| Metamodel | `EPackage`; the metamodels it references are sub-packages |
| Type | `EClass`; **Abstract** gives `abstract="true"`; Generalization gives `eSuperTypes` |
| Text, Number, Yes/No, Date | `EAttribute` of `EString`, `EDouble`, `EBoolean`, `EDate` |
| List, Multiselect | `EAttribute` typed by a generated `EEnum`, one value or many |
| Derived and Related Formula | derived attribute (derived, volatile, transient, not changeable) |
| Relationship | `EReference` from the source type, named after the target end's role name (else the label); Composition is containment; the multiplicity gives the bounds; a source role name or source multiplicity adds the opposite reference |
| Relationship attributes | also a link class (association class) with `source`, `target` and the attributes |
| Description | GenModel `documentation`, which EMF tools show |

Every class specializes a generated class `Element` with `name` and `description`, which every
Symlit element has. What Ecore has no place for is kept in annotations whose source starts with
`urn:symlit:`: kinds, style, units, formulas, relationship kinds (Aggregation, Dependency,
Realization), Same as, and model rules with their condition and outcome. Names become valid
identifiers (`lead time` → `leadTime`); the original name is kept in an annotation when it differs.

In the XMI file, an element that is part of another by Composition is written inside it.
Elements without a type of the metamodel are written as `Element`; values and relationships the
metamodel does not define are left out, and a comment at the top of the file counts them.

### Importing Ecore and XMI

**Import** on the project list also takes Ecore and XMI files:

- An **Ecore file** becomes metamodels: one per package. A file Symlit exported comes back as it
  was: types with their kinds, style, diagrams and positions, attributes with units and
  formulas, relationships with their kinds, multiplicities and role names, and model rules. An
  Ecore model from another tool works too: its classes become Object types, attributes and
  references take their kind from their Ecore type, and two opposite references become one
  relationship.
- An **XMI file** becomes a model. When the workspace has the metamodel the file names (the one it
  was exported from), the model uses it. Otherwise, choose the Ecore file together with the XMI
  file; its metamodels are imported as well.

As in EMF, a value that the XMI file does not give is the attribute's default. What cannot be
carried over is listed when the import is done.

`npm run check:ecore` checks the export with Eclipse EMF itself: every template's metamodel must
pass EMF's validation, and every template's model must load as instances of it and pass too.
Then EMF saves them again, and Symlit must read EMF's files back to the same export.

## Import

On the project list, **Import** opens a JSON export (or [Ecore and XMI](#importing-ecore-and-xmi) files) as a **new project**. Nothing existing is
overwritten. A project whose name is taken already, by the project the file was exported from for
example, is marked **(imported)** so that the two can be told apart.

A model can only be opened together with the metamodels it uses. **Referenced metamodels** in the
export dialog is ticked by default (and `includeReferencedMetamodels` defaults to `true` in the
API): the file then brings the metamodels along, and importing creates them as new projects next
to the model. Untick it only for a file that will not be imported again.

## Backing up and moving a workspace

**Back up all** on the project list downloads every project of the workspace in one file
(`symlit-workspace-<date>.json`, also `GET /api/workspace/backup`): diagrams, patterns, rules and
symbols, each project once, with the metamodels of others that your models build on. **Import**
reads the file back: every project in it becomes a new project, as with a project file, and the
references between them are kept.

You can also copy the database: the `./data/` folder for the embedded database (with the server
stopped), or a dump of your PostgreSQL database. That keeps the timeline too, which a backup
file does not.
