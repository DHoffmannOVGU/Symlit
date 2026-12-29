import assert from "node:assert/strict";
import test from "node:test";
import { FormulaUnits, inferredUnitText, resultUnitProblem } from "./formula-units";
import { formulaUnitIssues } from "./model-validation";
import { RelatedCalculator, type GraphAttribute, type GraphElement, type RelatedGraph } from "./related-formula";
import { conversionFactor, parseUnit, sameDimension } from "./unit-algebra";

/*
 * Units calculated through formulas (#56), with the cases the modelling runs
 * hit: MWh to GWh, days to hours, doses and vials, kg/hL.
 */

const number = (name: string, value: string, unit?: string): GraphAttribute => ({ id: name, name, type: "number", value, ...(unit ? { unit } : {}) });
const derived = (name: string, formula: string, unit?: string): GraphAttribute => ({ id: name, name, type: "derived", formula, value: "", ...(unit ? { unit } : {}) });
const related = (name: string, formula: string, unit?: string): GraphAttribute => ({ id: name, name, type: "related", formula, value: "", ...(unit ? { unit } : {}) });
const element = (id: string, attributes: GraphAttribute[], type = "Thing"): GraphElement => ({ id, name: id, type, attributes });

const problemsOf = (attributes: GraphAttribute[], target: string, graph?: Partial<RelatedGraph>) => {
  const owner = element("E", attributes);
  const calculator = new RelatedCalculator({ elements: [owner, ...(graph?.elements ?? [])], relationships: graph?.relationships ?? [] });
  const units = new FormulaUnits(calculator);
  const attribute = attributes.find((candidate) => candidate.name === target)!;
  const { result, problems } = units.calculated(owner, attribute);
  const problem = resultUnitProblem(result, parseUnit(attribute.unit));
  return { unit: inferredUnitText(result), problems: problem ? [...problems, problem] : problems };
};

test("unit texts read as dimension and scale", () => {
  const kWh = parseUnit("kWh")!;
  const MJ = parseUnit("MJ")!;
  assert.ok(sameDimension(kWh, MJ));
  assert.equal(conversionFactor(kWh, MJ), 3.6);
  assert.equal(conversionFactor(parseUnit("km/h")!, parseUnit("m/s")!), 1 / 3.6);
  assert.ok(sameDimension(parseUnit("m/s²")!, parseUnit("m·s^-2")!));
  assert.ok(sameDimension(parseUnit("N·m")!, parseUnit("J")!));
  assert.equal(Math.round(conversionFactor(parseUnit("kg/hL")!, parseUnit("g/L")!) * 1e9) / 1e9, 10);
  assert.equal(conversionFactor(parseUnit("min")!, parseUnit("s")!), 60);
  assert.equal(conversionFactor(parseUnit("days")!, parseUnit("h")!), 24);
  assert.equal(conversionFactor(parseUnit("mAh")!, parseUnit("Ah")!), 0.001);
  assert.ok(sameDimension(parseUnit("€/MWh")!, parseUnit("EUR per MWh")!));
  // Words of their own: doses and dose are one quantity, vials another.
  assert.ok(sameDimension(parseUnit("doses")!, parseUnit("dose")!));
  assert.ok(!sameDimension(parseUnit("doses")!, parseUnit("vials")!));
  assert.equal(parseUnit(""), undefined);
  assert.equal(parseUnit("  "), undefined);
});

test("a formula's result unit is calculated from what it reads", () => {
  const attributes = [
    number("power", "8", "MW"),
    number("hours", "8760", "h"),
    derived("energy", "[power] * [hours]"),
    derived("speed", "[distance] / [time]"),
    number("distance", "10", "km"),
    number("time", "2", "h"),
  ];
  assert.equal(problemsOf(attributes, "energy").unit, "MW·h");
  assert.equal(problemsOf(attributes, "speed").unit, "km/h");
});

