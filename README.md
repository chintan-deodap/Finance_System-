# Finance System: Courier Invoice Reconciliation & Logistics Finance

A web application that checks courier invoices against booked shipments. It finds weight and rate overcharges,
tracks weight disputes and refund claims, and manages courier payments, credit notes and reminders.

- **Backend:** Python 3.12, FastAPI, SQLAlchemy 2, Alembic, pandas / openpyxl
- **Frontend:** React 18, TypeScript, Vite

> **Safe by default.** Email sending and the scheduler are **off** until you turn them on. Nothing is written
> back to the booking portal, and courier rate cards are marked *provisional* until someone verifies them.

---

## Features

| Area | What it does |
|---|---|
| **Invoice extraction** | Upload courier invoices (`.xlsx`, `.xls`, `.csv`). The courier is detected automatically, and each invoice is normalised into a courier-wise Excel file, a combined workbook and a ZIP. |
| **Reconciliation** | Matches every invoice line (AWB) to its booking and recomputes the expected charge from the rate card and zone. It flags weight and rate overcharges with a full formula trail. |
| **Weight disputes & refunds** | Dispute register (raised → accepted / rejected → credited), refund claims (lost, damage, RTO), a credit-note register and reminders. |
| **Payments** | Payment requests, payments with UTR and proof, TDS and deductions, and a month register per company and courier. |
| **Dispute emails** | Courier-wise email drafts from editable templates with a live preview and dry run. Real sending needs an explicit switch and a typed confirmation. |
| **Booking sync** | Read-only, month-by-month import of bookings from a shipping-portal API, keyed by AWB, with no duplicates. |
| **Users & roles** | Admin, finance and viewer access levels; viewers are read-only (enforced by the API). Sign-in lockout, audit log, and database backup with a test restore. |

Invoice formats supported for extraction: Amazon Shipping (ATS), Delhivery, DTDC, Ekart, Shiprocket, Shree Maruti and
Trackon.

---

## Repository layout

```
Finance_System/
├── package.json              # npm run setup | dev | test (runs both halves)
├── scripts/                  # setup, dev runner, test runner, integration and smoke tests
├── backend/                  # FastAPI app
│   ├── app/                  # routers, services (extraction, rate engine, reconciliation, email…), models
│   ├── alembic/              # database migrations
│   ├── tests/                # pytest suite
│   ├── sample_templates/     # small synthetic invoice templates, one per courier
│   ├── scripts/              # maintenance tools (restore backup, verify extraction, SQLite → Postgres…)
│   ├── .env.example          # every setting, with placeholder values
│   └── requirements*.txt
└── frontend/                 # React + TypeScript + Vite
    ├── src/                  # screens, components, API client, live data layer
    ├── public/samples/       # downloadable sample invoice templates
    ├── scripts/              # automated UI checks
    └── docs/                 # UI prototype used as the design reference
```

---

## Getting started

### Prerequisites

- **Python 3.12**
- **Node.js 18+** (with npm)
- Git

### Quick start (recommended)

```bash
git clone https://github.com/chintan-deodap/Finance_System-.git
cd Finance_System-

npm run setup   # creates backend/.venv, installs Python + npm packages,
                # and creates backend/.env with a new random session secret
npm run dev     # starts the backend (port 8010) and the frontend (port 5180)
```

Open **http://127.0.0.1:5180**. Press **Ctrl+C** to stop both servers.

| Service | Address |
|---|---|
| Web app (React) | http://127.0.0.1:5180 |
| API health check | http://127.0.0.1:8010/api/health |
| Backend server-rendered pages | http://127.0.0.1:8010/ |

In development, the frontend forwards `/api/...` calls to the backend through the Vite proxy. The sign-in cookie
stays on one origin, so no CORS access is opened.

### First admin account

Set your own admin login in `backend/.env` before the first start:

```ini
ADMIN_EMAIL=you@your-company.com
ADMIN_PASSWORD=<a long, unique password>
```

The backend creates or repairs this admin account at every start. It ignores the built-in example values and
passwords that are too short. Other users can then be added on **Admin › Users**.

### Database

SQLite is used by default (`backend/courier_recon.db`, created automatically). To create or upgrade the schema by
hand:

