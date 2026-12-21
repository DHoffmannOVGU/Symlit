import { attribute, ExampleDiagram, libraryFile, type LibraryDef, type TypeDef } from "./common";

/*
 * Library metamodel "PPR (product, process, resource)": products go into and
 * come out of processes, resources execute processes, and any of them
 * satisfies requirements. The relationships are those of the PPR tutorial;
 * the library version adds what a production planner calculates with.
 * Example: a shelf bracket, cut, bent and powder coated.
 */

const TYPES: TypeDef[] = [
  {
    name: "PPR element",
    nodeType: "partdef",
    kind: "Object",
    icon: "Boxes",
    color: "#64748b",
    description: "Anything that takes part in production: a product, a process or a resource. Any of them can satisfy a requirement.",
    position: { x: 400, y: 0 },
    attributes: [],
  },
  {
    name: "Requirement",
    nodeType: "requirementdef",
    kind: "Need",
    icon: "ClipboardCheck",
    color: "#7c3aed",
    description: "Something the customer or a standard asks for, stated so that it can be checked.",
    position: { x: 400, y: -260 },
    attributes: [
      attribute("criterion", "text", "How to tell that the requirement is met"),
      attribute("source", "text", "Who asks for it"),
      attribute("satisfied by", "related", "How many products, processes or resources satisfy it", { formula: 'count(of incoming "satisfies")' }),
    ],
  },
  {
    name: "Product",
    nodeType: "partdef",
    kind: "Object",
    icon: "Package",
    color: "#2563eb",
    description: "What is made: raw material, intermediate parts and the finished product.",
    position: { x: 0, y: 300 },
    attributes: [
      attribute("material", "text", "What it is made of"),
      attribute("mass", "number", "Mass of one part", { unit: "kg" }),
      attribute("made by", "related", "How many processes produce it; raw material has none", { formula: 'count(of incoming "produces")' }),
    ],
  },
  {
    name: "Process",
    nodeType: "actiondef",
    kind: "Behavior",
    icon: "Activity",
    color: "#d97706",
    description: "What is done: a step that turns products into other products.",
    position: { x: 400, y: 300 },
    attributes: [
      attribute("cycle time", "number", "Time for one part", { unit: "s" }),
      attribute("hourly rate", "related", "What an hour of the resources that execute it costs", {
        unit: "EUR/h",
        formula: 'sum([hourly rate] of incoming "executes")',
      }),
      attribute("cost per part", "related", "What one part costs in this step: cycle time × hourly rate", {
        unit: "EUR",
        formula: "[cycle time] * [hourly rate] / 3600",
      }),
    ],
  },
  {
    name: "Resource",
    nodeType: "agentdef",
    kind: "Performer",
    icon: "Factory",
    color: "#16a34a",
    description: "What does it: a machine, a tool or a worker that carries out processes.",
    position: { x: 800, y: 300 },
    attributes: [
      attribute("hourly rate", "number", "Cost of one hour of use", { unit: "EUR/h" }),
      attribute("time per part", "related", "How long it is busy with one part, over all processes it executes", {
        unit: "s",
        formula: 'sum([cycle time] of "executes")',
      }),
    ],
  },
];

