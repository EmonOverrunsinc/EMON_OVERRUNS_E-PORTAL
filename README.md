# Emon Overruns Portal (E-Portal 3.99.697)

**Live:** https://www.emonoverruns.online

**Version:** E-Portal **3.99.697** (DECEMBER 20 2026) · Android app **3.2** · Windows app **1.9.0**.
The version is in `public/version.json` and `BUILD` in `public/app.js`; the history is in the git log (each commit
starts with its version).

**Hosting:** **Cloudflare Workers with static assets** (Workers & Pages › `emon-overruns`), set in `wrangler.jsonc`.
Production is the branch `main`. The worker (`worker.js`) serves the files of `public/` as they are (no build step;
the headers are in `public/_headers`) and adds one address, `/api/push`, that sends the phone and computer alerts
(web push, and Firebase Cloud Messaging for the Android app). The `workers.dev` address is turned off
(`workers_dev: false`). Each pull request gets its own preview build (`previews` in `wrangler.jsonc`, 3.99.697), and
Cloudflare's bot links it on the pull request.

**Database:** Supabase project EMON OVERRUNS (`cvmqjerbbejvmzypbawi`, Singapore), Free plan. See *The server* and
*Setup* below.

Business portal for **EMON OVERRUNS**, Pasay City, Metro Manila · emonoverruns@gmail.com · emonoverruns.online.
It is laid out like AutoCount: option panel, then Inquiry, Preview and Print, then a grid, and printable report pages.

## Modules (side menu, as described up to update 2.6)
The menu has grown a lot since 2.6 (EO Office, customer orders and boxes, outlets, ID cards, e-signatures, insurance,
legal papers, phone alerts and more; see the git log and the SQL files). The table below is the core of the portal.

