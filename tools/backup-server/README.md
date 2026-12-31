# Standby server ("number 2 server") on your own Ubuntu PC

Your Ubuntu PC keeps a complete, working copy of EMON OVERRUNS ONE: the database, every login and every uploaded file. It
copies the live portal by itself every 2 hours (8:30 AM to 8:30 PM, and 10:30 PM, Manila time) and checks the live
portal every minute. **If the live portal does not answer for 15 minutes, the portal and the apps switch to the PC by
themselves**: staff keep using www.emonoverruns.online and the apps as usual, sign in again, and see an orange
"STANDBY SERVER" bar at the bottom. Switching back is done by you, after the work done on the standby is brought over.

## What it can do and what it can't

| It can | It can't |
|---|---|
| Copy the live database, logins and files every 2 hours, keep 30 days of copies | Have the very latest work: the standby's data can be up to about 2 hours old when it takes over |
| Switch the portal and the apps over by itself when the live portal is down for 15 minutes | Switch back by itself: what was saved on the standby must first be brought over to the live portal (ask for help), then you run `go-back` |
| Keep everybody on ONE server: only this PC decides, so staff are never split between the two | Work if this PC is off or has no internet at that moment |
| Stay closed: nobody on the office WiFi or the internet can open it while it is waiting | Send phone alerts (push) while switched over |

**Needs:** Ubuntu 22.04 or newer (64-bit), at least 4 GB memory (8 GB is better), 20 GB free disk, internet, and the
Cloudflare account where emonoverruns.online is (for one sign-in click).

**Keep the PC safe:** anybody who can sign in to the Ubuntu PC itself can read the copy. Use a strong Ubuntu password
and screen lock (Settings › Privacy › Screen Lock). The setup turns on the firewall and automatic security updates.

## Set it up (one time, about 20 minutes)

1. On the Ubuntu PC, open **Terminal** (press `Ctrl` + `Alt` + `T`).
2. Copy this line, paste it into Terminal (`Ctrl` + `Shift` + `V`), press Enter, and type your PC password when asked:
   ```
   sudo apt-get update && sudo apt-get install -y git && git clone --depth 1 https://github.com/EmonOverrunsinc/EMON_OVERRUNS_E-PORTAL.git ~/eportal && sudo bash ~/eportal/tools/backup-server/install.sh
   ```
