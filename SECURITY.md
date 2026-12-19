# Security Policy

EMON OVERRUNS E-PORTAL (www.emonoverruns.online, the Android app and the Windows app).

## Supported versions

Only the latest release of the portal, of the Android app and of the Windows app gets security fixes.
The portal updates itself; please keep the apps up to date.

## How the portal is protected

- Every database table has row level security; visitors who are not signed in can only use the public pages
  (sign-in, Verify, delivery paper with its code, reports with their key), each limited to a few tries a minute.
- Documents, receipts and records are stored privately and opened only with short-lived links.
- Secret keys (phone alerts, backups) are kept only in the database or in the hosting settings, never in this repository.
- The website sends strict security headers (HTTPS only, no framing by other sites, no content sniffing) and accepts TLS 1.2 or newer.
- Run `supabase/243_security_health_check.sql` (read only) to check the database at any time.

## Reporting a vulnerability

Please do not open a public issue. Email the company at the address on the website's Contact page with the details
and the steps to reproduce. We reply within 3 working days and tell you when the fix is released.
