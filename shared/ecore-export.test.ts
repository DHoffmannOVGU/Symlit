import assert from "node:assert/strict";
import test from "node:test";
import { identifier, metamodelToEcore, modelToXmi, parseMultiplicity, type EcoreSourceProject } from "./ecore-export";
import { baseMetamodel, metamodel, model } from "./ecore-export.fixture";

const count = (text: string, pattern: RegExp) => (text.match(pattern) ?? []).length;

test("identifiers are valid Java-style names", () => {
  assert.equal(identifier("PPR element", "class", "X"), "PPRElement");
  assert.equal(identifier("PPR element", "feature", "x"), "pprElement");
  assert.equal(identifier("lead time", "feature", "x"), "leadTime");
  assert.equal(identifier("serial no.", "feature", "x"), "serialNo");
  assert.equal(identifier("Größe", "feature", "x"), "grosse");
  assert.equal(identifier("3D printer", "class", "X"), "_3DPrinter");
  assert.equal(identifier("in use", "literal", "v"), "in_use");
  assert.equal(identifier("…", "class", "Type"), "Type");
});

test("multiplicities give bounds for one or both ends", () => {
  assert.deepEqual(parseMultiplicity("1..*"), { target: { lower: 1, upper: -1 } });
  assert.deepEqual(parseMultiplicity("0..1 : 2"), { source: { lower: 0, upper: 1 }, target: { lower: 2, upper: 2 } });
  assert.deepEqual(parseMultiplicity("*"), { target: { lower: 0, upper: -1 } });
  assert.deepEqual(parseMultiplicity("some text"), {});
  assert.deepEqual(parseMultiplicity("3..1"), {});
});

test("a metamodel becomes an EPackage with its referenced metamodel as a sub-package", () => {
  const ecore = metamodelToEcore(metamodel, [baseMetamodel]);
  assert.match(ecore, /^<\?xml version="1.0" encoding="UTF-8"\?>/);
  assert.match(ecore, /<ecore:EPackage [^>]*name="lineTypes" nsURI="urn:symlit:metamodel:linetypes" nsPrefix="linetypes">/);
  assert.match(ecore, /<eSubpackages name="pprCore" nsURI="urn:symlit:metamodel:linetypes:pprcore" nsPrefix="linetypes.pprcore">/);
  // The referenced type lives in its own package, once, and stays abstract.
  assert.equal(count(ecore, /name="Resource"/g), 1);
  assert.match(ecore, /<eClassifiers xsi:type="ecore:EClass" name="Resource" abstract="true" eSuperTypes="#\/\/Element">/);
  // A type specializing one of the referenced metamodel points into the sub-package.
  assert.match(ecore, /name="Machine" eSuperTypes="#\/\/pprCore\/Resource"/);
  // Every other class specializes the root class with name and description.
  assert.match(ecore, /name="Station" eSuperTypes="#\/\/Element"/);
  assert.match(ecore, /<eClassifiers xsi:type="ecore:EClass" name="Element">/);
});

test("attributes map to Ecore data types, enums and derived attributes", () => {
  const ecore = metamodelToEcore(metamodel, [baseMetamodel]);
  assert.match(ecore, /name="leadTime" eType="ecore:EDataType http:\/\/www.eclipse.org\/emf\/2002\/Ecore#\/\/EDouble" defaultValueLiteral="10"/);
  assert.match(ecore, /<details key="unit" value="d"\/>/);
  assert.match(ecore, /name="serialNo" eType="[^"]*EString"/);
  assert.match(ecore, /name="safetyChecked" eType="[^"]*EBoolean" defaultValueLiteral="true"/);
  assert.match(ecore, /name="inUseSince" eType="[^"]*EDate"/);
  assert.match(ecore, /name="status" eType="#\/\/MachineStatus" defaultValueLiteral="in_use"/);
  assert.match(ecore, /name="capabilities" upperBound="-1" eType="#\/\/MachineCapabilities"/);
  assert.match(ecore, /<eClassifiers xsi:type="ecore:EEnum" name="MachineStatus">\s*<eLiterals name="in_use">/);
  assert.match(ecore, /name="costPerDay" eType="[^"]*EDouble" changeable="false" volatile="true" transient="true" derived="true"/);
  assert.match(ecore, /<details key="formula" value="\[attr:lead\] \* 2"\/>/);
  // "name" is the root class's: the type's own one gets another name.
  assert.match(ecore, /name="name2"/);
});

