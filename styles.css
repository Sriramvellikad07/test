import openpyxl, json, datetime

SRC = '/mnt/user-data/uploads/APT_Checklist_V3Jan2024.xlsx'
wb = openpyxl.load_workbook(SRC, data_only=True)

def clean(v):
    if v is None:
        return ""
    if isinstance(v, datetime.datetime):
        return v.strftime("%d-%b-%Y")
    return str(v).strip()

def is_blank(row):
    return all((c is None or (isinstance(c, str) and c.strip() == "")) for c in row)

def get_rows(sheet, start_row):
    ws = wb[sheet]
    return [[c.value for c in r] for r in ws.iter_rows(min_row=start_row, max_row=ws.max_row)]

_uid = {"n": 0}
def nid(prefix):
    _uid["n"] += 1
    return f"{prefix}-{_uid['n']}"

# ---------- Appointment Form Checklist ----------
def parse_appointment():
    rows = get_rows('Appointment  Form- Checklist', 9)
    items = []
    for r in rows:
        r = list(r) + [None] * 6
        sno, doc, client, mska, status, remarks = r[:6]
        if is_blank(r[:6]) or not clean(doc):
            continue
        items.append({
            "id": nid("appt"),
            "no": clean(sno),
            "tag": "",
            "text": clean(doc),
            "reference": "",
            "meta": {k: v for k, v in {
                "To be signed by Client": "Yes" if clean(client) else "",
                "To be signed by MSKA": "Yes" if clean(mska) else "",
            }.items() if v},
            "defaultStatus": clean(status) or "Open",
            "defaultRemarks": clean(remarks) if clean(remarks) and clean(remarks) != "NA" else ""
        })
    return {
        "key": "appointment", "title": "Appointment Formalities Checklist",
        "description": "Checklist of appointment / engagement formalities and signatories required for statutory appointment as auditor.",
        "sections": [{"label": "Appointment Formalities", "items": items}]
    }

# ---------- Planning / Execution Stage (shared layout) ----------
def parse_stage(sheet, key, title, header_row, desc):
    ws = wb[sheet]
    headers = [clean(c.value) for c in ws[header_row]]
    ncols = len(headers)
    rows = get_rows(sheet, header_row + 1)
    sections = []
    cur = None
    for r in rows:
        r = list(r) + [None] * (ncols + 2)
        if is_blank(r[:ncols]):
            continue
        col0, col1, col2, col3 = r[0], r[1], r[2], r[3]
        rest_blank = is_blank(r[1:ncols])
        if rest_blank and isinstance(col0, str) and col0.strip():
            cur = {"label": col0.strip(), "items": []}
            sections.append(cur)
            continue
        col1s = clean(col1)
        if col1s == "IIP Review":
            tag = "IIP Review"
            text = clean(col2)
            reference = clean(col3)
        else:
            tag = ""
            text = col1s if col1s else clean(col2)
            reference = clean(col3)
        if not text:
            continue
        if cur is None:
            cur = {"label": "General", "items": []}
            sections.append(cur)
        meta = {}
        for idx in range(4, ncols):
            hname = headers[idx] if idx < len(headers) else f"col{idx}"
            val = clean(r[idx])
            if val:
                meta[hname.replace("\n", " ")] = val
        cur["items"].append({
            "id": nid(key),
            "no": clean(col0),
            "tag": tag,
            "text": text,
            "reference": reference,
            "meta": meta
        })
    sections = [s for s in sections if s["items"]]
    return {"key": key, "title": title, "description": desc, "sections": sections}

# ---------- Procedures ----------
def parse_procedures():
    ws = wb['Procedures']
    sections = []
    cur = None
    for r in ws.iter_rows(min_row=1, max_row=ws.max_row):
        cell = r[1]
        val = cell.value
        if val is None or (isinstance(val, str) and not val.strip()):
            continue
        text = clean(val)
        bold = bool(cell.font and cell.font.bold)
        if bold:
            cur = {"label": text, "items": []}
            sections.append(cur)
            continue
        if cur is None:
            cur = {"label": "General Procedures", "items": []}
            sections.append(cur)
        note = clean(r[2].value) if len(r) > 2 else ""
        item = {
            "id": nid("proc"),
            "no": "",
            "tag": "",
            "text": text,
            "reference": "",
            "meta": {}
        }
        if note:
            item["meta"]["Example note (from source workbook)"] = note
        cur["items"].append(item)
    sections = [s for s in sections if s["items"]]
    return {
        "key": "procedures", "title": "Substantive Audit Procedures",
        "description": "Financial-statement-area-wise substantive audit procedures (Property Plant & Equipment, Investments, Trade Receivables, Borrowings, Expenses, etc.). Use the Status / Remarks fields on each line to record your own engagement's progress.",
        "sections": sections
    }

