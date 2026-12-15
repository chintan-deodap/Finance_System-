# DeoDap Logistics Finance

> **Part of Finance_System.** This folder is the React frontend of `C:\Finance\Finance_System`. Setup, startup and tests for the whole system are in the [root README](../README.md). Since the merge, the *Live invoices* pages use the real backend; everything listed below as mocked is still mocked.

A React rebuild of the clickable prototype in [`docs/DeoDap-Finance-UI-Preview.html`](docs/DeoDap-Finance-UI-Preview.html). It has the prototype's screens, layout, colours, data model and business rules for courier invoices, payments, weight disputes, refund claims, mails, reminders, reconciliation and courier rates.

**This is a front-end demo.** There is no backend. All data is demo data held in the browser's memory, nothing is saved, and no mail leaves the PC. See [What is mocked](#what-is-mocked) before using it for real work.

## Run it

Needs Node.js 18 or later and npm. Built and tested on Node 26.13.1 and npm 11.20.

```bash
npm install
npm run dev
```

Open <http://127.0.0.1:5173>. The dev server listens on this PC only (`127.0.0.1`), not on the network.

| Command | What it does |
|---|---|
| `npm run dev` | Development server with hot reload, port 5173 |
| `npm run build` | Type-checks (`tsc --noEmit`), then builds to `dist/` |
| `npm run preview` | Serves the built `dist/` on port 4173 |
| `npm run typecheck` | Type-check only |
| `npm run check` | Build, then all four checks below |

Reloading the browser resets all data to the demo seed.

## Checks

`npm run check` runs these after the build. Each script prints one line per check and exits non-zero on any failure.

| Script | What it proves |
|---|---|
| `check:seed` | `src/data/seed.ts` matches the prototype's own `seed()`, record by record and field by field, and the core business rules give the same numbers. These rules are TDS, held-back amounts, register groups, money and date formats, and search. |
| `check:routes` | Every page renders inside the app shell with the right title and sidebar highlight. It also lists the sidebar each of the 5 roles sees. |
| `check:components` | The shared components, the CSV format, list filtering, and the buttons and pages each role can and cannot see. |
| `check:screens` | Runs the prototype's own screen code and actions headless and compares the results with this app, every text, number and colour. It covers invoices, payments, disputes, mails, settings, dashboard, reports, rates and reconciliation. |

`check:seed` and `check:screens` load the prototype from `docs/`, so keep that file in place.

`scripts/extract-rate-data.mjs` regenerates `src/data/rateData.ts` from the prototype's `rateData()`. Run it only if the prototype's rate cards change.

None of the checks clicks through a real browser. After a change, click through the affected screens yourself.

## Using the demo

- **Today's date** is fixed at **10 Dec 2026, 10:30 AM IST**, so ages, due dates and reminders always show the same values.
- **Switch role** from the avatar menu at the top right, under "View as role". There are five roles: Super Admin, Finance Manager, Logistics Accounts Executive, Logistics Manager, and Viewer / Management. Pages and buttons follow the permission table in Admin › Roles, which you can edit.
- **Mail mode** shows as a badge in the top bar; change it in Settings › Mail Account. *Save only* saves every mail as "Saved". *Test* and *Live* only change the status written to Mail History, to "Sent" or "Delivered".
- **Component gallery:** `/ui-kit` shows every shared component. It isn't in the sidebar.

## How the code is organised

```
src/
  data/        seed.ts (all demo data), rateData.ts (contracted rate cards)
  store/       data store, view store, session/permissions, audit log, selectors, actions
  lib/         money, dates, colours, CSV export, paths, rate engine
  components/  shared UI: DataTable, ListScreen, Pill, CourierChip, Card, Select, FileSlot, Modal …
  layout/      sidebar, top bar, toasts, navigation and role rules
  mail/        mail composer and viewer (one of each for the whole app)
  screens/     one folder per area; each has *Model.ts (logic) and *.tsx (page)
  styles/      theme.css (prototype tokens, light and dark), app.css, components.css, screens.css
```

- **State is split in two.**
  - The **data store** (`store/data.tsx`) holds the business data, `AppData` in `types.ts`.
  - The **view store** (`store/ui.tsx`) holds theme, role, selected month, dashboard filters and toasts.
- **Every change is a recipe:** `update((draft) => …)` runs a function on a copy of the data. Recipes live in `store/actions.ts` and the `*Model.ts` files.
  - Recipes write the Audit Log and notifications through `store/audit.ts`.
  - They never show toasts or navigate.
- **Screen logic is pure functions** in each `*Model.ts`. That is what `check:screens` compares with the prototype.

### Plugging in a backend

