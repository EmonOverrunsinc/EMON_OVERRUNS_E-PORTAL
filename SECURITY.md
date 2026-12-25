# Security policy

This policy covers the EMON OVERRUNS BUSINESS MANAGEMENT SOFTWARE at [www.emonoverruns.online](https://www.emonoverruns.online) and its
Android and Windows apps.

## Supported versions

| Product | Supported |
|---|---|
| BMS (web) | Latest version only. Open portals update themselves. |
| Android app | Latest release only |
| Windows app | Latest release only. Installed apps update themselves. |

Please keep the apps up to date.

## How the portal is protected

- **Database access:** every table uses row level security. Visitors who are not signed in can use only the public
  pages (sign-in, Verify, delivery papers with their code, reports with their key), each limited to a few tries a
  minute.
- **Files:** documents, receipts and records are stored privately and opened only with short-lived links. Chat photos and
  voice messages open only for the two people of the chat and the Director.
- **Printed papers:** every paper carries codes that the Verification page checks. Visitors see only that a record is real;
  the amount check answers "correct" or "not the same" and never shows the amount.
- **Scripts:** a Content-Security-Policy lets only the portal's own files run, so a script typed into a record cannot start.
- **Secrets:** keys for phone alerts and backups are kept only in the database or the hosting settings, never in
  this repository.
- **Transport:** the website sends strict security headers (HTTPS only, no framing by other sites, no content
  sniffing) and accepts TLS 1.2 or newer.
- **Code scanning:** GitHub CodeQL checks the JavaScript and Java code for security problems.
- **Security tests:** `npm test` builds the whole database and tries to read other people's data as a visitor, a waiting
  login and a staff login. `node tools/check-portals.cjs admin 3 attack` opens every screen with records full of scripts.
- **Health check:** run `supabase/243_security_health_check.sql` (read only) at any time to check the database.

## Reporting a vulnerability

Please **do not open a public issue**. Email **emonoverruns@gmail.com** with:

- a description of the problem and where it is,
- the steps to reproduce it,
- what an attacker could do with it.

We reply within **3 working days** and let you know when the fix is released. Please give us reasonable time to fix
the problem before telling anyone else about it.
