import openpyxl, json, datetime, re

SRC = '/mnt/user-data/uploads/APT_Library_procedures_V10Mar2026.xlsx'
wb = openpyxl.load_workbook(SRC, data_only=True)

def clean(v):
    if v is None:
        return ""
    if isinstance(v, datetime.datetime):
        return v.strftime("%d-%b-%Y")
    s = str(v).replace("\xa0", " ").strip()
    return s

def is_blank_str(v):
    return not clean(v)

_uid = {"n": 0}
def nid(prefix):
    _uid["n"] += 1
    return f"{prefix}-{_uid['n']}"

def assertions_str(row, start_idx):
    labels = ['C', 'E', 'A', 'V', 'P']
    marked = [labels[i] for i in range(5) if clean(row[start_idx + i]) == 'a']
    return ", ".join(marked)

def fsa_clean(v):
    s = clean(v)
    return re.sub(r'\s*\n\s*', '; ', s)

# ---------- Library by FS Area (sheet: Dashboard) ----------
def parse_lib_area():
    ws = wb['Dashboard']
    sections = []
    cur = None
    for r in ws.iter_rows(min_row=4, max_row=ws.max_row):
        vals = [c.value for c in r]
        area, fsitem = clean(vals[0]), clean(vals[1])
        title, desc = clean(vals[3]), clean(vals[4])
        if area or fsitem:
            label = f"{area} · {fsitem}" if area else fsitem
            cur = {"label": label, "items": []}
            sections.append(cur)
            continue
        if not title or title.lower().startswith("select group"):
            continue
        if cur is None:
            cur = {"label": "General", "items": []}
            sections.append(cur)
        meta = {}
        fsa = fsa_clean(vals[5])
        if fsa:
            meta["FSA affected"] = fsa
        asrt = assertions_str(vals, 6)
        if asrt:
            meta["Assertions"] = asrt
        cur["items"].append({
            "id": nid("liba"), "no": "", "tag": "", "text": title, "reference": desc, "meta": meta
        })
    sections = [s for s in sections if s["items"]]
    return {
        "key": "lib_area", "title": "Procedure Library — by FS Area",
        "description": "APT Library of substantive audit procedures (SAP) and other substantive procedures (OSP), grouped by financial statement area. Reference and select the procedures relevant to this engagement; tailor wording to the client.",
        "sections": sections
    }

# ---------- Library by Risk (sheet: SAP|OSP) ----------
def parse_lib_risk(sheet, key, title, desc, header_row, data_start, has_same_flag):
    ws = wb[sheet]
    sections = {}
    order = []
    cur_area = "General"
    cur_risk_ref, cur_risk_title, cur_risk_desc = "", "", ""
    fsa_idx = 7 if has_same_flag else 6
    for r in ws.iter_rows(min_row=data_start, max_row=ws.max_row):
        vals = [c.value for c in r]
        area = clean(vals[0])
        risk_ref, risk_title, risk_desc = clean(vals[1]), clean(vals[2]), clean(vals[3])
        sap_title, sap_desc = clean(vals[4]), clean(vals[5])
        if area:
            cur_area = area
        if risk_ref or risk_title:
            cur_risk_ref, cur_risk_title, cur_risk_desc = risk_ref, risk_title, risk_desc
        if not sap_title:
            continue
        if cur_area not in sections:
            sections[cur_area] = {"label": cur_area, "items": []}
            order.append(cur_area)
        ref_parts = []
        if cur_risk_title:
            ref_parts.append(f"Risk: {cur_risk_title}" + (f" — {cur_risk_desc}" if cur_risk_desc and cur_risk_desc != cur_risk_title else ""))
        if sap_desc:
            ref_parts.append(sap_desc)
        meta = {}
        fsa = fsa_clean(vals[fsa_idx]) if len(vals) > fsa_idx else ""
        if fsa:
            meta["FSA affected"] = fsa
        asrt = assertions_str(vals, fsa_idx + 1) if len(vals) > fsa_idx + 5 else ""
        if asrt:
            meta["Assertions"] = asrt
        sections[cur_area]["items"].append({
            "id": nid(key), "no": "", "tag": (f"Risk #{cur_risk_ref}" if cur_risk_ref and cur_risk_ref != "Residual Risk" else cur_risk_ref),
            "text": sap_title, "reference": "\n\n".join(ref_parts), "meta": meta
        })
    return {"key": key, "title": title, "description": desc, "sections": [sections[a] for a in order]}

# ---------- Opening Balance Testing (sheet: SAP|OSP (OBT)) ----------
def parse_lib_obt():
    ws = wb['SAP|OSP (OBT)']
    sections = {}
    order = []
    for r in ws.iter_rows(min_row=6, max_row=ws.max_row):
        vals = [c.value for c in r]
        typ, title, desc, fsa = clean(vals[1]), clean(vals[2]), clean(vals[3]), fsa_clean(vals[4])
        if not title:
            continue
        label = typ or "General"
        if label not in sections:
            sections[label] = {"label": label, "items": []}
            order.append(label)
        meta = {}
        if fsa:
            meta["FSA affected"] = fsa
        asrt = assertions_str(vals, 5)
        if asrt:
            meta["Assertions"] = asrt
        sections[label]["items"].append({
            "id": nid("libobt"), "no": "", "tag": "", "text": title, "reference": desc, "meta": meta
        })
    return {
        "key": "lib_obt", "title": "Procedure Library — Opening Balance Testing",
        "description": "SAP/OSP procedures specific to testing opening balances — first-time engagements and IND AS / IFRS transition testing.",
        "sections": [sections[a] for a in order]
    }

lib_area = parse_lib_area()
lib_risk = parse_lib_risk('SAP|OSP', 'lib_risk', 'Procedure Library — by Risk',
                          "APT Library procedures mapped to the specific risk they address, grouped by financial statement / business cycle area.",
                          2, 4, has_same_flag=True)
lib_residual = parse_lib_risk('SAP|OSP (Residual)', 'lib_residual', 'Procedure Library — Residual Risks',
                              "Procedures addressing other, engagement-specific ('residual') risks that the engagement team defines per client.",
                              6, 8, has_same_flag=False)
lib_obt = parse_lib_obt()

with open('/home/claude/site/data.json') as f:
    data = json.load(f)

existing_keys = {c["key"] for c in data["checklists"]}
for c in [lib_area, lib_risk, lib_residual, lib_obt]:
    if c["key"] in existing_keys:
        data["checklists"] = [x for x in data["checklists"] if x["key"] != c["key"]]
    data["checklists"].append(c)

with open('/home/claude/site/data.json', 'w') as f:
    json.dump(data, f, ensure_ascii=False, indent=1)

for c in [lib_area, lib_risk, lib_residual, lib_obt]:
    n = sum(len(s["items"]) for s in c["sections"])
    print(c["key"], c["title"], "sections:", len(c["sections"]), "items:", n)
