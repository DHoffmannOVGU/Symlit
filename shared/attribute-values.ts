/**
 * How attribute values are stored and shown. Every value is stored as a
 * string; a multiselect attribute stores its chosen options as a JSON array
 * of strings (`["PLA","PETG"]`), so that an option may contain a comma.
 */
import { parseIsoDate } from "./value-comparison";

/** The options chosen in a multiselect value. Tolerates a plain or comma-separated string. */
export function parseMultiselectValue(value: unknown): string[] {
  const raw = value == null ? "" : String(value).trim();
  if (!raw) return [];
  if (raw.startsWith("[")) {
    try {
      const parsed: unknown = JSON.parse(raw);
      if (Array.isArray(parsed)) {
        return Array.from(new Set(parsed.map((item) => String(item).trim()).filter(Boolean)));
      }
    } catch {
      // Not JSON after all: read it as text below.
    }
  }
  return Array.from(new Set(raw.split(",").map((item) => item.trim()).filter(Boolean)));
}

/**
 * Stores chosen options, in the order of `options` when it is given (so the
 * value does not depend on the order they were ticked), dropping any that
 * are not among them.
 */
export function formatMultiselectValue(selected: string[], options?: string[]): string {
  const chosen = new Set(selected.map((item) => item.trim()).filter(Boolean));
  const ordered = options ? options.filter((option) => chosen.has(option)) : Array.from(chosen);
  return ordered.length ? JSON.stringify(ordered) : "";
}

/** A multiselect value with only the options that still exist. */
export const keepExistingOptions = (value: unknown, options: string[]) =>
  formatMultiselectValue(parseMultiselectValue(value), options);

/** An attribute's value as people read it: Yes/No, chosen options separated by commas. */
export function displayAttributeValue(attribute: { type?: string; value?: unknown }): string {
  const raw = attribute.value == null ? "" : String(attribute.value);
  if (attribute.type === "multiselect") return parseMultiselectValue(raw).join(", ");
  if (attribute.type === "boolean") return raw === "true" ? "Yes" : raw === "false" ? "No" : raw;
  return raw;
}

/**
 * The input a date is entered in: a date field, one with a time when the
 * stored value has a time of day (`2026-01-15T00:15`), or a text field when it
 * is anything a date field would show as empty (a time zone, an impossible
 * date), so that what formulas read can always be seen (#420).
 */
export function dateInputType(value: unknown): "date" | "datetime-local" | "text" {
  const raw = value == null ? "" : String(value).trim();
  if (raw === "") return "date";
  if (parseIsoDate(raw) === null) return "text";
  if (/^\d{4}-\d{2}-\d{2}$/.test(raw)) return "date";
  return /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(:\d{2}(\.\d{1,3})?)?$/.test(raw) ? "datetime-local" : "text";
}

/**
 * Why an entered value is not one its attribute can hold, or null when it
 * is fine (or empty): a list value that is not one of its options, a
 * multiselect option that does not exist, a date that is not a valid ISO
 * date (2030-13-45). A project file or an older
 * element can hold such values; the table and rules would otherwise read
 * them as something else, or as nothing (#150).
 */
export function invalidAttributeValue(attribute: { type?: string; value?: unknown; options?: unknown }): string | null {
  const raw = attribute.value == null ? "" : String(attribute.value).trim();
  if (!raw) return null;
  const options = Array.isArray(attribute.options)
    ? Array.from(new Set(attribute.options.map((option) => String(option).trim()).filter(Boolean)))
    : [];
  const listed = (values: string[]) => {
    const shown = values.slice(0, 6).join(", ");
    return values.length > 6 ? `${shown}, …` : shown;
  };
  if (attribute.type === "list") {
    if (options.length === 0 || options.includes(raw)) return null;
    return `holds "${raw}", which is not one of its options (${listed(options)})`;
  }
  if (attribute.type === "multiselect") {
    if (options.length === 0) return null;
    const unknown = parseMultiselectValue(raw).filter((option) => !options.includes(option));
    if (unknown.length === 0) return null;
    return `holds ${unknown.map((option) => `"${option}"`).join(", ")}, which ${unknown.length === 1 ? "is not one of its options" : "are not among its options"} (${listed(options)})`;
  }
  if (attribute.type === "date") {
    return parseIsoDate(raw) === null ? `holds "${raw}", which is not a valid date (write it as YYYY-MM-DD)` : null;
  }
  return null;
}
