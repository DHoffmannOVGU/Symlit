"""Builds a Symlit project file for run 2: a type 1 emergency department (ED).

Three metamodels' worth of structure in two metamodels:
  1 "Hospital workforce types"   (a small, independently grown vocabulary)
  2 "Emergency department types" (builds on 1: Same as, cross-metamodel relationships, a pattern)
and a model "Northgate ED (representative type 1 ED)" with three diagrams.

Usage: python3 build.py out.json [--probe]
  --probe adds deliberate faults (see the run README).
Import with Projects > Import, or POST /api/projects/import."""
import json, sys

PROBE = "--probe" in sys.argv
HOS, ED, MD = 1, 2, 3

def A(name, typ, unit="", value="", desc="", **kw):
    a = {"id": "attr-" + name.replace(" ", "-"), "name": name, "type": typ, "unit": unit, "value": str(value), "description": desc}
    a.update(kw)
    return a

KIND = {"Object": "partdef", "Behavior": "actiondef", "Concern": "concerndef", "Performer": "agentdef",
        "Need": "requirementdef", "Event": "eventdef", "Capability": "capabilitydef"}
TYPES = {}          # key -> (node id, project id, label, data)
MMV = {HOS: ([], []), ED: ([], [])}

def T(mm, key, label, kind, icon, color, x, y, attrs=(), desc="", abstract=False):
    nid = "t-" + key
    d = {"icon": icon, "type": kind, "color": color, "label": label, "description": desc}
    if attrs: d["attributes"] = list(attrs)
    if abstract: d["abstract"] = True
    node = {"id": nid, "projectId": mm, "type": KIND[kind], "data": d, "position": {"x": x, "y": y}}
    MMV[mm][0].append(node)
    TYPES[key] = (nid, mm, label, d)

def place(mm, key, x, y):
    """Show a type of another metamodel in this metamodel (a reference)."""
    nid, owner, label, d = TYPES[key]
    MMV[mm][0].append({"id": nid, "projectId": owner, "type": KIND[d["type"]], "data": d, "position": {"x": x, "y": y}})

def R(mm, eid, s, t, kind, label=None, mult=None, attrs=None, extra=None):
    d = {"edgeType": kind}
    if label: d["label"] = label
    if mult: d["multiplicity"] = mult
    if attrs: d["attributes"] = attrs
    if extra: d.update(extra)
    MMV[mm][1].append({"id": "r-" + eid, "source": "t-" + s, "target": "t-" + t, "edgeType": kind,
                       "sourceHandle": "right", "targetHandle": "left", "data": d})

src = A("source", "string", desc="Where the figures come from")

# ---------------- metamodel 1: hospital workforce (a different vocabulary)
T(HOS, "hospital", "Hospital", "Object", "Hospital", "#0f766e", 0, 0, [A("beds", "number", "beds"), src], "An acute hospital site")
T(HOS, "ward", "Ward", "Object", "BedDouble", "#14b8a6", 400, 0, [A("beds", "number", "beds"), A("bed occupancy", "number", "%"), A("specialty", "string")], "An inpatient ward")
T(HOS, "staff", "Staff member", "Performer", "UserRound", "#db2777", 0, 300, [
    A("staff grade", "string", desc="Band or grade"), A("contracted hours", "number", "h/week"),
    A("register", "list", options=["NMC", "GMC", "HCPC", "none"], value="NMC")], "One employee")
R(HOS, "hos-ward", "hospital", "ward", "composition", "has", "1..*")
R(HOS, "staff-ward", "staff", "ward", "association", "works on", "0..*")

# ---------------- metamodel 2: emergency department
# Objects
T(ED, "ed", "Emergency department", "Object", "Siren", "#dc2626", 0, 0, [
    A("attendances per day", "number", "patients/day"),
    A("arrivals per hour", "derived", "patients/h", formula="[attendances per day] / 24"),
    A("mean time in department", "related", "min", formula='sum([share] * [expected time] of "receives") / 100',
      desc="Weighted over arrival routes, from the pathway"),
    A("admission rate", "related", "%", formula='sum([share] * [admission chance] of "receives") / 100'),
    A("patients in department", "derived", "patients", formula="round([arrivals per hour] * [mean time in department] / 60, 1)",
      desc="Little's law: arrival rate x mean time in system"),
    A("staffed cubicles", "related", "cubicles", formula='sum([cubicles] of "consists of")'),
    A("cubicle occupancy", "derived", "%", formula="round([patients in department] / [staffed cubicles] * 100)"),
    A("nurses required", "related", "nurses", formula='sum([nurses required] of "consists of")'),
    A("nurses rostered", "related", "nurses", formula='sum([nurses rostered] of "consists of")'),
    src], "A type 1 (consultant-led, 24 h) emergency department")