| Menu | What it does |
|---|---|
| Dashboard | Totals, what is waiting for the Director (applications, orders, corrections, credit memos) and the monthly chart |
| 1. Customer | Application with photo and requirements, account no (shown as a preview on the form), Facebook name and Facebook account link, LOCATION check (FOUND, NO NEED TO CHECK LOCATION or NOT FOUND), one person one account (see below), credit limit, opening balance, wallet-style Public ID with its QR, approval, profile with balance, monthly SOA and history |
| 2. Invoice | Sales for ACTIVE customers: one date (the invoice date), boxes, pcs, amount, the invoice copy, receipts and delivery receipt (no PO number or purchase date from 2.2; old invoices keep theirs) |
| 3. Payment | Cash, bank transfer, online transfer or deposit, with a printable acknowledgment receipt |
| 4. Credit Memo | Complaints and defect claims; approved credits and discounts reduce the balance due |
| 5. Employee | Employees, job applications, positions, payroll and payslips |
| 6. Community | Company posts (kept 30 days) and chat |
| 7. Project | Projects with their budget (each line with its amount; the qty is optional) and payments |
| 8. Billing | Billing companies (PHP, BDT or both) and payment vouchers (e-bills are paid with a memo in the Director Portal) |
| 9. Director Portal | Order letters for customers, employees, billing companies and e-bills (closure, reactivation, additional charge, settlement adjustment, balance certificate, Released Notice, memo and more). A memo to a company can have an amount in PESOS with the exchange rate of the day (the BDT amount is counted for you) and can name one e-bill of the company: once approved, the BDT amount is paid on that e-bill and its balance goes down. Every order waits for approval first and can be changed until then (Edit Order, by the person who sent it or the Director); once the Director approves it, it is carried out at once. The letter shows only the customer's name and account no (all details for a closed, reactivated or reopened account), or the company's name and authorized person |
| 10. E-Bill | E-bills in BDT with their own item columns and rows and the uploaded bill (batch no and total boxes needed; shipping company name and code); Released Notice: an order letter found by the batch no, price per box (PHP) × boxes = total (PHP), × the exchange rate of the day = released charge (BDT), plus the shipping fee, all shown in BDT and added to the e-bill's total cost once approved; Sales Report (net sales, EOO fees, other fees and penalties with their receipts; more can be added after PAID); payments by memo with the paid amount and the balance; steps 1 SHIP → 2 RELEASED → 3 SALES → 4 PAID (no payment is needed to mark it PAID); the profit or loss shows after the Director marks it PAID. One document, **E-BILL** with its batch no (for example E-BILL I-17), shows every record like a statement of account: the account summary, items, statement with the running balance, Sales Report, Released Notice, payments, history and files; after PAID also the profit or loss and the secret code |
| Verification | Anyone can check a record by its number or by scanning its QR / PDF417 code, without signing in. An e-bill is shown only for the secret code printed on its E-Bill once it is PAID |
| Contact Messages | **Contact Us** on the sign-in page (no sign-in needed): the visitor's name, how to reply (email, phone call, SMS, WhatsApp, Viber or Facebook) and the message; they get a reference number like **MS-202609010001** (MS-, the date, then 0001, 0002 … that day). The Director reads them here (the dashboard counts the new ones), replies with one press on the email, number or Facebook link, and marks them replied or deletes them (2.2) |
| Corrections | Records are only added; corrections and cancellations are approved by the Director. Approve puts the new details on the record, Reject leaves the record as it is, and either way the correction is then removed: it leaves no record (2.2; the person who asked is told when it is rejected). A customer's details are corrected by the main Director only (see Edit Customer below). What the Director deletes is gone for good, with its files, history lines and notices |
| User | Logins, access levels, which modules each person can open, and everyone's signature: approve, reject, remove or upload it (Director) |
| Download Forms | Blank company forms, and the built-in **SIGNATURE VERIFICATION FORM** (A4 PDF with boxes for three specimen signatures, the initials and the Director's approval) |
| My Profile | Photo, username, password, payslips, and **My Signature**: upload a photo of your signature (the white paper is taken away) and print your Signature Verification Form |

**Signatures (2.0):** everyone uploads their signature in My Profile. The Director's signature counts at once; anyone
else's waits until the Director approves it in User, and then their Signature Verification Form carries the Director's
signature. Every document the Director approves (order letters and certificates, customer applications, credit memos,
job applications, projects) prints the Director's signature, name and date by itself, so no signed copy is uploaded
after approval. A customer's or applicant's own signed form can still be uploaded before approval. The signature stands
above its line and never covers the name, the date or any other words (2.1).

**Edit Customer (2.2):** only the **main Director** (the first Director account, EMON HASAN) has **Edit Customer** on a
customer. It changes every detail at once: name, phone, email, address and LOCATION, application date, credit limit,
opening balance, business start date and name, Facebook name and link, the additional Facebook account and the
Facebook check. The customer shows the new details straight away and the edit leaves no history. A new opening balance
or application date also updates the customer's monthly statements (signed copies stay). The one-person-one-account
check runs on the form, so a Facebook link that is on another account is refused. The account no, the application
number, the Public ID, the status and the photo do not change here (the photo has its own Change / Remove). Any other
account, including the second Director account, sends **Request Correction** instead, and only the main Director
approves or rejects it.

**Statement of account (2.2):** one SOA a month, made automatically on the 1st for the month just ended (no button
to press). The first SOA is the month the account was opened (its application date): old receipts and purchases
recorded later with their own earlier dates are in that first SOA, which starts from zero, so there is no SOA for the
months before the account was opened. An old paper recorded after a month's SOA was made updates that SOA and the ones
after it by itself. The lines are short, in capitals: **INVOICE** (with the invoice number), **PAYMENT RECEIVED**,
**CREDIT MEMO** or **DISCOUNT**, **ADDITIONAL CHARGE**, **SETTLEMENT ADJUSTMENT** and **OPENING BALANCE**. A payment
shows **PAYMENT RECEIVED** on its page and receipt (and the invoice it is for, if any; no longer "General payment").

**Invoice payment status and terms (2.4):** payments, credit memos (discounts) and official orders are for the
customer's **account**, never for one invoice (Record Payment has no "Apply to Invoice"; the one payment linked to an
invoice before is now for the account). Everything paid or credited pays what is owed **oldest first** (the opening
balance, then each invoice, additional charge and settlement adjustment that adds, by date), so every invoice shows
**PAID**, **PARTIAL PAYMENT** or **UNPAID**, and the invoices' balances add up to the account's balance. **Invoices**
has the tabs **All**, **Unpaid**, **Partial Payment** and **Paid** (2.4.3: no Active / Closed); the **Dashboard**
**Invoices** box lists the newest invoices with their balance and status. **Record Invoice**
asks for the **Terms of Payment** (CASH ON DELIVERY, 7 / 15 / 30 / 45 / 60 / 90 DAYS, or other terms typed in) and
shows the **Due Date**; an invoice recorded before gets its terms with **Add Correction**. The invoice page, its print
and **Verify a record** show the terms, the status, what is paid and the balance (`invoice_balances` in
`supabase/017_play_store.sql`).

