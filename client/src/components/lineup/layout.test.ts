import assert from "node:assert/strict";
import test from "node:test";
import { readPoint, type Place } from "@shared/line-up";
import { arrangeInLanes, axisStart, scaleFor, spreadsWide, ticksOf, toPixel, toValue, type Standee } from "./layout";

const place = (from: number, to = from, own = true): Place => ({ from, to, by: own ? [{ id: "m", name: "mass", unit: "", type: "number", value: String(from), calculated: false }] : [], between: [] });
const standee = (id: string, type = "Tank"): Standee => ({ id, name: `Tank ${id}`, type, lane: type });

test("a scale goes there and back, linear and logarithmic", () => {
  for (const log of [false, true]) {
    const scale = scaleFor([1, 1000], log, 100, 900);
    assert.ok(Math.abs(toValue(scale, toPixel(scale, 40)) - 40) < 1e-9);
    assert.ok(toPixel(scale, 1) > 100 && toPixel(scale, 1000) < 900);
  }
  assert.equal(spreadsWide([1, 1000]), true);
  assert.equal(spreadsWide([0, 1000]), false);
});

test("dates are marked at the start of a year or month", () => {
  const scale = scaleFor([readPoint("1990-01-01")!.at, readPoint("2046-01-01")!.at], false, 0, 900);
  assert.deepEqual(ticksOf(scale, true).map(({ text }) => text), ["1990", "2000", "2010", "2020", "2030", "2040"]);
  const season = scaleFor([readPoint("2027-01-16")!.at, readPoint("2027-07-25")!.at], false, 0, 900);
  assert.equal(ticksOf(season, true)[0].text, "2027-02");
});

test("nobody stands on somebody else, and many at one place make a pile", () => {
  const ids = ["a", "b", "c", "d"];
  const alike = Array.from({ length: 9 }, (_, index) => `x${index}`);
  const places = new Map([...ids.map((id, index): [string, Place] => [id, place(index)]), ...alike.map((id): [string, Place] => [id, place(50)])]);
  const standees = [...ids, ...alike].map((id) => standee(id)).concat(standee("waits"), standee("else", "Pump"));
  const input = { width: 1000, height: 600, standees, places, x: scaleFor([0, 100], false, axisStart(true), 980), open: new Set<string>() };
  const { spots, piles, lanes, waiting } = arrangeInLanes(input);
  assert.deepEqual(piles.map(({ members }) => members.length), [9]);
  assert.equal(new Set(ids.map((id) => spots.get(id)!.y)).size, 4);
  assert.equal(spots.get("waits")!.standing, "none");
  assert.ok(waiting && spots.get("waits")!.x < waiting.to);
  assert.deepEqual(lanes.map(({ name }) => name), ["Tank", "\tnowhere"]);
  assert.equal(arrangeInLanes({ ...input, open: new Set([piles[0].id]) }).piles.length, 0);
});

test("the rows get lower when there are many", () => {
  const standees = Array.from({ length: 300 }, (_, index) => standee(`${index}`));
  const places = new Map(standees.map(({ id }, index): [string, Place] => [id, place(index / 10, index / 10 + 40)]));
  const { spots } = arrangeInLanes({ width: 1000, height: 500, standees, places, x: scaleFor([0, 70], false, axisStart(false), 980), open: new Set() });
  // A row is never lower than 5 px, so beyond some hundred rows it does run out of the page.
  assert.ok(Math.max(...Array.from(spots.values()).map(({ y }) => y)) < 14 + 300 * 5);
});
