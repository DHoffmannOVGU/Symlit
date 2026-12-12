# Run 2 · 2026-12-12 · Hospital emergency department

**Domain:** healthcare operations. *Northgate ED* is a representative NHS type 1 (consultant-led,
24 h) emergency department: five zones with their cubicles, nurse and doctor teams on one shift,
diagnostics, the patient pathway from arrival to admission or discharge, pathway events,
national performance standards, Manchester Triage categories and flow risks. The hospital is
fictional. Its national figures are real, and its local figures are assumed and marked so.

**Why this domain:** run 1 was a big, static physical structure. An ED is about **behaviour**:
an ordered pathway with branches, the people who perform it, events on a clock, and standards
that are measured over time. It also needed a **second vocabulary** (a hospital's HR view of
staff and wards), which tested Same as and relationships across metamodels, and a pattern library.

## What was built

| | |
|---|---|
| Metamodel *Hospital workforce types* | 3 types (Hospital, Ward, Staff member), 2 relationships |
| Metamodel *Emergency department types* | 19 own types in 7 kinds, 2 abstract (Zone, Clinician), 7 generalizations, 19 other relationships (Same as included), 1 relationship attribute (`followed by.share`). Builds on the workforce metamodel: places 3 of its types, 2 relationships into it (`is part of` Hospital, `admits to` Ward), and a **Same as** from Clinician to Staff member with 2 attribute correspondences. 10 model rules. 1 library pattern (*Majors zone with nurse team*) |
| Model *Northgate ED* | 52 elements, 65 relationships, in **3 diagrams** (Layout and staffing · Patient pathway · Standards and risks). 9 elements appear in more than one diagram |
| Formulas | 11 Related and 4 Derived Formulas. The pathway is calculated **recursively**: each care step's *expected time to end* is its duration plus the share-weighted expected time of the steps that follow. The same recursion gives the *admission chance*. The ED rolls both up over its arrival routes, then applies Little's law for the patients in the department and the cubicle occupancy |
| How | `build.py` writes a project file (`python3 build.py ed.json [--probe]`), imported with `POST /api/projects/import`. Checked in the browser with Playwright: the three diagrams, table, rules panel, Validate, pattern insert. Exports: elements CSV, Ecore, XMI |

![Metamodel](metamodel.webp)
![Patient pathway](pathway.webp)

### Results Symlit calculated (elements CSV export and element panel)

