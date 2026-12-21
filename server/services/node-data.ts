import { nodes } from "@shared/schema";
import { sql } from "drizzle-orm";
import type { db } from "../db";
import { chunks } from "./chunks";

/**
 * Sets the stored data of these elements: one statement per chunk instead of
 * one per element, since a type's changed formula can reach thousands (#280).
 */
export async function setNodesData(writer: Pick<typeof db, "execute">, rows: Array<{ id: string; data: unknown }>) {
  for (const chunk of chunks(rows)) {
    const values = sql.join(
      chunk.map((row) => sql`(${row.id}, ${JSON.stringify(row.data)}::jsonb)`),
      sql`, `,
    );
    await writer.execute(
      sql`update ${nodes} set data = changed.data from (values ${values}) as changed(id, data) where ${nodes.id} = changed.id`,
    );
  }
}