test("adding values of different quantities, or of one quantity without converting, is reported", () => {
  const attributes = [
    number("mass", "3", "kg"),
    number("length", "2", "m"),
    number("yield", "4", "MWh"),
    number("losses", "200", "kWh"),
    derived("odd", "[mass] + [length]"),
    derived("net", "[yield] - [losses]"),
    derived("ok", "[yield] - [losses] / 1000"),
  ];
  assert.match(problemsOf(attributes, "odd").problems[0], /adds kg and m, which measure different things \(a mass and a length\)/);
  assert.match(problemsOf(attributes, "net").problems[0], /subtracts MWh and kWh without converting \(1 MWh = 1000 kWh\)/);
  // A number in the formula is taken as the conversion (it is: kWh / 1000 = MWh).
  assert.deepEqual(problemsOf(attributes, "ok").problems, []);
  assert.deepEqual(problemsOf([number("received", "-157", "dBW"), number("loss", "184", "dB"), number("gain", "3", "dBi"), derived("EIRP", "[received] + [loss] - [gain]", "dBW")], "EIRP").problems, []);
});

test("a result in another unit than the attribute's: missing or turned-round conversions are reported, real ones are not", () => {
  const attributes = [
    number("annual energy", "5000", "MWh"),
    derived("in GWh", "[annual energy]", "GWh"),
    derived("in GWh, converted", "[annual energy] / 1000", "GWh"),
    derived("in GWh, turned round", "[annual energy] * 1000", "GWh"),
    derived("with efficiency", "[annual energy] * 0.95", "MWh"),
    number("fridge life", "30", "d"),
    derived("fridge hours", "[fridge life] * 24", "h"),
    derived("fridge hours, forgotten", "[fridge life]", "h"),
    derived("wrong quantity", "[fridge life]", "kg"),
    number("capacity", "1320", "MW"),
    number("capacity factor", "41", "%"),
    // 8760 hours a year: the number carries a unit, so the quantity is not checked.
    derived("yearly energy", "[capacity] * [capacity factor] / 100 * 8760 / 1000", "GWh"),
  ];
  assert.deepEqual(problemsOf(attributes, "in GWh").problems, ["it gives MWh, but the attribute is in GWh: multiply by 0.001 to convert"]);
  assert.deepEqual(problemsOf(attributes, "in GWh, converted").problems, []);
  assert.deepEqual(problemsOf(attributes, "in GWh, turned round").problems, ["it converts MWh to GWh by 1000, but 1 MWh = 0.001 GWh"]);
  assert.deepEqual(problemsOf(attributes, "with efficiency").problems, []);
  assert.deepEqual(problemsOf(attributes, "fridge hours").problems, []);
  assert.deepEqual(problemsOf(attributes, "fridge hours, forgotten").problems, ["it gives d, but the attribute is in h: multiply by 24 to convert"]);
  assert.deepEqual(problemsOf(attributes, "wrong quantity").problems, ["it gives a time (d), but the attribute's unit kg is a mass"]);
  assert.deepEqual(problemsOf(attributes, "yearly energy").problems, []);
});

test("attributes without a unit, plain numbers and unknown words fit anything", () => {
  const attributes = [
    number("count", "3"),
    number("mass", "2", "kg"),
    number("doses", "600", "doses"),
    number("per vial", "6", "doses/vial"),
    derived("total", "[count] * [mass]", "kg"),
    derived("plus", "[mass] + 1", "kg"),
    derived("vials", "[doses] / [per vial]", "vials"),
    derived("CO2", "[mass] * 3", "kg CO2e"),
  ];
  for (const name of ["total", "plus", "vials", "CO2"]) assert.deepEqual(problemsOf(attributes, name).problems, [], name);
  assert.equal(problemsOf(attributes, "vials").unit, "doses/(doses/vial)");
});

test("doses added to vials is caught", () => {
  const attributes = [number("doses", "600", "doses"), number("vials", "100", "vials"), derived("sum", "[doses] + [vials]")];
  assert.match(problemsOf(attributes, "sum").problems[0], /adds doses and vials, which measure different things/);
});

