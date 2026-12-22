import assert from "node:assert/strict";
import test from "node:test";
import { RelatedCalculator, type GraphAttribute } from "./related-formula";
import { printExpression, readFormula } from "./expression";

const attribute = (name: string, type: string, formula: string): GraphAttribute => ({ id: `a-${name}`, name, type, value: "", formula });
const near = (actual: unknown, expected: number, off = 1e-6) => assert.ok(typeof actual === "number" && Math.abs(actual - expected) <= off * Math.max(1, Math.abs(expected)), `${actual} is not ${expected}`);
function tank(formulas: Record<string, string>, { span = 24, step = 1, timed = true } = {}) {
  const attributes = Object.entries(formulas).map(([name, formula]) => attribute(name, formula.startsWith("starts") ? "stock" : "derived", formula));
  const calculator = new RelatedCalculator({
    elements: [{ id: "tank", name: "Tank", type: "", attributes }],
    relationships: [],
    spaces: [{ id: "space", name: "Space", members: ["tank"], ...(timed ? { time: { span, step, unit: "h" as const } } : {}) }],
  });
  return { calculator, value: (name: string) => calculator.value("tank", `a-${name}`) };
}
const PUMP = "starts off turns on when [level] < 20 turns off when [level] > 80";

test("a pump that starts below one level and stops above another runs through its cycle exactly", () => {
  // Drains 10 per h from 50: on at 3 h, fills with 30 - 10, off at 6 h, drains for 6 h: a cycle of 9 h.
  const { calculator, value } = tank({
    level: "starts at 50 changes by 30 * [pump] - 10 per h",
    pump: PUMP,
    running: "total([pump] over time in h)",
    lowest: "min([level] over time)",
    highest: "max([level] over time)",
    first: "time when [pump] = 1",
  });
  near(value("running"), 3 + 3 + 3);
  near(value("lowest"), 20);
  near(value("highest"), 80);
  near(value("first"), 3);
  near(value("level"), 80 - 10 * 0);
  const turns = calculator.curve("space", "tank", "a-pump").filter((point, index, all) => index > 0 && point.value !== all[index - 1].value);
  [3, 6, 12, 15, 21].forEach((time, index) => near(turns[index]?.time, time));
});

test("the level it turns at is met where it is approached on a curve", () => {
  // y' = 100 k - y with k on: a thermostat. Off at 60, on at 40: cooling takes ln 1.5, heating from 40 to 60 takes ln 1.5.
  const { value } = tank({ level: "starts at 40 changes by 100 * [pump] - [level] per h", pump: "starts on turns off when [level] > 60 turns on when [level] < 40", running: "total([pump] over time in h)", second: "time when [pump] = 0" }, { span: 4 * Math.log(1.5) });
  near(value("second"), Math.log(1.5), 1e-5);
  near(value("running"), 2 * Math.log(1.5), 1e-5);
});

test("a switch can turn with the time, and turns at once when its condition holds at the start", () => {
  const { value } = tank({ pump: "starts off turns on when time in h >= 6.5 turns off when time in h >= 20 ", early: "starts off turns on when [level] < 20 turns off when [level] > 80", level: "starts at 10 changes by 5 * [early] per h", running: "total([pump] over time in h)", at: "[early] at start" });
  assert.throws(() => value("running"), /on and to turn off at the same moment/);
  const good = tank({ pump: "starts off turns on when time in h >= 6.5 and time in h < 20 turns off when time in h >= 20", early: PUMP, level: "starts at 10 changes by 5 * [early] per h", running: "total([pump] over time in h)", at: "[early] at start", filled: "time when [early] = 0" });
  near(good.value("running"), 13.5);
  assert.equal(good.value("at"), 1);
  near(good.value("filled"), 14);
});

test("a switch says what is wrong with it", () => {
  const chatter = tank({ level: "starts at 50 changes by 30 * [pump] - 10 per h", pump: "starts off turns on when [level] < 40 turns off when [level] >= 40" });
  assert.throws(() => chatter.value("level"), /At 1 h: .*turns on and off without end.*Leave a distance/);
  assert.throws(() => tank({ level: "starts at 50 changes by 1 per h", pump: PUMP }, { timed: false }).value("pump"), /turns on and off over time\. Give the balance space "Space" a time span/);
  const read = (text: string) => readFormula(text, { related: true, stock: true });
  assert.equal(printExpression(read("starts on turns off when [a] > 1 or [b] turns on when [a] < 0")), "starts on turns on when [a] < 0 turns off when [a] > 1 or [b]");
  assert.throws(() => read("starts off turns on when [a] > 1"), /One that is on or off reads/);
  assert.throws(() => readFormula("starts off turns on when [a] > 1", { related: true }), /belongs to an attribute of the kind Stock/);
});
