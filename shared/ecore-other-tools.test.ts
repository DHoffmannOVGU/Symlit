import assert from "node:assert/strict";
import test from "node:test";
import { metamodelToEcore, modelToXmi, type EcoreSourceProject } from "./ecore-export";
import { ecoreToProjectFile, xmiToProjectFile } from "./ecore-import";
import { projectFileSchema } from "./project-file";

/*
 * Files that Eclipse EMF wrote, not Symlit. The three models are as EMF 2.36
 * saves them: an object has no id, and a reference says where its target is in
 * the file, or gives its key.
 */

const type = (name: string) => `eType="ecore:EDataType http://www.eclipse.org/emf/2002/Ecore#//${name}"`;
const library = `<?xml version="1.0" encoding="UTF-8"?>
<ecore:EPackage xmi:version="2.0" xmlns:xmi="http://www.omg.org/XMI" xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance"
    xmlns:ecore="http://www.eclipse.org/emf/2002/Ecore" name="library" nsURI="http://example.org/library" nsPrefix="lib">
  <eClassifiers xsi:type="ecore:EClass" name="Named" interface="true">
    <eStructuralFeatures xsi:type="ecore:EAttribute" name="name" ${type("EString")}/>
  </eClassifiers>
  <eClassifiers xsi:type="ecore:EClass" name="Library" eSuperTypes="#//Named">
    <eOperations name="count" ${type("EInt")}/>
    <eStructuralFeatures xsi:type="ecore:EReference" name="books" upperBound="-1" eType="#//Book" containment="true"/>
    <eStructuralFeatures xsi:type="ecore:EReference" name="writers" upperBound="-1" containment="true">
      <eGenericType eClassifier="#//Writer"/>
    </eStructuralFeatures>
    <eStructuralFeatures xsi:type="ecore:EReference" name="head" eType="#//Writer" containment="true"/>
    <eStructuralFeatures xsi:type="ecore:EReference" name="town" eType="ecore:EClass towns.ecore#//Town"/>
  </eClassifiers>
  <eClassifiers xsi:type="ecore:EClass" name="Book">
    <eStructuralFeatures xsi:type="ecore:EAttribute" name="title" ${type("EString")}/>
    <eStructuralFeatures xsi:type="ecore:EAttribute" name="isbn" eType="#//ISBN" iD="true"/>
    <eStructuralFeatures xsi:type="ecore:EAttribute" name="pages" eType="#//Pages"/>
    <eStructuralFeatures xsi:type="ecore:EAttribute" name="weight" ${type("EDoubleObject")}/>
    <eStructuralFeatures xsi:type="ecore:EAttribute" name="lent" ${type("EBoolean")}/>
    <eStructuralFeatures xsi:type="ecore:EAttribute" name="keywords" upperBound="-1" ${type("EString")}/>
    <eStructuralFeatures xsi:type="ecore:EAttribute" name="genre" eType="#//Genre"/>
    <eStructuralFeatures xsi:type="ecore:EReference" name="authors" lowerBound="1" upperBound="-1" eType="#//Writer" eOpposite="#//Writer/books"/>
    <eStructuralFeatures xsi:type="ecore:EReference" name="sequel" eType="#//Book"/>
  </eClassifiers>
  <eClassifiers xsi:type="ecore:EClass" name="Writer" eSuperTypes="#//Named">
    <eStructuralFeatures xsi:type="ecore:EReference" name="books" upperBound="-1" eType="#//Book" eOpposite="#//Book/authors"/>
  </eClassifiers>
  <eClassifiers xsi:type="ecore:EClass" name="Poet">
    <eGenericSuperTypes eClassifier="#//Writer"/>
  </eClassifiers>
  <eClassifiers xsi:type="ecore:EDataType" name="ISBN" instanceClassName="java.lang.String"/>
  <eClassifiers xsi:type="ecore:EDataType" name="Pages" instanceClassName="int"/>
  <eClassifiers xsi:type="ecore:EEnum" name="Genre">
    <eLiterals name="novel"/>
    <eLiterals name="sciFi" value="1" literal="Science fiction"/>
  </eClassifiers>
</ecore:EPackage>`;

