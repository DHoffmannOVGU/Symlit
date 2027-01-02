import assert from "node:assert/strict";
import test from "node:test";
import { formatFormulaValue } from "./formula";
import { describeLookupTable, interpolateInTable, lookupInTable, parseLookupTable } from "./lookup-table";
import { RelatedCalculator, type GraphAttribute, type GraphElement, type RelatedGraph } from "./related-formula";

/*
 * Lookup tables (#222): a priority looked up over ranges of ratings (as an
 * FMEA's action priority is), and curves read between their points (a
 * heating curve, a heat pump's COP map).
 */

// A made-up priority table in the shape of an FMEA's, not the published one.
const PRIORITY = `severity ; occurrence ; detection ; priority
9..10 ; 6..10 ; * ; H
9..10 ; 4..5 ; 7..10 ; H
9..10 ; 4..5 ; 1..6 ; M
7-8 ; >= 8 ; * ; H
7-8 ; 4..7 ; >= 5 ; M
* ; * ; * ; L`;

// Supply temperature over outdoor temperature, with a kink at 0 °C.
const HEATING_CURVE = "outdoor\tsupply\n-12\t125\n0\t100\n15\t80";

// COP over source (rows) and sink temperature.
const COP_MAP = `source ; sink ; COP
0 ; 35 ; 4
0 ; 55 ; 2.8
10 ; 35 ; 5
10 ; 55 ; 3.4`;

/** What a formula gives on an element with these values: a text with a line break is a table, a number a number. */
const calc = (formula: string, values: Record<string, string | number> = {}) => {
  const attributes: GraphAttribute[] = Object.entries(values).map(([name, value]) => ({
    id: name,
    name,
    type: typeof value === "number" ? "number" : value.includes("\n") ? "table" : "string",
    value: String(value),
  }));
  attributes.push({ id: "result", name: "result", type: "related", formula, value: "" });
  const graph: RelatedGraph = { elements: [{ id: "e", name: "e", type: "Element", attributes }], relationships: [] };
  return formatFormulaValue(new RelatedCalculator(graph).value("e", "result"));
};
const message = (formula: string, values: Record<string, string | number> = {}) => {
  try {
    return calc(formula, values);
  } catch (error) {
    return (error as Error).message;
  }
};

test("a table is read from text: tabs, ; or |, a header first, short rows filled", () => {
  assert.deepEqual(parseLookupTable("a | b | c\n1 | 2\n\n3 | 4 | 5"), { columns: ["a", "b", "c"], rows: [["1", "2", ""], ["3", "4", "5"]] });
  assert.deepEqual(parseLookupTable(HEATING_CURVE).rows[0], ["-12", "125"]);
  assert.equal(describeLookupTable(PRIORITY), "4 columns, 6 rows");
  assert.equal(describeLookupTable("  "), "No rows yet");
});

test("lookup takes the first row whose cells match: ranges, comparisons, * for any", () => {
  const table = parseLookupTable(PRIORITY);
  assert.equal(lookupInTable(table, [10, 7, 1]), "H");
  assert.equal(lookupInTable(table, [9, 5, 8]), "H");
  assert.equal(lookupInTable(table, [9, 5, 3]), "M");
  assert.equal(lookupInTable(table, [8, 9, 1]), "H", "7-8 is a range, >= 8 a comparison");
  assert.equal(lookupInTable(table, [7, 4, 5]), "M");
  assert.equal(lookupInTable(table, [7, 4, 4]), "L", "the last row of * catches every other case");
  assert.equal(lookupInTable(table, [1, 1, 1]), "L");
});

test("lookup matches numbers and texts exactly, gives a number when the cell is one, and names a gap", () => {
  const table = parseLookupTable("zone ; band ; price\nA ; 1 ; 2,5\nb ; 2 ; 3.1");
  assert.equal(lookupInTable(table, ["a", 1]), 2.5, "text ignores case; a decimal comma reads");
  assert.equal(lookupInTable(table, ["B", 2]), 3.1);
  assert.throws(() => lookupInTable(table, ["C", 1], "[tariff]"), /no row of \[tariff\] matches zone "C", band 1/);
  assert.throws(() => lookupInTable(table, ["A", 1, 1]), /3 values are looked up/);
});

test("ranges with negative bounds", () => {
  const table = parseLookupTable("t ; band\n-30..-10 ; cold\n-10--0.5 ; cool\n>0 ; warm");
  assert.equal(lookupInTable(table, [-12]), "cold");
  assert.equal(lookupInTable(table, [-3]), "cool");
  assert.equal(lookupInTable(table, [4]), "warm");
});

