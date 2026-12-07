"""Semester offering evidence for modules (generic, any semester).

Used by extract_handbook.py during a full extraction, and runnable on its own to refresh the
`offering` field of the already-extracted data without re-reading the PDF:

    python extraction/offerings.py          # rewrites public/data/modules.json + extraction reports

Only the Python standard library is used. The derivation is deterministic and never infers an
offering: it records

  courseListings  courses printed in a component's "Courses" table, grouped by their semester label
                  (the handbook of 20/10/2026 lists "WT 26/27" and "ST 2026" only)
  notes           sentences in module/component texts that name a specific semester
                  (e.g. "will be offered for the first time in summer term 2027"), classified by
                  explicit wording only; anything else is kept as a plain "mention"
  usage           "Usage until …" / "First usage possible from/until …" limits of structure listings

The app decides availability per semester from this evidence plus the module recurrence.
"""
from __future__ import annotations

import json
import re
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
OUT = ROOT / "public" / "data"
REPORT_DIR = ROOT / "extraction" / "report"

MODULE_ID_RE = re.compile(r"\bM-[A-Z]+-\d{6}\b")

# ------------------------------------------------------------------ semester labels

def semester_order(label: str) -> int:
    """'SS 2026' < 'WS 2026/27' < 'SS 2027' (winter term of year Y sorts after summer term of year Y)."""
    m = re.match(r"^(WS|SS) (\d{4})", label)
    if not m:
        return 0
    return int(m.group(2)) * 2 + (1 if m.group(1) == "WS" else 0)


def ws_label(y1: int) -> str:
    return f"WS {y1}/{str(y1 + 1)[2:]}"


# A semester named in running text. Two-digit forms ("WT 26/27") only appear in course tables
# and are handled there, so four-digit years are required here.
SUMMER_RE = re.compile(r"\b(?:summer\s+(?:term|semester)|SoSe|SS|ST|Sommersemester)\s+(?:of\s+)?(20\d{2})\b", re.I)
WINTER_RE = re.compile(
    r"\b(?:winter\s+(?:term|semester)|WiSe|WS|WT|Wintersemester)\s+(?:of\s+)?(20\d{2})(?:\s*/\s*(?:20)?(\d{2}))?\b", re.I)

# Explicit wording only. Order matters: the first matching rule wins.
NOTE_RULES: list[tuple[str, re.Pattern]] = [
    # the sentence is about a different (new) module, not this record
    ("other-module", re.compile(r"\bnew module\b|\bneue[snm]? Modul\b", re.I)),
    ("not-offered", re.compile(r"\bnot\s+(?:be\s+)?offered\b|\bcannot\s+be\s+offered\b|\bno\b[^.]{0,40}\bwill\s+be\s+offered\b"
                               r"|\bnicht\s+angeboten\b|\bentf[äa]llt\b", re.I)),
    ("last-offered", re.compile(r"\bfor the last time\b|\blast time\b|\bzum letzten Mal\b|\bletztmalig\b", re.I)),
    ("available-from", re.compile(r"\bas from\b|\bas of\b|\bstarting (?:from|with|in)\b|\bab dem\b", re.I)),
    ("first-offered", re.compile(r"\boffered\b[^.]{0,40}?\b(?:first|1st)\s+time\b|\boffered\s+fo\s*r\s*the\s+first\s+time\b|\berstmals\b", re.I)),
    ("offered", re.compile(r"\boffered\s+(?:in\s+\w+\s+)?(?:in|during)\b|\bwird\b[^.]{0,40}\bangeboten\b", re.I)),
]


def classify_sentence(sentence: str, own_id: str | None) -> str:
    others = {x for x in MODULE_ID_RE.findall(sentence) if x != own_id}
    if others:
        return "other-module"
    for kind, rx in NOTE_RULES:
        if rx.search(sentence):
            return kind
    return "mention"


