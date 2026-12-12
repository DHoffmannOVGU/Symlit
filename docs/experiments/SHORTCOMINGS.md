# Shortcomings register

Shortcomings found by the modelling runs in [runs/](runs/). Each run adds new entries, and for
entries already listed it adds its run to **Seen in** instead of a new entry. An entry closes
when a change fixes it: set **Status** to `fixed (#PR)`.

Severity: **high** gives wrong results silently or blocks a modelling need. **medium** needs a
workaround. **low** is a nuisance.

| ID | Area | Shortcoming | Severity | Seen in | Status |
|---|---|---|---|---|---|
| S-001 | Modelling / diagram | Many identical instances (165 turbines) each need their own element and relationships. There is no quantity or array element, no collapse or grouping, and no per-relationship-type label hiding, so the diagram becomes a hairball. | high | run 1 | open |
| S-002 | Rules / formulas | Dates cannot be compared: `[date] > "2022-01-01"` is always false, without a warning (`shared/value-comparison.ts` compares numbers and text only). There is no date arithmetic (durations). | high | run 1, run 2 | open |
| S-003 | Server API | `POST /api/views/:id/validate` does not evaluate model rules (0 issues where the UI shows 2). `GET /api/projects/:id/graph` returns no calculated values. Headless or CI checking of a model is impossible. Only the elements CSV export calculates. | high | run 1, run 2 | open |
| S-004 | Data integrity | A typed element without its type's attributes, for example from an import, is not filled from its type. Formulas skip it silently (1,312 MW instead of 1,320 MW). Validate does not report a missing attribute. | high | run 1, run 2 | open |
| S-005 | Rules | `for <supertype>` does not match subtypes (backlog: Model rules, next steps). Real case: *Heavy lift* on Offshore platform missed the Offshore substation. | medium | run 1, run 2 | open (in backlog) |
| S-006 | Data provenance | An attribute value has no source, confidence or "assumed/derived" flag. Conflicting public figures can only be noted in free text. A `source` attribute had to be added to every type by hand. | medium | run 1, run 2 | open |
| S-007 | Attribute kinds | There is no range or tolerance value (min..max, ±). Values such as "monopile length 60–78 m" cannot be entered as numbers. | medium | run 1 | open |
| S-008 | Formulas / units | Units are labels only. Formulas do no unit conversion or checking (MW·h → GWh by hand), so a wrong conversion goes unnoticed. | medium | run 1, run 2 | open |
| S-009 | Import | Unknown icon names (only bundled lucide icons work) are accepted silently and shown as the default cube. The import gives no warning, and there is no list of valid names for file authors. | low | run 1, run 2 | open |
| S-010 | Import | Re-importing a file duplicates its metamodels, named "(imported)" (backlog: Import matches nothing that exists). | low | run 1, run 2 | open (in backlog) |
| S-011 | Table view | The table shows the union of all types' attribute columns (38 for 15 types). There is no per-type table or column chooser. | low | run 1, run 2 | open |
| S-012 | Metamodel | A relationship cannot target several unrelated types (no union or "any of" target). The workaround is an artificial supertype or reusing a wrong relationship. | low | run 1 | open |
| S-013 | Validation | Multiplicity is checked per diagram: an element shown in several diagrams gets "needs at least 1" errors in each diagram that does not show the relationship (10 false errors in run 2), while formulas and rules count all diagrams. Validate only checks the open diagram; the model cannot be validated as a whole. | high | run 2 | open |
| S-014 | Behaviour | Behavior and Event types have no behavioural semantics: no sequence or flow relationship, start or end, decision or merge, guard, or swimlane per performer. A process has to be an association like `followed by` with a share attribute, and the diagram does not read as a flow. | high | run 2 | open |
| S-015 | Formulas | A loop in a recursive Related Formula (a 5 % rework or re-attendance path) silently empties the value for every element upstream and for everything built on it. Rules on those values stop firing, and Validate reports nothing. There is no iterative (fixed point or Markov) evaluation. | high | run 2 | open |
| S-016 | Export | XMI export drops relationship attribute values: the Ecore defines the link class (for example `CareStepFollowedByLink` with `share`), but the XMI writes plain references only, and the "left out" comment does not count them. | medium | run 2 | open |
| S-017 | Attribute kinds | There are no distributions or percentiles, and nothing is simulated. Time-based standards (a share of patients under 4 h) cannot be computed. Means look fine while the tail breaches. Related to S-007. | medium | run 2 | open |
| S-018 | Diagram | Relationship attribute values (the share on `followed by`) are not shown on the line. Branch shares can only be read by opening each relationship. | low | run 2 | open |
| S-019 | UI text | Calculated values are shown unrounded (`11.666667 patients/h`, `225.3585 min`). There is no display precision per attribute, and `round()` changes the value itself. The rules panel reads "Then report a error". | low | run 2 | open |
| S-020 | Metamodel / Same as | Same as has no effect in models: a rule `for Staff member` does not match Nurse team elements. A correspondence cannot carry a conversion (only a note), and there is no "one of these is many of those" match (a team vs one person). | low | run 2 | open |
| S-021 | Export | Ecore export nests a referenced metamodel as a sub-package of each metamodel that uses it, with its own nsURI. The same shared metamodel, exported through two metamodels, becomes two unrelated packages in EMF. | low | run 2 | open |
| S-022 | Patterns | An inserted pattern copies its labels verbatim. The model then has two elements named "Majors", nothing warns about duplicate names, and rule messages ("Majors matches this condition") become ambiguous. Filling `{name}` on insert is in open PR #41. | low | run 2 | open |
