# Program-of-Works

## Production deployment (GitHub, Render, and Supabase)

Run the app as a Python web service. GitHub stores and tests the source code;
Render runs `server.py`; Supabase persists the PostgreSQL database and private
file objects. GitHub Pages alone cannot run the API or securely store uploads.

1. Create a Supabase project. In Storage, create a **private** bucket named
   `program-of-works-attachments` (or choose another name and set
   `EVENT_APP_STORAGE_BUCKET`).
2. Open the Supabase SQL Editor and run [`supabase_schema.sql`](./supabase_schema.sql).
   This is the schema used by `server.py` at startup, so the SQL Editor setup
   and Python backend stay in sync. The statements are idempotent and do not
   delete existing tables or records.
3. Connect the GitHub repository to a Render Web Service. Use
   `pip install -r requirements.txt` as the build command and
   `python server.py --host 0.0.0.0 --port $PORT` as the start command. The
   included GitHub Actions workflow runs the backend tests on pushes and pull
   requests. Keep Render auto-deploy disabled and do not publish the site until
   the pre-deployment test gate below passes.
4. Add the following Render environment variables. Get the database connection
   string from Supabase's **Connect** panel and require SSL. For IPv4-only
   environments, choose the **Session pooler** connection. Add the secret key
   through Render's secret environment-variable UI only.
   - `EVENT_APP_DATABASE_URL`: Supabase PostgreSQL connection URI.
   - `SUPABASE_URL`: Supabase project URL (`https://<project-ref>.supabase.co`).
   - `SUPABASE_SECRET_KEY`: Supabase secret API key. The legacy
     `SUPABASE_SERVICE_ROLE_KEY` name is also supported. Never put either key in
     browser JavaScript, GitHub source, or a committed `.env` file.
   - `EVENT_APP_STORAGE_BUCKET`: optional; defaults to
     `program-of-works-attachments`.
   - Set `EVENT_APP_SECURE_COOKIES=true` for the HTTPS production site.
5. Before serving traffic, migrate the existing SQLite database and its matching
   `attachments` folder while the production service is stopped. Set the three
   Supabase variables in a trusted local shell (never paste secret values into
   chat or commit them), then run:

   ```powershell
   python migrate_to_supabase.py --source-db "C:\path\to\event_app.sqlite3" --source-attachments "C:\path\to\attachments"
   ```

   The migration backs up and normalizes a temporary copy of SQLite, requires
   empty Supabase tables, imports all accounts, password hashes, sessions,
   submissions, approval history, attachment metadata, and reset records, then
   uploads each file to the private bucket. It does not change the source
   database or files. Take
   a    separate backup before migration and verify the imported counts before
   allowing login. If there is no existing SQLite database to migrate, skip
   migration; set `EVENT_APP_ADMIN_PASSWORD` as a protected Render secret before
   the first service start to create the initial Admin account.
6. Enable Supabase's available database backup/PITR features for your plan and
   periodically export off-site backups. Also retain a recovery copy of the
   private Storage bucket; database backups do not contain uploaded file bytes.

## Migration completion and pre-deployment test gate

Do not deploy until these checks pass:

- The schema script creates all seven tables, their identity columns, indexes,
  foreign keys, and role/status constraints. The backend runs this same script
  when `EVENT_APP_DATABASE_URL` is configured.
- Run `python -m unittest -q`. This covers local API behavior and confirms that
  Supabase startup executes the exact checked-in schema script. GitHub Actions
  runs the same command on pushes and pull requests.
- New submissions start at Procurement and advance through Budget, OMM, and
  Admin. Department accounts named Procurement, Budget, or OMM can review items
  awaiting their stage; only Admin can perform the final review, and a stage
  reviewer cannot approve their own submission. Each decision is retained in
  `approval_logs`, and declining an item returns it to its owner for correction
  and resubmission from Procurement.
- Against a **staging** Supabase project, set the database URL, project URL,
  service-role key, and bucket name in local environment variables, then run
  `python verify_supabase.py`. It checks the required PostgreSQL tables/columns
  and performs a temporary Storage upload, download, and delete. The temporary
  object is removed after the check.
- If Supabase already contains tables, remember that `CREATE TABLE IF NOT EXISTS`
  does not alter their columns or constraints. Back up and inspect existing
  records before any schema change; the smoke check must pass before continuing.
- If migrating a populated SQLite source, take an independent backup first.
  The migration command requires empty target tables, prints per-table import
  counts, uploads attachment bytes, and leaves the SQLite source unchanged.
  Compare the reported counts with the source before enabling accounts.
