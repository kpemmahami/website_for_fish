# AquaFarm Manager Ghana — Phase 1

FastAPI backend, React web portal, and Android Flutter app for farm operations and financial institution workflows in Ghana.

## Windows setup (PowerShell)

```powershell
cd backend
py -3 -m venv .venv
.\.venv\Scripts\Activate.ps1
python -m pip install -r requirements.txt
Copy-Item .env.example .env
```

Edit `.env` and replace SECRET_KEY with a long random value. Generate one with:

```powershell
python -c "import secrets; print(secrets.token_urlsafe(48))"
```

For this simple local project, load `.env` into your shell:

```powershell
Get-Content .env | Where-Object { $_ -match '^[^#].*=' } | ForEach-Object { $k,$v = $_ -split '=',2; [Environment]::SetEnvironmentVariable($k,$v,'Process') }
python -m alembic upgrade head
uvicorn app.main:app --reload
```

Open http://127.0.0.1:8000/docs and use the interactive API.

## Test steps
1. POST `/auth/register` with `full_name`, `email`, `phone_number`, and a `password`. New farmer accounts enter pending approval by default.
2. Use an approved farmer account for the remaining steps. The isolated local test portal below provisions one. POST `/auth/login` with `email` and `password` and copy `access_token`.
3. Click **Authorize** in Swagger, paste the token (Swagger's HTTP Bearer input normally expects the token alone).
4. POST `/farms` with `name`, `region`, `district`, `farm_type` (pond/cage/tank/mixed), `species`.
5. GET `/farms` to see your farms; PUT and DELETE via `/farms/{farm_id}`.

Run tests:

```powershell
pytest -q
```

## Deploy the backend on Render with Supabase

Set Render's root directory to `backend` and runtime to Python. Use
`pip install -r requirements.txt` as the build command and
`uvicorn app.main:app --host 0.0.0.0 --port "$PORT"` as the start command.
Render supplies `PORT`. The health-check path is `/health`.

In Render's environment settings, set:

- `DATABASE_URL` to the Session pooler URI from Supabase's Connect panel.
  Use port `5432` and the username displayed by Supabase. URL-encode any
  reserved characters in the password. The app selects Psycopg 3 for
  `postgresql://` and `postgres://` URIs.
- `SECRET_KEY` to the existing signing key for this deployment. Keep its
  value in the deployment environment.

Both the API and Alembic add `sslmode=require` to Supabase URLs that omit
it. To verify the server identity as well as encrypt the connection,
provide the Supabase CA file on the host and add
`sslmode=verify-full&sslrootcert=/absolute/path/to/supabase-ca.crt` to the
URL. Locally, an unset `DATABASE_URL` still selects SQLite. On Render,
an unset or SQLite URL fails at startup to prevent accidental use of
an ephemeral database.

### Two production frontend addresses

Use `aquafarmgh.onrender.com` as the primary frontend and keep `aquafarm-ghana-frontend.onrender.com` available as the fallback. Both connect directly to the same existing backend. Configure the Render service environment as follows.

| Render service | Variable | Value |
| --- | --- | --- |
| `aquafarm-ghana-backend` | `CORS_ALLOWED_ORIGINS` | `https://aquafarmgh.onrender.com,https://aquafarm-ghana-frontend.onrender.com` |
| `aquafarm-ghana-backend` | `AQUAFARM_RECOVERY_ORIGIN` | `https://aquafarmgh.onrender.com` |
| `aquafarmgh` and `aquafarm-ghana-frontend` | `VITE_API_BASE_URL` | `https://aquafarm-ghana-backend.onrender.com` |

Enter the values as plain strings without quotes. `CORS_ALLOWED_ORIGINS` is a comma-separated list of exact origins with no paths or wildcards. `AQUAFARM_RECOVERY_ORIGIN` is one HTTPS origin and must be in that list on Render. Password reset requests from an allowed HTTPS frontend use that frontend for the link. Native clients and requests without a trusted browser origin use the configured primary origin. Administrator contact email also uses the configured primary origin.

Keep the backend's existing `DATABASE_URL`, `SECRET_KEY`, Resend key and sender (`AQUAFARM_RECOVERY_RESEND_API_KEY`, `AQUAFARM_RECOVERY_FROM`), and Arkesel and OTP settings. The frontend build needs only the public backend URL from the table. For both Vite static sites use root directory `frontend`, build command `npm ci && npm run build`, and publish directory `dist`. Rebuild a static site after changing `VITE_API_BASE_URL`. Leave this variable unset when using the local Vite proxy or a same-origin `/api/*` rewrite.

The web app uses bearer authorization and origin-scoped session storage. Users sign in separately at each address. Cross-origin cookies are disabled, and cookie-based CSRF does not apply to these bearer-authenticated API requests. Recovery links open the selected trusted frontend with the token in the URL fragment. Camera and GPS permissions are also separate for each website and must be granted on the new address when prompted.

Stage the backend variables with **Save only** if deployment approval is pending. Once approved, deploy the backend before directing users to the new frontend. Verify `GET /ready` and both CORS preflights, then complete the dual-origin acceptance checklist. Keep both HTTPS sites available so users can fall back to the original address.

Run migrations explicitly from `backend` in a secure shell configured with
the target database URL and the deployment signing key. Check the target,
take a backup if it contains records, and run one upgrade process:

```sh
python -m alembic heads
python -m alembic current
python -m alembic upgrade head
python -m alembic current
```

Use Render's pre-deploy command for the upgrade where available. On the
Free plan, run it separately from a trusted workstation or CI runner with
access to the Session pooler before deploying the web service. Application
startup never runs migrations or copies local data.

The backend tests default to an isolated SQLite file. To test PostgreSQL,
set `AQUAFARM_TEST_POSTGRES_URL` to a **new, empty loopback PostgreSQL
database** named `aquafarm_test_*`, using the `postgresql+psycopg://`
scheme, then run `python -m pytest -q` from `backend`.

## Important limitations
See the [master completion checklist](MASTER_COMPLETION_CHECKLIST.md) for the current release gates, including live delivery, signed-in portal checks, Android field collections, and the remaining institution servicing work. The steps above provide a local API smoke test. The [mobile runbook](mobile/README.md) covers Android setup and offline collection behavior.


## Farmer, institution, and administrator access

From the backend directory, load the same environment used by the API. Before an
upgrade, make a SQLite backup of the database identified by `DATABASE_URL` using
SQLite's backup API. Apply the migration and run the first administrator setup on
the server console:

```powershell
python -m alembic upgrade head
python -m tools.setup_admin
```

The setup prompts for the first administrator's name, an unused email address,
and a password. It can succeed only once per database. The former
`AQUAFARM_PLATFORM_ADMIN_EMAIL` setting has no effect. In the web app, choose
**Platform administrator** to sign in. Open **Invite an administrator** to
generate a token bound to an unused email address. Share the token privately
with the invitee, who can redeem it under **Accept an invitation**. Tokens expire
after 24 hours and can be redeemed once.

Choose **Farmer** for farmer registration and **Bank or financial institution**
to create a separate account and submit an institution for approval. Existing
accounts retain their original credentials and memberships. Institution
owners can assign staff roles through the institution portal. Staff with farmer
accounts can reach their institution workspace after signing in as farmers.

| Access | Actions |
| --- | --- |
| Farmer | Submit applications for owned farms with explicit report-sharing consent and view their own applications and loans |
| Verified institution member | View applications, shared evidence, and loans scoped to their institution |
| Institution owner | Manage staff, appraise applications, open loan accounts, and record transactions |
| Institution reviewer | Appraise applications and open loan accounts |
| Institution officer | Record disbursements and repayments |
| Platform administrator | Approve or reject pending institutions and invite administrators |

## Farmer Farm Assistant

Open **Farm Assistant** from the farmer workspace and select a farm. The chat can summarize production, feed, sales and costs, show recent cash activity, and use the existing Pricing Advisor for a selected stocking cycle. Asking for a price uses the selected profit margin and displays the assumptions and missing data. Chat history lasts for the current page and farm.

Built-in answers and the pricing calculations work locally. To enable open-ended AI answers, set the server-side environment variables `AQUAFARM_ASSISTANT_API_KEY` and `AQUAFARM_ASSISTANT_MODEL` to an OpenAI API key and a Chat Completions-compatible model, then restart the backend. Keep the key on the backend. General AI requests send the conversation and aggregate farm figures to OpenAI. The assistant has read-only access and checks farm ownership and cycle scope for each request. No schema migration is required.

## Isolated local test portal

Use separate PowerShell terminals with the project virtual environment active.

From `backend`, set the local test environment and seed the designated SQLite database.

```powershell
$env:AQUAFARM_ENV = 'local-test'
$env:DATABASE_URL = 'sqlite:///./aquafarm.local-test.db'
$env:SECRET_KEY = python -c "import secrets; print(secrets.token_urlsafe(48))"
$env:AQUAFARM_DAILY_RECORD_REMINDERS_ENABLED = 'false'
$env:AQUAFARM_LOAN_REMINDERS_ENABLED = 'false'
$env:AQUAFARM_EVIDENCE_DIR = Join-Path (Get-Location).Path 'private_evidence\local-test'
python -m tools.seed_local_test_accounts
python -m uvicorn app.main:app --host 127.0.0.1 --port 8001
```

From `frontend`, run `npm.cmd run dev -- --mode local-test`
and open `http://127.0.0.1:5174/`. Select Platform administrator, Farmer, or
Bank or financial institution and enter the corresponding local test username
`admin`, `farmer`, or `bank`. Rerunning the seed command leaves existing test
accounts and passwords intact and reports conflicting accounts.

For simulated SMS in the isolated local portal, set
`$env:AQUAFARM_LOCAL_TEST_SMS = '1'` in the backend terminal before starting
Uvicorn. Request a code normally and enter `000000` for initial phone
verification or institution SMS sign-in and first-time password setup. This
setting is restricted to the designated local SQLite test database and
does not apply to platform administrator or phone replacement verification.

For Android emulator signup testing, set
`$env:AQUAFARM_LOCAL_TEST_AUTO_APPROVE = '1'` in the isolated backend terminal
before starting Uvicorn. In the debug app, set the backend address to
`http://10.0.2.2:8001`. New farmer and processor registrations can open the
workspace immediately. Use fictional account details. Existing pending accounts
keep their approval status. Hosted signup is unaffected.

## Farm staff accounts

On the web portal, select a farm, open **Staff Management**, and choose **Add staff**. Enter the staff member’s full name, phone number, email, and password, then select Feeding records, Production, Processing, Inventory, or Finance. Operational permissions can be combined. Choose Farm supervisor on its own to grant oversight and staff activation controls.

Staff sign in through **Farmer or farm staff** with their phone number or email and password. Their web workspace shows the areas assigned to them. Android supports the staff feeding workspace and its offline queue. The owner can edit permissions and activate or deactivate accounts. A supervisor can activate or deactivate operational staff assigned to the same farm. Deactivation ends existing staff sessions and blocks sign-in until the account is activated.

Processing uses the farm owner’s shared processing business. Farm production, feeding, inventory, and expense access use the selected farm. Existing unit assignments remain available in Staff Management and can be revoked by the owner. Deploy migration `0048_farm_staff_members` before releasing the updated backend.

In **Production**, staff can select **Harvest**, choose an active stocking cycle, record the fish count, weight and loss, then attach the GPS video. The saved harvest adds available stock after losses. Staff with Production access and farm supervisors can review the new lot in **Harvest history**.

## Institution staff invitations

Verified institution owners can use Institution Portal > Institution Management >
Staff Management to invite new or existing users. Existing users respond after
signing into their own account. In the isolated test portal, invitation creation
or resend shows an activation link to the owner.

For email delivery, configure the backend with a trusted HTTPS
AQUAFARM_STAFF_PORTAL_URL and AQUAFARM_STAFF_SMTP_HOST and
AQUAFARM_STAFF_SMTP_FROM. The default STARTTLS port is 587 and can be overridden
with AQUAFARM_STAFF_SMTP_PORT. If the SMTP server requires authentication, set
AQUAFARM_STAFF_SMTP_USERNAME and AQUAFARM_STAFF_SMTP_PASSWORD server-side.

## Interface development standard

Give each page one primary purpose. Use concise module landings with links to dedicated entry, configuration, status, history and analytics views. Reuse existing histories and authoritative status fields, and distinguish overlapping views without duplicating records. Keep relevant actions discoverable with consistent terminology, back navigation and accessible responsive controls. Preserve form data after failed saves and protect unsaved changes where applicable. Refresh affected records and counts after confirmed mutations. Enforce account permissions and tenant boundaries in the backend, preserve existing data and links, and verify web and native mobile behavior separately.

See [Phase 1D audit and acceptance checklist](PHASE_1D_CHECKLIST.md).

See the [master completion checklist](MASTER_COMPLETION_CHECKLIST.md) for the consolidated prompt audit and open work across phases.
