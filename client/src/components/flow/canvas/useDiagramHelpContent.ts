import { useMemo } from "react";
import { FORMULA_FUNCTIONS } from "@shared/formula";
import type { ProjectType } from "@shared/schema";

type HelpItem = {
  key: string;
  description: string;
};

export type DiagramHelpContent = {
  title: string;
  description: string;
  /** What the words used everywhere mean; read before the shortcuts (#610). */
  words: string[];
  shortcuts: HelpItem[];
  functions: string[];
  /** How calculated attributes work; shown where elements and types have attributes. */
  formulas?: string[];
};

/** Calculated attributes (Derived Formula), the same in metamodels and models. */
const FORMULAS: string[] = [
  "An attribute of the kind Derived Formula is calculated from other attributes of the same element, for example [print time] * [machine rate].",
  "A formula uses numbers (with a point: 0.5), + - * /, ^ for a power (1.4922 * [MCU] ^ 0.6859), parentheses and minus signs (2 * -3). Other attributes go in square brackets, by name; typing [ offers them.",
  `Functions take values separated by commas, for example max([price], 10) or round([mass] / 7, 1): ${Object.values(
    FORMULA_FUNCTIONS,
  )
    .map((fn) => `${fn.signature}, ${fn.description}`)
    .join("; ")}. They work on the attributes of the same element, not across elements.`,
  'if(condition, a, b) gives a when the element meets the condition, else b. The condition is written as after where: if([shape] = "ring", 1, 2). That is how a choice, yes/no or multiselect value enters a calculation; count([zones]) counts the options chosen in a multiselect. lowest([consumption]) and highest([consumption]) read the bounds of a Number’s range, for a best or worst case. Its values can also be texts, which the formula then gives: if([hardness] < 8.4, "soft", "hard").',
  "A date counts in days: [end] - [start] is a duration. A date plus or minus days is a date, shown and stored as one: [brew date] + [lead time] / 24.",
  "An attribute of the kind Lookup table holds rows to look up, the first line naming the columns, cells separated by ; or pasted from a spreadsheet. lookup([AP table], [severity], [occurrence], [detection]) gives the next column of the first row that matches (a cell can be a number, a range such as 9..10 or >= 7, a text, or * for any); interpolate([heating curve], [outdoor temperature]) reads a curve between its points, and interpolate([COP map], x, y) a grid. step([day], time in h, \"price\") keeps a row until the next one starts; a column's name in quotes at the end picks one of several values.",
  "A formula can use another calculated attribute, so a calculation can be built up in steps. It cannot use itself, directly or in a circle.",
  "When an attribute it uses has no value yet, or it would divide by zero, the result is not calculated yet: it stays empty, and nothing is blocked.",
  "Results follow their inputs wherever those are edited: in the element's editor, in the table, and for a new element of a type.",
  "A formula calculates with the numbers alone and does not convert units: grams to kilograms is a division by 1000 in the formula. Validate names units that do not fit.",
  "A formula defined on a type is copied to each new element, which calculates with its own values. Changing the formula on the type later does not reach existing elements.",
  'An attribute of the kind Related Formula is calculated over the elements this one is related to: count, sum, avg, min, max, list (the different values, also texts) or only (the one value they share), followed by the relationship, for example sum([mass] of "consists of"), count(of incoming "feeds"), list([country] of "made by") or count(of all). A where keeps some of them: where [status] = "released" and [mass] > 1, or type = "Pump", name contains "valve", [notes] is set.',
  "Like a Derived Formula, a Related Formula follows renamed attributes and relationships. Inside an aggregate this holds for attributes the related elements share because they got them from one type, and for relationships of the metamodel; anything else is matched by name, and the editor says so.",
  "A Related Formula looks one step along the relationships, in all diagrams of the project; each related element counts once. For a total over several levels, let it read the related elements' own Related Formula: [mass] + sum([total mass] of \"consists of\").",
  'What stands behind an element, such as all that stops when it fails: open it and choose Everything behind it. In a formula, along instead of of goes on over any number of steps and takes each element once: count(along all outgoing), list([name] along "feeds"), or in a rule any along incoming "feeds" has [nitrate] > 50.',
  'An element drawn once can stand for many: a number attribute named quantity on the relationship to its whole says how many (×116). In a formula, instances is that number, so a sum over any other relationship can count them all: sum([power] * instances of "cools").',
  "Over no related elements, count and sum give 0 and avg, min and max are not calculated yet. Related elements without the attribute do not take part; one whose value is still empty makes the result not calculated yet. ifempty(x, default) gives a default instead: ifempty(max([end] of incoming \"followed by\"), 0). It does not when a related element's calculated value cannot be calculated, so a chain stays empty after a gap.",
  "Model rules can test a calculated value like any other, for example margin is less than 0.",
];

