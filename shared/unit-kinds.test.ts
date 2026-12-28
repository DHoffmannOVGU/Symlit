import assert from "node:assert/strict";
import test from "node:test";
import { FormulaUnits, resultUnitProblem } from "./formula-units";
import { RelatedCalculator, type GraphAttribute, type GraphElement } from "./related-formula";
import { conversionFactor, parseUnit, sameDimension, sameScale } from "./unit-algebra";

/*
 * Units the modelling runs wrote that were read as words of their own, and so
 * passed unchecked: money (#404), mol (#437), watt-peak and kcal (#325),
 * building physics (#365), electromagnetism and light (#458); and temperatures, whose scales have different zero
 * points (#324).
 */

const value = (name: string, unit?: string): GraphAttribute => ({ id: name, name, type: "number", value: "1", ...(unit ? { unit } : {}) });

/** What does not fit in `formula`, over attributes with these units, for a result in `unit`. */
const problems = (units: Record<string, string>, formula: string, unit?: string): string[] => {
  const result: GraphAttribute = { id: "result", name: "result", type: "derived", formula, value: "", ...(unit ? { unit } : {}) };
  const owner: GraphElement = { id: "E", name: "E", type: "Thing", attributes: [...Object.entries(units).map(([name, of]) => value(name, of)), result] };
  const found = new FormulaUnits(new RelatedCalculator({ elements: [owner], relationships: [] })).calculated(owner, result);
  const problem = resultUnitProblem(found.result, parseUnit(unit));
  return problem ? [...found.problems, problem] : found.problems;
};

const converts = (from: string, to: string, factor: number) => {
  const [a, b] = [parseUnit(from)!, parseUnit(to)!];
  assert.ok(sameDimension(a, b), `${from} and ${to} measure the same`);
  assert.ok(sameScale(conversionFactor(a, b), factor), `1 ${from} = ${conversionFactor(a, b)} ${to}, not ${factor}`);
};

test("money converts between €, k€, M€ and bn€, but not between currencies (#404)", () => {
  converts("M€", "€", 1e6);
  converts("M€", "k€", 1000);
  converts("MEUR", "Mio. €", 1);
  converts("bn$", "M$", 1000);
  converts("Mrd. €", "bn€", 1);
  converts("k€/a", "€/a", 1000);
  assert.ok(!sameDimension(parseUnit("€")!, parseUnit("$")!));
  // Not read as SI prefixes: T€ is a thousand euros in German, m€ often a million.
  for (const ambiguous of ["T€", "m€"]) assert.ok(!sameDimension(parseUnit(ambiguous)!, parseUnit("€")!), ambiguous);

  assert.deepEqual(problems({ cost: "M€" }, "[cost]", "€"), ["it gives M€, but the attribute is in €: multiply by 1000000 to convert"]);
  assert.match(problems({ toll: "€", vehicles: "" }, "[toll] * [vehicles]", "M€")[0], /multiply by 0\.000001 to convert/);
  assert.deepEqual(problems({ toll: "€", vehicles: "" }, "[toll] * [vehicles] / 1000000", "M€"), []);
});

test("mol is an amount of substance and takes prefixes (#437)", () => {
  converts("kmol", "mol", 1000);
  assert.match(problems({ extent: "kmol/h", enthalpy: "kJ/mol" }, "[extent] * [enthalpy]", "MW")[0], /multiply by .* to convert/);
  assert.match(problems({ flow: "kmol/h", "molar mass": "g/mol" }, "[flow] * [molar mass]", "t/h")[0], /multiply by 0\.001 to convert/);
  assert.deepEqual(problems({ flow: "kmol/h", "molar mass": "g/mol" }, "[flow] * [molar mass]", "kg/h"), []);
  assert.deepEqual(problems({ flow: "kmol/h", "molar mass": "kg/kmol" }, "[flow] * [molar mass]", "kg/h"), []);
});

test("watt-peak is a power, and kcal an energy (#325)", () => {
  converts("kWp", "MWp", 0.001);
  converts("kWp", "MW", 0.001);
  converts("kcal", "kJ", 4.184);
  assert.deepEqual(problems({ power: "kWp" }, "[power]", "MWp"), ["it gives kWp, but the attribute is in MWp: multiply by 0.001 to convert"]);
  assert.deepEqual(problems({ power: "kWp", yield: "kWh/kWp" }, "[power] * [yield] / 1000", "MWh"), []);
  assert.deepEqual(problems({ dc: "kWp", ac: "kW" }, "[dc] / [ac]", "%"), ["it gives a plain number, but the attribute is in %: multiply by 100 to convert"].map((text) => text.replace("a plain number", "kWp/kW")));
});

