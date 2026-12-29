import assert from "node:assert/strict";
import { test } from "node:test";
import { convertedQuantity, readQuantity, isStoredNumber, pastedCells, readNumber } from "./number-text";

test("a number is read in either notation (#483)", () => {
  const same: Record<string, string> = {
    "": "", "3.2": "3.2", "-3.2": "-3.2", "5.": "5.", ".5": ".5", "1e-5": "1e-5", " 12 ": "12", "1.200": "1.200",
    "3,2": "3.2", "-3,2": "-3.2", "\u22123,2": "-3.2", "0,05": "0.05", "0,200": "0.200", "1234,567": "1234.567", ",5": ".5", "3,": "3.", "3,2e5": "3.2e5",
    "1.200,50": "1200.50", "1,200.50": "1200.50", "1.200.300": "1200300", "1,200,300": "1200300",
    "1 200": "1200", "1\u00a0200,5": "1200.5", "1\u202f200\u202f300": "1200300", "1'200.50": "1200.50",
  };
  for (const [typed, stored] of Object.entries(same)) assert.equal(readNumber(typed).text, stored, typed);
});

test("what can mean two numbers is asked about", () => {
  assert.equal(readNumber("1,200").problem, "Can mean two numbers: write 1200 or 1.2.");
  assert.equal(readNumber("-12,345").problem, "Can mean two numbers: write -12345 or -12.345.");
});

test("anything else is not a number", () => {
  for (const typed of ["78 Ah", "abc", "1 2", "1,2,3", "1.2.3", "0x10", "Infinity", "1200\t1000", "-", ",", "1,20.5", "e5"]) {
    assert.match(readNumber(typed).problem ?? "", /Not a number/, typed);
  }
});

test("stored values that calculate, and those that do not", () => {
  for (const value of ["", undefined, null, 3, "3.2", " 4 "]) assert.ok(isStoredNumber(value));
  for (const value of ["3,2", "78 Ah"]) assert.ok(!isStoredNumber(value));
});

test("several cells are told from one", () => {
  assert.deepEqual(pastedCells("1200\t1000\t800"), ["1200", "1000", "800"]);
  assert.deepEqual(pastedCells("1200\r\n1000\r\n"), ["1200", "1000"]);
  assert.equal(pastedCells("1200\r\n"), null);
  assert.equal(pastedCells("1 200"), null);
});

test("a number typed with its unit is read as both (#570)", () => {
  assert.deepEqual(readQuantity("1000 kg"), { value: "1000", unit: "kg" });
  assert.deepEqual(readQuantity("3,2 m3"), { value: "3.2", unit: "m³" });
  assert.deepEqual(readQuantity("-5.5 °C"), { value: "-5.5", unit: "°C" });
  assert.equal(readQuantity("1000"), null, "a plain number has none");
  assert.equal(readQuantity("12 apples"), null, "nor is every word a unit");
  assert.equal(readQuantity("kg"), null);
  assert.equal(convertedQuantity({ value: "135", unit: "mmHg" }, "kPa"), "17.998522");
  assert.equal(convertedQuantity({ value: "1", unit: "kg" }, "m"), null, "they measure different things");
});
