import { test } from "node:test";
import assert from "node:assert/strict";
import { ELEMENT_KINDS, elementKindStyle } from "./element-kinds";
import { BASE_INSTANCE_TYPE_ITEMS, getDefaultNodeStyle } from "@/components/layout/sidebar/SidebarConstants";

// The built-in types' ids are stored in project files (typeId), and the colours and icons are
// what every existing diagram shows: they must not drift.
test("the built-in kinds keep their ids, names, icons and colours", () => {
  assert.deepEqual(
    ELEMENT_KINDS.map((kind) => [kind.id, kind.builtInTypeId, kind.label, kind.iconName, kind.color]),
    [
      ["partdef", "__default_part__", "Object", "Box", "#22c55e"],
      ["actiondef", "__default_action__", "Behavior", "Zap", "#f59e0b"],
      ["concerndef", "__default_concern__", "Concern", "Shield", "#a855f7"],
      ["agentdef", "__default_agent__", "Performer", "Bot", "#0ea5e9"],
      ["requirementdef", "__default_requirement__", "Need", "BadgeCheck", "#14b8a6"],
      ["eventdef", "__default_event__", "Event", "Radio", "#ec4899"],
      ["capabilitydef", "__default_capability__", "Capability", "Gem", "#6366f1"],
      ["measuredef", "__default_measure__", "Measure", "Gauge", "#ea580c"],
      ["interfacedef", "__default_interface__", "Interface", "Plug", "#64748b"],
    ],
  );
  assert.equal(BASE_INSTANCE_TYPE_ITEMS[0].description, "Generic structural type.");
  assert.equal(BASE_INSTANCE_TYPE_ITEMS[1].description, "Generic behavior type.");
});

test("an unknown or missing kind is styled as an Object", () => {
  assert.deepEqual(elementKindStyle("part"), { icon: "Box", color: "#22c55e" });
  assert.deepEqual(elementKindStyle(undefined), { icon: "Box", color: "#22c55e" });
  assert.deepEqual(elementKindStyle("measuredef"), { icon: "Gauge", color: "#ea580c" });
});

test("the sidebar also recognises a kind by its type's name", () => {
  assert.deepEqual(getDefaultNodeStyle("partdef", "Behavior"), { iconName: "Zap", color: "#f59e0b" });
  assert.deepEqual(getDefaultNodeStyle(undefined, "Requirement"), { iconName: "BadgeCheck", color: "#14b8a6" });
  assert.deepEqual(getDefaultNodeStyle("eventdef"), { iconName: "Radio", color: "#ec4899" });
  assert.deepEqual(getDefaultNodeStyle("partdef", "Object"), { iconName: "Box", color: "#22c55e" });
});
