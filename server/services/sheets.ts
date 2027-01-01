import { readBalanceSpaces } from "@shared/balance-spaces";
import { graphFromFlows, linkRelationships, withCalculatedValues } from "@shared/related-formula";
import type { Project } from "@shared/schema";
import { buildSheetTable, leftOutText, readProjectSheets, type AvailableSheet, type Sheet, type SheetTable } from "@shared/sheets";
import { NotFoundError } from "../errors";
import { storage } from "../storage";
import { metamodelKnowledge } from "./relationship-links";
import { writeXlsx } from "./xlsx";

/*
 * Sheets (shared/sheets.ts) as a project shows them: its own and those of the
 * metamodels it builds on, filled in from the project as saved.
 */

export class SheetNotFoundError extends NotFoundError {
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
  if (!project) throw new NotFoundError("Project not found");
  const sheet = (await availableSheets(project)).find(
    (candidate) => candidate.id === sheetId && (definedBy === undefined || candidate.projectId === definedBy),
  );
  if (!sheet) throw new SheetNotFoundError();
  return fillSheet(projectId, sheet);
}

/** Any sheet filled in from a project as saved, over all its diagrams, with its values calculated. */
export async function fillSheet(projectId: number, sheet: Sheet): Promise<SheetTable> {
  const data = await storage.getProjectExportData(projectId);
  const knowledge = await metamodelKnowledge((data.project.referencedMetamodels as number[] | null) ?? [], data.project.valueLists);
  const spaces = readBalanceSpaces(data.project.balanceSpaces);
  const views = data.project.projectType === "instance" ? withCalculatedValues(data.views, knowledge, spaces) : data.views;
  const graph = linkRelationships({ ...graphFromFlows(views), spaces }, knowledge.relations, knowledge.parentMap, knowledge.typeNames, knowledge.sameAs, knowledge.lists, knowledge.interfaceTypes);
  const table = buildSheetTable(sheet, graph, {
    relationNames: knowledge.relations.map((relation) => relation.label),
    attributeNames: knowledge.attributeNames,
  });
  return { ...table, shownIn: diagramsOf(table, data.views) };
}

/** The diagrams that show each element a sheet names, in the project's order. */
function diagramsOf(table: SheetTable, views: Array<{ id: number; nodes: Array<{ id: string }> }>): Record<string, number[]> {
  const shownIn: Record<string, number[]> = Object.create(null);
  for (const row of table.rows) for (const cell of row) if (cell?.elementId) shownIn[cell.elementId] = [];
  for (const { elements } of table.leftOut) for (const { id } of elements) shownIn[id] = [];
  for (const view of views) for (const { id } of view.nodes) shownIn[id]?.push(view.id);
  return shownIn;
}

const LEVEL_FILLS = ["E2E8F0", "F1F5F9"];

/**
 * The table as an Excel workbook, as the sheet shows it: a cell that covers
 * several rows is merged. A text that a spreadsheet would run as a formula
 * is written as text all the same, so `=1+1` stays what it says. What the
 * sheet leaves out is listed under the table, for whoever gets only the file.
 */
export async function sheetTableXlsx(table: SheetTable, projectName: string): Promise<Buffer> {
  return writeXlsx({
    sheetName: table.name,
    title: `${table.name}: ${projectName}`,
    creator: "Symlit",
    borderColor: "94A3B8",
    headings: table.columns.map((column, index) => {
      const texts = [column.header, ...table.rows.map((row) => row[index]?.text ?? "")];
      const longest = Math.max(...texts.map((text) => Math.max(...text.split("\n").map((line) => line.length))));
      return {
        text: column.header,
        fill: LEVEL_FILLS[(column.level ?? 0) % LEVEL_FILLS.length],
        width: Math.min(48, Math.max(6, longest + 2)),
      };
    }),
    rows: table.rows.map((row) => row.map((cell) => (cell ? (cell.number ?? cell.text) : null))),
    merges: table.rows.flatMap((row, rowIndex) =>
      row.flatMap((cell, column) => (cell && cell.rowSpan > 1 ? [{ row: rowIndex, column, rowSpan: cell.rowSpan }] : [])),
    ),
    notes: table.leftOut.flatMap((entry) => [
      leftOutText(table, entry),
      ...entry.elements.map((element) => element.name || "an unnamed element"),
    ]),
  });
}