test("a power ends its factor, and K and h take a k, as building physics writes them (#365)", () => {
  converts("W/m²K", "W/(m²·K)", 1);
  converts("m²K/W", "m²·K/W", 1);
  converts("kWh/m²a", "kWh/(m²·a)", 1);
  converts("W/m^2K", "W/(m²·K)", 1);
  converts("W/mK", "W/(m·K)", 1);
  converts("kKh/a", "K·h/a", 1000);
  converts("kK·h/a", "kKh/a", 1);
  converts("Kd", "Kh", 24);
  // On its own it is a millikelvin.
  converts("mK", "K", 0.001);
  // Powers still read as before.
  converts("m³/s", "L/s", 1000);
  converts("kg·m^2", "kg m²", 1);

  assert.deepEqual(problems({ u: "W/m²K", limit: "W/(m²·K)" }, "[limit] - [u]"), []);
  assert.deepEqual(problems({ loss: "W/K", degrees: "kKh/a" }, "[loss] * [degrees]", "kWh/a"), []);
  assert.match(problems({ loss: "W/K", degrees: "kKh/a" }, "[loss] * [degrees]", "MWh/a")[0], /multiply by 0\.001/);
  assert.match(problems({ loss: "W/K", degrees: "Kd" }, "[loss] * [degrees]", "kWh")[0], /multiply by 0\.024/);
});

test("temperatures in K, °C and °F are not mixed without their zero point (#324)", () => {
  const units = { cell: "K", stc: "°C", outside: "°C", drop: "K", limit: "°F", coefficient: "%/K" };
  assert.deepEqual(problems(units, "[cell] - [stc]"), [
    "it subtracts temperatures in K and °C, which count from different zero points (°C to K: add 273.15)",
  ]);
  assert.match(problems(units, "max([cell], [stc])")[0], /takes max of temperatures in K and °C/);
  assert.match(problems(units, "[stc] - [limit]")[0], /°F to °C: subtract 32, then multiply by 5\/9/);
  assert.deepEqual(problems(units, "[limit]", "°C"), [
    "it gives a temperature in °F, but the attribute is in °C, which counts from another zero point: subtract 32, then multiply by 5/9 to convert",
  ]);
  assert.match(problems(units, "[stc]", "K")[0], /add 273\.15 to convert/);
  assert.match(problems(units, "round([cell], 1)", "°C")[0], /subtract 273\.15 to convert/);
});

test("temperature differences and hand-written conversions stay silent (#324)", () => {
  const units = { cell: "K", stc: "°C", outside: "°C", drop: "K", limit: "°F", other: "°F", coefficient: "%/K", u: "W/m²K" };
  for (const [formula, unit] of [
    ["[stc] - [outside]", "K"],
    ["[stc] - [outside]", "°C"],
    ["[coefficient] * ([stc] - [outside])", "%"],
    ["[u] * ([stc] - [outside])", "W/m²"],
    // A difference in K beside a temperature in °C.
    ["[stc] - [drop]", "°C"],
    ["[stc] + [drop]", "°C"],
    ["[drop] + [stc]", "°C"],
    ["[outside] + ([stc] - [outside]) / 2", "°C"],
    ["[stc] + 273.15", "K"],
    ["[cell] - 273.15", "°C"],
    ["([limit] - 32) * 5 / 9", "°C"],
    ["[stc] * 1.8 + 32", "°F"],
  ]) assert.deepEqual(problems(units, formula, unit), [], `${formula} in ${unit}`);
  // A difference in °F is a factor away from one in K, with no zero point.
  assert.match(problems(units, "[limit] - [other]", "K")[0], /gives °F, but the attribute is in K: multiply by/);
});