def sentence_around(text: str, start: int, end: int) -> str:
    """The sentence (or bullet/line) containing text[start:end], whitespace-normalised."""
    left = max(text.rfind(". ", 0, start), text.rfind("\n\n", 0, start), text.rfind("•", 0, start))
    left = 0 if left < 0 else left + 1
    stops = [i for i in (text.find(". ", end), text.find("\n\n", end), text.find("•", end)) if i >= 0]
    right = min(stops) + 1 if stops else len(text)
    return re.sub(r"\s+", " ", text[left:right]).strip(" •")


def semester_notes(text: str, page: int | None, source_id: str, source_kind: str, field: str,
                   own_module: str | None) -> list[dict]:
    out = []
    for rx, term in ((SUMMER_RE, "ST"), (WINTER_RE, "WT")):
        for m in rx.finditer(text):
            y = int(m.group(1))
            label = f"SS {y}" if term == "ST" else ws_label(y)
            sentence = sentence_around(text, m.start(), m.end())
            out.append({
                "semester": label,
                "term": term,
                "kind": classify_sentence(sentence, own_module),
                "text": sentence,
                "page": page,
                "sourceId": source_id,
                "sourceKind": source_kind,
                "field": field,
            })
    return out


# ------------------------------------------------------------------ usage limits

MONTHS = {m: i + 1 for i, m in enumerate(["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"])}
USAGE_PART_RE = re.compile(r"Usage (until|from) (\d{1,2})/(\d{1,2})/(\d{4})")
USAGE_NOTE_RE = re.compile(r"First usage possible (until|from) ([A-Z][a-z]{2}) (\d{1,2}), (\d{4})")


def usage_limits(m: dict) -> list[dict]:
    out, seen = [], set()

    def add(kind, date, raw, path):
        key = (kind, date, path)
        if key not in seen:
            seen.add(key)
            out.append({"kind": kind, "date": date, "raw": raw, "path": path, "page": m["pages"]["start"]})

    for p in m.get("partOf", []):
        mm = USAGE_PART_RE.search(p.get("usage") or "")
        if mm:
            kind, mo, d, y = mm.groups()
            add(kind, f"{y}-{int(mo):02d}-{int(d):02d}", mm.group(0), p.get("path"))
    for sl in m.get("structureListings", []):
        for n in sl.get("notes", []):
            mm = USAGE_NOTE_RE.search(n)
            if mm and mm.group(2) in MONTHS:
                kind, mon, d, y = mm.groups()
                date = f"{y}-{MONTHS[mon]:02d}-{int(d):02d}"
                if not any(u["kind"] == kind and u["date"] == date for u in out):
                    add(kind, date, n.strip(), sl.get("node"))
    return out


# ------------------------------------------------------------------ main derivation

def derive_offering(m: dict, comp_by_id: dict, structure_terms: list[str]) -> tuple[dict, list[str]]:
    """Return (offering, activity types) for one module."""
    listings: dict[str, dict] = {}
    types: set[str] = set()
    notes: list[dict] = []
    for key, sec in m.get("sections", {}).items():
        notes += semester_notes(sec.get("text") or "", sec.get("page"), m["id"], "module", key, m["id"])
    for cr in m["components"]:
        c = comp_by_id.get(cr["id"])
        if not c:
            continue
        for co in c["courses"]:
            types.update(co["types"])
            sem = co["semester"]
            if not sem.get("label"):
                continue
            bucket = listings.setdefault(sem["label"], {"semester": sem["label"], "term": sem["term"], "courses": []})
            bucket["courses"].append({"componentId": c["id"], "number": co["number"], "title": co["title"],
                                      "types": co["types"], "mode": co["mode"]})
        for key, sec in c.get("sections", {}).items():
            notes += semester_notes(sec.get("text") or "", sec.get("page"), c["id"], "component", key, m["id"])
        for ex in c.get("excerpts", []):
            for key, sec in (ex.get("sections") or {}).items():
                notes += semester_notes(sec.get("text") or "", sec.get("page") or ex.get("page"), c["id"], "component",
                                        f"course:{ex.get('number') or ex.get('title')}:{key}", m["id"])
    # the same sentence is often repeated in several course excerpts: keep the first occurrence
    uniq, seen = [], set()
    for n in notes:
        k = (n["semester"], n["kind"], n["text"])
        if k not in seen:
            seen.add(k)
            uniq.append(n)
    offering = {
        "recurrence": m["recurrence"]["normalized"],
        "structureTerms": structure_terms,
        "courseListings": sorted(listings.values(), key=lambda b: semester_order(b["semester"])),
        "notes": uniq,
        "usage": usage_limits(m),
    }
    return offering, sorted(types)