- Verify Admin and Department logins, department isolation, submission
  approval/decline/return, the approved-only shared calendar, email delivery,
  and attachment upload/preview/download/replacement/removal in staging.

The `event_app.db` file currently present in this workspace is empty (0 bytes),
so it contains no records to migrate. If the production records are in another
database file, use that verified source path for migration; do not treat this
empty placeholder as the source.

In Supabase mode, authentication continues to use the site's existing login
system. Passwords remain salted PBKDF2 hashes in PostgreSQL; the server enforces
Admin/Department permissions and serves private attachments only after checking
the signed-in user's access. Static HTTP requests are limited to the website's
public pages and assets; backend source, configuration, and database files are
not served as website files. The service-role key is used by the Python backend
only. Keep the bucket private and do not expose this key to the frontend.
Versioned static assets are cached immutably for one year; update their `?v=`
query whenever the asset contents change. HTML pages revalidate on navigation.

For local development, `server.py` loads the ignored `.env` file at startup;
the operating-system environment takes precedence over values in that file.
Fill in `EVENT_APP_DATABASE_URL` and `SUPABASE_SECRET_KEY` there to use Supabase
locally, then restart the server. Storage requests also require a service-role
JWT in `SUPABASE_SERVICE_ROLE_JWT`; the legacy `SUPABASE_SERVICE_ROLE_KEY` value
is used for this when no separate JWT is configured, and remains supported as
the API key when no new secret key is set. Keep both values private and rotate
any exposed legacy JWT. `psycopg` is preferred; if a Windows application-control policy
blocks its native driver, the pure-Python `pg8000` fallback supports SSL modes
`require`, `verify-ca`, and `verify-full`. Keep `.env` private and never commit
it. When
`EVENT_APP_DATABASE_URL` is unset, the app continues to use SQLite at
`EVENT_APP_DB_PATH` (or its existing default) and stores files beside that
database. `python server.py backup-db` creates a timestamped, integrity-checked
SQLite backup; it is not the backup command for Supabase deployments.

On the first deployment, configure `EVENT_APP_ADMIN_PASSWORD` as a secret with at
least 12 characters. Optionally set `EVENT_APP_ADMIN_USERNAME` and
`EVENT_APP_ADMIN_EMAIL` to configure the Admin's email address. When configured,
that email is synchronized to the Admin account at startup; the existing Admin
username and password are not overwritten. Department submissions send an email
to the saved Admin email with the submitter, department, title, type, planned
date, UTC submission date, and attachment names. The Admin email is not included
in public page content or submission API responses.
Submission confirmation returns as soon as the database save is complete; Admin
email delivery runs in the background and failures are recorded in application
logs rather than delaying submission.

Department account confirmations, submission approval/decline notifications,
password reset links, and password-change confirmations require an SMTP service.
Password reset is available to accounts with a registered email address; links
are one-time use and expire after 20 minutes. A confirmation email is sent after
a password change; if that delivery fails, the password remains changed and the
login page reports the warning. Approval and decline emails
are sent to the submitting Department account after the decision is saved and
include the submission title, status, UTC decision date, and any Admin remarks.
A repeated decision request is rejected, preventing duplicate notifications.
If SMTP delivery fails, the decision remains saved and the API reports a
notification warning; review the application logs and mail configuration.
Configure `EVENT_APP_SMTP_HOST`,
`EVENT_APP_SMTP_FROM`, and, when required by the provider,
`EVENT_APP_SMTP_USERNAME` and `EVENT_APP_SMTP_PASSWORD`. The SMTP connection uses
STARTTLS on port 587 by default. Port 465 uses implicit SSL automatically; set
`EVENT_APP_SMTP_SECURITY` to `starttls`, `ssl`, or `none` to override the
connection mode explicitly; `EVENT_APP_SMTP_USE_SSL=true` is also accepted for
implicit SSL compatibility. Override the port with `EVENT_APP_SMTP_PORT` if needed.
For Gmail on Render, set `EVENT_APP_SMTP_HOST=smtp.gmail.com`,
`EVENT_APP_SMTP_PORT=587`, `EVENT_APP_SMTP_SECURITY=starttls`, and set both
`EVENT_APP_SMTP_FROM` and `EVENT_APP_SMTP_USERNAME` to the Gmail address.
Set `EVENT_APP_SMTP_PASSWORD` to a Google App Password created for that account
(requires 2-Step Verification), not the account's normal password. Add these in
the Render service's Environment settings and redeploy. Keep the App Password
private and never commit it.
Set `EVENT_APP_PUBLIC_URL` to the public HTTPS site URL so password-reset links
point to the deployed website. If confirmation delivery fails, the account is
still saved and the signup page reports that the email could not be sent.