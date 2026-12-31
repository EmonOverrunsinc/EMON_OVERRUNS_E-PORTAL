# Backup to your PC (extra hard drive)

Copies the whole EMON OVERRUNS ONE database (every table) and every uploaded file (photos, scans, signatures) into a new
folder for each day, for example `D:\EMON-BACKUP\2026-10-17\`. This is your copy at the office. The Supabase Free plan keeps no backups of its own, and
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
database, use `everything.dump` from the daily copy on the server PC (see [tools/backup-server](../backup-server/README.md)).
