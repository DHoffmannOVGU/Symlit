"""Builds a Symlit project file: metamodel "Offshore wind farm types" + model "Hornsea 2".

Usage: python3 build.py hornsea2.symlit.json, then import the file (Projects > Import, or POST /api/projects/import)."""
import json, sys
MM, MD = 1, 2
mm_nodes, mm_edges, nodes, edges = [], [], [], []
def A(name, typ, unit="", value="", desc="", **kw):
    a = {"id": "attr-" + name.replace(" ", "-"), "name": name, "type": typ, "unit": unit, "value": str(value), "description": desc}
    a.update(kw); return a
TYPES = {}
def T(key, label, kind, icon, color, x, y, attrs=(), desc=""):
    nid = "t-" + key
    d = {"icon": icon, "type": kind, "color": color, "label": label, "description": desc}
    if attrs: d["attributes"] = list(attrs)
    kindnode = {"Object":"partdef","Behavior":"actiondef","Concern":"concerndef","Performer":"agentdef","Need":"requirementdef","Event":"eventdef","Capability":"capabilitydef"}[kind]
    mm_nodes.append({"id": nid, "type": kindnode, "data": d, "position": {"x": x, "y": y}})
    TYPES[key] = (nid, label, d)
def R(eid, s, t, kind, label=None, mult=None, attrs=None):
    d = {"edgeType": kind}
    if label: d["label"] = label
    if mult: d["multiplicity"] = mult
    if attrs: d["attributes"] = attrs
    mm_edges.append({"id": "r-" + eid, "source": "t-" + s, "target": "t-" + t, "edgeType": kind, "sourceHandle": "right", "targetHandle": "left", "data": d})

src = A("source", "string", desc="Where the figures come from")
# ---- metamodel types
T("asset", "Asset", "Object", "Box", "#64748b", 0, 0, [A("mass","number","t",desc="Mass"), src], "Anything physical in the wind farm")
T("farm", "Wind farm", "Object", "Wind", "#0f766e", 400, -300, [
    A("installed capacity","related","MW",formula='sum([rated power] of "consists of")', desc="Sum of the turbines' rated power"),
    A("turbine count","related","",formula='count(of "consists of" where type = "Wind turbine")'),
    A("capacity factor","number","%",desc="Share of the year at rated power (assumed)"),
    A("annual energy","derived","GWh",formula='[installed capacity] * [capacity factor] / 100 * 8760 / 1000'),
    A("household use","number","MWh/a",desc="Average annual electricity use of a UK home"),
    A("homes powered","derived","",formula='round([annual energy] * 1000 / [household use])'),
    A("homes claimed","number","",desc="What the operator states"),
    A("area","number","km²"), A("distance to shore","number","km"),
    A("export capacity","related","MW",formula='sum([capacity] of "exports via")', desc="What the export circuits can carry"),
    src], "One offshore wind farm project")
T("turbine", "Wind turbine", "Object", "Fan", "#2563eb", 400, 0, [
    A("model","string"), A("rated power","number","MW"), A("rotor diameter","number","m"), A("hub height","number","m"),
    A("cut-in speed","number","m/s"), A("cut-out speed","number","m/s"),
    A("swept area","derived","m²",formula='round(3.14159 * ([rotor diameter] / 2) * ([rotor diameter] / 2))'),
    A("monopile length","number","m"), A("water depth","number","m")], "One wind turbine generator on its foundation")
T("platform", "Offshore platform", "Object", "Container", "#9333ea", 800, 0, [A("voltage in","number","kV"), A("voltage out","number","kV")], "A topside on a jacket foundation")
T("oss", "Offshore substation", "Object", "Zap", "#7c3aed", 700, 220, [
    A("connected turbines","related","",formula='count(of "collects from")'),
    A("collected power","related","MW",formula='sum([rated power] of "collects from")')], "Steps array voltage up to export voltage")
