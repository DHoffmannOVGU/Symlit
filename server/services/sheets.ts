import ExcelJS from "exceljs";
import { graphFromFlows, linkRelationships, withCalculatedValues } from "@shared/related-formula";
import type { Project } from "@shared/schema";
import { buildSheetTable, readProjectSheets, type AvailableSheet, type Sheet, type SheetTable } from "@shared/sheets";
import { storage } from "../storage";
import { metamodelKnowledge } from "./relationship-links";

/*
 * Sheets (shared/sheets.ts) as a project shows them: its own and those of the
 * metamodels it builds on, filled in from the project as saved.
 */

export class SheetNotFoundError extends Error {
  constructor() {
    super("Sheet not found");
  }
}

/** The sheets a project can show: its own first, then its metamodels', each metamodel once. */
export async function availableSheets(project: Project): Promise<AvailableSheet[]> {
  const sheets: AvailableSheet[] = readProjectSheets(project.sheets).map((sheet) => ({
    ...sheet,
    projectId: project.id,
    projectName: project.name,
    own: true,
  }));
  const seen = new Set<number>([project.id]);
  const queue = [...((project.referencedMetamodels as number[] | null) ?? [])];
  while (queue.length > 0) {
    const id = queue.shift()!;
    if (seen.has(id)) continue;
    seen.add(id);
    const metamodel = await storage.getProject(id);
    if (!metamodel || metamodel.projectType !== "metamodel") continue;
    for (const sheet of readProjectSheets(metamodel.sheets)) {
      sheets.push({ ...sheet, projectId: metamodel.id, projectName: metamodel.name, own: false });
    }
    queue.push(...((metamodel.referencedMetamodels as number[] | null) ?? []));
  }
  return sheets;
}

/**
 * A sheet filled in from a project. `definedBy` tells two sheets of the same
 * id apart (a duplicated metamodel keeps its sheets' ids).
 */
export async function projectSheetTable(projectId: number, sheetId: string, definedBy?: number): Promise<SheetTable> {
  const project = await storage.getProject(projectId);
  if (!project) throw new Error("Project not found");
  const sheet = (await availableSheets(project)).find(
    (candidate) => candidate.id === sheetId && (definedBy === undefined || candidate.projectId === definedBy),
  );
  if (!sheet) throw new SheetNotFoundError();
  return fillSheet(projectId, sheet);
}

/** Any sheet filled in from a project as saved, over all its diagrams, with its values calculated. */
export async function fillSheet(projectId: number, sheet: Sheet): Promise<SheetTable> {
  const data = await storage.getProjectExportData(projectId);
  const knowledge = await metamodelKnowledge((data.project.referencedMetamodels as number[] | null) ?? []);
  const views = data.project.projectType === "instance" ? withCalculatedValues(data.views, knowledge) : data.views;
  const graph = linkRelationships(graphFromFlows(views), knowledge.relations, knowledge.parentMap, knowledge.typeNames, knowledge.sameAs);
  return buildSheetTable(sheet, graph);
}

/** A worksheet name Excel accepts: at most 31 characters, none of \ / ? * [ ] : */
const worksheetName = (name: string) => name.replace(/[\\/?*[\]:]/g, " ").trim().slice(0, 31) || "Sheet";

const LEVEL_FILLS = ["FFE2E8F0", "FFF1F5F9"];
const THIN = { style: "thin" as const, color: { argb: "FF94A3B8" } };

/**
 * A text that a spreadsheet would run as a formula is written as text all
 * the same: ExcelJS stores strings as strings, so `=1+1` stays what it says.
 */
export async function sheetTableXlsx(table: SheetTable, projectName: string): Promise<Buffer> {
  const workbook = new ExcelJS.Workbook();
  workbook.creator = "Symlit";
  workbook.title = `${table.name}: ${projectName}`;
  const worksheet = workbook.addWorksheet(worksheetName(table.name), { views: [{ state: "frozen", ySplit: 1 }] });

  worksheet.addRow(table.columns.map((column) => column.header));
  for (const row of table.rows) {
    worksheet.addRow(row.map((cell) => (cell ? (cell.number ?? cell.text) : null)));
  }
  table.rows.forEach((row, rowIndex) => {
    row.forEach((cell, columnIndex) => {
      // Row 1 is the heading; cells count from 1.
      if (cell && cell.rowSpan > 1) worksheet.mergeCells(rowIndex + 2, columnIndex + 1, rowIndex + 1 + cell.rowSpan, columnIndex + 1);
    });
  });

  table.columns.forEach((column, index) => {
    const texts = [column.header, ...table.rows.map((row) => row[index]?.text ?? "")];
    const longest = Math.max(...texts.map((text) => Math.max(...text.split("\n").map((line) => line.length))));
    worksheet.getColumn(index + 1).width = Math.min(48, Math.max(6, longest + 2));
  });
  worksheet.eachRow((row, rowNumber) => {
    row.eachCell({ includeEmpty: true }, (cell, columnNumber) => {
      cell.alignment = { vertical: "top", wrapText: true };
      cell.border = { top: THIN, left: THIN, bottom: THIN, right: THIN };
      if (rowNumber === 1) {
        cell.font = { bold: true };
        cell.fill = {
          type: "pattern",
          pattern: "solid",
          fgColor: { argb: LEVEL_FILLS[(table.columns[columnNumber - 1]?.level ?? 0) % LEVEL_FILLS.length] },
        };
      }
    });
  });
  if (table.columns.length > 0) {
    worksheet.autoFilter = { from: { row: 1, column: 1 }, to: { row: 1, column: table.columns.length } };
  }
  return Buffer.from(await workbook.xlsx.writeBuffer());
}
