# APT Audit Checklist — Web App

A working, interactive version of the **APT_Checklist_V3Jan2024.xlsx** workbook — rebuilt
as a static website so a team can check items off, add remarks, and track completion
live in a browser, with nothing to install.

Covers, as separate tabs:

- **Dashboard** — live stat cards, completion bar per checklist, status-mix donut, and a "needs attention" list of the lowest-completion sections; click any bar/row to jump to that checklist
- **Procedure Library** (from `APT_Library_procedures_V10Mar2026.xlsx`) — by FS area, by risk, residual risks, and opening-balance-testing, ~1,460 procedures, each searchable with its full description behind a help "?" button. Tracked separately from the Dashboard completion stats since it's a reference catalogue to select from, not a stage to finish.
- Appointment Formalities Checklist
- Permanent Audit File (PAF) Index
- Planning Stage (Stage I & II), including IIP review questions
- Execution Stage (Stage III & IV), including IIP review questions
- Substantive Audit Procedures (by financial-statement area)
- EP & EQCR Mandatory Sign-offs
- Balance Confirmations Checklist
- Closing Formalities Checklist
- Internal Guidances (read-only reference table)
- A built-in **User Guide** and a **step-by-step tutorial**

## Files

```
index.html      the app shell
styles.css      all styling (no external CSS framework)
app.js          all interactivity (vanilla JS, no build step)
data.json       the checklist content, generated from the original Excel file
netlify.toml    Netlify configuration (publish root, SPA fallback)
README.md       this file
```

There is no build step and no dependencies to install. Everything runs client-side.

## Run it locally

Because the app loads `data.json` with `fetch()`, opening `index.html` directly as a
`file://` URL will fail in most browsers (CORS). Serve the folder instead:

```bash
cd apt-checklist
python3 -m http.server 8080
# then open http://localhost:8080
```

or, with Node installed:

```bash
npx serve .
```

## Deploy to Firebase Hosting

A `firebase.json` is included, so this is ready to go with the standard Firebase CLI flow.

1. Install the CLI (one-time): `npm install -g firebase-tools`
2. Log in: `firebase login`
3. From inside this project folder, connect it to a Firebase project:
   ```bash
   firebase use --add
   ```
   Pick an existing project, or create one first at <https://console.firebase.google.com> (Hosting doesn't need Blaze/paid plan — the free Spark plan covers a static site like this).
4. Deploy:
   ```bash
   firebase deploy --only hosting
   ```
5. The CLI prints your live URL (`https://<project-id>.web.app`).

No build step, no functions, nothing else to configure — `firebase.json` already points `public` at the project root and serves `index.html`, `styles.css`, `app.js`, and `data.json` as-is.

**Redeploying after changes:** just run `firebase deploy --only hosting` again from the same folder.

**Custom domain:** Firebase console → Hosting → "Add custom domain" — same as any other Firebase Hosting site.

## Deploy to Netlify

**Fastest — drag & drop:**

1. Go to <https://app.netlify.com/drop>.
2. Drag this whole folder onto the page.
3. Netlify publishes it and gives you a live URL immediately.

**Git-connected (auto-deploys on every push):**

1. Push this folder to a GitHub/GitLab/Bitbucket repo.
2. In Netlify: **Add new site → Import an existing project**, pick the repo.
3. Leave the build command empty — `netlify.toml` already sets the publish directory
   to the project root.
4. Deploy.

## How data is stored

Everything a user checks, types, or fills in is saved to **localStorage in their own
browser** — there is no backend and nothing is uploaded anywhere. That means:

- Progress persists between visits on the same browser/device.
- It is **not** shared automatically between teammates or devices.
- Use the **Export progress (.json)** / **Import progress** buttons in the sidebar to
  back up or hand off a working file, the same way you might circulate the original
  Excel file.
- Each checklist also has its own **Export CSV** and **Print / Save as PDF** button.

If you need a shared, live, multi-user tracker instead of a per-browser one, that
requires adding a small backend (e.g. Netlify Functions + a database, or Supabase/
Firebase) — this version intentionally keeps things dependency-free and instantly
deployable.

## Customizing / tailoring to a client

All checklist content lives in `data.json` as plain JSON — one entry per checklist,
each with `sections` and `items`. Edit text, add or remove items, or add whole new
sections directly in that file, then re-deploy (or just re-drag the folder onto
Netlify Drop again).

If you'd rather regenerate `data.json` from a freshly updated Excel workbook, the
original parsing script (`parse.py`, not needed at runtime) shows exactly how each
sheet was mapped, in case you want to re-run it against a new file.

## Browser support

Modern evergreen browsers (Chrome, Edge, Firefox, Safari). No IE11 support.
