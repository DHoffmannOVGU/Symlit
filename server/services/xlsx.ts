import { crc32, deflateRawSync } from "node:zlib";

/*
 * A small writer for Excel workbooks (.xlsx): one worksheet with a heading
 * row and a table under it. It writes what a sheet export needs and no more:
 * texts and numbers, cells merged down a column, column widths, a heading
 * row that stays in view and can filter, thin borders and wrapped text, and
 * lines of text under the table.
 *
 * An .xlsx file is a zip of a handful of XML files (ECMA-376). Texts are
 * written in place (inline strings), so there is no shared string table,
 * and a text is always a text: `=1+1` stays what it says.
 */

export interface XlsxHeading {
  text: string;
  /** Background as RRGGBB. */
  fill: string;
  /** Column width in characters. */
  width: number;
}

export interface XlsxMerge {
  /** Row among `rows` (0 = the first row under the heading) and column, both from 0. */
  row: number;
  column: number;
  /** How many rows the cell covers, itself included. */
  rowSpan: number;
}

export interface XlsxTable {
  sheetName: string;
  title: string;
  creator: string;
  headings: XlsxHeading[];
  /** One entry per heading in every row; null is an empty cell. */
  rows: (string | number | null)[][];
  merges: XlsxMerge[];
  /** Lines of text under the table, after an empty row that keeps them out of its filter. */
  notes?: string[];
  /** Colour of the cell borders as RRGGBB. */
  borderColor: string;
}

/** A worksheet name Excel accepts: at most 31 characters, none of \ / ? * [ ] : and no quote at either end. */
export const worksheetName = (name: string) =>
  name
    .replace(/[\\/?*[\]:]/g, " ")
    .trim()
    .slice(0, 31)
    .replace(/^'+|'+$/g, "")
    .trim() || "Sheet";