test("relationships become references with bounds, containment, role names and opposites", () => {
  const ecore = metamodelToEcore(metamodel, [baseMetamodel]);
  assert.match(ecore, /name="machines" lowerBound="1" upperBound="-1" eType="#\/\/Machine" containment="true" eOpposite="#\/\/Machine\/station"/);
  assert.match(ecore, /name="station" eType="#\/\/Station" eOpposite="#\/\/Station\/machines"/);
  assert.match(ecore, /name="processes" lowerBound="1" upperBound="-1" eType="#\/\/Part" eOpposite="#\/\/Part\/processesMachine"/);
  assert.match(ecore, /name="processesMachine" eType="#\/\/Machine" eOpposite="#\/\/Machine\/processes"/);
  assert.match(ecore, /<eAnnotations source="urn:symlit:relationship">\s*<details key="id" value="station-machine"\/>\s*<details key="kind" value="composition"\/>/);
});

test("relationship attributes become a link class, Same as and rules annotations", () => {
  const ecore = metamodelToEcore(metamodel, [baseMetamodel]);
  assert.match(ecore, /name="MachineProcessesLink" eSuperTypes="#\/\/Element"/);
  assert.match(ecore, /name="source" lowerBound="1" eType="#\/\/Machine"/);
  assert.match(ecore, /name="target" lowerBound="1" eType="#\/\/Part"/);
  assert.match(ecore, /name="rate" eType="[^"]*EDouble"/);
  assert.match(ecore, /<eAnnotations source="urn:symlit:same-as" references="#\/\/Equipment">/);
  // The rule is shown by names and sits on the class it is about.
  assert.match(ecore, /<eAnnotations source="urn:symlit:rule">[\s\S]*?<details key="condition" value="\[lead time\] &gt; 30"\/>/);
  assert.match(ecore, /<details key="outcome" value="tag: late"\/>/);
  assert.match(ecore, /<details key="documentation" value="A machine of the line."\/>/);
});

test("a model becomes XMI whose elements are instances of the exported classes", () => {
  const xmi = modelToXmi(model, [metamodel, baseMetamodel]);
  assert.match(xmi, /<xmi:XMI xmi:version="2.0" [^>]*xmlns:linetypes="urn:symlit:metamodel:linetypes">/);
  // The station contains the machine (Composition), so the machine is written inside it.
  assert.match(xmi, /<linetypes:Station xmi:id="s1" name="Station 1">\s*<machines xsi:type="linetypes:Machine" xmi:id="m1" name="Drill" leadTime="45" safetyChecked="false" status="in_use" processes="p1">\s*<capabilities>drill<\/capabilities>\s*<capabilities>mill<\/capabilities>\s*<\/machines>/);
  assert.match(xmi, /<linetypes:Part xmi:id="p1" name="Bracket" mass="0.2"\/>/);
  // A relationship's values: an object of its link class, naming both ends (#64).
  assert.match(xmi, /<linetypes:MachineProcessesLink xmi:id="e2" source="m1" target="p1" rate="12"\/>/);
  // What the metamodel does not define is counted, and kept for Symlit alone.
  assert.match(xmi, /1 element\(s\) without a type of the metamodel are written as Element/);
  assert.match(xmi, /1 value\(s\) without an attribute/);
  assert.match(xmi, /1 relationship\(s\) that the metamodel does not define are in the annotations at the end/);
  assert.match(xmi, /<linetypes:Element xmi:id="loose" name="Sketch"\/>/);
});

test("a cycle of generalizations is broken and reported", () => {
  const cyclic: EcoreSourceProject = {
    project: { id: 9, name: "Loop", projectType: "metamodel" },
    views: [
      {
        name: "L",
        nodes: [
          { id: "a", type: "partdef", data: { label: "A" } },
          { id: "b", type: "partdef", data: { label: "B" } },
        ],
        edges: [
          { id: "ab", source: "a", target: "b", edgeType: "generalization", data: {} },
          { id: "ba", source: "b", target: "a", edgeType: "generalization", data: {} },
        ],
      },
    ],
  };
  const ecore = metamodelToEcore(cyclic);
  assert.match(ecore, /Ecore allows no cycle/);
  assert.equal(count(ecore, /eSuperTypes="#\/\/Element"/g), 1);
});

test("text is escaped for XML", () => {
  const tricky: EcoreSourceProject = {
    project: { id: 7, name: "A & B", projectType: "metamodel" },
    views: [{ name: "V", nodes: [{ id: "t", type: "partdef", data: { label: "Type", description: 'Says "<hi>"\nand more' } }], edges: [] }],
  };
  const ecore = metamodelToEcore(tricky);
  assert.match(ecore, /value="Says &quot;&lt;hi&gt;&quot;&#10;and more"/);
  assert.match(ecore, /<details key="name" value="A &amp; B"\/>/);
});