# ---------- EP & EQCR Mandatory Sign-offs ----------
def parse_epeqcr():
    rows = get_rows('EP&EQCR Mand Sign offs', 11)
    sections = {}
    order = []
    for r in rows:
        r = list(r) + [None] * 10
        if is_blank(r[:10]):
            continue
        _, sno, phase, doc, reference, ep_mand, ep_status, eqr_mand, eqr_status, remarks = r[:10]
        if not clean(doc):
            continue
        phase_c = clean(phase) or "General"
        if phase_c not in sections:
            sections[phase_c] = {"label": phase_c, "items": []}
            order.append(phase_c)
        meta = {}
        if clean(ep_mand):
            meta["EP Mandatory"] = clean(ep_mand)
        if clean(eqr_mand):
            meta["EQR Mandatory"] = clean(eqr_mand)
        if clean(remarks):
            meta["Remarks (source)"] = clean(remarks)
        sections[phase_c]["items"].append({
            "id": nid("epeqcr"),
            "no": clean(sno),
            "tag": "",
            "text": clean(doc),
            "reference": clean(reference),
            "meta": meta
        })
    return {
        "key": "epeqcr", "title": "EP & EQCR Mandatory Sign-offs",
        "description": "Mandatory documents requiring Engagement Partner (EP) and Engagement Quality Control Reviewer (EQR) sign-off, grouped by engagement phase.",
        "sections": [sections[k] for k in order]
    }

# ---------- Balance Confirmations ----------
def parse_balance_conf():
    rows = get_rows('Balance Confirmations', 6)
    items = []
    for r in rows:
        r = list(r) + [None] * 5
        sno, text = r[1], r[2]
        if not clean(text):
            continue
        items.append({"id": nid("bc"), "no": clean(sno), "tag": "", "text": clean(text), "reference": "", "meta": {}})
    return {
        "key": "balanceconf", "title": "Balance Confirmations Checklist",
        "description": "Checklist to track balance confirmation requests and receipts (banks, lenders, customers, vendors, related parties, etc.) for all periods under audit.",
        "sections": [{"label": "Balance Confirmations", "items": items}]
    }

# ---------- Closing Formalities ----------
def parse_closing():
    rows = get_rows('Clos.Formalities', 10)
    items = []
    for r in rows:
        r = list(r) + [None] * 6
        sno, text, hard, soft = r[1], r[2], r[3], r[4]
        if not clean(text):
            continue
        meta = {}
        if clean(hard):
            meta["Hard Copy"] = clean(hard)
        if clean(soft):
            meta["Soft Copy"] = clean(soft)
        items.append({"id": nid("close"), "no": clean(sno), "tag": "", "text": clean(text), "reference": "", "meta": meta})
    return {
        "key": "closing", "title": "Closing Formalities Checklist",
        "description": "Checklist of closing deliverables to be documented, both in hard copy and soft copy, at the completion stage of the audit.",
        "sections": [{"label": "Closing Deliverables", "items": items}]
    }

# ---------- Internal Guidances (reference table, read-only) ----------
def parse_guidances():
    rows = get_rows('Internal Guidances', 8)
    items = []
    for r in rows:
        r = list(r) + [None] * 4
        sno, date, topic, ref = r[:4]
        if not clean(topic):
            continue
        items.append({"no": clean(sno), "date": clean(date), "topic": clean(topic), "reference": clean(ref)})
    return items

# ---------- Permanent File Index (reference checklist, simple) ----------
def parse_paf():
    rows = get_rows('Permanent File Index', 15)
    items = []
    for r in rows:
        r = list(r) + [None] * 5
        sno, particulars = r[0], r[1]
        if not clean(particulars) or not clean(sno):
            continue
        items.append({"id": nid("paf"), "no": clean(sno), "tag": "", "text": clean(particulars), "reference": "", "meta": {}})
    return {
        "key": "paf", "title": "Permanent Audit File (PAF) Index",
        "description": "Index of documents of a permanent nature (constitutional documents, financials, agreements, etc.) that should be maintained in the Permanent Audit File and cross-referenced in APT.",
        "sections": [{"label": "Permanent File Documents", "items": items}]
    }

data = {
    "meta": {
        "sourceFile": "APT_Checklist_V3Jan2024.xlsx",
        "appTitle": "APT Audit Checklist",
        "firm": "M S K A & Associates",
    },
    "checklists": [
        parse_appointment(),
        parse_paf(),
        parse_stage('Planning Stage ', 'planning', 'Stage I & II — Planning',
                    16, "Scoping, acceptance, independence, materiality, risk assessment and other planning-stage procedures, including IIP review questions."),
        parse_stage('Execution Stage ', 'execution', 'Stage III & IV — Execution',
                    18, "Fieldwork execution checklist by financial statement area, workpapers, and IIP review questions."),
        parse_procedures(),
        parse_epeqcr(),
        parse_balance_conf(),
        parse_closing(),
    ],
    "internalGuidances": parse_guidances()
}

with open('/home/claude/apt/data.json', 'w') as f:
    json.dump(data, f, ensure_ascii=False, indent=1)

for c in data["checklists"]:
    n = sum(len(s["items"]) for s in c["sections"])
    print(c["key"], c["title"], "sections:", len(c["sections"]), "items:", n)
print("internal guidances:", len(data["internalGuidances"]))