| Element | Value | Check |
|---|---|---|
| Walk-in arrival (75 %) | expected time 216.1 min, admission chance 14.3 % | by hand: 10 + 15 + 0.85 × 223.08 + 0.15 × 10 = 216.1 ✓ |
| Ambulance arrival (25 %) | 253.1 min, 16.8 % | 30 + 223.08 ✓ |
| Northgate ED | mean time in department **225.4 min** (3 h 45 min), admission rate **14.9 %** | published admission share is 21.1 % (see below) |
| | 11.67 arrivals/h → **43.8 patients** in the department (Little's law) | |
| | 57 staffed cubicles → **77 % occupancy** | the *Crowded* rule (> 85 %) stays quiet |
| | nurses required **19** (NICE ratios), rostered **18** | |
| Majors | 24 cubicles at 1:4 → 6 nurses required, 5 rostered | the *Nurse shortfall (Majors)* rule fires |
| Four-hour standard | 60.1 % measured vs 82 % target | the *Standard missed* rule fires |

Two results are worth a modeller's attention. The calculated admission rate (14.9 %) is well
below the published 21.1 %, so the assumed branch shares are too low and the model needs
calibrating. And the mean time in department (3 h 45 min) is under four hours while
nationally only 60.1 % of type 1 patients leave within four hours. A mean cannot show a tail.
That is finding S-017 below.

### Probe models (deliberate faults)

A copy (`--probe`) adds an element of the abstract type Zone, a Majors zone without
attributes, a `staffs` relationship from a nurse team to the CT scanner, shares that add up to
110 %, and a 5 % loop back from *Discharge home* to *Triage* (re-attendance). A second copy
adds rules on the abstract Clinician and, through Same as, on Staff member.

- Found: the abstract type (Validate), the disallowed `staffs` (Validate), the shares rule on
  *Clinical assessment* (110 %) and on *Discharge home* (5 %).
- Missed: the element without attributes (S-004). Rules on Zone and Clinician missed all their
  subtypes' elements (S-005), and the Same as rule matched nothing (S-020).
- The loop emptied every pathway value upstream of it, and every ED value built on them, with no
  message (S-015).

![Validation of the probe](validation.webp)

## Data and sources

| Figure | Value used | Source / note |
|---|---|---|
| Four-hour performance, type 1 | 60.1 % (Oct 2026). All types: 74.0 % | [NHS England A&E statistical commentary, October 2026](https://www.england.nhs.uk/statistics/wp-content/uploads/sites/2/2026/11/Statistical-commentary-October-2026-DW43tf-1.pdf) |
| Attendances | 2,500,999 in Oct 2026. Type 1: 931,279 within 4 h = 60.1 %, so about 1.55 million, or about 50,000 a day | same |
| 12 h from decision to admit | 57,840 (1,866 a day) | same. Used to justify the long *Wait for inpatient bed* step |
| Four-hour target | 82 % by March 2027 | [Patient Safety Learning hub on the 2026/27 targets](https://www.pslhub.org/blogs/entry/9158-demanding-ae-elective-and-cancer-targets-for-2026-27-revealed/) |
| Share admitted | 21.1 % (Dec 2025, provisional, type 1 and 2) | [NHS ECDS supplementary analysis, Jan 2026](https://www.england.nhs.uk/statistics/wp-content/uploads/sites/2/2026/01/ECDS-Supplementary-Analysis-Statistical-Commentary-January-2026-W4UVCP.pdf) |
| Over 12 h from arrival | 10.5 % (Dec 2025) | same |
| Triage categories | Immediate, Very urgent 10 min, Urgent 60 min, Standard 120 min, Non-urgent 240 min | [Manchester Triage System, PMC table](https://pmc.ncbi.nlm.nih.gov/articles/PMC6549628/table/T1) (the colours are common usage, not from this source) |
| Nurse ratios | resus 1:2, majors and minors 1:4, triage 1:1 | [NICE draft guideline, reported by HSJ](https://www.hsj.co.uk/news/nice-recommends-minimum-ae-nurse-staffing-ratios/5078265.article). Applied to paediatrics as 1:4 (assumed) |
| Ambulance handover | no handover over 45 min | [Handover 45, Liverpool University Hospitals](https://www.uhliverpool.nhs.uk/luhft-staff/hospital-to-home/handover-45). Measured 38 min is assumed |
| Assumed | 280 attendances a day (about 50,000 a day over an assumed 175 type 1 EDs), 25 % by ambulance, cubicles per zone, staff on shift, all step durations and branch shares, 900 hospital beds, ward sizes and occupancy, diagnostic turnaround | Chosen for a plausible mid-size department |

## Findings

New entries in the [shortcomings register](../../SHORTCOMINGS.md): **S-013 to S-022**. Recurring:
S-002, S-003, S-004, S-005, S-006, S-008, S-009, S-010, S-011.

1. **Multiplicity is checked per diagram** (S-013): the ED appears in all three diagrams. In
   *Patient pathway* Validate reports that it has 0 `consists of` and 0 `is part of`, and in
   *Layout and staffing* that it has 0 `receives`, although the model has all of them. That gave
   10 false errors over the three diagrams. Formulas and rules count the relationships of all
   diagrams, but multiplicity does not. There is no way to validate the model as a whole.
2. **Behaviour has no semantics** (S-014): Behavior and Event types are cards like any Object.
   There is no sequence or flow relationship, no start or end, no decision or merge, no swimlanes
   per performer, and no guard. The pathway's order and branching had to be an association
   `followed by` with a `share` attribute. The diagram does not show the shares (S-018).
3. **A loop silently empties recursive formulas** (S-015): a 5 % re-attendance loop, common in
   real pathways, made *expected time to end* empty for 7 steps, both arrival routes and 4 ED
   values. The *Mean stay over 4 h* and *Crowded* rules then stop firing, and nothing warns.
4. **XMI loses relationship attributes** (S-016): the Ecore export defines a link class
   `CareStepFollowedByLink` with `share`, but the XMI writes only `followedBy` references. All
   11 shares are dropped, and the comment that counts left-out values does not mention them.
5. **Only means, no distributions** (S-017): the four-hour standard is a share of patients under
   240 min. Symlit can only compute expected values, which look fine (225 min) while 40 % of
   real patients breach. There is no distribution or percentile value and no simulation.
6. **Supertype rules miss subtypes** (S-005, recurs, now on two abstract types): `for Zone`
   fired only for the probe's element of the abstract Zone itself, never for Majors. `for
   Clinician` tagged no nurse or doctor team. The workaround was one rule per subtype.
7. **Dates still cannot be compared** (S-002, recurs): `for Pathway event where [observed on] >
   "2026-01-01"` tagged none of three events dated 2026-10-31.
8. **18 of 22 icons are not bundled** (S-009, recurs): Hospital, Stethoscope, Ambulance,
   HeartPulse, Bed and others show as the default cube. A healthcare model has almost no fitting
   icon.
9. **Smaller ones**: calculated values are shown unrounded, such as *11.666667 patients/h*, and a
   rule reads *Then report a error* (S-019). Same as has no effect in a model (S-020). The Ecore
   export nests a referenced metamodel under each metamodel that uses it, with its own nsURI
   (S-021). An inserted pattern copies its labels, so the model now has two elements named
   *Majors* and nothing warns (S-022).

**What worked well:** two metamodels, a cross-metamodel Same as with correspondences, and a
library pattern all came through one import request. The Same as was visible from both ends
(`GET /api/nodes/:id/equivalents`). Recursive Related Formulas over a self-relationship worked,
and so did relationship attributes inside an aggregate (`sum([share] * [expected time to end]
of "followed by")`). Metamodel rules applied to every diagram of the model. Validate caught the
abstract type and the disallowed relationship. Inserting the pattern brought its relationship
and values along. The Ecore export kept formulas, rules, Same as and the abstract flags in
annotations. Each diagram loaded in about 2.5 s.