**Cleaner screens (2.4):** the screens no longer show the company header (logo, Pasay City, email and website) at the
top; the printed documents and PDFs keep it. Every page except the Dashboard has a **Back** button on the green band
(it goes to the page before, and never leaves the portal). The browser tab and an installed app are named
**EMON OVERRUNS**.

**Invoice Purchase Order and paper copies (2.6):** Record Invoice has a **Purchase Order** section: PO Number, PO
Date and the PO paper (scan or upload). The invoice page shows three documents: the **invoice made by the E-Portal**
(print / PDF), the **Invoice Paper Copy** and the **Purchase Order** paper, each with **Add / Scan** when it is still
missing. Every detail of an invoice can be corrected with **Add Correction**, also the invoice date and the total
amount (`supabase/018_invoice_po.sql`): the Director's correction changes it at once, and the balance, the PAID /
PARTIAL PAYMENT / UNPAID status and the statements of account follow.

**Update 2.5 (faster and cleaner):** the website no longer loads the unused chart library, and loads the barcode
maker and the code reader only when they are needed (a print waits for its barcodes), so the sign-in page and the
Dashboard open sooner. Files with a version number are kept by the browser, so a repeat visit downloads almost
nothing. The Dashboard loads only what it shows. A customer waiting for approval no longer shows "null" where the
account number will be; the Corrections page no longer fails when another page is opened while it loads; headlines
read Payroll, Job Positions, Job Applications, Add Company, New Payment Voucher, Payment Voucher, Statements of
Account and Login Accounts.

**Watermark (2.4.2):** on printed A4 documents the company seal stands in the middle of the filled part of each page
(from under the letterhead down to the last line, box or signature) and is as big as fits there: a short document has
it behind its details, a full page in the middle of the page. The preview measures every page, on the screen and as on
A4 paper (a phone shows a narrower page than the A4 it prints), so the printout and the PDF have it in the same place.

**Privacy and account deletion (2.4, for the Google Play Store):** the **Privacy Policy** is at
`/privacy` (www.emonoverruns.online/privacy) and **Delete Account** at `/delete-account`, both linked on the sign-in page.
A person asks for deletion on that page (no sign-in), in **My Profile › Request Account Deletion**, or on the applicant
page; the request arrives in **Contact Messages** with a reference number. The Director then presses **Delete** on
**Login Accounts**: the login, name, photo, signature, chat messages, community posts and a job application that was not
approved go (with their files). Records the business must keep stay, and their account shows **Deleted User**
(`supabase/017_play_store.sql`, `delete_user_account`).

**Smaller uploads (2.2.2):** every uploaded or scanned picture is made smaller before it is saved, so storage lasts
longer and files open faster, while a printed page stays clear: a document or scan keeps about 4.2 million pixels (an A4
page at about 200 dpi; a 300 dpi scan of 2.6 MB is saved as about 0.6 MB), a customer's or employee's photo about 1.2
million and a profile picture about 0.5 million, as JPEG. PDFs, small pictures and pictures that would not get smaller
are saved as they are (`slimFile` in `public/app.js`).

**Company details on every page (2.2):** headers, prints and PDFs show **Pasay City, Metro Manila**, the email
**emonoverruns@gmail.com** and the website **emonoverruns.online**; no phone number is shown anywhere. They are set in
`public/config.js` (`company`). Report listings end with **REPORT** (what the report shows) instead of "Report
Criteria".

**One person, one account (2.1):** the customer check looks only at the name, the Facebook name and the Facebook account
link (not the address, phone or email), while the application is typed and again at Check & Verify and Approve. It is
**BLOCKED** when the same Facebook link is already on another account, or the same name or Facebook name is on a CLOSED
account: a person whose account was closed cannot open a new one. The same name as an open account is only a warning
(two people can share a name), and the Director can still verify.

