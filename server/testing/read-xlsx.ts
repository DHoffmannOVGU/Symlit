import { crc32, inflateRawSync } from "node:zlib";
import { parseXml, type XmlElement } from "@shared/xml";

/*
 * Reads back what server/services/xlsx.ts writes, for the tests: the files
 * of the zip, and the first worksheet as cells by reference ("B2").
 */

/** The files of a zip archive by name. Each file's checksum is verified. */
export function unzip(archive: Buffer): Map<string, Buffer> {
  const end = archive.lastIndexOf(Buffer.from([0x50, 0x4b, 0x05, 0x06]));
  if (end < 0) throw new Error("Not a zip archive");
  const count = archive.readUInt16LE(end + 10);
  const files = new Map<string, Buffer>();
  let entry = archive.readUInt32LE(end + 16);
  for (let index = 0; index < count; index++) {
    if (archive.readUInt32LE(entry) !== 0x02014b50) throw new Error("Broken zip directory");
    const method = archive.readUInt16LE(entry + 10);
    const checksum = archive.readUInt32LE(entry + 16);
    const packedSize = archive.readUInt32LE(entry + 20);
    const size = archive.readUInt32LE(entry + 24);
    const nameLength = archive.readUInt16LE(entry + 28);
    const extraLength = archive.readUInt16LE(entry + 30);
    const commentLength = archive.readUInt16LE(entry + 32);
    const local = archive.readUInt32LE(entry + 42);
    const name = archive.toString("utf8", entry + 46, entry + 46 + nameLength);
    if (archive.readUInt32LE(local) !== 0x04034b50) throw new Error(`Broken zip entry ${name}`);
    const start = local + 30 + archive.readUInt16LE(local + 26) + archive.readUInt16LE(local + 28);
    const packed = archive.subarray(start, start + packedSize);
    const data = method === 8 ? inflateRawSync(packed) : Buffer.from(packed);
    if (data.length !== size || crc32(data) !== checksum) throw new Error(`Checksum of ${name} does not match`);
    files.set(name, data);
    entry += 46 + nameLength + extraLength + commentLength;
  }
  return files;
}

export interface ReadWorksheet {
  name: string;
  /** Cell values by reference; an empty cell is absent. */
  cells: Map<string, string | number>;
  /** Merged ranges, e.g. "A2:A4". */
  merges: string[];
  rowCount: number;
  /** Every part of the workbook, parsed. */
  parts: Map<string, XmlElement>;
}

const child = (element: XmlElement, name: string) => element.children.find((entry) => entry.name === name);

export function readXlsx(file: Buffer | ArrayBuffer): ReadWorksheet {
  const files = unzip(Buffer.isBuffer(file) ? file : Buffer.from(file));
  const parts = new Map<string, XmlElement>();
  for (const [name, data] of files) parts.set(name, parseXml(data.toString("utf8")));
  const sheet = parts.get("xl/worksheets/sheet1.xml")!;
  const rows = child(sheet, "sheetData")!.children;
  const cells = new Map<string, string | number>();
  for (const row of rows) {
    for (const cell of row.children) {
      const value = child(cell, "v");
      const text = child(cell, "is");
      if (text) cells.set(cell.attributes.r, child(text, "t")!.text);
      else if (value) cells.set(cell.attributes.r, Number(value.text));
    }
  }
  return {
    name: child(parts.get("xl/workbook.xml")!, "sheets")!.children[0].attributes.name,
    cells,
    merges: (child(sheet, "mergeCells")?.children ?? []).map((entry) => entry.attributes.ref),
    rowCount: rows.length,
    parts,
  };
}