test("units with the same words convert; different words are left alone (#325)", () => {
  assert.match(problems({ footprint: "kg CO2e" }, "[footprint]", "t CO2e")[0], /multiply by 0\.001 to convert/);
  assert.match(problems({ traffic: "vehicles/d" }, "[traffic]", "vehicles/h")[0], /multiply by 1\/24 to convert/);
  // A headcount in people fills an attribute in doctors.
  assert.deepEqual(problems({ headcount: "people" }, "[headcount]", "doctors"), []);
  assert.deepEqual(problems({ stock: "doses" }, "[stock] / 6", "vials"), []);
  assert.deepEqual(problems({ mass: "kg" }, "[mass]", "kg CO2e"), []);
  assert.deepEqual(problems({ stock: "doses" }, "[stock]", "pcs"), []);
});

test("mmHg, Torr, atm and inHg are pressures (#595)", () => {
  converts("kPa", "mmHg", 1 / 0.133322387415);
  converts("atm", "Torr", 760);
  converts("atm", "bar", 1.01325);
  converts("inHg", "kPa", 3.386388640341);
  converts("mTorr", "Torr", 0.001);
  assert.match(problems({ co2: "kPa" }, "[co2]", "mmHg")[0], /gives kPa, but the attribute is in mmHg: multiply by \S+ to convert/);
  assert.deepEqual(problems({ co2: "kPa" }, "[co2] / 0.133322", "mmHg"), []);
});

test("a power need not be whole: rate constants count in bar^0.5", () => {
  assert.deepEqual(problems({ k: "1/bar^1.5", back: "bar^0.5", a: "bar", b: "bar" }, "[k] * [a] ^ 1.5 - [back] * [a] / [b] ^ 1.5"), []);
  assert.equal(problems({ k: "1/bar^1.5", back: "bar", a: "bar", b: "bar" }, "[k] * [a] ^ 1.5 - [back] * [a] / [b] ^ 1.5").length, 1);
  assert.ok(sameDimension(parseUnit("kmol/m^1.5h")!, parseUnit("kmol/(m^1.5·h)")!));
});

test("tesla, electronvolt, weber, henry, coulomb, siemens and units of light are checked (#458)", () => {
  converts("mT", "T", 0.001);
  converts("eV", "keV", 0.001);
  converts("MeV", "J", 1.602176634e-13);
  converts("T·m²", "Wb", 1);
  converts("V·s", "mWb", 1000);
  converts("Wb/A", "H", 1);
  converts("Ah", "C", 3600);
  converts("1/Ω", "mS", 1000);
  converts("MS/m", "S/m", 1e6);
  converts("lm/m²", "klx", 0.001);
  converts("dpt", "1/m", 1);

  assert.deepEqual(problems({ field: "mT" }, "[field]", "T"), ["it gives mT, but the attribute is in T: multiply by 0.001 to convert"]);
  assert.deepEqual(problems({ energy: "eV" }, "[energy]", "keV"), ["it gives eV, but the attribute is in keV: multiply by 0.001 to convert"]);
  // The magnetic pressure of a field: tesla squared over the vacuum permeability is a pressure in Pa.
  assert.match(problems({ field: "T", mu0: "N/A²" }, "[field] ^ 2 / [mu0]", "MPa")[0], /multiply by 0\.000001 to convert/);
  assert.deepEqual(problems({ field: "T", mu0: "N/A²" }, "[field] ^ 2 / [mu0]", "Pa"), []);
  assert.match(problems({ field: "T", area: "m²" }, "[field] * [area]", "kA")[0], /but the attribute's unit kA/);
  assert.match(problems({ f: "mm" }, "1 / [f]", "dpt")[0], /multiply by 1000 to convert/);
  // One quantity in two units, no longer "different things".
  assert.doesNotMatch(problems({ field: "T", stray: "mT" }, "[field] + [stray]", "T").join(), /different things/);
});

test("short symbols that mean something else are not read as the new units (#458)", () => {
  const same = (a: string, b: string) => sameDimension(parseUnit(a)!, parseUnit(b)!);
  assert.ok(!same("T", "t"), "tesla and tonnes");
  assert.ok(!same("C", "°C"), "coulomb and degrees Celsius");
  assert.ok(!same("pH", "H"), "acidity and henry");
  assert.ok(!same("GT", "T"), "gross tonnage and tesla");
  assert.ok(!same("°dH", "H"), "water hardness and henry");
  assert.ok(!same("Gy", "Sv"), "dose and dose equivalent");
  converts("Tm", "m", 1e12);
  converts("TWh", "MWh", 1e6);
});
