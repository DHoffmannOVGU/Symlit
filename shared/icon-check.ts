/**
 * Icons an element names that it cannot show (#57): a misspelt Lucide name,
 * or a custom symbol (`custom:<id>`) the project and its metamodels do not
 * have. Such an element shows the default box, so Validate says so.
 */
import { LUCIDE_ICON_NAMES_TEXT } from "./lucide-icon-names";
import { symbolIdOf } from "./symbols";
import type { ValidationIssue } from "./model-validation";

let lucideNames: Set<string> | null = null;

/** Whether `name` is a Lucide icon (`LucideRocket` and `RocketIcon` are `Rocket`, as lucide-react has them). */
export function isLucideIconName(name: string): boolean {
  lucideNames ??= new Set(LUCIDE_ICON_NAMES_TEXT.split(/\s+/).filter(Boolean));
  if (lucideNames.has(name)) return true;
  if (name.startsWith("Lucide") && lucideNames.has(name.slice("Lucide".length))) return true;
  return name.endsWith("Icon") && lucideNames.has(name.slice(0, -"Icon".length));
}

type IconHolder = { id: string; data?: unknown };

/**
 * One issue per icon name that cannot be shown, naming the elements (or
 * types) that use it. `symbolIds`: the custom symbols the project can show,
 * its own and its metamodels'.
 */
export function unknownIconIssues(nodes: Iterable<IconHolder>, symbolIds: ReadonlySet<string>): ValidationIssue[] {
  const groups = new Map<string, { ids: string[]; names: string[] }>();
  for (const node of Array.from(nodes)) {
    const data = (node.data ?? {}) as { icon?: unknown; label?: unknown };
    const icon = typeof data.icon === "string" ? data.icon.trim() : "";
    if (!icon) continue;
    const symbolId = symbolIdOf(icon);
    if (symbolId ? symbolIds.has(symbolId) : isLucideIconName(icon)) continue;
    const group = groups.get(icon) ?? { ids: [], names: [] };
    group.ids.push(node.id);
    group.names.push(typeof data.label === "string" && data.label.trim() ? data.label.trim() : "an element");
    groups.set(icon, group);
  }
  const LISTED = 5;
  return Array.from(groups.entries()).map(([icon, group]) => {
    const count = group.ids.length;
    const listed = group.names.slice(0, LISTED).join(", ") + (count > LISTED ? ` and ${count - LISTED} more` : "");
    const who = count === 1 ? listed : `${count} elements (${listed})`;
    const what = symbolIdOf(icon)
      ? `the custom symbol "${icon}", which this project and its metamodels do not have`
      : `the icon "${icon}", which is not a Lucide icon name (names are written like CookingPot, see lucide.dev/icons)`;
    return {
      type: "node" as const,
      id: group.ids[0],
      message: `${who} ${count === 1 ? "names" : "name"} ${what}, and ${count === 1 ? "shows" : "show"} the default box instead. Choose an icon in the icon picker (Styling).`,
      ...(count > 1 ? { relatedNodeIds: group.ids } : {}),
    };
  });
}