const WORDS: string[] = [
  "A type is a kind of thing, such as Pump. Types are defined in a metamodel.",
  "An element is one thing, such as pump P-101. Elements are drawn in a model, each made from a type.",
  "An attribute is something known about it, such as its mass. A type says which attributes its elements have; each element has its own values.",
];

/** How model rules are written: the same in metamodels and models. */
const RULES =
  'A model rule is a line of text, or the same built with the lists of the rules panel: for a type where a condition, for example for Drone where [range] < 15. Both sides of a comparison can be values or calculations, also over related elements: [price] < [total cost], count(of "consists of") < 2. Related elements are checked with any of, all of or none of: none of incoming "executes", all of "consists of" have [status] = "released". Relationships count from all diagrams of the project, and rules follow renamed attributes, relationships and types.';

export function useDiagramHelpContent(
  projectType: ProjectType,
): DiagramHelpContent {
  return useMemo(() => {
    // The same on every canvas; kept in one list so the editors cannot drift apart.
    const editing: HelpItem[] = [
      { key: "Ctrl/Cmd + S", description: "Save at once. The diagram also saves itself a moment after each change." },
      { key: "Ctrl/Cmd + Z", description: "Undo. Add Shift (or use Ctrl + Y) to redo." },
      { key: "Ctrl/Cmd + C / V", description: "Copy and paste the selected elements." },
      { key: "Ctrl/Cmd + D", description: "Duplicate the selected elements." },
      { key: "Ctrl/Cmd + A", description: "Select all elements of the diagram." },
      { key: "F2", description: "Rename the selected element on its card (Enter confirms, Esc cancels)." },
      { key: "Delete / Backspace", description: "Delete the selected elements or relationships." },
      { key: "Double-click", description: "Open the editor of an element, with its name ready to be typed over, or of a relationship." },
      { key: "Shift + drag", description: "Select several elements with a box. Ctrl/Cmd-click adds one at a time." },
      { key: "Drag from a side handle", description: "Draw a relationship to another element, or onto empty canvas to create one there." },
      { key: "Drag a selected line's end", description: "Attach the relationship to another element, or move where it meets its own." },
      { key: "Esc", description: "Close a menu or dialog." },
    ];

    if (projectType === "metamodel") {
      return {
        title: "Help: metamodels",
        description: "A metamodel defines the types and relationships that models can be built from.",
        words: WORDS,
        shortcuts: editing,
        functions: [
          "Add elements tab: click a kind to place a new type in a free spot, or drag it to where you want it.",
          "Double-click a type to give it attributes and a style; elements of that type start from both.",
          "Relationships between types define which relationships are allowed between their elements.",
          "Model rules tag elements or report issues when a condition holds; Validate runs them.",
          RULES,
        ],
        formulas: FORMULAS,
      };
    }

    return {
      title: "Help: models",
      description: "A model is built from elements typed by the metamodels it references.",
      words: WORDS,
      shortcuts: editing,
      functions: [
        "Add elements tab: click a type to place an element of it, or drag it to where you want it. Search finds types across all referenced metamodels.",
        "Double-click an element to set its attribute values; the definition of an attribute opens in its own editor.",
        "Validate checks elements and relationships against the metamodel and your model rules, and lists what to fix.",
        RULES,
        "Select two or more elements to align them or to save them as a reusable pattern.",
        "Drag a pattern from the sidebar onto an element to use that element for the pattern's slot it fits; with one element selected, Complete with pattern does the same.",
        "Update from pattern reviews what changed in a pattern since its copies here were inserted; your own edits to a copy stay unless you tick a change.",
        "When an element's type brings content along (for example a PLC its security requirements), its panel offers Add …; the content goes into the diagram the type names.",
        "Patterns with options ask which options to take when inserted; only the matching elements are copied.",
      ],
      formulas: FORMULAS,
    };
  }, [projectType]);
}