```bash
cd backend
.venv/Scripts/python -m alembic upgrade head      # Windows
# .venv/bin/python -m alembic upgrade head        # macOS / Linux
python -m app.services.seed                       # optional: couriers, provisional rate cards, email configs
```

For PostgreSQL, set `DATABASE_URL=postgresql+psycopg://USER:PASSWORD@HOST:5432/DBNAME` in `backend/.env` and run
`alembic upgrade head`. `backend/docker-compose.yml` starts a local Postgres plus the backend for development.

### Manual setup (without the npm helpers)

```bash
# Backend
cd backend
python -m venv .venv
.venv/Scripts/activate            # Windows  (source .venv/bin/activate on macOS / Linux)
pip install -r requirements.lock.txt
cp .env.example .env              # then edit: SESSION_SECRET, ADMIN_EMAIL, ADMIN_PASSWORD
alembic upgrade head
uvicorn app.main:app --port 8010

# Frontend (second terminal)
cd frontend
npm install
npm run dev                       # http://127.0.0.1:5180
```

---

## Configuration

All settings live in `backend/.env`. `backend/.env.example` lists every key, and `npm run setup` creates the file
for you. **Never commit `.env`.**

| Setting | Purpose |
|---|---|
| `DATABASE_URL` | SQLite (default) or PostgreSQL connection string |
| `SESSION_SECRET` | Long random string used to sign session cookies (required; at least 32 characters when `DEBUG=false`) |
| `DEBUG`, `COOKIE_SECURE` | Development mode; secure-only cookies when served over HTTPS |
| `ADMIN_EMAIL`, `ADMIN_PASSWORD` | The admin login that is created or repaired at start |
| `EMAIL_SENDING_ENABLED` | Email kill switch: **false** by default |
| `SMTP_HOST`, `SMTP_PORT`, `SMTP_USER`, `SMTP_PASS`, `EMAIL_FROM` | Outgoing mail server (use an app password, never a personal password) |
| `SCHEDULER_ENABLED` | Scheduled reminder and dispute emails: **false** by default |
| `SHIP_PORTAL_API_BASE`, `SHIP_PORTAL_API_KEY`, `SHIP_PORTAL_APP_SECRET` | Read-only booking import (optional) |
| `SHOPIFY_*`, `WUKUSY_*` | Optional integrations (not required to run the app) |
| `UPLOAD_DIR`, `EXPORT_DIR` | Where uploaded invoices and extraction results are stored |
| `LOCAL_NO_SIGNIN` | Allow requests from this computer without sign-in (**false** by default) |
| `MIN_DISPUTE_AMOUNT`, `OVERCHARGE_*_PCT` | Reconciliation thresholds |

---

## Testing

```bash
npm test                   # everything: backend pytest + frontend build and checks
npm run test:backend       # backend pytest suite
npm run test:frontend      # TypeScript build + UI checks (routes, components, screens, live data layer)
npm run test:integration   # end-to-end upload with a throwaway database (needs your own invoices, see below)
npm run test:dev           # starts `npm run dev`, checks both servers answer, then stops them
```

The backend suite and the frontend checks need no private data. `npm run test:integration` uploads two real courier
invoices, `backend/sample_data/delhivery.csv` and `backend/sample_data/Maruti.xlsx`. These are not in the repository
(`sample_data/` is git-ignored), so add your own files there before running it.

Production build of the frontend:

```bash
cd frontend
npm run build              # type-check + Vite build into frontend/dist
```

---

## Security and data

- **No secrets in the repository.** `.env` files, databases, uploaded invoices, extraction exports, attachments,
  backups and logs are all listed in `.gitignore`.
- **Real courier invoices are not included.** `backend/sample_templates/` and `frontend/public/samples/` contain
  only small synthetic templates, and the test suites run without any real invoice.
- **Email is off by default.** Even when it is enabled, sending a dispute email needs a typed confirmation, and the
  dry run never sends anything.
- **Rate cards are provisional.** The included courier rates are a starting point. They must be checked against
  your signed courier contracts (*Courier Rates › Verify*) before any dispute is treated as final.
- Passwords are stored as hashes and sessions use HttpOnly cookies. Viewer accounts cannot change data, and every
  change is written to the audit log.

If you find a security problem, please report it privately to the repository owner rather than opening a public
issue.
