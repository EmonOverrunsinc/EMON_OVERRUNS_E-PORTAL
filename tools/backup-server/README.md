# Standby server ("number 2 server") on your own Ubuntu PC

Your Ubuntu PC keeps a complete, working copy of the E-Portal: the database, every login and every uploaded file. It
copies the live portal by itself every night at 10:30 PM (Manila time). If the live portal (Supabase) ever goes down,
you type one command and the staff can carry on working on the PC's copy through a safe `https://` internet address.

## What it can do and what it can't

| It can | It can't |
|---|---|
| Copy the live database, logins and files every night, and keep 30 days of copies | Switch over by itself: you run `go-live` yourself |
| Run the full portal on the PC (`http://localhost:8080`), signed in with the usual login and password | Keep the same address: the staff get a new `https://….trycloudflare.com` address during the switch-over |
| Open it to the staff over the internet (`go-live`) | Send phone alerts (push), or sign in with Fingerprint: use the login + password, or the ID card |
| Save what was typed on the standby when you switch back (`go-back`) | Put that typed data back on the live server by itself: ask for help with that step |

At most one day of work is lost if the live server disappears completely, because the copy is made each night. The
PC must be switched on at 10:30 PM. If it was off, it copies as soon as it starts again.

**Needs:** Ubuntu 22.04 or newer (64-bit), at least 4 GB memory (8 GB is better), 20 GB free disk, internet.

## Set it up (one time, about 20 minutes)

1. On the Ubuntu PC, open **Terminal** (press `Ctrl` + `Alt` + `T`).
2. Copy this line, paste it into Terminal (`Ctrl` + `Shift` + `V`), press Enter, and type your PC password when asked:
   ```
   sudo apt-get update && sudo apt-get install -y git && git clone --depth 1 https://github.com/EmonOverrunsinc/EMON_OVERRUNS_E-PORTAL.git ~/eportal && sudo bash ~/eportal/tools/backup-server/install.sh
   ```
3. It asks for two things. Get them from [supabase.com/dashboard](https://supabase.com/dashboard) › your project:
   - **Database URI**: click **Connect** (top of the page) › **Session pooler** › copy the URI. Paste it, then
     replace `[YOUR-PASSWORD]` in it with your database password before pressing Enter.
   - **Secret key**: **Project Settings › API Keys › Secret keys** › copy the key (`sb_secret_…`). The screen stays
     blank while you paste; that is normal. Press Enter.
4. Wait until it says **Finished**. It shows the password for the database screens: write it down.
5. Check it: open **http://localhost:8080** in Firefox on that PC and sign in as usual. You see the same data as the
   live portal (as of the copy).

## Every day

Nothing to do. To check it, open Terminal and type:
```
sudo emon-standby status
```
`Last copy: OK` with yesterday's or today's date means all is well.

## If the live portal is down

1. On the Ubuntu PC, open Terminal and type:
   ```
   sudo emon-standby go-live
   ```
2. It prints an address like `https://words-words-words.trycloudflare.com`. Send it to the staff. They open it on
   their phone or computer and sign in with their usual login and password (or the ID card).
3. Leave the PC on and connected to the internet while the staff use it.

## When the live portal is back

1. Tell the staff to stop using the standby address and go back to www.emonoverruns.online.
2. On the Ubuntu PC:
   ```
   sudo emon-standby go-back
   ```
   This closes the internet address and saves everything typed on the standby into a folder named
   `/opt/emon-standby/used-standby-<date>`.
3. **Ask for help to move that work (sales, payments, returns …) onto the live portal before 10:30 PM.** That same night
   the standby is refreshed from the live portal again.

## Other commands

| Command | What it does |
|---|---|
| `sudo emon-standby copy` | Copy the live portal now, without waiting for the night |
| `sudo emon-standby logs` | Show the report of the last copy |
| `sudo emon-standby stop` / `start` | Stop / start the standby programs |

Database screens (tables, rows, logins): **http://localhost:8000**, user `supabase`, the password from step 4.
Every night's copy is in `/opt/emon-standby/backups/<date>/` (kept 30 days) and all files in `/opt/emon-standby/files/`.

## How it works (for whoever maintains it)

- `install.sh` installs Docker, the official self-hosted Supabase (`self-hosted/v0.8.6`, the same database system as
  the live portal, PostgreSQL 17) into `/opt/emon-standby/supabase`, the portal pages (`public/` of this repository's
  `main` branch) on port 8080 through nginx (`emon-portal.conf`, which also passes `/auth/v1`, `/rest/v1`,
  `/storage/v1`, `/realtime/v1` and `/functions/v1` on to Supabase so the portal and its database share one address),
  and a systemd timer (`emon-standby-copy.timer`, 22:30 Asia/Manila).
- `standby.sh copy` (installed as `emon-standby`): `pg_dump` of the live `public` schema (with grants), the `auth` rows,
  the `auth`/`storage` schema (for the portal's own triggers and row security there), the extensions list and the
  `pg_cron` jobs. Then, unless the standby is in use, it empties the standby's `public` schema and logins, loads the
  logins column by column (the live and standby login systems can be different versions), restores `public` owned by
  `postgres`, re-applies the portal's triggers and policies on `auth`/`storage`, and syncs the uploaded files
  (`mirror-files.mjs`, only new files). It also refreshes the portal pages and the `supabase/functions` (card login).
- `go-live` marks the standby in use (`/opt/emon-standby/LIVE`, so nightly copies stop replacing it), switches on the
  live server's scheduled jobs, and starts a Cloudflare quick tunnel (`cloudflared`, no account needed) to
  `https://….trycloudflare.com`. `go-back` dumps the standby, switches the jobs off and closes the tunnel.
- The standby's API port (8000) only listens on the PC itself; the database pooler is not opened. Settings with the
  live keys are in `/opt/emon-standby/settings.txt` (readable by root only).
- If the repository is made private, put a read-only GitHub token in `GITHUB_TOKEN` in `settings.txt` so the portal
  pages can still be refreshed.