def summary_counts(modules: list[dict]) -> dict:
    listed: dict[str, int] = {}
    for m in modules:
        for b in m["offering"]["courseListings"]:
            listed[b["semester"]] = listed.get(b["semester"], 0) + 1
    explicit: dict[str, int] = {}
    for m in modules:
        for sem in sorted({n["semester"] for n in m["offering"]["notes"] if n["kind"] in ("offered", "first-offered")}):
            explicit[sem] = explicit.get(sem, 0) + 1
    return {
        "modulesWithWinterRecurrence": sum(m["recurrence"]["normalized"] in ("WT", "WT+ST") for m in modules),
        "modulesWithSummerRecurrence": sum(m["recurrence"]["normalized"] in ("ST", "WT+ST") for m in modules),
        "modulesWithCourseListings": dict(sorted(listed.items(), key=lambda kv: semester_order(kv[0]))),
        "modulesWithExplicitOfferingNotes": dict(sorted(explicit.items(), key=lambda kv: semester_order(kv[0]))),
        "modulesWithSemesterNotes": sum(1 for m in modules if m["offering"]["notes"]),
        "modulesWithUsageLimits": sum(1 for m in modules if m["offering"]["usage"]),
    }


OFFERING_NOTE = ("Semester offering evidence is kept per semester: course-table listings (the handbook lists 'WT 26/27' and "
                 "'ST 2026' courses only), explicitly worded semester notes, and usage limits. A recurrence such as "
                 "'Each summer term' is not a confirmation for a specific semester.")


def apply_to_report(report: dict, modules: list[dict]) -> dict:
    """Replace the offering-related summary counts and note (keeps every other field and the key order)."""
    counts = summary_counts(modules)
    summary = {}
    for k, v in report["summary"].items():
        if k == "modulesScheduledWS2026":
            continue
        if k == "modulesWithWinterRecurrence":
            summary.update(counts)
            continue
        if k in counts:
            continue
        summary[k] = v
    for k, v in counts.items():
        summary.setdefault(k, v)
    report["summary"] = summary
    notes = [n for n in report["notes"] if not n.startswith("Recurring offering (module 'Recurrence')")
             and not n.startswith("Semester offering evidence")]
    notes.insert(1, OFFERING_NOTE)
    report["notes"] = notes
    return report


def dump(path: Path, obj) -> None:
    path.write_text(json.dumps(obj, ensure_ascii=False, indent=None, separators=(",", ":")), encoding="utf-8")


def main() -> int:
    from reporting import report_md  # stdlib-only helper shared with extract_handbook.py

    modules = json.loads((OUT / "modules.json").read_text(encoding="utf-8"))
    comps = {c["id"]: c for c in json.loads((OUT / "module-components.json").read_text(encoding="utf-8"))}
    for m in modules:
        m["offering"], m["activityTypes"] = derive_offering(m, comps, m["offering"]["structureTerms"])
    dump(OUT / "modules.json", modules)
    report = apply_to_report(json.loads((OUT / "extraction-report.json").read_text(encoding="utf-8")), modules)
    dump(OUT / "extraction-report.json", report)
    REPORT_DIR.mkdir(parents=True, exist_ok=True)
    (REPORT_DIR / "extraction-report.json").write_text(json.dumps(report, ensure_ascii=False, indent=2), encoding="utf-8")
    (REPORT_DIR / "extraction-report.md").write_text(report_md(report), encoding="utf-8")
    c = summary_counts(modules)
    print(f"modules={len(modules)} courseListings={c['modulesWithCourseListings']} "
          f"explicitNotes={c['modulesWithExplicitOfferingNotes']} usageLimits={c['modulesWithUsageLimits']}")
    return 0


if __name__ == "__main__":
    sys.path.insert(0, str(Path(__file__).resolve().parent))
    sys.exit(main())
