# Courier Reconciliation & Finance

> **Part of Finance_System.** This folder is the FastAPI backend of `C:\Finance\Finance_System`. Setup, startup and tests for the whole system are in the [root README](../README.md). Since the merge it also serves a JSON API under `/api` (`app/routers/api.py`) for the React frontend; the server-rendered pages below still work.

Reconciles courier invoices (Amazon ATS, Delhivery, DTDC, Ekart, Shree Maruti, Shiprocket, Trackon) against
ShipPanel bookings, flags weight and rate overcharges, tracks disputes, and emails courier-wise dispute reports.

Python 3.12 · FastAPI · SQLAlchemy 2 · Alembic · Jinja2 + HTMX + Tailwind (server-rendered, no React) · sqladmin ·
APScheduler · aiosmtplib · pandas/openpyxl.

## Run locally (Windows PowerShell)

```powershell
cd c:\Finance\Finance_Panel
python -m venv .venv
.\.venv\Scripts\Activate.ps1
pip install -r requirements.txt
copy .env.example .env            # edit if needed; SQLite by default, email sending OFF by default
alembic upgrade head
python -m app.services.seed       # admin user + 7 couriers + PROVISIONAL rate cards + email configs
uvicorn app.main:app --reload --port 8000
```

Open http://127.0.0.1:8000 and sign in with `ADMIN_EMAIL` / `ADMIN_PASSWORD` from `.env` (default admin@example.com / admin123).

## Pages

The left sidebar (dark blue) lists the main sections in this order. Existing tools that are not in the list are under
**More tools** at the bottom of the sidebar (recon upload, import bookings, courier emails, couriers, read-only admin).

| Sidebar item | Page | What it does |
|---|---|---|
| Dashboard | `/` | Invoice-extraction cards and latest run with downloads; reconciliation totals. Runs matched against SYNTHETIC test bookings are left out of the figures unless you click "Show test data" (`/?include_test=1`). |
| Extract Invoices | `/extract` | Multi-file drag-and-drop upload with upload progress, then extraction progress; summary cards (uploaded files, detected couriers, extracted rows, failed rows), courier-wise results with an Excel download per courier, combined workbook and ZIP. No reconciliation, disputes or emails. |
| Courier Invoices | `/courier-invoices` | One row per courier invoice from extraction runs (newest run of each file by default): invoice no., records, GST, billed total, control check, Excel download. Search, filters, sortable columns, pagination. |
| Reconciliation | `/results` (+ `/upload`) | Combined results table with filters, row detail with formula trail, zone override, exports. |
| Disputes | `/disputes` | Register: raised / accepted / rejected / credited, follow-ups, bulk status, per-AWB history. |
| Vendor Payments | `/payments` | Courier invoices: amount, disputed, credit notes, paid, status. |
| Profitability | `/profitability` | Not built yet: shows what it needs, and no figures. |
| Loss-Making Products | `/loss-making-products` | Not built yet: shows what it needs, and no figures. |
| Courier Rates | `/ratecards` | Rate cards, PROVISIONAL vs VERIFIED, admin-only verification (type VERIFIED). |
| Dimensions | `/dimensions` | Not built yet: shows what it needs, and no figures. |
| Upload History | `/extract/history` | Every uploaded invoice file: date and time, original filename, detected courier, rows, successful, ignored, failed, status, run, Excel download. Search, courier / status / date filters, sortable columns, pagination; "Runs" view shows one card per run with combined + ZIP downloads. |
| Audit Log | `/logs?tab=audit` | Audit log (who / when / what) and the upload log. |
| Settings | `/settings` | Effective configuration (masked), DB + migration status, users. |

Under More tools: Courier Emails `/emails` (config, review & send with dry run, type SEND, history, schedule disabled by
default), Couriers `/couriers` (detection signature, column mapping, unit config), Import bookings `/upload/shipments`,
Admin `/admin` (sqladmin, read-only, admin role).

## Safety rules built in

- **PROVISIONAL rates.** Seeded cards were inferred from invoices, not contracts (`rate_cards.is_verified=false`).
  Rows priced with them carry `PROVISIONAL_RATE`, disputes get `is_provisional`, exports and emails say so. Only an
  admin can mark a card verified, after typing VERIFIED; editing a verified card's pricing re-flags it provisional.
- **Booking source of truth.** Booked weight and destination come from the shipments table (ShipPanel export).
  Rows without a booking are flagged `SHIPMENT_NOT_FOUND`, counted separately, and exported on their own sheet.
  The SQL seam for a live ShipPanel database (`app/services/shipments.py::SqlShipPanelSource`) is read-only by contract.