**Printed pages (2.1):** every page starts 20 mm from the top edge, so the holes of a 2-hole punch (about 9–15 mm from
the top) never cut a barcode, the logo or any words. The company address line also shows emonoverruns.online.

**New versions (2.1):** `public/version.json` names the version on the server. When it changes, an open E-Portal shows
"A new version … is ready — Update now" and loads it at the next page change. When you release a version, change it
in two places, `version.json` and `BUILD` in `app.js`, then run `node tools/stamp-files.mjs` (3.99.522): it puts a
fingerprint of each file in `index.html` (`?v=`), so after an update the browser downloads only the files that changed.

**Website QR (2.1):** every printed page and PDF ends with a small QR code (13 mm) of the website
**https://emonoverruns.online**, with the address under "Scan to visit". Scanning it opens the website. The address is
set in `public/config.js` (`company.website`).

Amounts are in **PHP (₱)** (Billing also uses BDT; E-Bill uses BDT). Dates show as MONTH DD YYYY in capitals, for example AUGUST 01 2026 or OCTOBER 09 2026, in Manila time (on screens, cards, prints and PDFs; the date fields still open the calendar). Vouchers print the amount in words, for example "PESOS ONE THOUSAND … AND 50/100 ONLY".

Numbers: account no initials-YYYYMM### (e.g. EH-202610001), payment receipt A-YYYY-MMDD-###, credit memo EOC-YYYYMM###, order letter EO-YYYY-MM-#### (e.g. EO-2026-10-0001; orders made before update 2.0 keep ORDER-YYYY-###), e-bill company letters-YYYY-#### (e.g. MF-2026-0001 for MODINA FASHION).

**Database scripts:** `supabase/` holds one numbered SQL file per database update, from `portal_init.sql` and
`002_customers_invoices_payments.sql` up to `248_phone_alert_address_fix.sql` (3.99.697). There is no migration tool: each file
is pasted into the Supabase **SQL Editor** and run by hand, in number order. Each file says at the top what it changes
and whether it is safe to run again. Some numbers were never used (070, 162, 163, 213, 214, 240). The other files are:
- `NEW_SERVER_SETUP.sql`: every file from `portal_init.sql` to `161_restore_customer_rank_weekly_winner.sql` in one
  paste-safe file, for a new, empty project (made by `python3 supabase/build_new_server_setup.py`).
- `RUN_*.sql` and `ALL_IN_ONE_3_99.sql`: bundles of several updates made for the live server at the time. A new
  server does not need them.
- `243_security_health_check.sql` and `SECURITY_CHECK.sql`: read-only checks (they change nothing); every line should
  say OK or INFO.
- `functions/card-login/`: the Supabase Edge Function for signing in with the employee ID card and PIN (deployed with
  JWT verification off).
- Other files in capitals (for example `REMOVE_TEST_ORDERS.sql`, `TEST_phone_alert.sql`) are one-off scripts for the
  live server; do not run them on a new one.

`009_update_1_6.sql` makes the database use Manila time. The later files keep Manila time themselves.

**The server** (since 2.2.1, OCTOBER 2026): the Supabase project EMON OVERRUNS (`cvmqjerbbejvmzypbawi`) in Singapore
(ap-southeast-1), organization EMON HASAN, set up with `supabase/NEW_SERVER_SETUP.sql`. The first project (California)
was deleted by mistake with its records, files and logins; the records are entered again from the papers. Settings,
email texts and the first sign-up: [docs/SINGAPORE_SERVER.md](docs/SINGAPORE_SERVER.md).

