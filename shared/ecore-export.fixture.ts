import type { EcoreSourceProject } from "./ecore-export";

/*
 * The fixture uses every feature the export maps: a referenced metamodel
 * (sub-package) with a type specialized across metamodels, an abstract type,
 * all attribute kinds, Composition with a role name, a two-ended multiplicity,
 * relationship attributes, Same as, and a rule. `script/ecore/check.sh`
 * writes the same files for checking them with Eclipse EMF.
 */

export const baseMetamodel: EcoreSourceProject = {
  project: { id: 1, name: "PPR core", description: "Shared concepts.", projectType: "metamodel", referencedMetamodels: [] },
  views: [
    {
      name: "Core",
      nodes: [
        { id: "resource", projectId: 1, type: "agentdef", position: { x: 100, y: 50 }, data: { label: "Resource", type: "Performer", abstract: true, description: "Anything that does work." } },
      ],
      edges: [],
    },
  ],
};

export const metamodel: EcoreSourceProject = {
  project: { id: 2, name: "Line types", description: "Types for a production line.", projectType: "metamodel", referencedMetamodels: [1] },
  views: [
    {
      name: "Types",
      modelRules: [
        {
          id: "rule-1",
          name: "Long lead time",
          enabled: true,
          targetType: "machine",
          expression: "[attr:lead] > 30",
          outcome: { kind: "tag", label: "late" },
        },
      ],
      nodes: [
        // A type of the referenced metamodel placed here.
        { id: "resource", projectId: 1, type: "agentdef", position: { x: 200, y: 100 }, data: { label: "Resource", type: "Performer", abstract: true } },
        {
          id: "machine",
          projectId: 2,
          type: "partdef", position: { x: 300, y: 150 },
          data: {
            label: "Machine",
            type: "Object",
            typeId: "resource",
            icon: "Boxes",
            color: "#2563eb",
            description: "A machine of the line.",
            attributes: [
              { id: "lead", name: "lead time", type: "number", unit: "d", value: "10" },
              { id: "serial", name: "serial no.", type: "string", value: "" },
              { id: "safe", name: "safety checked", type: "boolean", value: "true" },
              { id: "since", name: "in use since", type: "date", value: "" },
              { id: "state", name: "status", type: "list", options: ["in use", "spare", "broken"], value: "in use" },
              { id: "tags", name: "capabilities", type: "multiselect", options: ["drill", "mill"], value: "" },
              { id: "cost", name: "cost per day", type: "derived", formula: "[attr:lead] * 2", value: "" },
              { id: "nameclash", name: "name", type: "string", value: "" },
            ],
          },
        },
        { id: "station", projectId: 2, type: "partdef", position: { x: 400, y: 200 }, data: { label: "Station", type: "Object" } },
        { id: "part", projectId: 2, type: "partdef", position: { x: 500, y: 250 }, data: { label: "Part", type: "Object", attributes: [{ id: "mass", name: "mass", type: "number", unit: "kg", value: "" }] } },
        { id: "other", projectId: 2, type: "partdef", position: { x: 600, y: 300 }, data: { label: "Equipment", type: "Object" } },
      ],
      edges: [
        {
          id: "station-machine",
          source: "station",
          target: "machine",
          edgeType: "composition",
          data: { edgeType: "composition", label: "has", multiplicity: "1..*", targetRole: "machines", sourceRole: "station", notation: { line: "dashed", target: "none", hideName: true } },
        },
        {
          id: "machine-part",
          source: "machine",
          target: "part",
          edgeType: "association",
          data: {
            edgeType: "association",
            label: "processes",
            multiplicity: "0..1 : 1..*",
            attributes: [{ id: "rate", name: "rate", type: "number", unit: "1/h", value: "" }],
          },
        },
        { id: "same", source: "machine", target: "other", edgeType: "equivalence", data: { edgeType: "equivalence", correspondences: [{ sourceAttributeId: "lead", targetAttributeId: "x", match: "same" }] } },
      ],
    },
  ],
};

export const model: EcoreSourceProject = {
  project: { id: 3, name: "Line 1", projectType: "instance", referencedMetamodels: [2] },
  views: [
    {
      name: "Line",
      nodes: [
        { id: "s1", type: "part", data: { label: "Station 1", typeId: "station" } },
        {
          id: "m1",
          type: "part",
          data: {
            label: "Drill",
            typeId: "machine",
            attributes: [
              { id: "a1", name: "lead time", type: "number", value: "45", inheritedFrom: { nodeId: "machine", attrId: "lead" } },
              { id: "a5", name: "safety checked", type: "boolean", value: "false", inheritedFrom: { nodeId: "machine", attrId: "safe" } },
              { id: "a2", name: "status", type: "list", value: "in use", inheritedFrom: { nodeId: "machine", attrId: "state" } },
              { id: "a3", name: "capabilities", type: "multiselect", value: JSON.stringify(["drill", "mill"]), inheritedFrom: { nodeId: "machine", attrId: "tags" } },
              { id: "a4", name: "colour", type: "string", value: "red" },
            ],
          },
        },
        { id: "p1", type: "part", data: { label: "Bracket", typeId: "part", attributes: [{ id: "b1", name: "mass", type: "number", value: "0.2" }] } },
        { id: "loose", type: "part", data: { label: "Sketch" } },
      ],
      edges: [
        { id: "e1", source: "s1", target: "m1", edgeType: "composition", data: { label: "has", relationId: "station-machine" } },
        { id: "e2", source: "m1", target: "p1", edgeType: "association", data: { label: "processes", attributes: [{ id: "r1", name: "rate", type: "number", unit: "1/h", value: "12" }] } },
        { id: "e3", source: "p1", target: "s1", edgeType: "association", data: { label: "unknown" } },
      ],
    },
  ],
};