test("interpolate reads a curve between its points and stays flat beyond its ends", () => {
  const curve = parseLookupTable(HEATING_CURVE);
  assert.equal(interpolateInTable(curve, [-12]), 125);
  assert.equal(interpolateInTable(curve, [-6]), 112.5);
  assert.equal(interpolateInTable(curve, [0]), 100, "the kink is a point");
  assert.equal(interpolateInTable(curve, [7.5]), 90);
  assert.equal(interpolateInTable(curve, [-20]), 125);
  assert.equal(interpolateInTable(curve, [25]), 80);
  // Points need not be sorted.
  assert.equal(interpolateInTable(parseLookupTable("x;y\n10;0\n0;10"), [2]), 8);
});

test("interpolate over a grid of two values (a COP map)", () => {
  const map = parseLookupTable(COP_MAP);
  assert.equal(interpolateInTable(map, [0, 35]), 4);
  assert.equal(interpolateInTable(map, [5, 35]), 4.5);
  assert.ok(Math.abs(interpolateInTable(map, [5, 45]) - 3.8) < 1e-9);
  assert.equal(interpolateInTable(map, [20, 55]), 3.4, "flat beyond the grid");
  assert.throws(() => interpolateInTable(parseLookupTable("x;y\n1;a"), [1]), /row 1 of the table has "a" under y/);
});

test("lookup and interpolate in a formula read a Lookup table attribute", () => {
  const values = { table: PRIORITY, S: 9, O: 5, D: 8, curve: HEATING_CURVE, outdoor: -6, map: COP_MAP, source: 5, sink: 35 };
  assert.equal(calc("lookup([table], [S], [O], [D])", values), "H");
  assert.equal(calc("lookup([table], [S], [O], 2)", values), "M");
  assert.equal(calc("interpolate([curve], [outdoor])", values), "112.5");
  assert.equal(calc("interpolate([curve], [outdoor] + 6) - 10", values), "90");
  assert.equal(calc("interpolate([map], [source], [sink])", values), "4.5");
  assert.equal(calc('lookup([zones], "b")', { zones: "zone;price\na;1\nb;2" }), "2", "a key can be a text in quotes");
});

test("a lookup that is written wrong says how to write it", () => {
  assert.match(message("lookup(3, 1)"), /the table is not a table/);
  assert.equal(calc('if([S] >= 9, lookup([table], [S], [O], [D]), "-")', { table: PRIORITY, S: 9, O: 5, D: 8 }), "H");
  assert.match(message("lookup([table])"), /lookup takes lookup\(\[table\], a, b, …\)/);
  assert.match(message("interpolate([curve], 1, 2, 3, 4)"), /interpolate takes/);
  assert.match(message("lookup([S], 1)", { S: 9 }), /\[S\] is not a table/);
  assert.match(message("lookup([table], 1, 1, 1)", { table: PRIORITY.split("\n").slice(0, 2).join("\n") }), /no row of \[table\] matches severity 1/);
});

const attribute = (name: string, type: string, value: string, formula?: string): GraphAttribute => ({
  id: name,
  name,
  type,
  value,
  ...(formula ? { formula } : {}),
});

test("an FMEA line looks its priority up from the ratings of related elements", () => {
  const line: GraphElement = {
    id: "line",
    name: "Seal leaks",
    type: "Failure mode",
    attributes: [
      attribute("priority table", "table", PRIORITY),
      attribute("occurrence", "number", "5"),
      attribute("detection", "number", "8"),
      attribute("severity", "related", "", 'max([severity] of "causes")'),
      attribute("priority", "related", "", "lookup([priority table], [severity], [occurrence], [detection])"),
    ],
  };
  const graph: RelatedGraph = {
    elements: [
      line,
      { id: "e1", name: "Motor stops", type: "Effect", attributes: [attribute("severity", "number", "9")] },
      { id: "e2", name: "Noise", type: "Effect", attributes: [attribute("severity", "number", "4")] },
    ],
    relationships: [
      { id: "r1", source: "line", target: "e1", name: "causes" },
      { id: "r2", source: "line", target: "e2", name: "causes" },
    ],
  };
  assert.equal(new RelatedCalculator(graph).value("line", "priority"), "H");
  line.attributes[2].value = "3";
  assert.equal(new RelatedCalculator(graph).value("line", "priority"), "M");
  // The key can be an aggregate written in the lookup itself.
  line.attributes[4].formula = 'lookup([priority table], max([severity] of "causes"), [occurrence], [detection])';
  assert.equal(new RelatedCalculator(graph).value("line", "priority"), "M");
});