test("units carry through formulas that read other formulas, and through dates", () => {
  const attributes = [
    number("power", "2", "kW"),
    number("hours", "3", "h"),
    derived("energy", "[power] * [hours]"),
    derived("energy in Wh", "[energy]", "Wh"),
    { id: "start", name: "start", type: "date", value: "2026-01-01" },
    { id: "end", name: "end", type: "date", value: "2026-01-11" },
    derived("duration", "[end] - [start]", "h"),
  ];
  assert.deepEqual(problemsOf(attributes, "energy in Wh").problems, ["it gives kW·h, but the attribute is in Wh: multiply by 1000 to convert"]);
  assert.deepEqual(problemsOf(attributes, "duration").problems, ["it gives d, but the attribute is in h: multiply by 24 to convert"]);
});

test("a value added to a date counts as days: other time units and non-times are reported (#403)", () => {
  const attributes = [
    { id: "began", name: "works began", type: "date", value: "2001-10-16" },
    number("published duration", "38", "months"),
    number("warranty", "2", "years"),
    number("build time", "1140", "d"),
    number("span", "2460", "m"),
    derived("opened", "[works began] + [published duration]"),
    derived("opened converted", "[works began] + [published duration] * 30.44"),
    derived("planned start", "[works began] - [warranty]"),
    derived("finished", "[build time] + [works began]"),
    derived("odd", "[works began] + [span]"),
  ];
  assert.deepEqual(problemsOf(attributes, "opened").problems, [
    "it adds a value in months to a date, which counts it as days: multiply by 30.4375 to convert, or use addmonths(date, n) for calendar months",
  ]);
  assert.deepEqual(problemsOf(attributes, "opened converted").problems, []);
  assert.deepEqual(problemsOf(attributes, "planned start").problems, [
    "it subtracts a value in years from a date, which counts it as days: multiply by 365.25 to convert",
  ]);
  assert.deepEqual(problemsOf(attributes, "finished").problems, []);
  assert.match(problemsOf(attributes, "odd").problems[0], /^it adds m to a date, but only a time \(in days\) can be added to or taken from a date \(m is a length\)$/);
});

test("aggregates take the unit of what they add up, and report related elements in different units", () => {
  const farm = element("Farm", [related("capacity", 'sum([rated power] of "consists of")', "MW")]);
  const graph: RelatedGraph = {
    elements: [farm, element("T1", [number("rated power", "8", "MW")]), element("T2", [number("rated power", "8000", "kW")])],
    relationships: [
      { id: "r1", source: "Farm", target: "T1", name: "consists of" },
      { id: "r2", source: "Farm", target: "T2", name: "consists of" },
    ],
  };
  const issues = formulaUnitIssues(new RelatedCalculator(graph), ["Farm", "T1", "T2"]);
  assert.equal(issues.length, 1);
  assert.match(issues[0].message, /^Units: "capacity" of Farm may be off: it takes sum over values in MW \(T1\) and kW \(T2\) without converting \(1 MW = 1000 kW\)/);
});

test("a quantity on the link multiplies without changing the unit", () => {
  const farm = element("Farm", [related("capacity", 'sum([quantity] * [rated power] of "consists of")', "GW")]);
  const graph: RelatedGraph = {
    elements: [farm, element("Turbine", [number("rated power", "8", "MW")])],
    relationships: [{ id: "r", source: "Farm", target: "Turbine", name: "consists of", attributes: [number("quantity", "165")] }],
  };
  const issues = formulaUnitIssues(new RelatedCalculator(graph), ["Farm"]);
  assert.equal(issues.length, 1);
  assert.match(issues[0].message, /it gives MW, but the attribute is in GW: multiply by 0.001 to convert/);
});

test("comparisons with own [attribute] compare units", () => {
  const attributes = [
    number("limit", "2", "t"),
    number("mass", "1500", "kg"),
    derived("check", 'if([mass] > own [limit], 1, 0)'),
  ];
  assert.match(problemsOf(attributes, "check").problems[0], /compares kg and t without converting \(1 kg = 0.001 t\)/);
});

