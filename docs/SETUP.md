# Setup and operations guide

How EMON OVERRUNS ONE is hosted, how to set it up on a new server, and how to release a new version. For an overview of the
project, see the [README](../README.md).

## The server

The database is the Supabase project EMON OVERRUNS (`cvmqjerbbejvmzypbawi`) in Singapore (ap-southeast-1), in use since
version 2.2.1 (OCTOBER 2026), organization EMON HASAN, set up with `supabase/NEW_SERVER_SETUP.sql`. The first project (California)
was deleted by mistake with its records, files and logins; the records are entered again from the papers. Settings,
email texts and the first sign-up: [docs/SINGAPORE_SERVER.md](SINGAPORE_SERVER.md).

## Hosting

The site runs on **Cloudflare Workers with static assets** (Workers & Pages › `emon-overruns`), configured in
`wrangler.jsonc`. The production branch is `main`. The worker (`worker.js`) serves the files of `public/` as they are
(there is no build step; response headers are in `public/_headers`) and adds one endpoint, `/api/push`, which sends
phone and computer alerts (web push, and Firebase Cloud Messaging for the Android app). The `workers.dev` address is
turned off (`workers_dev: false`). Every pull request gets its own preview build (`previews` in `wrangler.jsonc`), and
Cloudflare links it on the pull request. Note that preview builds use the live database.

## First-time setup

Follow these steps once, in order, to run EMON OVERRUNS ONE on a new Supabase project.

1. **Database**: in a new, empty Supabase project open **SQL Editor**:
   1. paste all of `supabase/NEW_SERVER_SETUP.sql` and press Run, once. It ends with **EMON OVERRUNS SERVER READY** (the
      tables, security rules, numbering, audit trail, storage buckets and schedules up to update 161);
   2. then run every numbered file after it, one at a time in number order: `164_fix_deleted_users.sql`,
      `165_sales_record_no.sql` … up to `248_phone_alert_address_fix.sql`. Run each only after the one before it worked;
   3. run `supabase/243_security_health_check.sql` and check that every line says OK or INFO;
   4. deploy the Edge Function `supabase/functions/card-login` (Supabase › Edge Functions, JWT verification off) if
      staff sign in with their ID card.

   Then point `public/config.js` to the project (Project URL and publishable key), raise the version (`version.json`,
   `BUILD` in `app.js`) and run `node tools/stamp-files.mjs`.
2. **Host the site** on Cloudflare Workers: `npm install`, then `npx wrangler deploy` (uses `wrangler.jsonc`), or in
   Cloudflare open **Workers & Pages › emon-overruns › Settings › Build** and connect this repository with production
   branch `main`, so every push to `main` goes live. There is no build step. Without the worker the site still works
   on any static host (upload `public/`), but phone alerts (`/api/push`) do not.
3. **Auth links**: in Supabase, open **Authentication › URL Configuration** and set **Site URL** to
   https://emonoverruns.online, and add `https://emonoverruns.online/**` and `https://www.emonoverruns.online/**` under
   **Redirect URLs** (the old `workers.dev` address is turned off). Otherwise sign-up confirmation emails point to the
   wrong place. Also in **Authentication**: custom **SMTP Settings** (Supabase's own sender only reaches the
   organization's members), the 6-digit code `{{ .Token }}` in the **Confirm signup** and **Reset password** emails,
   **Confirm email** kept ON, and the Android app under **Passkeys › Relying Party Origins**; see
   [docs/SINGAPORE_SERVER.md](SINGAPORE_SERVER.md).
4. **Website address**: in Cloudflare, open **Workers & Pages › emon-overruns › Settings › Domains & Routes**, add
   `emonoverruns.online` and `www.emonoverruns.online` as **Custom Domain**; the domain's nameservers point to Cloudflare.
5. **Phone alerts**: the Director picks the two Firebase files (google-services.json and the service account key) in
   the portal under **Settings › Phone Alerts** (update 241).
6. **First sign-up**: the Director signs up first. The first account becomes an active Director and the main Director;
   emonoverruns@gmail.com also becomes a Director when it signs up. Everyone else waits as *Pending* (see *Everyday use* in the [Feature guide](FEATURES.md#everyday-use)).
7. **Backups**: on the Free plan Supabase keeps no daily backups. `tools/backup` copies the whole database and every
   uploaded file to a PC each day; see [tools/backup/README.md](../tools/backup/README.md).

## Releasing a new portal version

1. Raise the version in **two** places: `public/version.json` and `BUILD` in `public/app.js`.
2. Run `node tools/stamp-files.mjs`. It writes the minified `.min.js` / `.min.css` files and puts a fingerprint of
   each file in `index.html` (`?v=`), so browsers download only the files that changed.
3. Commit with a message that starts with the version, for example `3.99.698: …`, and merge to `main`.
   Cloudflare publishes `main` automatically. Open portals show "A new version … is ready — Update now".
4. If the release needs a database change, add the next numbered file to `supabase/` and run it in the Supabase
   SQL Editor (see *Database scripts* below).

## Database scripts

`supabase/` holds one numbered SQL file per database update, from `portal_init.sql` and
`002_customers_invoices_payments.sql` up to `372_company_account.sql` (3.99.927). There is no migration tool: each file
is pasted into the Supabase **SQL Editor** and run by hand, in number order. Each file says at the top what it changes
and whether it is safe to run again. Some numbers were never used (070, 162, 163, 213, 214, 240, 368 to 370). The other files are:
- `NEW_SERVER_SETUP.sql`: every file from `portal_init.sql` to `161_restore_customer_rank_weekly_winner.sql` in one
  paste-safe file, for a new, empty project (made by `python3 supabase/build_new_server_setup.py`).
- `243_security_health_check.sql` and `SECURITY_CHECK.sql`: read-only checks (they change nothing); every line should
  say OK or INFO.
- `functions/card-login/`: the Supabase Edge Function for signing in with the employee ID card and PIN (deployed with
  JWT verification off).
- `eoid_original_pdfs.sql`: the private storage place for the original ID card PDFs.
- The old bundles (`RUN_…`, `ALL_IN_ONE_3_99`) that some older files name are not needed any more and were removed in
  3.99.730: each was a copy of the numbered files in its name. They are still in the git history.

`009_update_1_6.sql` makes the database use Manila time. The later files keep Manila time themselves.

## Supabase plan
The organization EMON HASAN is on the **Free** plan (OCTOBER 2026): no daily backups to restore, and the project is
paused after 7 days of little use. Changing it to **Pro** (Organization › Billing) turns on, with nothing to set:
- the project is never paused;
- a backup of the database every day, the last 7 days kept (**Database › Backups**: restore or download). Files
  (photos, receipts) are not inside these backups;
- room for 8 GB of data, 100 GB of files and 250 GB of downloads a month; logs kept 7 days; help from Supabase support.

Switches to turn on in the Supabase dashboard (they cannot be set from the portal):
- **Authentication › Sign In / Providers › Email › Prevent use of leaked passwords** (Pro only): a password known from
  a data leak is refused.
- **Authentication › Emails › SMTP Settings** (needed on the Singapore project): send the sign-in code emails from your
  own address, for example emonoverruns@gmail.com with a Google App Password. Supabase's own email service sends only a
  few emails an hour, and only to the members of the organization.

Not used, because they cost extra: Point-in-Time Recovery, image resizing (the portal already makes every picture
smaller before upload, 2.2.2) and a custom domain for the database address.
