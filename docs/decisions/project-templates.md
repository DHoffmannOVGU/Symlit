---
name: Project templates
description: What a project template is, the project file format it uses, and how importing works
---

**Naming.** *Project templates* are what new projects are created from
(examples, the tutorial). *Patterns* are reusable model snippets inside
projects (see `patterns.md`). "Starter projects" is no longer used.

**Decisions (2026-11):**
- A project template is a **bundle**: a main project plus the metamodels it
  references (directly or through other metamodels), with their patterns.
  The tutorial (a metamodel and a model typed by it) is an ordinary template.
- Templates use **the project file format, which is the JSON export**: an
  export with its referenced metamodels and patterns can be used as a
  template, and a template file is a valid export. An optional `template`
  block names the template (`id`, `name`, `description`, `listed`).
- **Clone and own, origin recorded:** every project created from a template
  stores the template's id (`projects.template_id`); later changes to the
  template never reach it.
- Built-in templates are files in `server/templates/`. Saving projects as
  templates, user template files and a template library come in v0.2.

## Format (`shared/project-file.ts`)
`{ template?, export: { version: 1 }, project, views, patterns?, referencedMetamodels?: [{ project, views, patterns? }] }`.
Ids in a file only connect things within the file. Reading ignores fields
it does not need (an export carries database details such as `createdAt`).

## Requirements
Built-in templates (`server/project-templates.test.ts`, `e2e/project-templates.spec.ts`)
- **T1** Listed templates are offered with their project type, name, and
  included metamodels; the tutorial's template is not listed.
- **T2** Each creation makes new projects with fresh ids.
- **T3** Every created project records the template id.
- **T4** The main project's name, description and (for metamodels) setup
  can be chosen; otherwise the template's are used. The template decides the
  project type; only "Blank project" (no template) lets you choose it.
- **T5** The tutorial is created from the `tutorial` template; its model is
  fully typed by the new metamodel.
- **T6** An unknown template is refused and creates nothing.

Importing a project file (`server/services/project-import.ts`)
- **F1** All projects of the bundle are created in one transaction;
  metamodel references and element types (`mm:<project>:<element>`) point at
  the new projects and elements.
- **F2** Metamodel elements placed in an instance diagram become the new
  metamodel's elements.
- **F3** Model rule targets are rewired like types.
- **F4** An element shown in several diagrams stays one element, with its
  own position in each diagram.
- **F5** Patterns come along, also those of the metamodels.
- **F6** Copies of a pattern in the file keep pointing at the imported
  pattern; origins pointing outside the file are dropped.
- **F7** A broken file (a reference or element outside the file, a
  relationship to an element outside its diagram, an unknown version) is
  refused as a whole: nothing is saved.
- **F8** Exporting a project with its metamodels and patterns and importing
  the file gives the same model.
- **F9** A metamodel the user has already can take the place of the file's
  (#58, `server/services/metamodel-match.ts`, tested in
  `server/import-own-metamodels.test.ts`). Asked for, never assumed: a model
  on a shared metamodel follows its changes. Ids are new on each import, so
  it is compared by name and definition: the user's must have every type,
  relationship, attribute (by id), rule, pattern, sheet, list and symbol of
  the file's, defined the same. More of them, other descriptions and another
  look are fine. Anything ambiguous (two types of one name) counts as
  different. A workspace backup always restores its own metamodels.

Creating and duplicating (`e2e/project-templates.spec.ts`, `server/project-templates.test.ts`)
- **C1** Creating is one small step: what it is (a metamodel, a model, or a
  project from a template), its name, and only the choice that applies (a
  model's metamodel). A new metamodel offers every kind and relationship
  type; narrowing them is optional and folded away. A template decides the
  project type and the description.
- **C2** An empty model can be based on one of the user's metamodels; a
  metamodel's card offers "New model from this metamodel".
- **C3** An empty project gets a first diagram ("Main") and opens on it.
- **C4** The confirmation names every project created, including
  metamodels a template brings.
- **D1** Duplicating copies a project's diagrams, elements, relationships,
  rules and patterns with fresh ids, via the project file format. The copy
  keeps referencing the same metamodels (they are not copied), and what was
  inserted from their patterns keeps following those patterns. It is named
  "Copy of …" and is not linked to any template.
- **D2** A project that does not exist cannot be duplicated.

## Not done yet (v0.2)
- Saving a project as a template, template files from users, a template
  library (structure to be decided).