T(ED, "zone", "Zone", "Object", "LayoutGrid", "#f97316", 400, -200, [
    A("cubicles", "number", "cubicles"), A("patients per nurse", "number", "patients/nurse", desc="NICE draft ratio"),
    A("nurses required", "derived", "nurses", formula="ceil([cubicles] / [patients per nurse])"),
    A("nurses rostered", "related", "nurses", formula='sum([headcount] of incoming "staffs" where type = "Nurse team")'),
    A("doctors rostered", "related", "doctors", formula='sum([headcount] of incoming "staffs" where type = "Doctor team")')],
  "An area of the department with its own cubicles", abstract=True)
for i, (k, lbl, ic) in enumerate([("resus", "Resuscitation", "HeartPulse"), ("majors", "Majors", "Bed"),
                                  ("minors", "Minors", "Bandage"), ("paeds", "Paediatric ED", "Baby"), ("triage", "Triage area", "ClipboardList")]):
    T(ED, k, lbl, "Object", ic, "#fb923c", 300 + i * 180, -420, [], f"{lbl} zone")
T(ED, "diag", "Diagnostic service", "Object", "ScanLine", "#64748b", 800, -200, [A("turnaround", "number", "min"), src], "Imaging or laboratory service the ED uses")
# Performers
T(ED, "clin", "Clinician", "Performer", "Stethoscope", "#be185d", 0, 300, [
    A("staff grade", "string"), A("headcount", "number", "people", desc="People of this team on shift")],
  "A team of clinical staff on one shift", abstract=True)
T(ED, "nurse", "Nurse team", "Performer", "Users", "#ec4899", -200, 500, [], "Registered nurses of one zone on one shift")
T(ED, "doc", "Doctor team", "Performer", "UserCog", "#9d174d", 200, 500, [], "Doctors of one zone on one shift")
T(ED, "amb", "Ambulance service", "Performer", "Ambulance", "#7c2d12", -400, 300, [src], "Brings patients by ambulance")
# Behaviour
T(ED, "step", "Care step", "Behavior", "Footprints", "#2563eb", 400, 300, [
    A("duration", "number", "min", desc="Typical time spent in this step, waiting included"),
    A("admits", "number", "", value="0", desc="1 when the step ends in admission"),
    A("expected time to end", "related", "min", formula='[duration] + sum([share] * [expected time to end] of "followed by") / 100',
      desc="Expected minutes from the start of this step until the patient leaves the ED"),
    A("admission chance", "related", "%", formula='[admits] * 100 + sum([share] * [admission chance] of "followed by") / 100'),
    src], "A step of the patient pathway")
# Events
T(ED, "evt", "Pathway event", "Event", "Bell", "#ca8a04", 800, 300, [
    A("clock minute", "number", "min", desc="Minutes after arrival when it happens (0 = arrival)"),
    A("observed on", "date"), src], "Something that happens to a patient at a point in time")
T(ED, "arr", "Arrival route", "Event", "DoorOpen", "#eab308", 800, 500, [
    A("share", "number", "%", desc="Share of all attendances"),
    A("expected time", "related", "min", formula='max([expected time to end] of "triggers")'),
    A("admission chance", "related", "%", formula='max([admission chance] of "triggers")'), src],
  "How patients arrive; starts the pathway")
# Needs, concerns, capabilities
T(ED, "std", "Performance standard", "Need", "Target", "#16a34a", 0, 700, [
    A("target", "number"), A("measured", "number"), A("unit text", "string"), A("higher is better", "boolean", value="true"), src],
  "A national standard the department is measured against")
T(ED, "cat", "Triage category", "Need", "Tag", "#22c55e", 300, 700, [
    A("max wait to clinician", "number", "min"), A("colour", "list", options=["red", "orange", "yellow", "green", "blue"], value="green")],
  "Manchester Triage System category")