export const PPR: LibraryDef = {
  id: "library-ppr",
  name: "PPR (product, process, resource)",
  version: 1,
  description:
    "Production described as products, the processes that turn them into other products and the resources that execute them, traced to the requirements they satisfy. Calculates the cost per part of each step.",
  metamodel: {
    name: "PPR (product, process, resource)",
    description:
      "Metamodel for production: a product goes into a process, a process produces a product, a resource executes a process, and products, processes and resources satisfy requirements.",
    types: TYPES,
    relations: [
      { label: "Product is a PPR element", source: "Product", target: "PPR element", edgeType: "generalization", sourceHandle: "top", targetHandle: "left" },
      { label: "Process is a PPR element", source: "Process", target: "PPR element", edgeType: "generalization", sourceHandle: "top", targetHandle: "bottom" },
      { label: "Resource is a PPR element", source: "Resource", target: "PPR element", edgeType: "generalization", sourceHandle: "top", targetHandle: "right" },
      { label: "satisfies", source: "PPR element", target: "Requirement", sourceHandle: "top", targetHandle: "bottom" },
      { label: "goes into", source: "Product", target: "Process" },
      { label: "produces", source: "Process", target: "Product", sourceHandle: "bottom", targetHandle: "bottom" },
      { label: "executes", source: "Resource", target: "Process", sourceHandle: "left", targetHandle: "right" },
    ],
    rules: [
      {
        id: "rule_ppr_requirement_satisfied",
        name: "Every requirement is satisfied",
        type: "Requirement",
        expression: 'none of incoming "satisfies"',
        outcome: { kind: "issue", severity: "warning", message: "Nothing satisfies this requirement yet." },
      },
      {
        id: "rule_ppr_process_produces",
        name: "Every process produces something",
        type: "Process",
        expression: 'none of "produces"',
        outcome: { kind: "issue", severity: "warning", message: "The process produces no product." },
      },
      {
        id: "rule_ppr_process_executed",
        name: "Every process has a resource",
        type: "Process",
        expression: 'none of incoming "executes"',
        outcome: { kind: "issue", severity: "warning", message: "No resource executes this process." },
      },
    ],
  },
  example: {
    name: "Shelf bracket · Production",
    description: "How a shelf bracket is produced from steel sheet: laser cutting, bending and powder coating, with the requirements the bracket has to meet.",
  },
};

function productionDiagram() {
  const diagram = new ExampleDiagram(PPR);
  const x = (column: number) => column * 340;
  const sheet = diagram.element("Product", "Steel sheet", { material: "S235, 2 mm", mass: "0.5" }, { x: x(0), y: 200 });
  const cutting = diagram.element("Process", "Laser cutting", { "cycle time": "40" }, { x: x(1), y: 200 });
  const blank = diagram.element("Product", "Blank", { material: "S235, 2 mm", mass: "0.32" }, { x: x(2), y: 200 });
  const bending = diagram.element("Process", "Bending", { "cycle time": "25" }, { x: x(3), y: 200 });
  const bent = diagram.element("Product", "Bent bracket", { material: "S235, 2 mm", mass: "0.32" }, { x: x(4), y: 200 });
  const coating = diagram.element("Process", "Powder coating", { "cycle time": "30" }, { x: x(5), y: 200 });
  const bracket = diagram.element("Product", "Bracket", { material: "S235, powder coated", mass: "0.33" }, { x: x(6), y: 200 });
  const laser = diagram.element("Resource", "Laser cutter", { "hourly rate": "90" }, { x: x(1), y: 440 });
  const press = diagram.element("Resource", "Press brake", { "hourly rate": "60" }, { x: x(3), y: 440 });
  const line = diagram.element("Resource", "Coating line", { "hourly rate": "72" }, { x: x(5), y: 440 });
  const loads = diagram.element(
    "Requirement",
    "Carries 5 kg",
    { criterion: "No lasting deformation under a 5 kg static load", source: "Customer" },
    { x: x(6), y: -80 },
    "The bracket holds a shelf with a load of 5 kg.",
  );
  const corrosion = diagram.element(
    "Requirement",
    "Corrosion protection",
    { criterion: "No red rust after 240 h neutral salt spray (ISO 9227)", source: "Customer" },
    { x: x(5), y: -80 },
  );
  diagram.link("goes into", sheet, cutting);
  diagram.link("produces", cutting, blank);
  diagram.link("goes into", blank, bending);
  diagram.link("produces", bending, bent);
  diagram.link("goes into", bent, coating);
  diagram.link("produces", coating, bracket);
  diagram.link("executes", laser, cutting, {}, ["top", "bottom"]);
  diagram.link("executes", press, bending, {}, ["top", "bottom"]);
  diagram.link("executes", line, coating, {}, ["top", "bottom"]);
  diagram.link("satisfies", bracket, loads, {}, ["top", "bottom"]);
  diagram.link("satisfies", coating, corrosion, {}, ["top", "bottom"]);
  return diagram.view(10, "Production", "From steel sheet to a coated bracket, with the machines that do it.");
}

export function pprFile() {
  return libraryFile(PPR, [productionDiagram()]);
}
