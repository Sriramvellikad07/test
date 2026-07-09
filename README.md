# Audit Workspace — APT Checklist & Procedure Library

A shared, live-synced audit workspace built around the actual engagement
lifecycle — Pre-Engagement, Planning, Execution, Completion — plus the FS-area /
risk / residual-risk / opening-balance-testing procedure library, an assertion
coverage matrix, an open-queries register and a lightweight Preparer/Reviewer/EQCR
sign-off tracker. It replaces two separate spreadsheets (**APT_Checklist_V3Jan2024.xlsx**
and **APT_Library_procedures_V10Mar2026.xlsx**) with one tool the whole engagement
team works in at the same time.

No build step, no framework, no bundler: it's plain HTML/CSS/JS, with Firebase
(Authentication + Firestore) loaded straight from Google's CDN as native ES modules.

## What's in it

- **Overview** — engagement summary, lifecycle progress by phase, materiality
  calculator, recent activity feed.
- **Audit Lifecycle** — Pre-Engagement (appointment formalities, permanent audit
  file index), Planning, Execution (Stage III/IV plus substantive procedures),
  Completion (EP/EQCR sign-offs, balance confirmations, closing formalities).
  Each checklist has its own status per item (Not started / In Progress / Done /
  N/A / Query), free-text remarks, custom columns/sections/items, CSV export, and
  a three-stage Preparer → Reviewer → EQCR sign-off.
- **Procedure Library** — ~1,460 reference procedures by FS area, risk, residual
  risk and opening-balance testing, each tagged with the assertions it tests
  (Completeness, Existence, Accuracy, Valuation, Presentation). Any procedure can
  be linked straight into this engagement's Execution or Substantive Procedures
  checklist as a working item.
- **Assertion Coverage** — a heat-map of how many library procedures test each
  assertion per FS area, plus how many have actually been linked into this
  engagement, so gaps are visible before fieldwork starts.
- **Query Log** — every item currently marked "Query" across all eight
  checklists, in one place.
- **Sign-off Status** — all eight checklists' Preparer/Reviewer/EQCR sign-offs on
  one screen.
- **Search** — full-text across every checklist and the whole procedure library.

Every teammate signed in to the same engagement sees the same data update live —
there's no "refresh to see changes."

## Files

```
index.html            app shell (auth screen, engagement picker, app layout)
styles.css            all styling
app.js                all application logic (vanilla JS ES module)
firebase-config.js     your Firebase project's web config
firebase-init.js       thin wrapper around Firebase Auth + Firestore
firestore.rules        security rules (gate by firm email domain)
firestore.indexes.json Firestore index config (empty — none needed yet)
firebase.json          Hosting + emulator config
data.json              checklist & library content, generated from the two source workbooks
parse_source_xlsx.py   regenerates the checklist portion of data.json from the source workbook
parse_library_xlsx.py  regenerates the library portion of data.json from the library workbook
```

## One-time Firebase setup

This app needs a Firebase project with **Authentication** and **Firestore**
turned on.

1. Create a project at <https://console.firebase.google.com> (or reuse an
   existing one).
2. **Authentication** → Sign-in method → enable **Email/Password**.
3. **Firestore Database** → Create database (production mode is fine — the
   rules in this repo lock it down; start in whatever region is closest to your
   team).
4. **Project settings → General → Your apps** → add a **Web app**, and copy the
   config object it gives you into `firebase-config.js` in this repo (it's
   already pre-filled here with this project's config — replace it if you fork
   this app for a different Firebase project).
5. **`firestore.rules`** already gates access to `@mska.in` — change it if you
   fork this for a different firm (or replace the whole `isTeamMember()` check
   with your own access rule, e.g. a per-user allowlist document). Deploy the
   rules after any change:
   ```bash
   npm install -g firebase-tools   # one-time
   firebase login
   firebase use --add              # pick your project
   firebase deploy --only firestore:rules
   ```

Everyone who signs up with a matching email can read and write every engagement
in this Firestore project — there's no per-engagement permission model. That
mirrors a shared internal working file, not a multi-tenant SaaS product; tighten
`isTeamMember()` if you need more isolation.

## Run it locally

Because the app loads `data.json` and Firebase's CDN modules, opening
`index.html` as a `file://` URL won't work. Serve the folder and it talks to
your real Firebase project:

```bash
npx serve .
# or
python3 -m http.server 8080
```

### Fully offline dev loop (Firebase Emulator Suite)

`firebase-init.js` auto-connects to the local emulators whenever the page is
served from `localhost`/`127.0.0.1`, so you can develop and test without
touching the real project or needing network access to the Firebase CDN
scripts (vendor them locally if your network blocks `gstatic.com`):

```bash
firebase emulators:start --only auth,firestore,hosting --project demo-apt-test
# open http://127.0.0.1:5000
```

The Emulator UI (`http://127.0.0.1:4000`) lets you inspect Firestore documents
and Auth users while testing.

## Deploy to Firebase Hosting

Already configured in `firebase.json`:

```bash
firebase deploy --only hosting,firestore:rules
```

The CLI prints your live URL (`https://<project-id>.web.app`). Redeploy the
same way after any change; add a custom domain from Hosting → "Add custom
domain" in the Firebase console.

## Customizing / tailoring to a client

All checklist and library content lives in `data.json` as plain JSON — an array
of checklists, each with `sections` and `items` (`{id, no, tag, text,
reference, meta, assertions}`). Edit directly, or regenerate it from an updated
workbook using `parse_source_xlsx.py` / `parse_library_xlsx.py` (see the top of
each script for the expected sheet layout).

The audit-lifecycle grouping (which checklists sit under Pre-Engagement /
Planning / Execution / Completion) is defined in the `PHASES` constant near the
top of `app.js` — add or reorder checklists there if the firm's methodology
changes.

## Browser support

Modern evergreen browsers (Chrome, Edge, Firefox, Safari).