3. When the standby has started, it asks for two things. Get them from
   [supabase.com/dashboard](https://supabase.com/dashboard) › your project. Both stay hidden while you type or paste.
   - **Database password**: the one in **Project Settings › Database**. If you don't know it, click
     **Reset database password** there first. The setup makes the database address itself and checks it connects.
   - **Secret key**: **Project Settings › API Keys › Secret keys** › copy the key (`sb_secret_…`). It is checked too.
   If one is wrong, it says so and asks again. To change them later: `sudo emon-standby set-database` or
   `sudo emon-standby set-key`.
4. After the first copy it asks **Set it up now?** for the fixed address: press Enter. A long `https://dash.cloudflare.com/argotunnel?...`
   address appears: copy it into the browser, sign in to Cloudflare, click **emonoverruns.online**, then **Authorize**.
   Go back to Terminal and wait.
5. Wait until it says **Finished**. It shows the password for the database screens: write it down.
6. Check it: open **http://localhost:8080** in Firefox on that PC and sign in as usual. You see the same data as the
   live portal (as of the last copy).

**Set up the first version already?** Run this to update it (your settings are kept):
```
cd ~/eportal && git pull && sudo bash tools/backup-server/install.sh
```

## The regular copy (after the first `move`)

Everybody works on Supabase, and every change there goes to this PC **every 5 minutes** (records, logins, files, and new
tables or functions from a SQL file). If Supabase does not answer for 15 minutes, the portal and the apps switch to this PC by
themselves; records of the last 5 minutes before that may be on Supabase only. When Supabase answers again, this PC sends
its new records there every 5 minutes, and staff stay on this PC until you switch them back:
```
sudo emon-mirror status     # when was the last copy, and in which direction
sudo emon-mirror sync       # copy now
sudo emon-mirror back       # after a switch-over: last records to Supabase, then staff go back to it
```
A copy never overwrites a record that only the receiving server has: it stops, and `status` says so. Then ask for help.
The older 2-hour copy, `go-back` and `resume` below are for a PC on which `move` has not run yet.

## Every day

Nothing to do. Leave the PC switched on and connected. To check it, open Terminal and type:
```
sudo emon-standby status
```
`Last copy: OK` with today's date and `Live server: OK` mean all is well.

## If the live portal goes down

Nothing to do: after 15 minutes the portal and the apps switch to the PC by themselves, with the orange bar. Staff sign
in again with their usual login and password (or the ID card). To switch at once without waiting:
```
sudo emon-standby go-live
```

## When the live portal is back

1. Message for help to bring the work done on the standby (sales, payments, returns …) over to the live portal.
   Until then, everybody keeps working on the standby: that is safe, nothing is lost. The tool for it is
   `move-to-main.py`: first `check` (compares both servers and rehearses, nothing is changed), then `move`
   (pauses the staff for some minutes, puts all records, logins and files on both servers, checks every one, switches
   the staff to Supabase and starts the regular copy).
2. Only when nothing has to be brought over, on the Ubuntu PC:
   ```
   sudo emon-standby go-back
   ```
   Within a minute the portal and the apps use the live portal again. The standby's data is also saved in a folder
   named `/opt/emon-standby/used-standby-<date>`. Copies stay paused so that nothing is overwritten.
3. When the work is on the live portal, switch the copies on again:
   ```
   sudo emon-standby resume
   ```

## Other commands

| Command | What it does |
|---|---|
| `sudo emon-standby copy` | Copy the live portal now, without waiting |
| `sudo emon-standby setup-address` | Set up the fixed address, if it was skipped during the setup |
| `sudo emon-standby logs` | Show the report of the last copy and of the live-server checks |
| `sudo emon-standby stop` / `start` | Stop / start the standby programs |

Database screens (tables, rows, logins): **http://localhost:8000**, user `supabase`, the password from step 4.
Each day's last copy is in `/opt/emon-standby/backups/<date>/` (kept 30 days) and all files in `/opt/emon-standby/files/`.
To change the 15 minutes, or to switch the automatic switch off (`AUTO_SWITCH=no`), edit `/opt/emon-standby/settings.txt`
(`sudo nano /opt/emon-standby/settings.txt`).

## Daily copy to the backup disk

While staff work on this PC, its records are only on its internal disk. `bms-backup.sh` copies them every day at 10 PM
(Manila) to the backup disk at `/srv/backup`: the whole database with the logins, and all uploaded files.
```
sudo bash bms-backup.sh install     # one time: daily timer and the first copy
sudo emon-bms-backup status         # last good copy, copies kept, room left
sudo emon-bms-backup now            # make a copy now
```
Each copy is a folder `/srv/backup/EMON-BMS-BACKUP/<date>` and the newest 60 are kept. It gets its date only after it was
read back; when the disk is not connected or the PC stops halfway, no copy is counted and it is tried again.
The copies are not encrypted: whoever has the disk can read the records, so keep it safe.

To get something back: `everything.dump` is a `pg_dump` custom file (`pg_restore`, by schema or table), `files.tar` is
`/opt/emon-standby/supabase/volumes/storage` (extract with `--xattrs --xattrs-include='user.*'`).

## How it works (for whoever maintains it)

- `install.sh` installs Docker, the official self-hosted Supabase (`self-hosted/v0.8.6`, the same database system as
  the live portal, PostgreSQL 17) into `/opt/emon-standby/supabase`, the portal pages (`public/` of this repository's
  `main` branch) on port 8080 through nginx (`emon-portal.conf`, which also passes `/auth/v1`, `/rest/v1`,
  `/storage/v1`, `/realtime/v1` and `/functions/v1` on to Supabase so the portal and its database share one address),
  systemd timers (`emon-standby-copy.timer`, every 2 hours 08:30-22:30 Asia/Manila; `emon-standby-watch.timer`, every
  minute), ufw (deny incoming) and unattended-upgrades. Port 8080 is bound to 127.0.0.1 only.
- `standby.sh copy` (installed as `emon-standby`): `pg_dump` of the live `public` schema (with grants), the `auth` rows,
  the `auth`/`storage` schema (for the portal's own triggers and row security there), the extensions list and the
  `pg_cron` jobs. Then, unless the standby is in use, it empties the standby's `public` schema and logins, loads the
  logins column by column (the live and standby login systems can be different versions), restores `public` owned by
  `postgres`, re-applies the portal's triggers and policies on `auth`/`storage`, and syncs the uploaded files
  (`mirror-files.mjs`, only new files). It also refreshes the portal pages and the `supabase/functions` (card login).
- `watch` (every minute): counts a minute as down only when this PC's internet works (Cloudflare answers) and the live
  `/auth/v1/health` or `/rest/v1/` gives no answer or a 5xx. After `SWITCH_AFTER_MINUTES` (15) it runs `go-live`.
- `go-live` writes `status/LIVE` (copies then stop replacing the standby) and `status/standby-status.json`
  (`{"active":true,...,"key":"<standby anon key>"}`), and switches on the live server's pg_cron jobs.
- The fixed address is a named Cloudflare tunnel (`setup-address`: `cloudflared tunnel login/create/route dns`,
  credentials in `/opt/emon-standby/cloudflared`) to nginx port 81, which only serves `/standby-status` and, ONLY while
  `status/LIVE` exists, the Supabase API paths (503 otherwise). Portal pages are never served there.
- `public/config.js` (www.emonoverruns.online only) asks `https://standby.emonoverruns.online/standby-status` at start
  and every minute. While it says active, it keeps the key in localStorage (`eo-standby`), points `supabaseUrl` at the
  standby, reloads once, and shows the orange bar; when it says not active (or the key changes) it reloads back. When
  the PC can't be reached it changes nothing. The PC is the only judge, so all staff are on the same server.
- `go-back` saves the standby (`used-standby-<date>`), removes `LIVE`, switches the jobs off and pauses copies
  (`status/HOLD`) until `resume`.
- `move-to-main.py check|move <commit>` brings the standby's rows over: a three-way comparison by primary key and column
  (the copy the standby started from, the live database, this PC), then one transaction on the live database with the SQL
  files in `SQL_FILES`, all rows (triggers off), row counts and a check of every foreign key. A value changed on both
  sides stops it. `move` closes the API by renaming `status/LIVE` while `/standby-status` still says active, so no page
  goes to the live server before it is ready. Both databases are saved first in `/opt/emon-standby/move-<date>`.
  After that the joined rows are loaded here too, and `move` installs itself as `emon-mirror` with a 5-minute timer.
- `emon-mirror sync` goes from the server in use to the other one. Each server makes one fingerprint per table, then per row
  of the tables that differ, so only changed rows are sent. `mirror/last.json` holds the fingerprints of the last good
  copy: a table that changed on the receiving side since then stops it. When functions, columns or rules on Supabase
  changed, it runs `emon-standby full-copy` first.
- Scheduled jobs (`pg_cron`) exist on both but run on one: `private.server_beat` on the copy is renewed at every sync, and
  `private.jobs_here()` keeps the jobs of a server with a beat younger than 10 minutes off.
- Without a fixed address, `go-live` falls back to a temporary `https://….trycloudflare.com` address that serves the
  whole portal from the PC; staff must be sent that address.
- The standby's API port (8000) and pages (8080) only listen on the PC itself; the database pooler is not opened. Settings with the
  live keys are in `/opt/emon-standby/settings.txt` (readable by root only).
- If the repository is made private, put a read-only GitHub token in `GITHUB_TOKEN` in `settings.txt` so the portal
  pages can still be refreshed.