## Setup (one time)
1. **Database**: in a new, empty Supabase project open **SQL Editor**:
   1. paste all of `supabase/NEW_SERVER_SETUP.sql` and press Run, once. It ends with **E-PORTAL SERVER READY** (the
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
   [docs/SINGAPORE_SERVER.md](docs/SINGAPORE_SERVER.md).
4. **Website address**: in Cloudflare, open **Workers & Pages › emon-overruns › Settings › Domains & Routes**, add
   `emonoverruns.online` and `www.emonoverruns.online` as **Custom Domain**; the domain's nameservers point to Cloudflare.
5. **Phone alerts**: the Director picks the two Firebase files (google-services.json and the service account key) in
   the portal under **Settings › Phone Alerts** (update 241).
6. **First sign-up**: the Director signs up first. The first account becomes an active Director and the main Director;
   emonoverruns@gmail.com also becomes a Director when it signs up. Everyone else waits as *Pending* (see Daily use).
7. **Backups**: on the Free plan Supabase keeps no daily backups. `tools/backup` copies the whole database and every
   uploaded file to a PC each day; see [tools/backup/README.md](tools/backup/README.md).

## Supabase Pro plan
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

## Daily use
- New staff click **Create Account**. They wait as *Pending* until an admin opens **Users**, sets the role and status to *Active*, and presses Save.
- **Upload**: fill in the document, attach the scan, and press Save. The record gets its number and PDF417 code and appears in **Verification**.
- **Preview** shows the report on A4 paper. **Print / Save PDF** opens the browser's print dialog.
- Scan the PDF417 on any printed voucher in **Search** to jump straight to the record.

## Apps for Windows and Android
Both apps open the live E-Portal, so a change to the portal reaches them at once. They are built by GitHub Actions
when their folder changes on `main` and published as GitHub releases of this repository.
- **Windows 11, app 1.9.0** (`apps/windows`, Electron): `EMON-OVERRUNS-E-Portal-Setup-1.9.0.exe` installs the E-Portal
  as an app, with a desktop shortcut. **Scan** beside every document upload scans with the computer's scanner (any
  scanner Windows knows; the Windows scanner window opens). **Print** opens the Windows print window and **Download**
  saves to Downloads at once (1.9). The app **updates itself** (from 1.6): at start and every 4 hours it looks for the
  newest release `windows-v<version>`, checks its SHA-256, and asks **Restart now** or **Later**. **Help › Check for
  Updates…** looks at once. Download: https://github.com/EmonOverrunsinc/EMON_OVERRUNS_E-PORTAL/releases/tag/windows-v1.9.0
- **Android, app 3.2** (`apps/android`, package `com.emonoverruns.eportal`): from 3.0 the app has its own browser
  (Android WebView) with no address bar; print, downloads, uploads, the camera and location work inside the app, and
  from 3.1 it gets phone alerts through Firebase Cloud Messaging. GitHub Actions signs it with the release key in the
  repository secrets and publishes it as the release `android-v<version>`. Download:
  https://github.com/EmonOverrunsinc/EMON_OVERRUNS_E-PORTAL/releases/tag/android-v3.2. The website also serves an APK at
  https://www.emonoverruns.online/downloads/EMON-OVERRUNS-E-Portal.apk: copy each new signed APK to
  `public/downloads/` (the copy there is from DECEMBER 15 2026, older than 3.2).
- How they are built and signed, and the Google Play Store bundle: [apps/README.md](apps/README.md) and
  [docs/PLAY_STORE.md](docs/PLAY_STORE.md).

## Files
- `public/index.html`, `app.js`, `modules.js` to `modules19.js`, `styles.css`: the app (the `.min.js` / `.min.css`
  files and the `?v=` fingerprints are made by `node tools/stamp-files.mjs`)
- `public/config.js`: Supabase URL, publishable key and company details
- `public/sw.js`, `manifest.webmanifest`: the installable web app and web push alerts
- `public/verify.html`, `privacy.html`, `delete-account.html`: pages that open without sign-in
- `public/vendor/`: bundled libraries (supabase-js; bwip-js for PDF417 and QR codes and the ZXing scanner, both loaded only when needed)
- `public/.well-known/assetlinks.json`: lets the Android app use the E-Portal's passkeys
- `worker.js`, `wrangler.jsonc`: the Cloudflare worker (the site and `/api/push`)
- `supabase/`: the database updates (see *Database scripts* above) and the `card-login` Edge Function
- `apps/windows/`, `apps/android/`, `.github/workflows/`: the Windows and Android apps and how they are built
- `tools/stamp-files.mjs`: makes the small files and fingerprints for a new version; `tools/backup/`: backup to a PC
- `docs/`: the Singapore server and the Play Store