const spaces = 'xmi:version="2.0" xmlns:xmi="http://www.omg.org/XMI" xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance" xmlns:lib="http://example.org/library"';
const byPosition = `<?xml version="1.0" encoding="ASCII"?>
<lib:Library ${spaces} name="City">
  <books title="Dune" pages="412" genre="Science fiction" authors="//@writers.0 //@head" sequel="//@books.1">
    <keywords>sand</keywords>
    <keywords>long worm</keywords>
  </books>
  <books title="Poems" authors="//@writers.1"/>
  <writers name="Ann Lee" books="//@books.0"/>
  <writers xsi:type="lib:Poet" name="Bo Ray" books="//@books.1"/>
  <head name="Cy Head" books="//@books.0"/>
</lib:Library>`;
const byKey = `<?xml version="1.0" encoding="ASCII"?>
<lib:Library ${spaces} name="City">
  <books title="Dune" isbn="I-1" authors="//@writers.0 //@head" sequel="I-2"/>
  <books title="Poems" isbn="I-2" authors="//@writers.1"/>
  <writers name="Ann Lee" books="I-1"/>
  <writers xsi:type="lib:Poet" name="Bo Ray" books="I-2"/>
  <head name="Cy Head" books="I-1"/>
</lib:Library>`;
const severalAtTheTop = `<?xml version="1.0" encoding="ASCII"?>
<xmi:XMI ${spaces}>
  <lib:Library name="City">
    <books title="Dune" authors="/0/@writers.0 /0/@head" sequel="/0/@books.1"/>
    <books title="Poems" authors="/0/@writers.1 /2"/>
    <writers name="Ann Lee" books="/0/@books.0"/>
    <writers xsi:type="lib:Poet" name="Bo Ray" books="/0/@books.1"/>
    <head name="Cy Head" books="/0/@books.0"/>
  </lib:Library>
  <lib:Library name="Village"/>
  <lib:Writer name="Lone" books="/0/@books.1"/>
</xmi:XMI>`;

type Attribute = { name: string; type: string; value: string };
const read = (xmi: string, ecore = library) => {
  const { file, notes, notDrawn } = xmiToProjectFile(xmi, ecore, "City");
  const [view] = projectFileSchema.parse(file).views;
  const names = new Map(view.nodes.map((node) => [node.id, node.data!.label as string]));
  return {
    notes,
    notDrawn,
    names: Array.from(names.values()).sort(),
    relationships: view.edges.map((edge) => `${names.get(edge.source)} ${(edge.data as { label: string }).label} ${names.get(edge.target)}`).sort(),
    valuesOf: (name: string) => {
      const attributes = view.nodes.find((node) => node.data!.label === name)!.data!.attributes as Attribute[];
      return Object.fromEntries(attributes.map((attribute) => [attribute.name, attribute.value]));
    },
  };
};

const city = [
  "City books Dune", "City books Poems", "City head Cy Head", "City writers Ann Lee", "City writers Bo Ray",
  "Dune authors Ann Lee", "Dune authors Cy Head", "Dune sequel Poems", "Poems authors Bo Ray",
];

test("references by an object's place in the file, or by its key, are relationships", () => {
  assert.deepEqual(read(byPosition).relationships, city);
  assert.deepEqual(read(byKey).relationships, city);
  assert.deepEqual(read(severalAtTheTop).relationships, [...city, "Poems authors Lone"]);
});

test("an Ecore model's own data types, generic types and interfaces are read as what they stand for", () => {
  const { file, notes, notDrawn } = ecoreToProjectFile(library);
  const [view] = projectFileSchema.parse(file).views;
  const typeOf = (label: string) => view.nodes.find((node) => node.data!.label === label)!;
  assert.equal(typeOf("Named").data!.abstract, true);
  assert.deepEqual(
    (typeOf("Book").data!.attributes as Attribute[]).map(({ name, type: kind }) => [name, kind]),
    [["title", "string"], ["isbn", "string"], ["pages", "number"], ["weight", "number"], ["lent", "boolean"], ["keywords", "string"], ["genre", "list"]],
  );
  const label = (id: string) => view.nodes.find((node) => node.id === id)!.data!.label;
  assert.deepEqual(
    view.edges.filter((edge) => edge.edgeType === "generalization").map((edge) => `${label(edge.source)} > ${label(edge.target)}`),
    ["Library > Named", "Writer > Named", "Poet > Writer"],
  );
  assert.equal(view.edges.filter((edge) => (edge.data as { label?: string }).label === "writers").length, 1);
  assert.deepEqual(notes, [
    "1 operation(s) were left out: a type in Symlit has attributes and relationships.",
    "1 reference(s) to classes that are not in this file were left out: Library.town (Town).",
    "1 attribute(s) hold several values, which Symlit keeps as one text: Book.keywords.",
  ]);
  assert.deepEqual(notDrawn, [file.project.id]);
});

