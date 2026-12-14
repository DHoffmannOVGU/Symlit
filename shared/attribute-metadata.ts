/**
 * Metadata of an attribute (#54): where a value comes from and who entered
 * it, for traceability. A few common fields (source, author, domain) plus
 * any of the modeller's own, as key/value texts. Nothing calculates with
 * it; it travels with the attribute (project file, copies, the type's
 * attributes on new elements).
 */

export interface AttributeMetadataEntry {
  key: string;
  value: string;
}

/** Fields the metadata editor offers to start with. */
export const SUGGESTED_METADATA_KEYS = ["Source", "Author", "Domain"] as const;

/**
 * The entries as stored: trimmed, without empty ones, each key once
 * (case-insensitive; the first is kept). Lenient about what it reads, so
 * stored data of any shape gives a clean list.
 */
export function cleanMetadata(raw: unknown): AttributeMetadataEntry[] {
  if (!Array.isArray(raw)) return [];
  const seen = new Set<string>();
  const entries: AttributeMetadataEntry[] = [];
  for (const candidate of raw) {
    if (!candidate || typeof candidate !== "object") continue;
    const key = typeof candidate.key === "string" ? candidate.key.trim() : "";
    const value = typeof candidate.value === "string" ? candidate.value.trim() : "";
    if (!key || !value || seen.has(key.toLowerCase())) continue;
    seen.add(key.toLowerCase());
    entries.push({ key, value });
  }
  return entries;
}

/** The metadata as one line, for a tooltip or a table cell: "Source: DEA 2024 · Author: DH". */
export const metadataText = (raw: unknown) =>
  cleanMetadata(raw)
    .map((entry) => `${entry.key}: ${entry.value}`)
    .join(" · ");
