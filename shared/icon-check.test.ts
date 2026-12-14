import assert from "node:assert/strict";
import { createRequire } from "node:module";
import test from "node:test";
import { isLucideIconName, unknownIconIssues } from "./icon-check";
import { LUCIDE_ICON_NAMES_TEXT } from "./lucide-icon-names";

test("the icon names are those of the installed lucide-react (run script/lucide-icon-names.ts after updating it)", () => {
  const lucide = createRequire(import.meta.url)("lucide-react") as Record<string, unknown> & { icons: Record<string, unknown> };
  const listed = new Set(LUCIDE_ICON_NAMES_TEXT.split(/\s+/).filter(Boolean));
  for (const name of Object.keys(lucide.icons)) assert.ok(listed.has(name), `${name} is missing`);
  for (const name of Array.from(listed)) assert.ok(name in lucide, `${name} is not in lucide-react`);
});

test("Lucide names, their aliases and spellings lucide-react knows are icons", () => {
  for (const name of ["Rocket", "Code2", "Satellite", "LucideRocket", "RocketIcon", "CookingPot"]) assert.ok(isLucideIconName(name), name);
  for (const name of ["Satelite", "rocket", "cooking-pot", "Icon", ""]) assert.ok(!isLucideIconName(name), name);
});

test("an icon an element cannot show is reported once, with the elements that name it (#57)", () => {
  const node = (id: string, icon?: string) => ({ id, data: { label: id, ...(icon === undefined ? {} : { icon }) } });
  const issues = unknownIconIssues(
    [node("E1", "Satelite"), node("E2", "Satelite"), node("E3", "Rocket"), node("E4"), node("E5", "custom:nosuch"), node("E6", "custom:tank1")],
    new Set(["tank1"]),
  );
  assert.deepEqual(
    issues.map((issue) => [issue.id, issue.relatedNodeIds, issue.message]),
    [
      [
        "E1",
        ["E1", "E2"],
        '2 elements (E1, E2) name the icon "Satelite", which is not a Lucide icon name (names are written like CookingPot, see lucide.dev/icons), and show the default box instead. Choose an icon in the icon picker (Styling).',
      ],
      [
        "E5",
        undefined,
        'E5 names the custom symbol "custom:nosuch", which this project and its metamodels do not have, and shows the default box instead. Choose an icon in the icon picker (Styling).',
      ],
    ],
  );
});
