import { test } from "node:test";
import assert from "node:assert/strict";
import { readsModel, RelatedCalculator, type GraphAttribute, type GraphElement, type GraphSpace, type RelatedGraph } from "./related-formula";
import { balanceIssues, balanceOf } from "./balance-spaces";
import { settle } from "./time-solver";

const number = (name: string, value: number | string): GraphAttribute => ({ id: `a-${name}`, name, type: "number", value: String(value) });
const derived = (name: string, formula: string): GraphAttribute => ({ id: `a-${name}`, name, type: "derived", formula });
const related = (name: string, formula: string): GraphAttribute => ({ id: `a-${name}`, name, type: "related", formula });
const stock = (name: string, formula: string): GraphAttribute => ({ id: `a-${name}`, name, type: "stock", formula });
const element = (id: string, attributes: GraphAttribute[], type = "Thing"): GraphElement => ({ id, name: id, type, attributes });
const rel = (source: string, target: string, name: string, attributes?: GraphAttribute[]) => ({ id: `${source}-${name}-${target}`, source, target, name, attributes });
const over = (span: number, step: number, unit: "s" | "min" | "h" | "d", members: string[], id = "space"): GraphSpace => ({ id, name: `Space ${id}`, members, time: { span, step, unit } });
const model = (elements: GraphElement[], spaces: GraphSpace[], relationships: RelatedGraph["relationships"] = []) =>
  new RelatedCalculator({ elements, relationships, spaces });
const near = (actual: unknown, expected: number, tolerance = 1e-6) =>
  assert.ok(typeof actual === "number" && Math.abs(actual - expected) <= tolerance * Math.max(1, Math.abs(expected)), `${actual} is not ${expected}`);
const message = (work: () => unknown) => {
  try {
    work();
  } catch (error) {
    return (error as Error).message;
  }
  return "no error";
};

/** A tank that fills with 10 an hour and drains 20 % of what it holds an hour: 50 at rest, 50 (1 − e^(−t/5)) on the way. */
const tank = (extra: GraphAttribute[] = []) =>
  element("tank", [number("in", 10), stock("level", "starts at 0 changes by [in] - [out] per h"), derived("out", "0.2 * [level]"), ...extra]);

test("a stock in a balance space at rest is where its rate is 0", () => {
  const calculator = model([tank()], [{ id: "space", name: "Tank", members: ["tank"] }]);
  near(calculator.value("tank", "a-level"), 50);
  near(calculator.value("tank", "a-out"), 10);
});

test("over time a stock follows its rate, and outside a moment everything shows the end of the span", () => {
  const calculator = model([tank()], [over(10, 1, "h", ["tank"])]);
  const level = (t: number) => 50 * (1 - Math.exp(-t / 5));
  near(calculator.value("tank", "a-level"), level(10));
  near(calculator.value("tank", "a-out"), level(10) / 5);
  const curve = calculator.curve("space", "tank", "a-out");
  assert.equal(curve[0].value, 0);
  for (const { time, value } of curve) near(value, level(time) / 5);
  for (let hour = 0; hour <= 10; hour += 1) assert.ok(curve.some(({ time }) => Math.abs(time - hour) < 1e-9), `no point at ${hour} h`);
});

test("the unit of a rate is its own, whatever unit the space counts in", () => {
  near(model([tank()], [over(600, 60, "min", ["tank"])]).value("tank", "a-level"), 50 * (1 - Math.exp(-2)));
});