T(ED, "risk", "Flow risk", "Concern", "TriangleAlert", "#b91c1c", 600, 700, [
    A("likelihood", "list", options=["low", "medium", "high"], value="medium"), A("impact", "list", options=["low", "medium", "high"], value="high")],
  "Something that threatens timely, safe care")
T(ED, "capab", "Capability", "Capability", "Sparkles", "#0891b2", 900, 700, [], "What the department can do")

for k in ["resus", "majors", "minors", "paeds", "triage"]: R(ED, "gen-" + k, k, "zone", "generalization")
for k in ["nurse", "doc"]: R(ED, "gen-" + k, k, "clin", "generalization")
R(ED, "ed-zone", "ed", "zone", "composition", "consists of", "1..*")
R(ED, "ed-diag", "ed", "diag", "association", "uses", "0..*")
R(ED, "clin-zone", "clin", "zone", "association", "staffs", "1..* : 1")
R(ED, "clin-step", "clin", "step", "association", "performs")
R(ED, "amb-arr", "amb", "arr", "association", "delivers")
R(ED, "step-step", "step", "step", "association", "followed by", attrs=[A("share", "number", "%", desc="Share of patients who go this way")])
R(ED, "step-zone", "step", "zone", "association", "happens in")
R(ED, "step-diag", "step", "diag", "dependency", "needs")
R(ED, "step-cat", "step", "cat", "realization", "must meet")
R(ED, "ed-arr", "ed", "arr", "association", "receives", "1..*")
R(ED, "arr-step", "arr", "step", "association", "triggers", "1")
R(ED, "evt-step", "evt", "step", "association", "marks")
R(ED, "ed-std", "ed", "std", "realization", "is measured by")
R(ED, "risk-std", "risk", "std", "dependency", "threatens")
R(ED, "step-risk", "step", "risk", "association", "causes")
R(ED, "zone-cap", "zone", "capab", "realization", "provides")
# across metamodels: ED builds on hospital workforce types
place(ED, "hospital", -500, -300)
place(ED, "ward", -500, 0)
place(ED, "staff", -500, 600)
R(ED, "ed-hos", "ed", "hospital", "association", "is part of", "1")
R(ED, "step-ward", "step", "ward", "association", "admits to")
R(ED, "same-clin-staff", "clin", "staff", "equivalence", extra={"correspondences": [
    {"sourceAttributeId": "attr-staff-grade", "targetAttributeId": "attr-staff-grade", "match": "same"},
    {"sourceAttributeId": "attr-headcount", "targetAttributeId": "attr-contracted-hours", "match": "similar",
     "note": "A team's headcount vs one person's hours: whole-time equivalents = hours / 37.5"}]})

# Pattern library in the ED metamodel: a zone with its nurse team
def pnode(nid, tkey, label, x, values):
    _, mm, tl, td = TYPES[tkey]
    attrs = [dict(a, value=str(values.get(a["name"], a["value"]))) for a in inherited(tkey)]
    return {"id": nid, "projectId": ED, "type": "part", "position": {"x": x, "y": 0},
            "data": {"icon": td["icon"], "type": tl, "color": td["color"], "label": label, "typeId": f"mm:{mm}:t-{tkey}",
                     "attributes": attrs, "description": "", "inheritStyle": True}}

def parents(k):
    out = []
    for mm in MMV:
        out += [e["target"][2:] for e in MMV[mm][1] if e["edgeType"] == "generalization" and e["source"] == "t-" + k]
    return out

def inherited(k):
    seen, stack, attrs = [], [k], []
    while stack:
        c = stack.pop(0); seen.append(c); stack += parents(c)
    for c in seen:
        for a in TYPES[c][3].get("attributes", []):
            if not any(b["name"] == a["name"] for b in attrs): attrs.append(dict(a))
    return attrs

patterns = [{"id": 90, "projectId": ED, "name": "Majors zone with nurse team", "description": "A majors zone at 1:4 with its nurse team",
             "nodes": [pnode("p-z", "majors", "Majors", -130, {"cubicles": 8, "patients per nurse": 4}),
                       pnode("p-n", "nurse", "Majors nurses", 130, {"headcount": 2})],
             "edges": [{"id": "p-e", "source": "p-n", "target": "p-z", "edgeType": "association", "sourceHandle": "left", "targetHandle": "right",
                        "data": {"edgeType": "association", "label": "staffs", "relationId": "r-clin-zone"}}]}]