- **Grams guard.** < 30 = kg; ≥ 1000 = grams; 30–999 is grams only when ≥ 20× the volumetric weight, otherwise kept
  as kg and flagged `MANUAL_REVIEW` (ambiguous) — genuine heavy shipments are never silently converted.
- **Duplicates.** Same file bytes → upload marked duplicate. Same courier+AWB+leg twice in a run → `DUPLICATE_AWB`.
  Same charge already disputed earlier → `DUPLICATE_DISPUTE` (no second dispute). A corrected / re-issued line
  (different invoice no or amount) → `REDISPUTE`, a new dispute linked to the old one, history preserved.
- **Preserved.** Credit notes / negative lines (`CREDIT_LINE`, never disputed), reverse pickups and RTO legs
  (own rate cards), GST and fuel components, original invoice cells (`raw`) and the exact formula per row (`formula`).
- **Test data.** Bookings imported from a file whose name contains "synthetic" (or chosen as such) are stored with
  `source=synthetic`; matched rows get `SYNTHETIC_BOOKING`, the run is labelled TEST DATA and can never be emailed.
- **Roles.** `admin` (everything, incl. rate-card verification and users), `finance` (day-to-day work), `viewer`
  (read-only: every POST except logout is refused).
- **Secrets.** With `DEBUG=false` the app refuses to start if `SESSION_SECRET` is the example value or shorter than
  32 characters. Session cookies are HttpOnly + SameSite=Lax, and Secure when `DEBUG=false`.
- **Exports.** Written with XlsxWriter in constant-memory mode; text is never turned into a formula (no spreadsheet
  formula injection). A full 77k-row run takes about one minute; single-courier exports take about a second.
- **Emails.** Never sent without an explicit manual confirmation or an explicitly enabled schedule, and never when
  `EMAIL_SENDING_ENABLED=false` (default): such attempts are logged as *skipped*. Every send/dry-run is logged.

## Command-line tools

```powershell
pytest -q                                                     # 158 tests
python scripts/dry_run_normalize.py sample_data               # detect + normalise invoice files, no DB
python scripts/reconcile_files.py --period 2026-09 --shipments <export.xlsx> --export out.xlsx sample_data
python scripts/make_sample_shipments.py sample_data sample_data/shipments_SYNTHETIC_sample.csv   # TEST bookings
python scripts/verify_postgres.py                             # needs PG_ADMIN_URL; migrations round-trip + tests on Postgres
alembic revision --autogenerate -m "message"                  # after changing models (back up the DB first)
```

## PostgreSQL / Docker

`DATABASE_URL=postgresql+psycopg://user:pass@host:5432/courier_recon` in `.env`, then `alembic upgrade head`.
`docker compose up --build` starts Postgres 16 + the app (migrations and seed run on start; `SEED_ON_START=false`
to skip). The compose file is for local/staging use only.

## Project layout

```
app/
  main.py          FastAPI app, routers, sqladmin, scheduler lifespan
  config.py        pydantic-settings (env)
  models/          ORM (couriers, rate cards, shipments, uploads, runs, rows, disputes, emails, payments, audit)
  core/            weight.py, zones.py, rate_engine.py, detect.py, normalize.py, recon.py
  services/        excel.py, pipeline.py, shipments.py, reports.py, email.py, scheduler.py, seed.py, security.py, audit.py
  routers/         auth, dashboard, upload, results, disputes, emails, config (rate cards + couriers), ops (logs, payments, settings)
  templates/       Jinja2 + HTMX pages
alembic/           migrations (4)
scripts/           dry_run_normalize, reconcile_files, make_sample_shipments, verify_postgres
sample_data/       real courier invoices + a SYNTHETIC bookings file (test data only)
tests/             158 tests
```

## Known limitations

- Rate cards are inferred and PROVISIONAL until verified against contracts; some slabs are approximations.
- No real ShipPanel export has been imported yet; all dispute figures so far come from synthetic test bookings.
- PostgreSQL has not been exercised on this machine (no credentials); run `scripts/verify_postgres.py` to do so.
- The scheduler and progress state are in-process (fine for one app instance; swap to Celery/Redis for several).
- Mixed-courier sheets rely on an explicit courier column; a sheet with no recognisable headers is logged, not guessed.
- The full-run export of a very large run takes about a minute in the browser request; per-courier exports are instant.
- Not production-hardened: Tailwind/HTMX load from public CDNs, no login rate limiting, no CSRF tokens (SameSite=Lax
  only), container runs as root, compose uses a fixed local Postgres password, Docker image not built on this PC.
