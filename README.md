# CDS Study Planner

A local-first web app for choosing modules for **Winter Semester 2026/27** and **Summer Semester 2027** in the
**M.Sc. Computational and Data Science (KIT, SPO 2026)**. All academic data is extracted from
the official Module Handbook PDF (`mhb-master-cds.pdf`, 1,168 pages, dated 20/10/2026).

This is a personal planning aid. It is **not** an enrollment system, and it grants no official approval.

## Setup

Requirements: Node.js 20+ and Python 3.10+ (only needed to re-run the extraction).

```bash
npm install
npm run dev
```

Open http://localhost:5173. The extracted data is already in `public/data/`, so you don't need
to run the extraction just to use the app.

## Extraction

```bash
python -m pip install -r extraction/requirements.txt
npm run extract
```

`npm run extract` runs `python extraction/extract_handbook.py`. You can also pass a PDF path
directly: `python extraction/extract_handbook.py path/to/mhb-master-cds.pdf`.

The pipeline is deterministic: the same PDF always produces the same output. It reads every page
with PyMuPDF and works from text positions and font styles (headings, label/value grids, table
columns), not from guessed prose.

Output files in `public/data/`:

| File | Content |
|---|---|
| `handbook.json` | Metadata, PDF hash, chapters, PDF bookmarks, parsed printed table of contents |
| `program-structure.json` | Chapter 3 structure tree: subjects, SEE profiles, foci, specializations, elective groups and their constraints, election notes, modelled conditions |
| `modules.json` | 375 modules: header fields, all description sections (with page numbers), component table, "Part of", eligibility derived from the structure tables, offering evidence |
| `module-components.json` | 531 module components: type, credits, term, courses table (semester, number, SWS, type, mode, lecturers, study-portal link), sections, course excerpts |
| `regulations.json` | Disclaimer (p. 18) and study plan (pp. 19–32) split by chapter |
| `handbook-pages.json` | Verbatim text of every PDF page (fallback / "original text" view) |
| `extraction-report.json` | Validation report (also in `extraction/report/extraction-report.md`) |

The script also copies the PDF to `public/` so the app can link to a specific page (`/mhb-master-cds.pdf#page=N`).

PyMuPDF 2.x is required (`extraction/requirements.txt`). Older 1.x versions lay out some table
columns differently and do not reproduce the committed data.

### Semester offering data

`extraction/offerings.py` derives each module's `offering` object from the extracted data. It is called by
`extract_handbook.py`, and it can be re-run on its own (standard library only, no PDF needed):

```bash
npm run derive:offerings
```

`offering` holds, per module:

- `recurrence`: the normalised module recurrence.
- `courseListings`: the course-table entries, grouped by semester label. The handbook contains tables for
  SS 2026 and WS 2026/27 only.
- `notes`: handbook sentences that name a semester, with page, source and a kind. The kinds are
  `offered`, `first-offered`, `not-offered`, `last-offered`, `available-from`, `other-module` and `mention`.
- `usage`: "usable until/from" dates from the structure tables.

Nothing is inferred beyond these quotes.

### Validation

The extractor runs these checks and writes the results to the report:

- duplicate module and component IDs
- comparison against the printed table of contents and the PDF bookmarks (missing or extra IDs, start-page mismatches)
- page references: in range, and the record's ID appears on its start page
- **verbatim value checks**: 4,735 extracted values (credits, grading, recurrence, language, type, component IDs, course numbers) are confirmed to appear on the record's PDF pages
- module ↔ component linkage in both directions, plus component credits in the module table vs. the component page
- module credits vs. structure-table credits, and the sum of mandatory component credits
- every structure entry resolves to a described module; module "Part of" entries are cross-checked with the structure tree
- missing fields per module and component

Current result: **0 errors**; 92 warnings, all of which are handbook entries that contain only
header data and no description sections; 1 ambiguity (see Limitations).

## Features