test("a table held by a related element is read through only(…), also two steps away", () => {
  const FUEL_INDEX = "fuel mass ; index\n10000 ; -3\n10500 ; -3\n13500 ; -3\n14000 ; -4";
  const graph: RelatedGraph = {
    elements: [
      { id: "type", name: "A320neo", type: "Aircraft type", attributes: [attribute("fuel index table", "table", FUEL_INDEX)] },
      {
        id: "aircraft",
        name: "D-AXXA",
        type: "Aircraft",
        attributes: [attribute("fuel index table", "related", "", 'only([fuel index table] of "is of type")')],
      },
      {
        id: "flight",
        name: "XA 9001",
        type: "Flight",
        attributes: [
          attribute("landing fuel", "number", "13960"),
          // The aircraft passes its type's table on; the flight reads it where it uses it.
          attribute("fuel index", "related", "", 'interpolate(only([fuel index table] of "operated with"), [landing fuel])'),
        ],
      },
    ],
    relationships: [
      { id: "r1", source: "aircraft", target: "type", name: "is of type" },
      { id: "r2", source: "flight", target: "aircraft", name: "operated with" },
    ],
  };
  assert.ok(Math.abs(Number(new RelatedCalculator(graph).value("flight", "fuel index")) + 3.92) < 1e-9);
  // Any other aggregate is not a table, and the message names the attribute.
  graph.elements[2].attributes[1].formula = 'interpolate(sum([fuel index table] of "operated with"), [landing fuel])';
  assert.throws(() => new RelatedCalculator(graph).value("flight", "fuel index"));
  graph.elements[2].attributes[1].formula = 'interpolate(count(of "operated with"), [landing fuel])';
  assert.throws(() => new RelatedCalculator(graph).value("flight", "fuel index"), /is not a table.*only\(\[table\] of "relationship"\)/);
});

test("a calculated value is looked up as it is shown, as a comparison takes it (#497)", () => {
  const levels = "level ; class\n< 0.3 ; low\n0.3 ; limit\n0.333333 ; third\n>= 0.8 ; high\n* ; middle";
  const steps = "from ; class\n0 ; low\n0.8 ; high";
  assert.equal(0.7 + 0.1 < 0.8, true, "the noise of the calculation this is about");
  assert.equal(calc("lookup([levels], 0.7 + 0.1)", { levels }), "high");
  assert.equal(calc('if(0.7 + 0.1 >= 0.8, "high", "middle")', {}), "high");
  assert.equal(calc("lookup([levels], 0.1 + 0.2)", { levels }), "limit");
  assert.equal(calc("lookup([levels], 1 / 3)", { levels }), "third");
  assert.equal(calc("step([steps], 0.7 + 0.1)", { steps }), "high");
  assert.equal(calc("step([steps], 0.7 + 0.09)", { steps }), "low");
  // An entered number counts as entered.
  assert.equal(calc("lookup([levels], [x])", { levels, x: 0.7999999999 }), "middle");
  assert.equal(calc("lookup([levels], [x])", { levels, x: 0.8 }), "high");
});

test("lookup takes a Text or Choice as its key, as it is entered (#705)", () => {
  const table = "S ; E ; C ; ASIL\nS3 ; E4 ; C3 ; D\nS3 ; E4 ; C2 ; C\n2 ; * ; * ; two\n* ; * ; * ; QM";
  const hazard = (severity: string, formula: string): GraphElement => ({
    id: "h",
    name: "Unwanted braking",
    attributes: [
      attribute("ASIL table", "table", table),
      attribute("severity", "list", severity),
      attribute("exposure", "string", "e4"),
      attribute("controllability", "list", "C3"),
      attribute("rating", "related", "", formula),
    ],
  });
  const rated = (severity: string, formula = "lookup([ASIL table], [severity], [exposure], [controllability])") =>
    new RelatedCalculator({ elements: [hazard(severity, formula)], relationships: [] }).value("h", "rating");
  assert.equal(rated("S3"), "D");
  assert.equal(rated("S1"), "QM");
  assert.equal(rated("2"), "two", "a choice that is a number is one");
  assert.equal(rated("S3", 'lookup([ASIL table], [severity], [exposure], if([severity] = "S3", "C2", [controllability]))'), "C");
  assert.equal(rated("", 'lookup([ASIL table], ifempty([severity], "S3"), own [exposure], [controllability])'), "D");
  // Not chosen yet is not known yet, and everything else still needs numbers.
  assert.throws(() => rated(""), /"severity" of Unwanted braking has no value yet/);
  assert.throws(() => rated("S3", "step([ASIL table], [severity])"), /which is not a number/);
  assert.throws(() => rated("S3", "lookup([ASIL table], [severity] + 1, [exposure], [controllability])"), /which is not a number/);
});
