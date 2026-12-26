import assert from "node:assert/strict";
import test from "node:test";
import { getTableColumns, type Table } from "drizzle-orm";
import { z } from "zod";
import { projects, views } from "./schema";
import { insertProjectSchema, insertViewSchema } from "./contracts";

// The input schemas in contracts.ts are written by hand so the browser bundle
// does not include drizzle. These checks keep them in line with the tables.

/**
 * What a table takes on insert, read from its columns: a column must be
 * given when it is not null and has no default, and may be null when the
 * table allows it.
 */
function insertable(table: Table, omitted: string[], narrowed: Record<string, { nullable: boolean }> = {}) {
  return Object.entries(getTableColumns(table))
    .filter(([key]) => !omitted.includes(key))
    .map(([key, column]) => ({
      key,
      optional: !column.notNull || column.hasDefault,
      nullable: !column.notNull,
      ...narrowed[key],
    }));
}

// The JSON columns and the project type are narrower in the input than in
// the table: of these only the metamodel setup may be sent as null.
const projectColumns = insertable(projects, ["id", "createdAt", "updatedAt", "shareToken", "linkGroup"], {
  projectType: { nullable: false },
  referencedMetamodels: { nullable: false },
  metamodelSetup: { nullable: true },
  symbols: { nullable: false },
  sheets: { nullable: false },
  balanceSpaces: { nullable: false },
});
const viewColumns = insertable(views, ["id", "createdAt", "viewType"], { modelRules: { nullable: false } });

test("project input covers exactly the insertable project columns", () => {
  assert.deepEqual(Object.keys(insertProjectSchema.shape).sort(), projectColumns.map((column) => column.key).sort());
});

test("view input covers exactly the insertable view columns", () => {
  assert.deepEqual(Object.keys(insertViewSchema.shape).sort(), viewColumns.map((column) => column.key).sort());
});

test("inputs are accepted and refused as the tables would", () => {
  const cases: Array<[z.ZodTypeAny, unknown, boolean]> = [
    [insertProjectSchema, { userId: 1, name: "P" }, true],
    [insertProjectSchema, { userId: 1, name: "P", description: null, templateId: null, metamodelSetup: null }, true],
    [insertProjectSchema, { userId: 1.5, name: "P" }, false],
    [insertProjectSchema, { userId: 1 }, false],
    [insertProjectSchema, { userId: 1, name: "P", projectType: "other" }, false],
    [insertViewSchema, { projectId: 1, name: "V", modelRules: [] }, true],
    [insertViewSchema, { projectId: 1, name: 5 }, false],
  ];
  for (const [schema, input, accepted] of cases) {
    assert.equal(schema.safeParse(input).success, accepted, JSON.stringify(input));
  }
});

test("hand-written schemas agree with the tables on required, optional and nullable columns", () => {
  const pairs: Array<[z.ZodObject<z.ZodRawShape>, typeof projectColumns]> = [
    [insertProjectSchema, projectColumns],
    [insertViewSchema, viewColumns],
  ];
  for (const [manual, columns] of pairs) {
    for (const column of columns) {
      const field = manual.shape[column.key];
      assert.equal(field.isOptional(), column.optional, `${column.key}: optional`);
      assert.equal(field.isNullable(), column.nullable, `${column.key}: nullable`);
    }
  }
});