test("an element's name is its name in Symlit, and one without gets its title", () => {
  const { names, valuesOf } = read(byPosition);
  assert.deepEqual(names, ["Ann Lee", "Bo Ray", "City", "Cy Head", "Dune", "Poems"]);
  // Not once more as an attribute.
  const named = ecoreToProjectFile(library).file.views![0].nodes!.find((node) => (node.data as { label: string }).label === "Named")!;
  assert.equal((named.data as { attributes?: unknown }).attributes, undefined);
  assert.deepEqual(valuesOf("Dune").keywords, "sand, long worm");
});

test("what EMF leaves out because it is the value it starts with is that value", () => {
  const { pages, lent, genre, weight, title } = read(byPosition).valuesOf("Poems");
  // An `int` and a `boolean` always have a value, an enum its first; a Double object may have none.
  assert.deepEqual({ pages, lent, genre, weight, title }, { pages: "0", lent: "false", genre: "novel", weight: "", title: "Poems" });
});

test("what a model gives that cannot be read is said, once for each kind", () => {
  const { notes, relationships } = read(byPosition.replace('sequel="//@books.1"', 'sequel="lib:Book other.xmi#//@books.7" colour="red"').replace('authors="//@writers.1"', 'authors="//@writers.9"').replace(/ books="[^"]*"/g, ""));
  assert.deepEqual(notes.slice(-3), [
    "1 reference(s) to something that is not in the file were left out: //@writers.9.",
    "1 reference(s) to other files were left out.",
    "The Ecore model has no Book.colour: what the file gives for it was left out.",
  ]);
  assert.deepEqual(relationships, city.filter((relationship) => !/sequel|Poems authors/.test(relationship)));
});

test("a file with several packages at its top is one metamodel that builds on the others", () => {
  const head = 'xmlns:xmi="http://www.omg.org/XMI" xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance" xmlns:ecore="http://www.eclipse.org/emf/2002/Ecore"';
  const { file } = ecoreToProjectFile(`<xmi:XMI ${head}>
    <ecore:EPackage name="shop" nsURI="urn:shop"><eClassifiers xsi:type="ecore:EClass" name="Order"><eStructuralFeatures xsi:type="ecore:EReference" name="by" eType="#/1/Person"/></eClassifiers></ecore:EPackage>
    <ecore:EPackage name="people" nsURI="urn:people"><eClassifiers xsi:type="ecore:EClass" name="Person"/></ecore:EPackage>
  </xmi:XMI>`);
  const { project, views, referencedMetamodels } = projectFileSchema.parse(file);
  assert.equal(project.name, "shop");
  assert.deepEqual(referencedMetamodels!.map((entry) => entry.project.name), ["people"]);
  assert.deepEqual(views[0].edges.map((edge) => (edge.data as { label: string }).label), ["by"]);
});

/** The model and its metamodels as their exports. */
const exportedAgain = (xmi: string, ecore: string, change: (model: EcoreSourceProject, metamodels: EcoreSourceProject[]) => void = () => {}) => {
  const { referencedMetamodels, ...model } = projectFileSchema.parse(xmiToProjectFile(xmi, ecore, "City").file) as unknown as EcoreSourceProject & { referencedMetamodels: EcoreSourceProject[] };
  change(model, referencedMetamodels);
  const [first, ...rest] = referencedMetamodels;
  return { xmi: modelToXmi(model, referencedMetamodels), ecore: metamodelToEcore(first, rest) };
};
type Named = { data: { label: string; attributes: Attribute[] } };
const nodeNamed = (project: EcoreSourceProject, label: string) => project.views[0].nodes.find((node) => (node as Named).data.label === label) as unknown as Named;

test("a model exported again is still an instance of the metamodel it came with (#655)", () => {
  const again = exportedAgain(byPosition, library);
  assert.match(again.xmi, /xmlns:lib="http:\/\/example\.org\/library"/);
  assert.doesNotMatch(again.xmi, /urn:symlit:metamodel:/);
  assert.match(again.ecore, /nsURI="http:\/\/example\.org\/library" nsPrefix="lib"/);
  assert.match(again.ecore, /name="pages" eType="ecore:EDataType [^"]*#\/\/EInt"/);
  assert.match(again.ecore, /name="weight" eType="ecore:EDataType [^"]*#\/\/EDoubleObject"/);
  // EMF names an option by its literal, and reads what has several at both ends only with both written.
  assert.match(again.xmi, /genre="Science fiction"/);
  assert.match(again.xmi, /name="Ann Lee" books="/);
  // The original Ecore file reads it, and a Book, which has no name there, gets none.
  assert.doesNotMatch(again.xmi, /<books[^>]* name=/);
  const { names, relationships, notes, valuesOf } = read(again.xmi, library);
  assert.deepEqual(names, read(byPosition).names);
  assert.deepEqual(relationships, city);
  assert.equal(valuesOf("Dune").pages, "412");
  assert.deepEqual(notes, read(byPosition).notes);
  // So does the exported one, which exports the same once more.
  const { xmi: _xmi, ...metamodel } = exportedAgain(again.xmi, again.ecore);
  assert.equal(metamodel.ecore, again.ecore);
});

test("a name given in Symlit to an element whose class has none there is kept beside it", () => {
  const again = exportedAgain(byPosition, library, (model) => { nodeNamed(model, "Dune").data.label = "Dune, first edition"; });
  assert.ok(read(again.xmi, library).names.includes("Dune, first edition"));
});

test("names stay as the other tool wrote them, also one called Element", () => {
  const ecore = `<ecore:EPackage xmi:version="2.0" xmlns:xmi="http://www.omg.org/XMI" xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance" xmlns:ecore="http://www.eclipse.org/emf/2002/Ecore" name="odd" nsURI="urn:odd" nsPrefix="xmi">
    <eClassifiers xsi:type="ecore:EClass" name="Element"><eStructuralFeatures xsi:type="ecore:EAttribute" name="is_open" ${type("EBoolean")}/><eStructuralFeatures xsi:type="ecore:EReference" name="Next_One" eType="#//bike_stand"/></eClassifiers>
    <eClassifiers xsi:type="ecore:EClass" name="bike_stand"/>
  </ecore:EPackage>`;
  const model = `<xmi:XMI xmi:version="2.0" xmlns:xmi="http://www.omg.org/XMI" xmlns:o="urn:odd"><o:Element is_open="true" Next_One="/1"/><o:bike_stand/></xmi:XMI>`;
  const again = exportedAgain(model, ecore);
  assert.match(again.xmi, /<odd:Element [^>]*is_open="true" Next_One="/);
  assert.match(again.xmi, /<odd:bike_stand /);
  // xmi is taken: a prefix is free to choose, the namespace is not.
  assert.match(again.xmi, /xmlns:odd="urn:odd"/);
  assert.match(again.ecore, /<eClassifiers xsi:type="ecore:EClass" name="SymlitElement">/);
  assert.equal(read(again.xmi, again.ecore).relationships.length, 1);
});

test("a fraction in an attribute for whole numbers is kept for Symlit and does not break the file", () => {
  const again = exportedAgain(byPosition, library, (model) => { nodeNamed(model, "Dune").data.attributes.find((attribute) => attribute.name === "pages")!.value = "412.5"; });
  assert.doesNotMatch(again.xmi, /pages="412/);
  assert.match(again.xmi, /<!-- 1 value\(s\) /);
  assert.equal(read(again.xmi, library).valuesOf("Dune").pages, "412.5");
});