test("a curve is read as one number: min, max, avg, total, at a time, and the first moment a condition holds", () => {
  const level = (t: number) => 50 * (1 - Math.exp(-t / 5));
  const calculator = model(
    [
      tank([
        derived("max", "max([level] over time)"),
        derived("avg", "avg([level] over time)"),
        derived("drained", "total([out] over time in h)"),
        derived("drained per min", "total([out] / 60 over time in min)"),
        derived("at 3", "[level] at 3 h"),
        derived("at 90 min", "[level] at 90 min"),
        derived("at start", "[level] at start + 1"),
        derived("half full", "time in min when [level] >= 25"),
        derived("never", "time when [level] > 60"),
        derived("late", "[level] at 11 h"),
      ]),
    ],
    [over(10, 1, "h", ["tank"])],
  );
  near(calculator.value("tank", "a-max"), level(10));
  const total = 10 * 10 - level(10); // what went in and is not held any more
  near(calculator.value("tank", "a-drained"), total);
  near(calculator.value("tank", "a-drained per min"), total);
  near(calculator.value("tank", "a-avg"), (total * 5) / 10);
  near(calculator.value("tank", "a-at 3"), level(3));
  near(calculator.value("tank", "a-at 90 min"), level(1.5));
  near(calculator.value("tank", "a-at start"), 1);
  near(calculator.value("tank", "a-half full"), 60 * 5 * Math.log(2));
  assert.match(message(() => calculator.value("tank", "a-never")), /does not hold at any moment/);
  assert.match(message(() => calculator.value("tank", "a-late")), /11 h is not in the balance space's time span/);
});

test("a rate that jumps at a time jumps exactly there, however coarse the steps", () => {
  const calculator = model(
    [element("tank", [number("from", 2.25), stock("level", "starts at 1 changes by if(time >= [from] and time < [from] + 0.01, 100, 0) per h"), derived("running", "if(time < 2.25, 1, 0)")])],
    [over(24, 6, "h", ["tank"])],
  );
  near(calculator.value("tank", "a-level"), 2, 1e-9);
  // Just before the moment and from it on.
  const there = calculator.curve("space", "tank", "a-running").filter(({ time }) => time === 2.25);
  assert.deepEqual(there.map(({ value }) => value), [1, 0]);
});

test("what runs until the end of the span still runs at its end", () => {
  const calculator = model([element("pump", [stock("volume", "starts at 0 changes by [flow] per h"), derived("flow", "if(time >= 0 and time < 24, 5, 0)")])], [over(24, 1, "h", ["pump"])]);
  near(calculator.value("pump", "a-volume"), 120, 1e-9);
  assert.equal(calculator.value("pump", "a-flow"), 5);
  assert.equal(calculator.curve("space", "pump", "a-flow").at(-1)!.value, 5);
});

test("a rate that changes at a level changes there", () => {
  const calculator = model([element("tank", [stock("level", "starts at 0 changes by if([level] < 2, 1, 0.5) per h")])], [over(5, 1, "h", ["tank"])]);
  near(calculator.value("tank", "a-level"), 3.5, 1e-6);
});

test("a pump that stops when the tank is full does not overfill it, wherever the steps fall", () => {
  for (const flow of [1, 1.9, 2.01, 2.3, 3.7, 40]) {
    const calculator = model(
      [element("tank", [number("flow", flow), stock("level", "starts at 1 changes by if([level] < 10 and time < 15, [flow], 0) - if(time < 15, 0, 1) per h")])],
      [over(16, 1, "h", ["tank"])],
    );
    const levels = calculator.curve("space", "tank", "a-level").map(({ value }) => value!);
    assert.ok(Math.max(...levels) <= 10 * (1 + 1e-6), `filled to ${Math.max(...levels)} at ${flow}`);
    near(calculator.atMoment("space", 15, () => calculator.value("tank", "a-level")), 10, 1e-6);
  }
});

test("a flow that would switch on and off without end says so, and how to write it instead", () => {
  const tankOf = (inflow: string) =>
    model([element("tank", [stock("level", `starts at 9 changes by ${inflow} - 1 per h`)])], [over(4, 1, "h", ["tank"])]);
  assert.match(message(() => tankOf("if([level] < 10, 3, 0)").value("tank", "a-level")), /At 0\.500\d* h: .*switches on and off.*min\(1, /);
  // The same valve closing over the last millimetres: it finds the opening that keeps the level.
  near(tankOf("3 * max(0, min(1, (10 - [level]) / 0.001))").value("tank", "a-level"), 10 - 0.001 / 3, 1e-6);
});

test("a recycle over time: the loop of formulas is solved at every moment, and ends where the balance space at rest is", () => {
  // feed → mixer (holds what is in it) → splitter → 95 % back. The splitter's own loop has no hold-up.
  const elements = [
    element("mixer", [
      related("in", 'sum([out] of incoming "feeds")'),
      stock("held", "starts at 0 changes by [in] - [out] per h"),
      derived("out", "[held] / 0.01"),
    ]),
    element("feed", [number("out", 100)]),
    element("splitter", [related("in", 'sum([out] of incoming "feeds") + 0.1 * [back]'), derived("back", "0.5 * [in]"), derived("out", "0.95 * ([in] - 0.1 * [back])")]),
    element("purge", [related("in", 'sum([in] - 0.1 * [back] - [out] of incoming "feeds")')]),
  ];
  const links = [rel("feed", "mixer", "feeds"), rel("mixer", "splitter", "feeds"), rel("splitter", "mixer", "feeds"), rel("splitter", "purge", "feeds")];
  const all = ["mixer", "splitter"];
  const rest = model(elements, [{ id: "space", name: "Loop", members: all }], links);
  near(rest.value("mixer", "a-out"), 2000);
  near(rest.value("purge", "a-in"), 100);
  const followed = model(elements, [over(10, 0.5, "h", all)], links);
  // Time constant 0.01 h / 5 % = 0.2 h.
  for (const { time, value } of followed.curve("space", "purge", "a-in")) near(value, 100 * (1 - Math.exp(-time / 0.2)), 1e-5);
});

test("starts at steady: at rest under the conditions of the first moment, then moved by what changes", () => {
  const calculator = model(
    [element("tank", [derived("in", "if(time < 1, 10, 20)"), stock("level", "starts at steady changes by [in] - [out] per h"), derived("out", "0.2 * [level]")])],
    [over(5, 1, "h", ["tank"])],
  );
  const curve = calculator.curve("space", "tank", "a-level");
  near(curve[0].value, 50);
  for (const { time, value } of curve) near(value, time <= 1 ? 50 : 100 - 50 * Math.exp(-(time - 1) / 5));
});

test("a start may be calculated, also from another stock's start", () => {
  const calculator = model(
    [element("a", [number("capacity", 8), stock("x", "starts at 2 * [y] changes by 0 per h"), stock("y", "starts at [capacity] / 2 changes by [x] per h")])],
    [over(2, 1, "h", ["a"])],
  );
  near(calculator.value("a", "a-x"), 8);
  near(calculator.value("a", "a-y"), 20);
});

test("a stock that cannot be followed says why, and what depends on it is empty", () => {
  const grows = model([element("tank", [stock("level", "starts at 5 changes by 3 per h")])], [{ id: "space", name: "Tank", members: ["tank"] }]);
  assert.match(message(() => grows.value("tank", "a-level")), /"level" of tank never settles: it goes on changing by 3 per h/);
  assert.equal(grows.spaceProblems().length, 1);
  const breaks = model([element("tank", [stock("level", "starts at 1 changes by -1 per h"), derived("root", "sqrt([level])"), stock("other", "starts at 0 changes by [root] per h")])], [over(3, 1, "h", ["tank"])]);
  assert.match(message(() => breaks.value("tank", "a-other")), /At 1 h: .*sqrt: the value must not be negative/);
  const nowhere = model([tank()], []);
  assert.match(message(() => nowhere.value("tank", "a-level")), /is in no balance space/);
  assert.equal(nowhere.stocksWithoutSpace().length, 1);
  const waits = model([element("tank", [number("in", ""), stock("level", "starts at 0 changes by [in] per h")])], [over(1, 1, "h", ["tank"])]);
  assert.match(message(() => waits.value("tank", "a-level")), /"in" of tank has no value yet/);
});

test("spaces with the same span are followed together; different spans cannot read each other", () => {
  const elements = [
    element("upper", [related("out", 'sum([level] of "feeds") * 0 + [level]'), stock("level", "starts at 1 changes by -[out] per h")]),
    element("lower", [related("in", 'sum([out] of incoming "feeds")'), stock("level", "starts at 0 changes by [in] per h")]),
  ];
  const links = [rel("upper", "lower", "feeds")];
  const together = model(elements, [over(1, 0.5, "h", ["upper"], "one"), over(60, 10, "min", ["lower"], "two")], links);
  near(together.value("lower", "a-level"), 1 - Math.exp(-1));
  const apart = model(elements, [over(1, 0.5, "h", ["upper"], "one"), over(2, 0.5, "h", ["lower"], "two")], links);
  assert.match(message(() => apart.value("lower", "a-level")), /Give both balance spaces the same time span/);
});

test("a stock at rest inside a span is at rest at every moment", () => {
  const elements = [tank(), element("pipe", [related("in", 'sum([out] of incoming "feeds")'), stock("held", "starts at 0 changes by [in] - 10 * [held] per h")])];
  const calculator = model(elements, [over(10, 1, "h", ["tank"]), { id: "pipes", name: "Pipes", members: ["pipe"] }], [rel("tank", "pipe", "feeds")]);
  for (const { time, value } of calculator.curve("space", "pipe", "a-held")) near(value, 1 - Math.exp(-time / 5));
});

test("a value the whole span is looked at for cannot steer the span", () => {
  const calculator = model([element("tank", [derived("peak", "max([level] over time)"), stock("level", "starts at 1 changes by [peak] per h")])], [over(1, 1, "h", ["tank"])]);
  assert.match(message(() => calculator.value("tank", "a-level")), /cannot be read by what is followed over it/);
});

test("small amounts are followed as exactly as large ones", () => {
  const calculator = model(
    [element("blood", [stock("drug", "starts at 0 changes by if(time < 1, 0.00000002, 0) - [drug] per h")])],
    [over(4, 1, "h", ["blood"])],
  );
  const end = 2e-8 * (1 - Math.exp(-1)) * Math.exp(-3);
  const value = calculator.value("blood", "a-drug") as number;
  assert.ok(Math.abs(value - end) < 1e-4 * end, `${value} is not ${end}`);
});

test("what is looked at over one span does not take the values of another for its own", () => {
  const drains = (id: string) => element(id, [stock("level", "starts at 1 changes by -[level] per h"), related("shown", "ifempty(sum([level] of all), 0) * 0 + [level]")]);
  const calculator = model([drains("a"), drains("b"), element("both", [related("sum", 'sum([level] of "sees")')])], [over(1, 0.5, "h", ["a"], "one"), over(2, 0.5, "h", ["b"], "two")], [
    rel("both", "a", "sees"),
    rel("both", "b", "sees"),
  ]);
  const seen = new Map<string, string[]>();
  const moving = calculator.overMoments(
    ["a", "b", "both"],
    (id) => calculator.value(id, id === "both" ? "a-sum" : "a-level"),
    (id, moment) => void seen.set(id, [...(seen.get(id) ?? []), moment]),
  );
  assert.deepEqual(Array.from(moving), ["a", "b"]);
  assert.equal(seen.get("a")!.at(-1), "At 1 h");
  assert.equal(seen.get("b")!.at(-1), "At 2 h");
  // Shown at the end of each one's span, both can be read.
  near(calculator.value("both", "a-sum"), Math.exp(-1) + Math.exp(-2));
});

test("spaces that do not read each other are followed apart: one that fails leaves the other its values", () => {
  const elements = [element("good", [stock("level", "starts at 1 changes by -[level] per h")]), element("bad", [stock("level", "starts at 1 changes by -1 / [level] per h")])];
  const spaces = [over(1, 0.5, "h", ["good"], "one"), over(1, 0.5, "h", ["bad"], "two")];
  const calculator = model(elements, spaces);
  near(calculator.value("good", "a-level"), Math.exp(-1));
  assert.deepEqual(calculator.spaceProblems().map(({ spaceId }) => spaceId), ["two"]);
  // Calculated again (the editor does after every change), each space still has its own curves.
  const again = model(
    [element("good", [stock("level", "starts at 1 changes by -[level] per h")]), element("bad", [stock("level", "starts at 5 changes by 0 per h")])],
    spaces,
  );
  for (let round = 0; round < 2; round += 1) {
    near(again.curve("one", "good", "a-level").at(-1)!.value, Math.exp(-1));
    near(again.curve("two", "bad", "a-level").at(-1)!.value, 5);
  }
});

test("an element outside reads two spaces of the same span at the same moments", () => {
  const calculator = model(
    [
      element("a", [stock("level", "starts at 1 changes by -[level] per h")]),
      element("b", [stock("level", "starts at 0 changes by 1 per h")]),
      element("both", [related("sum", 'sum([level] of "sees")'), related("lowest", 'min(sum([level] of "sees") over time)'), related("total", 'total(sum([level] of "sees") over time in h)')]),
    ],
    [over(1, 0.1, "h", ["a"], "one"), over(60, 7, "min", ["b"], "two")],
    [rel("both", "a", "sees"), rel("both", "b", "sees")],
  );
  near(calculator.value("both", "a-sum"), Math.exp(-1) + 1);
  // e^(−t) + t is least at its start.
  near(calculator.value("both", "a-lowest"), 1);
  near(calculator.value("both", "a-total"), 1 - Math.exp(-1) + 0.5);
});

test("a balance over time counts what the space comes to hold, and what a closed space holds stays", () => {
  const elements = [
    element("feed", [number("flow", 3)], "Pipe"),
    element("tank", [stock("water", "starts at 0 changes by 3 - [drain] per h"), derived("drain", "0.5 * [water]")]),
    element("sink", [related("flow", 'sum([drain] of incoming "to")')], "Pipe"),
  ];
  const links = [rel("feed", "tank", "to"), rel("tank", "sink", "to")];
  const space = { ...over(4, 1, "h", ["tank"]), quantities: [{ attribute: "flow", conserved: true, held: "water" }] };
  const graph = { elements, relationships: links, spaces: [space] };
  const [quantity] = balanceOf(space, graph).quantities;
  assert.equal(quantity.over!.off, null);
  near(quantity.over!.in, 12);
  // Exactly 6 (1 − e^−2); the amounts and the total that crossed are each found to about 1e-6.
  near(quantity.over!.held!.end, 6 * (1 - Math.exp(-2)), 1e-5);
  near(quantity.over!.in - quantity.over!.out, 6 * (1 - Math.exp(-2)), 1e-5);
  const without = balanceOf({ ...space, quantities: [{ attribute: "flow", conserved: true }] }, graph);
  assert.match(balanceIssues([without])[0].message, /does not balance "flow" at 0 h: 3 goes in and 0 comes out, so 3 is lost inside\. If the elements inside come to hold/);
  const leaks = { ...graph, elements: [elements[0], element("tank", [stock("water", "starts at 0 changes by 2 - [drain] per h"), derived("drain", "0.5 * [water]")]), elements[2]] };
  assert.match(balanceIssues([balanceOf(space, leaks)])[0].message, /at 0 h: 3 goes in, 0 comes out and what is inside grows by 2, so 1 is lost inside/);
});

test("a formula reads the time by the word itself, not by an attribute's name", () => {
  assert.equal(readsModel({ type: "derived", formula: "[setup time] * 2" }), false);
  assert.equal(readsModel({ type: "derived", formula: 'if([state] = "at rest", 1, 0)' }), false);
  assert.equal(readsModel({ type: "derived", formula: "max([level] over time)" }), true);
  assert.equal(readsModel({ type: "derived", formula: "[level] at 6 h" }), true);
});

test("an element outside is in the time of the space it is related to; between two spans nothing is assumed", () => {
  const calculator = model(
    [
      element("feed", [derived("flow", "if(time in h < 1, 5, 7)")]),
      element("source", [derived("flow", "2 * time in h")]),
      element("a", [stock("level", "starts at 0 changes by 1 per h")]),
      element("b", [stock("level", "starts at 0 changes by 1 per h")]),
      element("between", [derived("flow", "time in h")]),
    ],
    [over(2, 0.5, "h", ["a"], "one"), over(3, 0.5, "h", ["b"], "two")],
    [rel("feed", "a", "to"), rel("source", "feed", "to"), rel("between", "a", "to"), rel("between", "b", "to")],
  );
  assert.equal(calculator.value("feed", "a-flow"), 7);
  // Over the feed, which is outside too.
  near(calculator.value("source", "a-flow"), 4);
  assert.match(message(() => calculator.value("between", "a-flow")) ?? "", /not said which time is meant/);
});

test("a start at steady is found on the other side of 0", () => {
  // A culture grows from a trace, which long steps miss, so the way there is followed with care. The bath beside
  // it cools from 1 °C to -8 °C and passes 0.
  const rates = ([cells, food, bath]: number[]) => {
    const growth = (2 * food) / (food + 1);
    return [(growth - 0.2) * cells, 0.2 * (10 - food) - growth * cells, (-8 - bath) * 1000];
  };
  const settled = settle(rates, [1e-6, 10, 1], [1e-6, 10, 1]);
  assert.ok("values" in settled, JSON.stringify(settled));
  [89 / 9, 1 / 9, -8].forEach((expected, index) => near(settled.values[index], expected));
});

/** Tanks like `tank` with a flow that doubles at 3 h, the first with a loop of formulas; `idle` ones hold nothing and get nothing. */
const tanks = (idle: number, count: () => void = () => {}) => {
  const watched = (attribute: GraphAttribute): GraphAttribute => {
    const { formula } = attribute;
    return Object.defineProperty({ ...attribute }, "formula", { enumerable: true, get: () => (count(), formula) });
  };
  const names = ["tank", ...Array.from({ length: idle }, (_, index) => `idle${index}`)];
  return model(
    names.map((name, index) =>
      element(name, [
        number("in", index === 0 ? 10 : 0),
        stock("level", "starts at 0 changes by if(time < 3, [in], 2 * [in]) - [out] per h"),
        // Half of what is let out comes back round: out = 0.1 level + 0.5 out.
        watched(derived("valve", index === 0 ? "0.1 * [level] + 0.5 * [out]" : "0.2 * [level]")),
        watched(derived("out", "[valve]")),
      ]),
    ),
    [over(6, 1, "h", names)],
  );
};

test("stocks that stand still do not change what the others come to", () => {
  const [alone, among] = [tanks(0), tanks(12)];
  for (const time of [1, 3, 4.5, 6]) {
    const level = (calculator: RelatedCalculator) => calculator.atMoment("space", time, () => calculator.value("tank", "a-level"));
    const expected = time <= 3 ? 50 * (1 - Math.exp(-time / 5)) : 100 + (50 * (1 - Math.exp(-3 / 5)) - 100) * Math.exp(-(time - 3) / 5);
    near(level(alone), expected, 1e-5);
    assert.equal(level(among), level(alone));
  }
  assert.equal(among.value("idle3", "a-level"), 0);
});

test("twice as many stocks take about twice the calculations, not four times (#593)", () => {
  const calculations = (idle: number) => {
    let count = 0;
    const calculator = tanks(idle, () => (count += 1));
    calculator.value("tank", "a-level");
    return count;
  };
  const [few, many] = [calculations(20), calculations(40)];
  assert.ok(many < 2.5 * few, `${few} calculations with 20 idle stocks, ${many} with 40`);
});
