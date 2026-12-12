# Run 1 · 2026-12-12 · Offshore wind farm (Hornsea 2)

**Domain:** energy infrastructure. Hornsea 2, 89 km off the Yorkshire coast: 165 turbines,
an offshore substation, a reactive compensation station, three 220 kV export circuits, the
onshore substation and the owners.

**Why this domain:** it is big and repetitive (165 identical turbines). It has a deep physical
breakdown, ownership with percentage shares, dated milestones, and public figures that
contradict each other. Each of those puts a different strain on Symlit.

## What was built

| | |
|---|---|
| Metamodel *Offshore wind farm types* | 15 types (all 7 built-in kinds used), 6 generalizations, 15 relationships with multiplicities, one relationship attribute (`owns.share`) |
| Model *Hornsea 2 offshore wind farm* | 196 elements, 368 relationships, 5 model rules |
| Formulas | 5 Related Formulas (sum/count over `consists of`, `collects from`, `exports via`) and 3 Derived Formulas, including a two-level roll-up (section length → circuit route length) |
| How | `build.py` writes a project file, which is imported with `POST /api/projects/import`. Checked in the browser (Playwright): diagram, table, rules panel, Validate |

![Metamodel](metamodel.webp)
![Model](model.webp)

Results Symlit calculated (elements CSV export and UI):

- installed capacity = 165 × 8 MW = **1,320 MW**, turbine count = 165
- annual energy at an assumed 40 % capacity factor = **4,625 GWh**, which is about **1.49 million homes**
  at 3.1 MWh per home. The operator says over 1.4 million, so the rule *Homes claim is not backed by energy* stays quiet.
  At 30 % it fires (probe below).
- export capacity 3 × 460 MW = 1,380 MW ≥ 1,320 MW. Route length per circuit = 130 km, 390 km in total.
- the offshore substation collects from 165 turbines (1,320 MW).

### Probe model (deliberate faults)

A copy was imported with the capacity factor at 30 %, one turbine without attributes, a turbine
not connected to the substation, and three extra rules. Validate in the browser found the homes
claim issue and the unconnected turbine. The other results are in the findings below.

![Validation](validation.webp)

## Data and sources

| Figure | Value used | Source / note |
|---|---|---|
| Turbines | 165 × Siemens Gamesa SG 8.0-167 DD, 8 MW, 167 m rotor, 119 m hub height | [Ørsted](https://orsted.co.uk/energy-solutions/offshore-wind/our-wind-farms/hornsea2), [wind-turbine-models.com](https://en.wind-turbine-models.com/turbines/1800-siemens-gamesa-sg-8-0-167-dd) |
| Cut-out speed | 25 m/s | power-technology.com says 25. wind-turbine-models.com says 28 |
| Capacity | 1,320 MW | Ørsted (1.32 GW). Wikipedia's infobox says 1,386 MW |
| Area, distance | 462 km², 89 km | Ørsted |
| Offshore substation | 8,000 t | [Ørsted newsroom, Oct 2021](https://orsted.co.uk/media/newsroom/news/2021/10/how2-topside) |
| Reactive compensation station | 2,200 t | Derived: 10,200 t for both platforms minus 8,000 t |
| Export cable | 3 circuits, 220 kV, 3 × 65 km far-shore (NKT) + near-shore (Nexans) | [NKT](https://nkt.com/references/hornsea-2-the-north-sea-uk) 196 km. Ørsted says 380 km in one place and 390 km in another |
| Ownership | 50 % Ørsted, 50 % AXA IM Alts + Crédit Agricole Assurances (split 25/25 assumed) | [energyglobal](https://www.energyglobal.com/wind/24072023/rsted-announces-agreement-on-sale-of-hornsea-2-transmission-assets/amp/) |
| Transmission assets | Sold to Diamond Transmission Partners (OFTO), £1.141 bn | same |
| Milestones | consent Aug 2016, FID Sep 2017, OSS lift Oct 2021, first power 20 Dec 2021, full operation Aug 2022 | [power-technology.com](https://www.power-technology.com/projects/hornsea-project-two-north-sea/), [Wikipedia](https://en.wikipedia.org/wiki/Hornsea_Wind_Farm) |
| Assumed | capacity factor 40 %, 3.1 MWh per home per year, 460 MW per circuit, turbine layout | Not published, or chosen for the model |

## Findings

New entries in the [shortcomings register](../../SHORTCOMINGS.md): **S-001 to S-012**. In short:

1. **Many identical instances** (S-001): 165 turbines meant 165 elements and 330 relationships.
   The diagram becomes a hairball with 165 copies of the label "consists of". There is no
   quantity or array element, and no way to collapse a group.
2. **Dates cannot be compared** (S-002): `for Milestone where [date] > "2022-01-01"` silently
   matches nothing. `compareValue` only compares numbers and text.
3. **The server ignores model rules** (S-003): `POST /api/views/:id/validate` returned 0 issues
   where the browser's Validate found 2. `GET /api/projects/:id/graph` returns no calculated
   values. Only the elements CSV export calculates. Nothing can be checked headless or in CI.
4. **A typed element can lack its type's attributes** (S-004): an imported turbine without
   attributes stayed without them. Installed capacity silently became 1,312 MW instead of 1,320 MW,
   with no warning on the element or from Validate.
5. **Rules on a supertype miss its subtypes** (S-005, already in the backlog, now with a real case):
   *Heavy lift* on Offshore platform tagged nothing. The same rule on Offshore substation tagged the OSS.
6. **No provenance or uncertainty** (S-006, S-007): the sources disagree (1,320 vs 1,386 MW, 380
   vs 390 km, cut-out 25 vs 28 m/s), and some values are derived or assumed. Every type needed a
   hand-made `source` text attribute. Ranges (monopile 60–78 m) cannot be entered.
7. **No unit arithmetic** (S-008): `MW × % × h` → GWh had to be written as `/ 100 * 8760 / 1000`.
   Units are labels only, so nothing would catch a mistake.
8. **Unknown icon names are accepted silently** (S-009): 9 of 15 icons in the import (`Wind`,
   `Fan`, `Flag`, …) are not bundled and show as the default cube. The import gives no warning.
9. **Re-importing duplicates the metamodel** (S-010, in the backlog): it shows up as
   "Offshore wind farm types (imported)".
10. **Wide tables** (S-011): the table view shows the union of all types' attributes (38 columns),
    mostly "–". There are no per-type tables.
11. **Ownership of something other than one type** (S-012): the OFTO owns several transmission
    assets of different types. The only options were a new supertype or misusing `supplies`.

**What worked well:** import of a 196-element model in one request. Formulas resolved by name on
import. The two-level roll-up worked. Relationships defined on the abstract `Asset` were allowed
for all its subtypes. Relationship attributes (`share`) were readable in rules
(`sum([share] of incoming "owns") != 100`). Multiplicity text like `0..1 : 1..*` was accepted.
The rules panel kept text rules and their list form in step. The page loaded in about 7.5 s.