# ---------------- model
VIEWS = {"layout": ([], []), "pathway": ([], []), "standards": ([], [])}
DEF = {}   # element id -> node, so one element can be shown in several diagrams
def E(view, key, tkey, label, x, y, values=None, desc="", drop=False):
    if key in DEF:   # show an existing element in another diagram
        n = dict(DEF[key]); n["position"] = {"x": x, "y": y}; VIEWS[view][0].append(n); return
    nid, mm, tl, td = TYPES[tkey]
    attrs = []
    for a in inherited(tkey):
        v = (values or {}).get(a["name"])
        if v is not None: a["value"] = str(v)
        attrs.append(a)
    d = {"icon": td["icon"], "type": tl, "color": td["color"], "label": label, "typeId": f"mm:{mm}:{nid}", "description": desc, "inheritStyle": True}
    if attrs and not drop: d["attributes"] = attrs
    n = {"id": "e-" + key, "type": "part", "data": d, "position": {"x": x, "y": y}}
    DEF[key] = n; VIEWS[view][0].append(n)
EC = [0]
def L(view, s, t, kind, label, rel, attrs=None):
    EC[0] += 1
    d = {"edgeType": kind, "label": label, "relationId": "r-" + rel}
    if attrs: d["attributes"] = attrs
    VIEWS[view][1].append({"id": f"l-{EC[0]}", "source": "e-" + s, "target": "e-" + t, "edgeType": kind,
                           "sourceHandle": "right", "targetHandle": "left", "data": d})
def share(v): return [A("share", "number", "%", v, "Share of patients who go this way")]

S_NHS = "NHS England A&E statistical commentary, October 2026"
S_ASSUME = "assumed for a representative department"
# --- diagram 1: layout and staffing
E("layout", "hos", "hospital", "Northgate General Hospital", -700, -200, {"beds": 900, "source": S_ASSUME}, "Fictional acute trust site; figures are national averages or assumptions")
E("layout", "ed", "ed", "Northgate ED", 0, 0, {"attendances per day": 280, "source": "≈ national type 1 attendances per day / ~175 type 1 EDs (assumed count)"},
  "Representative type 1 ED")
L("layout", "ed", "hos", "association", "is part of", "ed-hos")
ZONES = [("z-resus", "resus", "Resus", 6, 2, 3, 1), ("z-majors", "majors", "Majors", 24, 4, 5, 3), ("z-minors", "minors", "Minors", 14, 4, 4, 2),
         ("z-paeds", "paeds", "Paediatric ED", 10, 4, 3, 1), ("z-triage", "triage", "Triage", 3, 1, 3, 0)]
for i, (k, tk, lbl, cub, ppn, nurses, docs) in enumerate(ZONES):
    E("layout", k, tk, lbl, 500, -500 + i * 250, {"cubicles": cub, "patients per nurse": ppn})
    L("layout", "ed", k, "composition", "consists of", "ed-zone")
    E("layout", k + "-rn", "nurse", f"{lbl} nurses", 1000, -500 + i * 250, {"headcount": nurses, "staff grade": "Band 5-7"})
    L("layout", k + "-rn", k, "association", "staffs", "clin-zone")
    if docs:
        E("layout", k + "-md", "doc", f"{lbl} doctors", 1400, -500 + i * 250, {"headcount": docs, "staff grade": "Consultant + residents"})
        L("layout", k + "-md", k, "association", "staffs", "clin-zone")
for i, (cap, z) in enumerate([("Resuscitation", "z-resus"), ("Paediatric emergency care", "z-paeds"), ("Rapid triage", "z-triage")]):
    ck = "cap-" + z
    E("layout", ck, "capab", cap, 1800, -500 + i * 500, {})
    L("layout", z, ck, "realization", "provides", "zone-cap")
for i, (k, lbl, tat, s) in enumerate([("ct", "CT scanner", 60, S_ASSUME), ("xr", "X-ray", 45, S_ASSUME), ("lab", "Pathology lab", 60, S_ASSUME)]):
    E("layout", k, "diag", lbl, 0, 400 + i * 160, {"turnaround": tat, "source": s})
    L("layout", "ed", k, "association", "uses", "ed-diag")
