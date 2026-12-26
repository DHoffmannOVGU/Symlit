import assert from "node:assert/strict";
import test from "node:test";
import { readXlsx, unzip } from "../testing/read-xlsx";
import { columnLetters, worksheetName, writeXlsx, xmlText, zip, type XlsxTable } from "./xlsx";

const table = (changes: Partial<XlsxTable> = {}): XlsxTable => ({
  sheetName: "Parts",
  title: "Parts: Bike",
  creator: "Symlit",
  borderColor: "94A3B8",
  headings: [
    { text: "Part", fill: "E2E8F0", width: 12 },
    { text: "Supplier", fill: "F1F5F9", width: 20 },
    { text: "Mass [kg]", fill: "F1F5F9", width: 10 },
  ],
  rows: [
    ["Frame", "Alu & Sons <Ltd>", 2.4],
    [null, "Second\nsource", null],
    ["Wheel", "=1+1", 0],
  ],
  merges: [{ row: 0, column: 0, rowSpan: 2 }],
  ...changes,
});

test("a zip holds its files, deflated, with matching checksums", () => {
  const long = Buffer.from("abc".repeat(5000));
  const archive = zip([
    { name: "a.txt", data: Buffer.from("hello") },
    { name: "dir/b.txt", data: long },
    { name: "empty", data: Buffer.alloc(0) },
  ]);
  const files = unzip(archive);
  assert.deepEqual([...files.keys()], ["a.txt", "dir/b.txt", "empty"]);
  assert.equal(files.get("a.txt")!.toString(), "hello");
  assert.ok(files.get("dir/b.txt")!.equals(long));
  assert.ok(archive.length < long.length / 10);
});

test("columns are lettered A to Z, then AA", () => {
  assert.deepEqual([0, 25, 26, 27, 51, 52, 701, 702].map(columnLetters), ["A", "Z", "AA", "AB", "AZ", "BA", "ZZ", "AAA"]);
});

test("a worksheet name is one Excel accepts", () => {
  assert.equal(worksheetName("Process FMEA"), "Process FMEA");
  assert.equal(worksheetName("a/b: [c]?*\\"), "a b   c");
  assert.equal(worksheetName("x".repeat(40)).length, 31);
  assert.equal(worksheetName("'quoted'"), "quoted");
  assert.equal(worksheetName(" /// "), "Sheet");
});

test("text is escaped, and what XML cannot carry is left out", () => {
  assert.equal(xmlText(`a & b < c > "d"`), "a &amp; b &lt; c &gt; &quot;d&quot;");
  assert.equal(xmlText("line\r\nbreak\ttab"), "line\nbreak\ttab");
  assert.equal(xmlText("bell\u0007 null\u0000 end￿"), "bell null end");
  assert.equal(xmlText("lone \uD83D half, whole 😀"), "lone  half, whole 😀");
});

test("a workbook has its heading, values, merged cells and numbers", () => {
  const sheet = readXlsx(writeXlsx(table()));
  assert.equal(sheet.name, "Parts");
  assert.equal(sheet.rowCount, 4);
  assert.deepEqual(
    [...sheet.cells],
    [
      ["A1", "Part"],
      ["B1", "Supplier"],
      ["C1", "Mass [kg]"],
      ["A2", "Frame"],
      ["B2", "Alu & Sons <Ltd>"],
      ["C2", 2.4],
      ["B3", "Second\nsource"],
      ["A4", "Wheel"],
      // A text stays a text, also one a spreadsheet would calculate; zero is a number.
      ["B4", "=1+1"],
      ["C4", 0],
    ],
  );
  assert.deepEqual(sheet.merges, ["A2:A3"]);
});

test("every cell of the table is written, so empty ones have their border too", () => {
  const sheet = readXlsx(writeXlsx(table())).parts.get("xl/worksheets/sheet1.xml")!;
  const rows = sheet.children.find((entry) => entry.name === "sheetData")!.children;
  assert.deepEqual(rows.map((row) => row.children.map((cell) => `${cell.attributes.r}:${cell.attributes.s}`).join(" ")), [
    "A1:2 B1:3 C1:3",
    "A2:1 B2:1 C2:1",
    "A3:1 B3:1 C3:1",
    "A4:1 B4:1 C4:1",
  ]);
});

test("the heading stays in view and filters; columns have their widths", () => {
  const { parts } = readXlsx(writeXlsx(table()));
  const sheet = parts.get("xl/worksheets/sheet1.xml")!;
  const find = (name: string) => sheet.children.find((entry) => entry.name === name)!;
  // Excel refuses a worksheet whose parts are out of order.
  assert.deepEqual(sheet.children.map((entry) => entry.name), ["dimension", "sheetViews", "sheetFormatPr", "cols", "sheetData", "autoFilter", "mergeCells"]);
  assert.equal(find("dimension").attributes.ref, "A1:C4");
  assert.equal(find("autoFilter").attributes.ref, "A1:C1");
  assert.deepEqual(find("sheetViews").children[0].children[0].attributes, { ySplit: "1", topLeftCell: "A2", activePane: "bottomLeft", state: "frozen" });
  assert.deepEqual(find("cols").children.map((entry) => entry.attributes.width), ["12", "20", "10"]);
  const styles = parts.get("xl/styles.xml")!;
  const count = (name: string) => styles.children.find((entry) => entry.name === name)!;
  // Two fixed fills and one per heading colour; a style for the table and one per heading colour.
  assert.equal(count("fills").children.length, 4);
  assert.equal(count("fills").attributes.count, "4");
  assert.equal(count("cellXfs").children.length, 4);
  assert.match(parts.get("docProps/core.xml")!.children[0].text, /Parts: Bike/);
});

test("notes stand under the table, after an empty row and outside its filter", () => {
  const { cells, parts } = readXlsx(writeXlsx(table({ notes: ["Not in this sheet:", "=Bell & horn"] })));
  assert.equal(cells.get("A5"), undefined);
  assert.equal(cells.get("A6"), "Not in this sheet:");
  assert.equal(cells.get("A7"), "=Bell & horn");
  const sheet = parts.get("xl/worksheets/sheet1.xml")!;
  const find = (name: string) => sheet.children.find((entry) => entry.name === name)!;
  assert.equal(find("dimension").attributes.ref, "A1:C7");
  assert.equal(find("autoFilter").attributes.ref, "A1:C1");
});

test("a table without rows or columns is still a workbook", () => {
  assert.equal(readXlsx(writeXlsx(table({ rows: [], merges: [] }))).rowCount, 1);
  const empty = readXlsx(writeXlsx(table({ headings: [], rows: [], merges: [] })));
  assert.equal(empty.cells.size, 0);
  assert.equal(empty.parts.get("xl/worksheets/sheet1.xml")!.children.some((entry) => entry.name === "autoFilter"), false);
});
