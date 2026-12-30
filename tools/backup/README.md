# Backup to your PC (extra hard drive)

Copies the whole EMON OVERRUNS database (every table) and every uploaded file (photos, scans, signatures) into a new
folder for each day, for example `D:\EMON-BACKUP\2026-10-17\`. This is your copy at the office. A second copy is made
every night on GitHub (see **Nightly backup on GitHub** below). The Supabase Free plan keeps no backups of its own, and
even Supabase Pro's backups are deleted together with the project, so these copies are the ones that matter.

For a second server that can also *run* the portal when the live one is down, see
[tools/backup-server](../backup-server/README.md) (Ubuntu PC, copies itself every night).

## One time
1. Copy this folder (`tools\backup`) to the PC, for example to `C:\EMON-BACKUP-TOOL`. Node.js is already installed.
2. Copy `settings.example.txt` to `settings.txt` and fill it in (open it with Notepad):
   - `BACKUP_FOLDER`: the extra hard drive, for example `D:\EMON-BACKUP`.
   - `DATABASE_URL`: Supabase › **Project Settings › Database › Connection string › URI** (Session pooler). Put your
     database password in it.
   - `SERVICE_ROLE_KEY`: Supabase › **Project Settings › API › service_role** (secret). Needed for the files.
   Keep `settings.txt` private; never send it to anybody.
3. Double-click **run-backup.bat**. The first time it installs what it needs, then it shows `BACKUP DONE`.

## Every day by itself
Windows › **Task Scheduler › Create Basic Task** › name `EMON Backup` › **Daily**, 9:00 PM › **Start a program** ›
Program: `C:\EMON-BACKUP-TOOL\run-backup.bat`, Add arguments: `auto` › Finish. Backups older than `KEEP_DAYS`
(60 days) are removed by themselves.

Each day's folder has `database.sql` (all rows, can be loaded again), `tables\*.json` (one file per table, easy to
read), `files\` (all uploads) and `backup-log.txt`.

Note: `database.sql` cannot load some kinds of columns (lists such as `text[]`) back correctly. To rebuild the whole
database, use `database.dump` from the nightly GitHub backup below.

## Nightly backup on GitHub (no PC needed)
`.github/workflows/daily-backup.yml` runs every night at 9:00 PM Manila time on GitHub. It makes the same folder as
above plus `database.dump` (the whole database: tables, functions, security rules and rows) and `auth-and-storage.sql`
(logins and the uploaded-files list), locks it all into one password-protected 7-Zip file, and keeps it for 30 days.

### One time
GitHub › the repository › **Settings › Secrets and variables › Actions › New repository secret**, add these four:
- `SUPABASE_DB_URL`: Supabase › **Connect › Session pooler** URI, with the database password in it.
- `SUPABASE_URL`: `https://<project ref>.supabase.co`
- `SUPABASE_SERVICE_ROLE_KEY`: Supabase › **Project Settings › API › service_role** (secret).
- `BACKUP_PASSWORD`: a long password (16 characters or more) that only you know. **Write it down and keep it safe.
  Without it no backup can be opened, by anybody, including you.**

Then **Actions › Daily backup › Run workflow** once to check it works (a green tick).

### Getting a backup
**Actions › Daily backup** › click a night's run › **Artifacts › EMON-backup-YYYY-MM-DD** (downloads a .zip). Inside is
`EMON-backup-YYYY-MM-DD.7z`: open it with 7-Zip (free, 7-zip.org) and type the password. The repository is public, so
anybody signed in to GitHub can download the file, but without the password it cannot be opened.

### Rebuilding the database from a backup
In a new, empty Supabase project, with PostgreSQL 17 tools on a PC:
```
pg_restore --no-owner --no-privileges -d "<new project's Session pooler URI>" database.dump
psql "<new project's Session pooler URI>" -f auth-and-storage.sql
```
The one message `schema "public" already exists` is normal. Then upload the `files\` folder back to the same buckets
(Supabase › Storage), and run once more any `supabase/*.sql` that sets up scheduled jobs or secrets.