for i, (k, lbl, beds, occ, sp) in enumerate([("amu", "Acute medical unit", 40, 96, "acute medicine"), ("sau", "Surgical assessment unit", 20, 92, "general surgery")]):
    E("layout", k, "ward", lbl, -700, 100 + i * 200, {"beds": beds, "bed occupancy": occ, "specialty": sp})
    L("layout", "hos", k, "composition", "has", "hos-ward")

# --- diagram 2: patient pathway
E("pathway", "ed", "ed", "", -900, 0)
E("pathway", "nwas", "amb", "Regional ambulance service", -900, -400, {"source": S_ASSUME})
ARR = [("a-amb", "Ambulance arrival", 25, "handover"), ("a-walk", "Walk-in arrival", 75, "booking")]
for i, (k, lbl, sh, first) in enumerate(ARR):
    E("pathway", k, "arr", lbl, -500, -200 + i * 400, {"share": sh, "source": S_ASSUME})
    L("pathway", "ed", k, "association", "receives", "ed-arr")
L("pathway", "nwas", "a-amb", "association", "delivers", "amb-arr")
STEPS = [("handover", "Ambulance handover", 30, 0, "Handover 45: no handover over 45 min (target 15 min)"),
         ("booking", "Booking in", 10, 0, S_ASSUME),
         ("triage", "Triage", 15, 0, S_ASSUME),
         ("assess", "Clinical assessment", 90, 0, "Wait for clinician included; assumed"),
         ("redirect", "Redirect to urgent care", 10, 0, S_ASSUME),
         ("diagnostics", "Diagnostics", 75, 0, S_ASSUME),
         ("review", "Specialty review", 60, 0, S_ASSUME),
         ("bedwait", "Wait for inpatient bed", 360, 0, "Exit block; assumed from 1,866 12-hour DTA waits per day nationally"),
         ("toward", "Transfer to ward", 15, 1, S_ASSUME),
         ("discharge", "Discharge home", 15, 0, S_ASSUME)]
POS = {"handover": (0, -300), "booking": (0, 200), "triage": (350, 200), "assess": (700, 0), "redirect": (700, 400),
       "diagnostics": (1050, 0), "review": (1400, -200), "bedwait": (1750, -200), "toward": (2100, -200), "discharge": (1750, 300)}
for k, lbl, dur, adm, s in STEPS:
    E("pathway", k, "step", lbl, *POS[k], {"duration": dur, "admits": adm, "source": s})
L("pathway", "a-amb", "handover", "association", "triggers", "arr-step")
L("pathway", "a-walk", "booking", "association", "triggers", "arr-step")
FLOW = [("handover", "assess", 100), ("booking", "triage", 100), ("triage", "assess", 85), ("triage", "redirect", 15),
        ("assess", "diagnostics", 60), ("assess", "discharge", 40), ("diagnostics", "review", 35), ("diagnostics", "discharge", 65),
        ("review", "bedwait", 80), ("review", "discharge", 20), ("bedwait", "toward", 100)]
if PROBE:  # shares that do not add up to 100 %, and a loop back
    FLOW[4] = ("assess", "diagnostics", 70)
for s, t, sh in FLOW: L("pathway", s, t, "association", "followed by", "step-step", share(sh))
for z, steps in [("z-triage", ["triage"]), ("z-majors", ["assess", "diagnostics", "review", "bedwait"]), ("z-minors", ["redirect"])]:
    E("pathway", z, "zone", "", 700 + len(steps) * 10, -700 if z == "z-majors" else 700, {})
    for st in steps: L("pathway", st, z, "association", "happens in", "step-zone")
E("pathway", "ct", "diag", "", 1050, 400)
L("pathway", "diagnostics", "ct", "dependency", "needs", "step-diag")
E("pathway", "amu", "ward", "", 2400, -200)
L("pathway", "toward", "amu", "association", "admits to", "step-ward")
E("pathway", "z-majors-rn", "nurse", "", 1050, -700)
L("pathway", "z-majors-rn", "assess", "association", "performs", "clin-step")
for k, lbl, m, s in [("ev-dta", "Decision to admit", 300, S_ASSUME), ("ev-4h", "Four-hour breach", 240, "NHS 4-hour standard"),
                     ("ev-12h", "Twelve-hour breach", 720, "NHS 12 hours from arrival measure")]:
    E("pathway", k, "evt", lbl, 1750, -600 - ["ev-dta", "ev-4h", "ev-12h"].index(k) * 150, {"clock minute": m, "observed on": "2026-10-31", "source": s})
