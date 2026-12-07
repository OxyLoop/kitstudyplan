"""Markdown rendering of the extraction report (standard library only; shared by extract_handbook.py and offerings.py)."""


def report_md(r):
    s = r["summary"]
    out = ["# Extraction report", "", f"Source: `{r['pdf']['file']}` ({r['pdf']['pages']} pages, sha256 `{r['pdf']['sha256'][:16]}…`)", "",
           "## Summary", "", "| Metric | Value |", "|---|---|"]
    for k, v in s.items():
        if not isinstance(v, dict):
            out.append(f"| {k} | {v} |")
        elif not k.endswith("Codes"):
            out.append(f"| {k} | {', '.join(f'{a}: {b}' for a, b in v.items()) or '—'} |")
    for title, key in (("Errors", "errorCodes"), ("Warnings", "warningCodes"), ("Ambiguities", "ambiguityCodes")):
        out += ["", f"### {title} by code", ""]
        out += [f"- `{k}`: {v}" for k, v in sorted(s[key].items())] or ["- none"]
    out += ["", "## Missing module fields", ""]
    out += [f"- `{k}`: {v['count']} ({', '.join(v['ids'][:12])}{' …' if v['count'] > 12 else ''})"
            for k, v in r["missingModuleFields"].items()] or ["- none"]
    out += ["", "## Missing component fields", ""]
    out += [f"- `{k}`: {v['count']} ({', '.join(v['ids'][:12])}{' …' if v['count'] > 12 else ''})"
            for k, v in r["missingComponentFields"].items()] or ["- none"]
    for title, key in (("Errors", "errors"), ("Warnings", "warnings"), ("Unresolved ambiguities", "ambiguities")):
        out += ["", f"## {title}", ""]
        items = r[key]
        if not items:
            out.append("- none")
        for it in items:
            ctx = ", ".join(f"{k}={v}" for k, v in it.items() if k not in ("code", "message"))
            out.append(f"- **{it['code']}** {it['message']} ({ctx})")
    out += ["", "## Notes", ""] + [f"- {n}" for n in r["notes"]]
    return "\n".join(out) + "\n"
