# Shortcomings register

Shortcomings found by the modelling runs in [runs/](runs/). Each run adds new entries, and for
entries already listed it adds its run to **Seen in** instead of a new entry. An entry closes
when a change fixes it: set **Status** to `fixed (#PR)`.

Severity: **high** gives wrong results silently or blocks a modelling need. **medium** needs a
workaround. **low** is a nuisance.

| ID | Area | Shortcoming | Severity | Seen in | Status |
|---|---|---|---|---|---|
| S-001 | Modelling / diagram | Many identical instances (165 turbines) each need their own element and relationships. There is no quantity or array element, no collapse or grouping, and no per-relationship-type label hiding, so the diagram becomes a hairball. | high | run 1 | open |
| S-002 | Rules / formulas | Dates cannot be compared: `[date] > "2022-01-01"` is always false, without a warning (`shared/value-comparison.ts` compares numbers and text only). There is no date arithmetic (durations). | high | run 1 | open |
| S-003 | Server API | `POST /api/views/:id/validate` does not evaluate model rules (0 issues where the UI shows 2). `GET /api/projects/:id/graph` returns no calculated values. Headless or CI checking of a model is impossible. Only the elements CSV export calculates. | high | run 1 | open |
| S-004 | Data integrity | A typed element without its type's attributes, for example from an import, is not filled from its type. Formulas skip it silently (1,312 MW instead of 1,320 MW). Validate does not report a missing attribute. | high | run 1 | open |
| S-005 | Rules | `for <supertype>` does not match subtypes (backlog: Model rules, next steps). Real case: *Heavy lift* on Offshore platform missed the Offshore substation. | medium | run 1 | open (in backlog) |
| S-006 | Data provenance | An attribute value has no source, confidence or "assumed/derived" flag. Conflicting public figures can only be noted in free text. A `source` attribute had to be added to every type by hand. | medium | run 1 | open |
| S-007 | Attribute kinds | There is no range or tolerance value (min..max, ±). Values such as "monopile length 60–78 m" cannot be entered as numbers. | medium | run 1 | open |
| S-008 | Formulas / units | Units are labels only. Formulas do no unit conversion or checking (MW·h → GWh by hand), so a wrong conversion goes unnoticed. | medium | run 1 | open |
| S-009 | Import | Unknown icon names (only bundled lucide icons work) are accepted silently and shown as the default cube. The import gives no warning, and there is no list of valid names for file authors. | low | run 1 | open |
| S-010 | Import | Re-importing a file duplicates its metamodels, named "(imported)" (backlog: Import matches nothing that exists). | low | run 1 | open (in backlog) |
| S-011 | Table view | The table shows the union of all types' attribute columns (38 for 15 types). There is no per-type table or column chooser. | low | run 1 | open |
| S-012 | Metamodel | A relationship cannot target several unrelated types (no union or "any of" target). The workaround is an artificial supertype or reusing a wrong relationship. | low | run 1 | open |
