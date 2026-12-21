import assert from "node:assert/strict";
import test from "node:test";
import { modelToXmi, type EcoreSourceProject } from "./ecore-export";
import { xmiToProjectFile } from "./ecore-import";
import { metamodelToEcore } from "./ecore-export";
import { parseXml } from "./xml";

/*
 * A Composition from a type to itself writes a part inside its whole under the
 * same tag (`<consistsOf>` inside `<consistsOf>`). The last part of a whole, with
 * nothing inside it, used to lose its whole's closing tag (`<consistsOf …//>`),
 * which broke the file.
 */

const metamodel: EcoreSourceProject = {
  project: { id: 1, name: "Stages", projectType: "metamodel", referencedMetamodels: [] },
  views: [
    {
      name: "Types",
      nodes: [{ id: "stage", projectId: 1, type: "partdef", position: { x: 0, y: 0 }, data: { label: "Stage", type: "Object" } }],
      edges: [{ id: "consists", source: "stage", target: "stage", edgeType: "composition", data: { edgeType: "composition", label: "consists of" } }],
    },
  ],
};

const part = (id: string) => ({ id, type: "part", position: { x: 0, y: 0 }, data: { label: id, type: "Stage", typeId: "mm:1:stage" } });
const contains = (source: string, target: string) => ({
  id: `${source}-${target}`,
  source,
  target,
  edgeType: "composition",
  data: { edgeType: "composition", label: "consists of", relationId: "consists" },
});

const model: EcoreSourceProject = {
  project: { id: 2, name: "Rocket", projectType: "instance", referencedMetamodels: [1] },
  views: [
    {
      name: "Rocket",
      // rocket > first (> engine), second: `engine` is the last, empty part of `first`.
      nodes: [part("rocket"), part("first"), part("engine"), part("second")],
      edges: [contains("rocket", "first"), contains("first", "engine"), contains("rocket", "second")],
    },
  ],
};

test("a part with nothing inside, last in a whole of the same tag, keeps the whole's closing tag", () => {
  const xmi = modelToXmi(model, [metamodel]);
  assert.doesNotMatch(xmi, /\/\/>/);
  const root = parseXml(xmi);
  const rocket = root.children[0];
  assert.equal(rocket.attributes["xmi:id"], "rocket");
  assert.deepEqual(
    rocket.children.map((child) => child.attributes["xmi:id"]),
    ["first", "second"],
  );
  assert.deepEqual(
    rocket.children[0].children.map((child) => child.attributes["xmi:id"]),
    ["engine"],
  );
});

test("such a file reads back with every whole and part", () => {
  const imported = xmiToProjectFile(modelToXmi(model, [metamodel]), metamodelToEcore(metamodel), "Rocket");
  const view = imported.file.views![0];
  assert.deepEqual(view.nodes!.map((node) => node.id).sort(), ["engine", "first", "rocket", "second"]);
  assert.deepEqual(
    view.edges!.map((edge) => `${edge.source}>${edge.target}`).sort(),
    ["first>engine", "rocket>first", "rocket>second"],
  );
});