Screens only talk to `src/store/`. To use a real API:

1. Load `AppData` from the server in `store/source.ts` (`loadInitialData`).
2. For each recipe, either send the same change to the API and then apply it, or replace the recipe with an API call that returns the new state.
3. Keep the business rules in the `*Model.ts` files, or move them to the server, and keep `check:screens` passing against the prototype.

## What is mocked

Everything below behaves like the prototype but is simulated.

**Data and users**
- All data is the prototype's demo seed, held in memory. It is not saved anywhere, and a reload resets it.
- There is no login. The role switcher replaces real accounts. "Invite user" adds a row but sends no invite.
- Edits to the permission table, settings, templates and mail IDs last only until the page is reloaded.
- GSTINs on Couriers & Accounts are sample values.

**Files**
- No uploaded file is read or stored. Picking a file only shows its name and size.
- **Upload Invoice:** the PDF read is simulated with the prototype's sample Delhivery invoice. The "Simulated read" dropdown chooses high confidence, fields to check, or could not read. The raw Excel total check uses a sample total. Bulk upload always shows the same 3 sample Ekart invoices.
- **File slots and attachments:** file versions on the invoice page are counters. Preview and Download only show a message. Attachments in Make Payment, the Final and CN forms, New Dispute proofs and the mail composer are on/off placeholders.
- **New Dispute:** the Excel read shows the prototype's sample sheets. The "Amount column" dropdown has no effect.
- **Reconciliation:** shows the same 11 generated sample AWBs for each courier. The invoice file is not parsed.

**Mail**
- No mail is sent. There is no mail server, and the SMTP fields on Mail Account are not used.
- "Sending" writes the mail to Mail History. Bounced mails exist only in the seed data.

**Reminders**
- Reminders do not send on a schedule; there is no background job. They go out only when someone presses *Send now*.
- These Reminder Defaults are stored but not applied: Skip Saturdays, Skip public holidays, "Stop after N reminders" and the escalation CC.
- These are applied when a dispute mail is sent: frequency, send time, Skip Sundays, "First reminder after" and courier-wise frequency.

**Exports**
- *Export Excel* downloads a CSV with a UTF-8 BOM, which opens in Excel. On list screens it holds the rows the current search, filters and tab show. The Month Register, dispute and refund exports always include every status, and Reports exports every row.
- *Export PDF* opens the browser's print dialog; choose "Save as PDF".

**Dashboard and registers**
- **Months loaded in full:** only Nov 2026 has every invoice row. Oct 2026 has some of its rows; the other months show only the monthly totals from the prototype's sheet.
- **Earlier financial years:** FY 2025-26 is not loaded.

**Courier Rates**
- The rate cards are copied from the prototype and are **provisional** until they are checked against the signed contracts.
- Rate config is read-only. "Download configured Excel" and "Original contracted Excel" only show a message.
- PIN-list serviceability is not implemented. Zones come only from the pincode rules shown under PIN lists.

**Other**
- The "Logistics Desk" link in the top bar does nothing.
- Global search shows at most 8 results.

## Differences from the prototype

These were changed on purpose:

**Navigation**
- Menus close on an outside click or Escape.
- The top bar's Reports link opens Reports.
- Typing the address of a page your role can't open shows a notice; the prototype only hid the link.
- The Month Register status tab, and the dispute tab, list or kanban view and refund type, are kept in the address. Invoice addresses with plain slashes also open.

**Role-based controls**
- **Invoice page:** the remark box and file upload buttons appear only for roles that may upload or edit invoices.
- **Dispute page:** the Reminders card controls and the refund type buttons are disabled for roles without dispute rights.
- **Reconciliation:** the upload and Re-upload buttons appear only for roles that may upload invoices. "Push flagged to Weight Disputes" appears only for roles that may create disputes.

**Wording and behaviour**
- On Courier Mail IDs, pressing Escape while editing an address puts it back. In the prototype it was lost.
- Mail Account notes that no mail server is connected.
- Courier Rates says the rates are provisional and nothing is saved. The prototype said settings were kept in browser storage.
- Upload Invoice shows the "Simulated read" dropdown, which was a hidden setting in the prototype.

**Accessibility**
- The dashboard charts keep the prototype's colours. Each chart also has a hidden data table for screen readers, because the light "Amount" bar has low contrast on white.

## Open questions

These need a decision from the owner:

1. **Audit Log for settings text.** The prototype doesn't log edits to template text, the SMTP fields or the Reminder Defaults values, because those change on every keystroke. Should each be logged once, when the field is left?
2. **New Dispute remarks.** The prototype throws away the Remarks typed on the New Dispute form. Should they be saved to the dispute?