L("pathway", "ev-dta", "review", "association", "marks", "evt-step")
L("pathway", "ev-4h", "bedwait", "association", "marks", "evt-step")
L("pathway", "ev-12h", "bedwait", "association", "marks", "evt-step")

# --- diagram 3: standards and risks
E("standards", "ed", "ed", "", 0, 0)
STDS = [("s-4h", "Four-hour standard (type 1)", 82, 60.1, "% seen within 4 h", "true", S_NHS + "; target 82% by March 2027 (NHS planning guidance 2026/27)"),
        ("s-adm", "Admission rate", 21.1, 21.1, "% admitted", "true", "NHS ECDS supplementary analysis, Dec 2025 (provisional), type 1 and 2"),
        ("s-12h", "Twelve hours from arrival", 10.5, 10.5, "% over 12 h", "false", "NHS ECDS supplementary analysis, Dec 2025: 10.5% (no target, baseline)"),
        ("s-ho", "Ambulance handover within 45 min", 45, 38, "min (max)", "false", "Handover 45 (NHS North West); measured value assumed")]
for i, (k, lbl, tg, ms, u, hib, s) in enumerate(STDS):
    E("standards", k, "std", lbl, 500, -400 + i * 200, {"target": tg, "measured": ms, "unit text": u, "higher is better": hib, "source": s})
    L("standards", "ed", k, "realization", "is measured by", "ed-std")
for i, (k, lbl, col, mw) in enumerate([("c-red", "1 Immediate", "red", 0), ("c-orange", "2 Very urgent", "orange", 10), ("c-yellow", "3 Urgent", "yellow", 60),
                                       ("c-green", "4 Standard", "green", 120), ("c-blue", "5 Non-urgent", "blue", 240)]):
    E("standards", k, "cat", lbl, 1000, -500 + i * 160, {"max wait to clinician": mw, "colour": col})
E("standards", "assess", "step", "", 1400, 0)
for k in ["c-red", "c-orange", "c-yellow", "c-green", "c-blue"]: L("standards", "assess", k, "realization", "must meet", "step-cat")
for i, (k, lbl, lk) in enumerate([("r-exit", "Exit block", "high"), ("r-corr", "Corridor care", "high"), ("r-queue", "Ambulance queueing", "medium")]):
    E("standards", k, "risk", lbl, 0, 400 + i * 160, {"likelihood": lk, "impact": "high"})
E("standards", "bedwait", "step", "", -500, 400)
L("standards", "bedwait", "r-exit", "association", "causes", "step-risk")
L("standards", "r-exit", "s-4h", "dependency", "threatens", "risk-std")
L("standards", "r-exit", "s-12h", "dependency", "threatens", "risk-std")
L("standards", "r-corr", "s-12h", "dependency", "threatens", "risk-std")
L("standards", "r-queue", "s-ho", "dependency", "threatens", "risk-std")

if PROBE:
    E("layout", "z-bad", "zone", "Unnamed zone (abstract type)", 500, 900, {"cubicles": 4, "patients per nurse": 4})   # abstract type used
    L("layout", "ed", "z-bad", "composition", "consists of", "ed-zone")
    E("layout", "z-noattr", "majors", "Majors overflow (no attributes)", 500, 1100, drop=True)                        # attributes missing
    L("layout", "ed", "z-noattr", "composition", "consists of", "ed-zone")
    L("layout", "z-paeds-rn", "ct", "association", "staffs", "clin-zone")                                             # not allowed
    L("pathway", "discharge", "triage", "association", "followed by", "step-step", share(5))                          # loop