/** Text as XML content: the five entities, and without what XML 1.0 cannot carry (control characters, half surrogate pairs). */
export function xmlText(value: string): string {
  return value
    .replace(/\r\n?/g, "\n")
    .replace(/[\uD800-\uDBFF](?![\uDC00-\uDFFF])|(?<![\uD800-\uDBFF])[\uDC00-\uDFFF]/g, "")
    .replace(/[^\t\n -�]/gu, (character) => (character.codePointAt(0)! > 0xffff ? character : ""))
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

/** The letters of a column: 0 is A, 25 is Z, 26 is AA. */
export function columnLetters(index: number): string {
  let letters = "";
  for (let rest = index + 1; rest > 0; rest = Math.floor((rest - 1) / 26)) {
    letters = String.fromCharCode(65 + ((rest - 1) % 26)) + letters;
  }
  return letters;
}

const XML = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n';
const MAIN = "http://schemas.openxmlformats.org/spreadsheetml/2006/main";
const RELATIONSHIPS = "http://schemas.openxmlformats.org/officeDocument/2006/relationships";
const PACKAGE_RELATIONSHIPS = "http://schemas.openxmlformats.org/package/2006/relationships";

/** Cell styles: 0 is plain text beside the table, 1 is a cell of the table, 2 onwards the heading in each fill. */
const PLAIN_STYLE = 0;
const BODY_STYLE = 1;
const FIRST_HEADING_STYLE = 2;

const color = (rgb: string) => `FF${rgb.replace(/^#/, "").toUpperCase()}`;

function stylesXml(fills: string[], borderColor: string): string {
  const side = (name: string) => `<${name} style="thin"><color rgb="${color(borderColor)}"/></${name}>`;
  const alignment = '<alignment vertical="top" wrapText="1"/>';
  return (
    `${XML}<styleSheet xmlns="${MAIN}">` +
    '<fonts count="2"><font><sz val="11"/><name val="Calibri"/></font><font><b/><sz val="11"/><name val="Calibri"/></font></fonts>' +
    // The first two fills are fixed by the format.
    `<fills count="${fills.length + 2}"><fill><patternFill patternType="none"/></fill><fill><patternFill patternType="gray125"/></fill>` +
    fills.map((fill) => `<fill><patternFill patternType="solid"><fgColor rgb="${color(fill)}"/><bgColor indexed="64"/></patternFill></fill>`).join("") +
    "</fills>" +
    `<borders count="2"><border><left/><right/><top/><bottom/><diagonal/></border><border>${side("left")}${side("right")}${side("top")}${side("bottom")}<diagonal/></border></borders>` +
    '<cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs>' +
    `<cellXfs count="${fills.length + 2}"><xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0"/>` +
    `<xf numFmtId="0" fontId="0" fillId="0" borderId="1" xfId="0" applyBorder="1" applyAlignment="1">${alignment}</xf>` +
    fills
      .map(
        (_, index) =>
          `<xf numFmtId="0" fontId="1" fillId="${index + 2}" borderId="1" xfId="0" applyFont="1" applyFill="1" applyBorder="1" applyAlignment="1">${alignment}</xf>`,
      )
      .join("") +
    "</cellXfs>" +
    '<cellStyles count="1"><cellStyle name="Normal" xfId="0" builtinId="0"/></cellStyles>' +
    "</styleSheet>"
  );
}

function cellXml(reference: string, style: number, value: string | number | null): string {
  if (typeof value === "number" && Number.isFinite(value)) return `<c r="${reference}" s="${style}"><v>${value}</v></c>`;
  if (value === null || value === "") return `<c r="${reference}" s="${style}"/>`;
  return `<c r="${reference}" s="${style}" t="inlineStr"><is><t xml:space="preserve">${xmlText(String(value))}</t></is></c>`;
}

function worksheetXml(table: XlsxTable, fills: string[]): string {
  const columns = table.headings.length;
  const notes = table.notes ?? [];
  const firstNote = table.rows.length + 3;
  const lastCell = `${columnLetters(Math.max(0, columns - 1))}${firstNote + notes.length - (notes.length > 0 ? 1 : 2)}`;
  const row = (number: number, cells: string[]) => `<row r="${number}">${cells.join("")}</row>`;
  const heading = row(
    1,
    table.headings.map((entry, index) => cellXml(`${columnLetters(index)}1`, FIRST_HEADING_STYLE + fills.indexOf(entry.fill), entry.text)),
  );
  const body = table.rows.map((cells, rowIndex) =>
    row(
      rowIndex + 2,
      // Every cell of the table is written, empty ones too, so that each has its border.
      table.headings.map((_, index) => cellXml(`${columnLetters(index)}${rowIndex + 2}`, BODY_STYLE, cells[index] ?? null)),
    ),
  );
  const under = notes.map((note, index) => row(firstNote + index, [cellXml(`A${firstNote + index}`, PLAIN_STYLE, note)]));
  const merges = table.merges
    .filter((merge) => merge.rowSpan > 1)
    .map((merge) => {
      const letters = columnLetters(merge.column);
      return `<mergeCell ref="${letters}${merge.row + 2}:${letters}${merge.row + 1 + merge.rowSpan}"/>`;
    });
  return (
    `${XML}<worksheet xmlns="${MAIN}">` +
    `<dimension ref="A1:${lastCell}"/>` +
    '<sheetViews><sheetView workbookViewId="0"><pane ySplit="1" topLeftCell="A2" activePane="bottomLeft" state="frozen"/></sheetView></sheetViews>' +
    '<sheetFormatPr defaultRowHeight="15"/>' +
    (columns > 0
      ? `<cols>${table.headings.map((entry, index) => `<col min="${index + 1}" max="${index + 1}" width="${entry.width}" customWidth="1"/>`).join("")}</cols>`
      : "") +
    `<sheetData>${heading}${body.join("")}${under.join("")}</sheetData>` +
    (columns > 0 ? `<autoFilter ref="A1:${columnLetters(columns - 1)}1"/>` : "") +
    (merges.length > 0 ? `<mergeCells count="${merges.length}">${merges.join("")}</mergeCells>` : "") +
    "</worksheet>"
  );
}

/** The workbook as the bytes of an .xlsx file. */
export function writeXlsx(table: XlsxTable): Buffer {
  const fills = Array.from(new Set(table.headings.map((entry) => entry.fill)));
  const sheetName = xmlText(worksheetName(table.sheetName));
  const columns = table.headings.length;
  const now = new Date();
  const stamp = now.toISOString().replace(/\.\d+Z$/, "Z");
  // The filter's range is also a name of the workbook: Excel looks for it there.
  const filterName =
    columns > 0
      ? `<definedNames><definedName name="_xlnm._FilterDatabase" localSheetId="0" hidden="1">'${sheetName.replace(/'/g, "''")}'!$A$1:$${columnLetters(columns - 1)}$1</definedName></definedNames>`
      : "";
  const files: [string, string][] = [
    [
      "[Content_Types].xml",
      `${XML}<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">` +
        '<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>' +
        '<Default Extension="xml" ContentType="application/xml"/>' +
        '<Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/>' +
        '<Override PartName="/xl/worksheets/sheet1.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>' +
        '<Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/>' +
        '<Override PartName="/docProps/core.xml" ContentType="application/vnd.openxmlformats-package.core-properties+xml"/>' +
        "</Types>",
    ],
    [
      "_rels/.rels",
      `${XML}<Relationships xmlns="${PACKAGE_RELATIONSHIPS}">` +
        `<Relationship Id="rId1" Type="${RELATIONSHIPS}/officeDocument" Target="xl/workbook.xml"/>` +
        '<Relationship Id="rId2" Type="http://schemas.openxmlformats.org/package/2006/relationships/metadata/core-properties" Target="docProps/core.xml"/>' +
        "</Relationships>",
    ],
    [
      "docProps/core.xml",
      `${XML}<cp:coreProperties xmlns:cp="http://schemas.openxmlformats.org/package/2006/metadata/core-properties" xmlns:dc="http://purl.org/dc/elements/1.1/" xmlns:dcterms="http://purl.org/dc/terms/" xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance">` +
        `<dc:title>${xmlText(table.title)}</dc:title><dc:creator>${xmlText(table.creator)}</dc:creator>` +
        `<dcterms:created xsi:type="dcterms:W3CDTF">${stamp}</dcterms:created><dcterms:modified xsi:type="dcterms:W3CDTF">${stamp}</dcterms:modified>` +
        "</cp:coreProperties>",
    ],
    [
      "xl/workbook.xml",
      `${XML}<workbook xmlns="${MAIN}" xmlns:r="${RELATIONSHIPS}">` +
        `<sheets><sheet name="${sheetName}" sheetId="1" r:id="rId1"/></sheets>${filterName}` +
        "</workbook>",
    ],
    [
      "xl/_rels/workbook.xml.rels",
      `${XML}<Relationships xmlns="${PACKAGE_RELATIONSHIPS}">` +
        `<Relationship Id="rId1" Type="${RELATIONSHIPS}/worksheet" Target="worksheets/sheet1.xml"/>` +
        `<Relationship Id="rId2" Type="${RELATIONSHIPS}/styles" Target="styles.xml"/>` +
        "</Relationships>",
    ],
    ["xl/styles.xml", stylesXml(fills, table.borderColor)],
    ["xl/worksheets/sheet1.xml", worksheetXml(table, fills)],
  ];
  return zip(
    files.map(([name, content]) => ({ name, data: Buffer.from(content, "utf8") })),
    now,
  );
}

/** A zip archive of the files, each deflated. File names are plain ASCII. */
export function zip(files: { name: string; data: Buffer }[], modified: Date = new Date()): Buffer {
  // Zip keeps local time in two-second steps, and no year before 1980.
  const time = (modified.getHours() << 11) | (modified.getMinutes() << 5) | (modified.getSeconds() >> 1);
  const date = ((Math.max(1980, modified.getFullYear()) - 1980) << 9) | ((modified.getMonth() + 1) << 5) | modified.getDate();
  const parts: Buffer[] = [];
  const directory: Buffer[] = [];
  let offset = 0;
  for (const file of files) {
    const name = Buffer.from(file.name, "ascii");
    const packed = deflateRawSync(file.data);
    // Shared by both headers: version needed, flags, method (8 = deflate), time, date, checksum, sizes, name and extra lengths.
    const fields = Buffer.alloc(26);
    fields.writeUInt16LE(20, 0);
    fields.writeUInt16LE(0, 2);
    fields.writeUInt16LE(8, 4);
    fields.writeUInt16LE(time, 6);
    fields.writeUInt16LE(date, 8);
    fields.writeUInt32LE(crc32(file.data), 10);
    fields.writeUInt32LE(packed.length, 14);
    fields.writeUInt32LE(file.data.length, 18);
    fields.writeUInt16LE(name.length, 22);
    fields.writeUInt16LE(0, 24);

    const local = Buffer.alloc(4);
    local.writeUInt32LE(0x04034b50, 0);
    parts.push(local, fields, name, packed);

    // Central entry: signature, version made by, the shared fields, then comment length, disk, attributes and where the file starts.
    const head = Buffer.alloc(6);
    head.writeUInt32LE(0x02014b50, 0);
    head.writeUInt16LE(20, 4);
    const tail = Buffer.alloc(14);
    tail.writeUInt32LE(offset, 10);
    directory.push(head, fields, tail, name);
    offset += 4 + fields.length + name.length + packed.length;
  }
  const directorySize = directory.reduce((sum, part) => sum + part.length, 0);
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0);
  end.writeUInt16LE(files.length, 8);
  end.writeUInt16LE(files.length, 10);
  end.writeUInt32LE(directorySize, 12);
  end.writeUInt32LE(offset, 16);
  return Buffer.concat([...parts, ...directory, end]);
}