- **Semester selector** (sidebar on desktop, header on mobile): WS 2026/27 or SS 2027. It changes which semester you browse and plan. Every semester keeps its own plan, and switching never removes anything. The choice is remembered, and existing users start in WS 2026/27.
- **Module Explorer**: search (name, module ID, component ID, coordinator) and filters for availability in the selected semester, handbook offering pattern, language, subject, SEE profile, specialization, credits, mandatory/elective/research project, course type (taken from the handbook's course tables) and saved modules.
  - The default view is modules expected in the selected semester, English-taught, CDS subjects. Every default can be removed.
  - Each module shows an availability badge for the selected semester (see below).
  - In SS 2027 a note explains that a regular summer recurrence does not guarantee an SS 2027 offering.
- **Module details**: a template-based overview built only from extracted fields; every handbook section with its page number; components with assessments, course listings and course descriptions; the complete original page text; and links to the PDF page.
- **Module details**: availability in both semesters, with the course listings, quoted handbook statements, warnings and page links behind each status.
- **Compare**: up to 3 modules side by side, with differing rows highlighted. Shows availability in the selected semester and in the other one.
- **Semester Planner**: one independent plan per semester. Each plan has:
  - its own modules and subject assignments (no double counting)
  - its own target ECTS, notes, external courses, manually entered times and timetable choices
  - time-conflict detection within that semester only

  The planner also shows a combined degree plan: both semesters, their total, and what remains toward 120 ECTS.
  - A module planned in two semesters is flagged and counted only once, in the earliest semester.
  - Planned ECTS are never shown as completed, and there are no grades or GPA.
  - Everything is saved in `localStorage`.
- **Import / export**:
  - **Export** the selected semester (`cds-plan-ws2026-27.json`, `cds-plan-ss2027.json`) or all semesters (`cds-plan-all-semesters.json`).
  - **Import (replace)**: a semester file replaces only that semester. An all-semesters file replaces everything.
  - **Add from file (merge)**: adds missing entries only and never changes existing ones.
  - Files from the first release (single WS 2026/27 plan) still import, into WS 2026/27.
  - Partial files without a semester (for example an external-course file) go to the selected semester.
  - Every file is validated before anything changes.
- **External courses**: courses outside the Module Handbook (for example Language Center courses) can be added in the planner with a title, course number, ECTS, subject, registration status, room, start date and weekly times. They count once in the planned total and take part in conflict detection. Their credits stay "recognition pending" and are never counted as completed, so a requirement met only through them shows "Requires manual approval". External courses belong to one semester plan.
- **Degree Requirements**: works on all semester plans combined, each module counted once. A table shows the per-semester and combined ECTS, and duplicates are listed. It checks subject ranges, the 80-ECTS rule with its one-time final overrun, HPC/RDM and IQ, the SEE profile and EE&IT focus, specialization requirements (Math seminar, CS seminar + lab, SEE profile research projects) and approval notes. Statuses: Valid / Incomplete / Potential conflict / Requires manual approval / Cannot be verified. Every rule cites PDF pages.
- **Handbook & Data**: study plan text, the browsable program structure, a module-component index, a page-text viewer and the extraction report.
- **Settings**:
  - Semester selector and preferred language.
  - SEE profile (plus EE&IT focus) and intended specialization. These are global, for all semesters.
  - Target ECTS for the selected semester.
  - Changing a profile warns if planned modules in any semester would become ineligible. Nothing is deleted.
  - Shows the data stored per semester, the migration status, and a download of the backup from the previous version.

## Semester model and stored data

Semesters are defined in `src/lib/semesters.ts`: ID, labels, term, dates and file slug. Adding a later semester means adding an entry there.

Browser storage keys:

| Key | Content |
|---|---|
| `cds-study-planner/v2` | Current state: `activeSemester`, one plan per semester, global saved modules, comparison and settings |
| `cds-study-planner/v1` | First-release data. It is read once and never modified or deleted. |
| `cds-study-planner/v1-backup` | A copy of the v1 data, made before migration |
| `cds-study-planner/migration` | When the migration ran, whether the result was verified by reading it back, and the item counts |

**Migration.** On first load, v1 data becomes the WS 2026/27 plan (modules, times, external courses, notes, timetable choices, target ECTS), and SS 2027 starts empty.
- It runs only once: as soon as v2 data exists, v1 is ignored.
- Unreadable data is copied to a `…-unreadable` key instead of being overwritten.
- If the migrated data cannot be verified in storage, the app says so and keeps the backup.

## Tests

```bash
npm test
```

80 tests in two files. `src/tests/app.test.ts` covers dataset integrity against the TOC, ID uniqueness, module ↔ component links,
sample handbook facts, winter filtering, search, duplicate prevention, ECTS accounting, the
SEE-profile eligibility check, time-conflict detection, "schedule not verified", persistence
round-trips, the 80-ECTS overrun rule, group limits for the CS research project, and the
handling of incomplete data.

`src/tests/semesters.test.ts` covers:
- the semester model
- SS 2027 availability classification (confirmed vs. regular vs. both vs. uncertain vs. other term), and that a recurrence alone never confirms SS 2027
- warnings for contradicting evidence
- semester-aware filters
- independent semester plans, duplicates, per-semester and combined ECTS
- semester-scoped conflicts and campus events
- the v1 → v2 migration: idempotency, backup, malformed and unwritable storage
- semester and all-semester export/import, merge vs. replace, first-release files and validation

## How offering information is interpreted

Availability is computed for the selected semester (`src/lib/availability.ts`):

| Label | Meaning |
|---|---|
| **Confirmed for {semester}** | Explicit evidence. Either a component's course table lists a course for that semester, or a handbook sentence states that the module or a course is offered (or first offered) then. Even this contains no meeting times. |
| **Regular summer / winter offering** | Recurrence is "Each summer term" (or "Each winter term") for the matching term, with no explicit evidence. This is a pattern, not a confirmation. |
| **Offered in both semesters** | Recurrence is "Each term", with no explicit evidence. |
| **Availability uncertain** | "Irregular" or "see Annotations", with no explicit evidence. Never treated as available. |
| **Normally offered in winter / summer** | Recurrence names the other term. |
| **Not specified** | No recurrence in the handbook. |

Contradicting evidence is kept as warnings with page references and quotes:
- recurrence does not match a listing
- "not offered" in this semester
- "for the last time" in an earlier semester
- usage ends before, or starts after, the semester

**SS 2027.** The handbook (dated 20/10/2026) has course tables for SS 2026 and WS 2026/27 only. Only **one** module (`M-BGU-107916`) is confirmed for SS 2027, by explicit statements on pp. 145, 633 and 634. Every other SS 2027 status is **inferred from the recurrence pattern**. SS 2026 listings are shown as context only.

Original values are always kept next to normalised ones (`WT`, `ST`, `WT+ST`, `IRREGULAR`, `SEE_NOTES`, `UNKNOWN`).

## Limitations

- **SS 2027 availability is mostly inferred.** See above. Re-check against the SS 2027 course catalogue once it is published.
- **Verified KIT Campus appointments exist for WS 2026/27 only.** They are matched by semester label and never appear in the SS 2027 plan. `python scripts/sync-campus.py --semester "SS 2027"` (writes `*-ss2027.json` files) is prepared for when SS 2027 events are published.
- **No meeting times.** The handbook has no weekly schedules, so the app never shows any. You enter times manually, and conflicts are checked only between those times. A module without times is shown as "Schedule not verified".
- **Study plan Tables 1–5** (PDF pp. 21, 29–32) are images without a text layer. They are not extracted; the app links to those pages.
- **92 handbook entries have no description sections** (mostly Informatics modules and some components). The app shows "Not specified in handbook" and links to the PDF page.
- **Inconsistent offering data in the handbook:** for example, 7 modules have recurrence "Each summer term" while a component lists a WT 26/27 course (such as an announcement block or the first part of a two-term module). These cases are shown as "Cannot be verified" instead of being resolved automatically.
- **Duplicate section number:** the handbook numbers two structure sections `3.5.3.6.1` (EE&IT foci in the specialization). The second one is stored as `3.5.3.6.1#2`.
- **The overview text is template-based**, built from handbook fields plus the first sentence of the Competence Goal quoted verbatim. No AI-generated summaries are used.
- **The rules checker is simplified.** It works on your tentative WS 2026/27 and SS 2027 plans only (no completed semesters or grades). It approximates exam-registration order by the order in which you added modules (for the 80-ECTS rule). Prerequisites are shown as text to check; they are not evaluated. Examination Committee decisions, recognition of external modules, and CESS foci balance cannot be verified.
- Four glyph-encoding artefacts in the embedded study-plan PDFs (ligatures such as `ﬁ`, a font that maps "ff" to `Ư`, and a symbol-font bullet) are normalised in the structured text. `handbook-pages.json` keeps the raw text.
- Data stays in this browser (`localStorage`). Use Export for backups or to move to another device.

## Deploying to GitHub Pages

The repository includes `.github/workflows/deploy.yml`. Every push to `main` runs the tests,
builds the app and publishes `dist/` to GitHub Pages.

1. On GitHub, go to **Settings → Pages → Build and deployment** and set **Source** to **GitHub Actions** (one-time setup).
2. Push to `main`. The site appears at `https://<user>.github.io/<repo>/`.

The build uses relative asset paths (`base: './'`) and hash-based routes (`#/module/…`), so it
works under any sub-path without server configuration. Plans are stored in each visitor's own
browser (`localStorage`), so nothing personal is published. Use Export / Import / Add from file to move a plan.

Personal files (exported plans, `german-course-*.json`, `*.private.json`) are git-ignored.
The source PDF is shipped once, as `public/mhb-master-cds.pdf`; the extractor uses it when the root copy is absent.

## KIT Campus schedules

`npm run sync:campus` rebuilds `src/data/campus-events.json` and `src/data/module-event-mappings.json`
from the handbook course tables and the manually verified records in `scripts/campus-manual.json`.
It does **not** contact KIT Campus unless you pass `--fetch`. Automated retrieval is not possible:
the Campus host answers every event request with a browser-verification challenge, which this project
does not bypass. The report is in `scripts/report/campus-sync-report.md`.