T("rcs", "Reactive compensation station", "Object", "Activity", "#a855f7", 950, 220, [], "Compensates the cable's reactive power midway")
T("circuit", "Export circuit", "Object", "Cable", "#ea580c", 1200, -300, [
    A("capacity","number","MW"), A("voltage","number","kV"),
    A("route length","related","km",formula='sum([length] of "consists of")')], "One three-core HVAC export cable from the offshore substation to land")
T("section", "Cable section", "Object", "Spline", "#f97316", 1200, 0, [A("length","number","km"), A("voltage","number","kV"), A("supplier name","string")], "A length of cable laid in one campaign")
T("onshore", "Onshore substation", "Object", "Building2", "#475569", 1600, -300, [A("voltage out","number","kV")], "Connects the export circuits to the grid")
T("grid", "Grid connection point", "Object", "PlugZap", "#334155", 1600, 0, [A("voltage","number","kV")], "Where the transmission system takes the power")
T("org", "Organisation", "Performer", "Building", "#db2777", 0, 400, [src], "A company that owns, builds or runs part of the wind farm")
T("need", "Need", "Need", "Target", "#16a34a", 400, 600, [A("target value","number"), A("unit text","string")], "What the wind farm must achieve")
T("milestone", "Milestone", "Event", "Flag", "#ca8a04", 800, 600, [A("date","date"), src], "A dated step of the project")
T("cap", "Capability", "Capability", "Sparkles", "#0891b2", 1200, 600, [], "What the wind farm can do")
T("om", "Operation activity", "Behavior", "Wrench", "#65a30d", 1600, 600, [A("duration","number","years")], "Work done during operation")
# generalizations
for k in ["turbine","platform","section","onshore"]: R("gen-"+k, k, "asset", "generalization")
for k in ["oss","rcs"]: R("gen-"+k, k, "platform", "generalization")
R("farm-turbine","farm","turbine","composition","consists of","1..*")
R("farm-oss","farm","oss","composition","includes","1..*")
R("farm-circuit","farm","circuit","association","exports via","1..*")
R("oss-turbine","oss","turbine","association","collects from","0..1 : 1..*")
R("circuit-section","circuit","section","composition","consists of","1..*")
R("circuit-rcs","circuit","rcs","association","compensated at","0..1")
R("circuit-onshore","circuit","onshore","association","lands at","1")
R("oss-circuit","oss","circuit","association","feeds","1..*")
R("onshore-grid","onshore","grid","association","connects to","1")
R("org-farm","org","farm","association","owns", attrs=[A("share","number","%")])
R("org-asset","org","asset","association","supplies")
R("org-om","org","om","association","performs")
R("farm-need","farm","need","realization","satisfies")
R("farm-cap","farm","cap","realization","provides")
R("ms-farm","milestone","farm","dependency","concerns")

# ---- model elements
def E(key, tkey, label, x, y, values=None, desc=""):
    nid, tlabel, td = TYPES[tkey]
    # collect inherited attrs: own + generalization parents
    attrs = []
    chain = [tkey]
    for e in mm_edges:
        pass
    def parents(k):
        return [e["target"][2:] for e in mm_edges if e["edgeType"]=="generalization" and e["source"]=="t-"+k]
    stack=[tkey]; seen=[]
    while stack:
        k=stack.pop(0); seen.append(k); stack+=parents(k)
    for k in seen:
        for a in TYPES[k][2].get("attributes", []):
            if any(b["name"]==a["name"] for b in attrs): continue
            b = dict(a); v=(values or {}).get(a["name"])
            if v is not None: b["value"]=str(v)
            attrs.append(b)
    d = {"icon": td["icon"], "type": tlabel, "color": td["color"], "label": label, "typeId": f"mm:{MM}:{nid}", "description": desc, "inheritStyle": True}
    if attrs: d["attributes"] = attrs
    nodes.append({"id": "e-"+key, "type": "part", "data": d, "position": {"x": x, "y": y}})
