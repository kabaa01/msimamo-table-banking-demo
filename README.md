# Msimamo — a table banking / VSLA ledger, in the browser

**Live demo:** deploy this repo to GitHub Pages (instructions below) and it runs entirely in the visitor's browser — no server, no account, no data leaving their device.

Msimamo ("standing" / "position" in Kiswahili) is a client-side web app for the day-to-day bookkeeping of a table banking group — also called a VSLA (Village Savings and Loans Association), chama, or self-help group across East Africa. It digitises exactly what a treasurer currently tracks on paper or in a shared spreadsheet: member shares, monthly contributions, loans and reducing-balance interest, fines, meeting attendance, and a credit score derived from repayment behaviour.

## Why this exists

This demo is a working reconstruction of the real business logic found in a Kenyan table banking group's own Excel workbook (`TB_Sample.xlsm` — a genuine, in-use tool, not a hypothetical). That workbook runs on macros, hidden rows, and manual formula-dragging, which works but is fragile, hard to use on a phone, and only ever has one editable copy at a time. This app keeps the same rules — the same 5%-per-quarter reducing-balance loan interest, the same 300–850 credit score band, the same fine schedule — but as a small, fast, phone-first web page anyone in the group can open.

It also exists as a concrete illustration of **Tier 1** of the three-tier financial inclusion model proposed in a separate ILO ACCEL Kenya bid this project grew out of: "digitising the record-keeping of existing savings groups" isn't an abstract line in a proposal, it's this — a specific, working, testable piece of software.

## What it does

- **Members** — register members, shares, roles, join dates
- **Meetings & attendance** — track who showed up, was late, or sent an apology
- **Contributions** — record each month's share contribution per member
- **Loans** — issue loans, see a live reducing-balance interest schedule before you confirm, record repayments, and track overdue status automatically
- **Credit scoring** — a transparent, weighted 300–850 score per member built from payment history, credit utilisation, length of membership, and a qualitative (fines/conduct) factor — every weight is visible and editable in Group setup, not a black box
- **Dashboard** — the numbers a chairperson reads out first: total fund, loans outstanding, overdue count, average credit score, two charts
- **Reports** — JSON export/import, so a group can back up their data or move it to a new device
- **Group setup** — every rate, fine amount, and scoring weight is configurable per group, because no two groups' bylaws are identical

### What it deliberately does *not* do

The source workbook has 24 sheets; this demo implements the ones a treasurer touches every meeting, not all of them. Explicitly out of scope for this MVP: the external-funding weighted-scoring rubric (leverage ratio, gearing ratio, and other bank-facing metrics — a different audience than a group's own credit score), SMS/email reminder sending (the app can generate the data, but actually sending requires a paid SMS gateway, which is a real integration decision, not a demo one), and multi-group / multi-user accounts (this is single-group, single-device by design — see Data & privacy below).

## Data & privacy

Everything lives in the browser's `localStorage`. There is no backend, no account, and no network request after the page has loaded (even the charting library is vendored locally in `/vendor` rather than pulled from a CDN, specifically so the app keeps working somewhere with poor connectivity). That also means: data lives on one device unless you use Export/Import to move it, and clearing browser data clears the ledger — export a backup before doing that.

## Running it locally

No build step, no npm install required to just view it:

```bash
git clone <this-repo-url>
cd msimamo-table-banking-demo  # or whatever you named it
python3 -m http.server 8000
# open http://localhost:8000
```

Any static file server works — Python's is just already on most machines.

## Deploying to GitHub Pages

1. Create a new, empty repository on GitHub (don't initialise it with a README, license, or .gitignore — this project already has all three).
2. Get this code into a local git repository, either way works:

   **If you have the plain folder / zip:**

   ```bash
   cd msimamo-table-banking-demo
   git init
   git add .
   git commit -m "Initial commit"
   ```

   **If you have the `.bundle` file** (this preserves the actual development history — four commits documenting the build, the QA pass, and the fixes it found, rather than one squashed commit):

   ```bash
   git clone msimamo-table-banking-demo.bundle msimamo-table-banking-demo
   cd msimamo-table-banking-demo
   git log --oneline   # confirms you have the real history
   ```

3. Point it at GitHub and push:

   ```bash
   git branch -M main
   git remote add origin https://github.com/<your-username>/<your-repo-name>.git
   git push -u origin main
   ```

4. In the repository's **Settings → Pages**, set **Source** to "GitHub Actions" (the workflow in `.github/workflows/deploy.yml` handles the rest — it runs the full test suite on every push and only deploys if it passes).
5. After the first push, check the **Actions** tab; once the workflow finishes, your live URL appears in **Settings → Pages** and in the deployment's summary.

If you'd rather not use the Actions workflow, GitHub Pages also supports serving directly from a branch (Settings → Pages → Source → Deploy from a branch → `main` → `/ (root)`) with no workflow at all, since this is a plain static site.

## Testing

Two independent suites, both written to run without installing a test framework:

```bash
npm run test:unit     # 23 assertions on the pure loan-schedule and credit-scoring math — plain Node, no browser
npm run start          # in one terminal: serves the site on :8791
npm run test:e2e       # in another terminal: headless-Chromium suite — navigation, form validation,
                        # keyboard accessibility, mobile/tablet responsive overflow, and a full axe-core scan
```

### QA history (honest account, not a marketing claim)

This app went through several real rounds of automated testing during development, and the first pass **did** find genuine bugs — worth recording rather than hiding:

| Issue found | Root cause | Fix |
|---|---|---|
| Console errors on load | Google Fonts `@import` failed to load | Removed the external font dependency entirely; the app now uses system font stacks only — deliberate, given the low-connectivity use case |
| Skip-link wasn't the first Tab stop | `showView()` moved focus to `#main-content` on *initial* page load, not just on navigation | Focus now only moves on user-triggered navigation |
| Enter key didn't activate a focused button in one test | Bug in the test itself (tried to focus a button on a hidden view) | Fixed the test |
| Empty-form submission wasn't visibly/programmatically marked invalid | Native HTML `required` validation was intercepting submission before the app's own custom validation ran | Added `novalidate` to all modal forms; custom validation now also sets `aria-invalid` and `aria-describedby`, not just a CSS class |
| 263px of horizontal overflow at phone width | Classic CSS Grid `min-width:auto` blowout — a table's `min-width:560px` propagated up through its grid-item ancestor and defeated its own `overflow-x:auto` wrapper | Added `min-width:0` to the grid items |
| axe-core: empty table header | An unlabeled "actions" column header | Added screen-reader-only text via a `.sr-only` utility class |

Current status as of the last full run: **23/23 unit tests passing, 0 issues from the E2E/accessibility/responsive suite** (console errors, broken navigation, dashboard math, keyboard navigation, 375px/834px viewport overflow, and a full axe-core automated accessibility scan). That covers what automation can check — a human read-through, especially by someone who actually runs a table banking group, is still worth doing before relying on this for real money.

## Tech stack

Vanilla HTML/CSS/JS, no framework, no build step — deliberately, so the entire app is auditable by reading four small files (`js/logic.js`, `js/data.js`, `js/storage.js`, `js/app.js`) and so it stays fast on the low-end Android phones common in the target user base. Chart.js (MIT-licensed, vendored locally) is the only external library the shipped app depends on. Testing uses Playwright and axe-core as dev-only tooling — neither ships to the deployed site.

## License

MIT — see [LICENSE](LICENSE). The group rules and financial logic are adapted from a real Kenyan table banking group's own bylaws and workbook; specific figures (share value, interest rates, fine amounts) are examples and must be set to match your own group's actual bylaws in **Group setup** before relying on this for real money.
