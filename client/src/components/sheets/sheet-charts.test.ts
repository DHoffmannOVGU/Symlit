import assert from "node:assert/strict";
import test from "node:test";
import type { SheetCell, SheetTable } from "@shared/sheets";
import { chartsOfSheet, undrawnColumns } from "./sheet-charts";

const cell = (text: string, rowSpan = 1): SheetCell => ({ text, rowSpan, elementId: "e", ...(text !== "" && Number.isFinite(Number(text)) ? { number: Number(text) } : {}) });
const nothing: SheetCell = { text: "", rowSpan: 1 };
const table = (columns: SheetTable["columns"], rows: SheetTable["rows"]): SheetTable => ({ id: "test", name: "Test", levels: ["Section", "Hour"], columns, rows, problems: [], leftOut: [] });

test("columns of one level and unit share a chart, over the rows in their order (#281)", () => {
  const charts = chartsOfSheet(
    table(
      [{ header: "Hour", level: 0 }, { header: "Power", level: 0, chart: "bars", unit: "kW" }, { header: "Limit", level: 0, chart: "line", unit: "kW" }, { header: "Price", level: 0, chart: "line" }, { header: "Load", level: 0, chart: "line" }],
      [
        [cell("22:00"), cell("400"), cell("1667"), cell("9"), cell("1")],
        [cell("23:00"), cell(""), cell("1667"), cell("7"), cell("2")],
      ],
    ),
  );
  assert.deepEqual(charts.map(({ unit, series }) => [unit, ...series.map(({ header, kind }) => `${header} ${kind}`)]), [["kW", "Power bars", "Limit line"], ["", "Price line"], ["", "Load line"]]);
  assert.deepEqual(charts[0].places, ["22:00", "23:00"]);
  assert.deepEqual(charts[0].series[0].values, [400, null]);
  assert.deepEqual(charts[0].parts, []);
  // A chart without a unit says why it stands alone (#671).
  assert.deepEqual(charts.map(({ note }) => note?.startsWith("In a chart of its own") ?? false), [false, true, true]);
});

test("merged cells are one place, a level above parts the axis, and a level that ends early has no place", () => {
  const sheet = table(
    [{ header: "Section", level: 0 }, { header: "Share", level: 0, chart: "bars", unit: "kW" }, { header: "Hour", level: 1 }, { header: "Power", level: 1, chart: "line", unit: "kW" }, { header: "Note", level: 1, chart: "line" }],
    [
      [cell("North", 2), cell("900", 2), cell("22:00"), cell("400"), cell("cold")],
      [null, null, cell("23:00"), cell("500"), cell("")],
      [cell("East"), cell("100"), nothing, nothing, nothing],
      [cell("South"), cell("700"), cell("22:00"), cell("300"), cell("")],
    ],
  );
  const [share, power, ...others] = chartsOfSheet(sheet);
  assert.deepEqual(share, { unit: "kW", places: ["North", "East", "South"], parts: [], series: [{ header: "Share", kind: "bars", values: [900, 100, 700] }],
    note: "Share belongs to Section. To draw it across the chart of Power, give Hour a column with above and the attribute, such as above [limit].",
  });
  assert.equal(power.note, undefined);
  assert.deepEqual(power.places, ["22:00", "23:00", "22:00"]);
  assert.deepEqual(power.parts, [{ from: 0, name: "North" }, { from: 2, name: "South" }]);
  assert.deepEqual(power.series[0].values, [400, 500, 300]);
  assert.deepEqual(others, []);
  assert.deepEqual(undrawnColumns(sheet), ["Note"]);
});