EC=[0]
def L(s, t, kind, label, rel, attrs=None):
    EC[0]+=1
    d={"edgeType":kind,"label":label,"relationId":"r-"+rel}
    if attrs: d["attributes"]=attrs
    edges.append({"id":f"l-{EC[0]}","source":"e-"+s,"target":"e-"+t,"edgeType":kind,"sourceHandle":"right","targetHandle":"left","data":d})

S_ORSTED="orsted.co.uk Hornsea 2 page; Ørsted 'What does it take' article"
E("farm","farm","Hornsea 2",0,0,{"capacity factor":40,"household use":3.1,"homes claimed":1400000,"area":462,"distance to shore":89,"source":S_ORSTED},
  "World's largest offshore wind farm at full operation (Aug 2022), ~89 km off Yorkshire.")
N=165
for i in range(N):
    E(f"wtg{i+1}","turbine",f"WTG {i+1:03d}", 400 + (i%15)*220, 300 + (i//15)*160,
      {"model":"SG 8.0-167 DD","rated power":8,"rotor diameter":167,"hub height":119,"cut-in speed":3,"cut-out speed":25,"mass":""},"")
    L("farm",f"wtg{i+1}","composition","consists of","farm-turbine")
E("oss","oss","Hornsea 2 OSS",0,400,{"mass":8000,"voltage in":66,"voltage out":220,"source":"Ørsted newsroom 2021-10 'HOW2 topside'"},"World's largest AC offshore substation, built by Sembcorp Marine, Singapore")
for i in range(N): L("oss",f"wtg{i+1}","association","collects from","oss-turbine")
L("farm","oss","composition","includes","farm-oss")
E("rcs","rcs","Hornsea 2 RCS",0,800,{"mass":2200,"voltage in":220,"voltage out":220,"source":"10,200 t OSS+RCS minus 8,000 t OSS (derived)"},"Midway reactive compensation platform")
E("onshore","onshore","Killingholme onshore substation",-800,800,{"voltage out":400,"source":"power-technology.com"},"Balfour Beatty; ~200 m x 150 m x 40 m")
E("grid","grid","National Grid North Killingholme",-800,1100,{"voltage":400},"")
L("onshore","grid","association","connects to","onshore-grid")
for c in range(1,4):
    E(f"c{c}","circuit",f"Export circuit {c}",-400,-200+c*250,{"capacity":460,"voltage":220},"Capacity per circuit assumed (1,386 MW / 3)")
    L("farm",f"c{c}","association","exports via","farm-circuit")
    L("oss",f"c{c}","association","feeds","oss-circuit")
    L(f"c{c}","rcs","association","compensated at","circuit-rcs")
    L(f"c{c}","onshore","association","lands at","circuit-onshore")
    E(f"c{c}far","section",f"C{c} far-shore section",-1200,-300+c*250,{"length":65,"voltage":220,"supplier name":"NKT"},"")
    E(f"c{c}near","section",f"C{c} near-shore section",-1600,-300+c*250,{"length":65,"voltage":220,"supplier name":"Nexans"},"Near-shore length assumed: 390 km total − 196 km NKT ≈ 194 km / 3")
    L(f"c{c}",f"c{c}far","composition","consists of","circuit-section")
    L(f"c{c}",f"c{c}near","composition","consists of","circuit-section")
orgs = [("orsted","Ørsted"),("axa","AXA IM Alts"),("caa","Crédit Agricole Assurances"),("dtp","Diamond Transmission Partners"),
        ("sgre","Siemens Gamesa"),("nkt","NKT"),("nexans","Nexans"),("sembcorp","Sembcorp Marine")]
for i,(k,n) in enumerate(orgs): E(k,"org",n,-1200+i*300,-800,{},"")
def share(v): return [A("share","number","%",v)]
L("orsted","farm","association","owns","org-farm",share(50))
L("axa","farm","association","owns","org-farm",share(25))
L("caa","farm","association","owns","org-farm",share(25))
L("sgre","wtg1","association","supplies","org-asset")
L("nkt","c1far","association","supplies","org-asset")
L("nexans","c1near","association","supplies","org-asset")
L("sembcorp","oss","association","supplies","org-asset")
L("sembcorp","rcs","association","supplies","org-asset")
L("dtp","oss","association","supplies","org-asset")  # DTP owns the transmission assets (OFTO); the metamodel has no "owns" to assets, so "supplies" stands in
E("om","om","Operation and maintenance",-400,-800,{"duration":25},"From the East Coast Hub, Grimsby; SOV Wind of Hope (60 technicians)")
L("orsted","om","association","performs","org-om")
E("n1","need","Deliver 1.3 GW",400,-800,{"target value":1320,"unit text":"MW"},"")
E("n2","need","Power 1.4 million homes",700,-800,{"target value":1400000,"unit text":"homes"},"")
L("farm","n1","realization","satisfies","farm-need"); L("farm","n2","realization","satisfies","farm-need")
E("cap1","cap","Transmit 1.3 GW over 89 km of HVAC",1000,-800,{},"")
L("farm","cap1","realization","provides","farm-cap")
for k,n,dt,s in [("m1","Development consent","2016-08-01","power-technology.com"),("m2","Final investment decision","2017-09-01","power-technology.com"),
                ("m3","OSS lifted into place","2021-10-20","Ørsted newsroom"),("m4","First power","2021-12-20","Wikipedia"),("m5","Full operation","2022-08-31","Ørsted")]:
    E(k,"milestone",n,1300+ (int(k[1])-1)*250,-1100,{"date":dt,"source":s},"")
    L(k,"farm","dependency","concerns","ms-farm")

rules = [
 {"id":"r-homes","name":"Homes claim is not backed by energy","enabled":True,"targetType":"Wind farm","expression":"[homes powered] < [homes claimed]","outcome":{"kind":"issue","severity":"warning"}},
 {"id":"r-export","name":"Export capacity below installed capacity","enabled":True,"targetType":"Wind farm","expression":"[export capacity] < [installed capacity]","outcome":{"kind":"issue","severity":"error"}},
 {"id":"r-heavy","name":"Heavy lift","enabled":True,"targetType":"Offshore platform","expression":"[mass] > 5000","outcome":{"kind":"tag","label":"heavy lift","color":"#dc2626"}},
 {"id":"r-sourced","name":"No source","enabled":True,"targetType":"Organisation","expression":"[source] is not set","outcome":{"kind":"tag","label":"unsourced"}},
 {"id":"r-orphan","name":"Turbine not collected","enabled":True,"targetType":"Wind turbine","expression":'none of incoming "collects from"',"outcome":{"kind":"issue","severity":"error"}},
]
f = {"export":{"version":1,"kind":"instance-model"},
 "project":{"id":MD,"name":"Hornsea 2 offshore wind farm","description":"Run 1 of the Symlit modelling experiments (2026-12-12). Data from public web sources.","projectType":"instance","referencedMetamodels":[MM],"metamodelSetup":None},
 "views":[{"id":2,"name":"Wind farm","description":"Turbines, platforms, export system, owners, needs and milestones","modelRules":rules,"nodes":nodes,"edges":edges}],
 "patterns":[],
 "referencedMetamodels":[{"project":{"id":MM,"name":"Offshore wind farm types","description":"Metamodel for offshore wind farms: assets, export system, owners, needs, milestones.","projectType":"metamodel","referencedMetamodels":[],"metamodelSetup":None},
   "views":[{"id":1,"name":"Types","nodes":mm_nodes,"edges":mm_edges}]}]}
json.dump(f, open(sys.argv[1],"w"), indent=1, ensure_ascii=False)
print(len(nodes), "elements", len(edges), "relationships")