test("share() gives a percentage and checks its route total against the limit (#246)", () => {
  const step = (id: string, minutes: string) => element(id, [number("duration", minutes, "min")]);
  const graph = {
    elements: [step("Screen", "10"), step("Load", "15")],
    relationships: [
      { id: "r1", source: "E", target: "Screen", name: "then" },
      { id: "r2", source: "Screen", target: "Load", name: "then" },
    ],
  };
  const route = (limit: string, unit = "%") => [
    number("duration", "5", "min"),
    number("budget min", "45", "min"),
    number("budget h", "0.75", "h"),
    related("on time", `share(sum([duration]) <= ${limit} along "then")`, unit),
  ];
  // In %: a percentage, no warning (it used to give the durations' minutes).
  assert.deepEqual(problemsOf(route("own [budget min]"), "on time", graph), { unit: "%", problems: [] });
  assert.deepEqual(problemsOf(route("45"), "on time", graph).problems, []);
  // A budget in hours against durations in minutes is named.
  const hours = problemsOf(route("own [budget h]"), "on time", graph).problems;
  assert.equal(hours.length, 1);
  assert.match(hours[0], /compares a route's total in min and h without converting/);
  // Durations in different units along the route are named too.
  graph.elements.push(element("Fly", [number("duration", "2", "h")]));
  graph.relationships.push({ id: "r3", source: "Load", target: "Fly", name: "then" });
  assert.match(problemsOf(route("45"), "on time", graph).problems.join(" "), /over values in min .* and h/);
});

test("units are checked through an aggregate inside another (#459)", () => {
  const part = (id: string, attributes: GraphAttribute[]) => element(id, attributes, "Part");
  const graph: Partial<RelatedGraph> = {
    elements: [
      part("magnets", [number("limit", "1", "MJ")]),
      part("vessel", [number("limit", "1", "MJ")]),
      part("coil A", [number("stored energy", "41", "GJ"), number("own mass", "3", "t")]),
      part("coil B", [number("stored energy", "10.4", "GJ"), number("own mass", "2", "t")]),
      part("wall", [number("stored energy", "0", "GJ"), number("own mass", "8", "t")]),
    ],
    relationships: [
      { source: "E", target: "magnets", name: "consists of" },
      { source: "E", target: "vessel", name: "consists of" },
      { source: "magnets", target: "coil A", name: "consists of" },
      { source: "magnets", target: "coil B", name: "consists of" },
      { source: "vessel", target: "wall", name: "consists of" },
    ],
  };
  const check = (formula: string, unit?: string) => problemsOf([number("budget", "1", "GJ"), related("total", formula, unit)], "total", graph).problems;
  assert.deepEqual(check('sum(sum([stored energy] of "consists of") of "consists of")', "GJ"), []);
  assert.match(check('sum(sum([stored energy] of "consists of") of "consists of")', "MJ").join("\n"), /it gives GJ, but the attribute is in MJ: multiply by 1000/);
  // A mistake inside is said once, not for every element it is taken on.
  assert.equal(check('sum(sum([stored energy] + [own mass] of "consists of") of "consists of")').length, 1);
  // In a condition: against the related element's value, and against this element's.
  assert.equal(check('count(of "consists of" where sum([stored energy] of "consists of") > [limit])').length, 1);
  assert.deepEqual(check('count(of "consists of" where sum([stored energy] of "consists of") > own [budget])'), []);
  assert.deepEqual(check('sum(sum([stored energy] / own [budget] of "consists of") of "consists of")'), []);
});

test("a Stock's rate without a unit is meant in the Stock's own (#556)", () => {
  const stock = (formula: string): GraphAttribute => ({ id: "level", name: "level", type: "stock", formula, value: "" });
  assert.deepEqual(problemsOf([number("start", "5", "L"), number("in", "2"), stock("starts at [start] changes by [in] per h")], "level"), { unit: "L", problems: [] });
  // One with a unit still has to fit.
  assert.equal(problemsOf([number("start", "5", "L"), number("in", "2", "kg/h"), stock("starts at [start] changes by [in] per h")], "level").problems.length, 1);
});