# The rules live in the ED metamodel, so they apply to every diagram of every model built from it.
# (A rule in a model's diagram applies to that diagram only.)
rules = [
 {"id": "r-short", "name": "Nurse shortfall (Zone)", "enabled": True, "targetType": "Zone", "expression": "[nurses rostered] < [nurses required]",
  "outcome": {"kind": "issue", "severity": "error"}},
 {"id": "r-short-m", "name": "Nurse shortfall (Majors)", "enabled": True, "targetType": "Majors", "expression": "[nurses rostered] < [nurses required]",
  "outcome": {"kind": "issue", "severity": "error"}},
 {"id": "r-crowd", "name": "Crowded", "enabled": True, "targetType": "Emergency department", "expression": "[cubicle occupancy] > 85",
  "outcome": {"kind": "issue", "severity": "warning"}},
 {"id": "r-long", "name": "Mean stay over 4 h", "enabled": True, "targetType": "Emergency department", "expression": "[mean time in department] > 240",
  "outcome": {"kind": "tag", "label": "over 4 h", "color": "#dc2626"}},
 {"id": "r-miss", "name": "Standard missed", "enabled": True, "targetType": "Performance standard",
  "expression": "([higher is better] is true and [measured] < [target]) or ([higher is better] is false and [measured] > [target])",
  "outcome": {"kind": "issue", "severity": "warning"}},
 {"id": "r-shares", "name": "Shares do not add up to 100 %", "enabled": True, "targetType": "Care step",
  "expression": 'count(of "followed by") > 0 and sum([share] of "followed by") != 100', "outcome": {"kind": "issue", "severity": "error"}},
 {"id": "r-dead", "name": "Unreachable step", "enabled": True, "targetType": "Care step",
  "expression": 'none of incoming "followed by" and none of incoming "triggers"', "outcome": {"kind": "issue", "severity": "error"}},
 {"id": "r-bottleneck", "name": "Bottleneck", "enabled": True, "targetType": "Care step", "expression": "[duration] >= 240",
  "outcome": {"kind": "tag", "label": "bottleneck", "color": "#b91c1c"}},
 {"id": "r-recent", "name": "Recent event", "enabled": True, "targetType": "Pathway event", "expression": '[observed on] > "2026-01-01"',
  "outcome": {"kind": "tag", "label": "recent"}},
 {"id": "r-hot", "name": "High risk", "enabled": True, "targetType": "Flow risk", "expression": '[likelihood] = "high" and [impact] = "high"',
  "outcome": {"kind": "tag", "label": "high risk", "color": "#7f1d1d"}},
]
views = []
names = {"layout": ("Layout and staffing", "Zones, cubicles, teams on shift, diagnostics, the hospital"),
         "pathway": ("Patient pathway", "Arrival routes, care steps with the share of patients on each path, events"),
         "standards": ("Standards and risks", "National standards, triage categories, flow risks")}
for i, (v, (nn, ee)) in enumerate(VIEWS.items()):
    views.append({"id": 10 + i, "name": names[v][0], "description": names[v][1], "modelRules": [], "nodes": nn, "edges": ee})

def mmproj(mm, name, desc, refs, pats=None):
    b = {"project": {"id": mm, "name": name, "description": desc, "projectType": "metamodel", "referencedMetamodels": refs, "metamodelSetup": None},
         "views": [{"id": mm, "name": "Types", "modelRules": rules if mm == ED else [], "nodes": MMV[mm][0], "edges": MMV[mm][1]}]}
    if pats: b["patterns"] = pats
    return b

f = {"export": {"version": 1, "kind": "instance-model"},
     "project": {"id": MD, "name": "Northgate ED" + (" (probe)" if PROBE else ""), "description": "Run 2 of the Symlit modelling experiments (2026-12-12): a representative NHS type 1 emergency department. National figures from NHS England; local figures assumed.",
                 "projectType": "instance", "referencedMetamodels": [ED, HOS], "metamodelSetup": None},
     "views": views, "patterns": [],
     "referencedMetamodels": [mmproj(HOS, "Hospital workforce types", "Hospitals, wards and staff, as an HR system sees them.", []),
                              mmproj(ED, "Emergency department types", "Emergency department: zones, teams, the patient pathway, events, standards and risks.", [HOS], patterns)]}
json.dump(f, open(sys.argv[1], "w"), indent=1, ensure_ascii=False)
print(sum(len(v[0]) for v in VIEWS.values()), "placements,", len(DEF), "elements,", sum(len(v[1]) for v in VIEWS.values()), "relationships")
