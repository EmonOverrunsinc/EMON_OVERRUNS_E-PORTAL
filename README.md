<div align="center">

<img src="public/brand/icon-192.png" alt="EMON OVERRUNS logo" width="96" height="96">

# EMON OVERRUNS ERP SYSTEM

**The business management portal of EMON OVERRUNS, Pasay City, Metro Manila.**

Customers, invoicing, payments, statements of account, e-bills, staff and approvals in one secure system,
on the web and as apps for Android, Windows and Linux (Ubuntu).

[![Website](https://img.shields.io/badge/website-emonoverruns.online-1f7a3a)](https://www.emonoverruns.online)
[![Portal](https://img.shields.io/badge/portal-3.99.736-1f7a3a)](public/version.json)
[![Android](https://img.shields.io/badge/Android-3.5-3ddc84?logo=android&logoColor=white)](https://github.com/EmonOverrunsinc/EMON_OVERRUNS_E-PORTAL/releases/tag/android-v3.5)
[![Windows](https://img.shields.io/badge/Windows-1.9.2-0078d4)](https://github.com/EmonOverrunsinc/EMON_OVERRUNS_E-PORTAL/releases/tag/windows-v1.9.2)
[![Linux](https://img.shields.io/badge/Ubuntu-1.0.1-e95420?logo=ubuntu&logoColor=white)](https://github.com/EmonOverrunsinc/EMON_OVERRUNS_E-PORTAL/releases/tag/linux-v1.0.1)

[Website](https://www.emonoverruns.online) ·
[Feature guide](docs/FEATURES.md) ·
[Setup guide](docs/SETUP.md) ·
[Apps](apps/README.md) ·
[Security](SECURITY.md)

</div>

---

## Overview

The ERP System runs the daily work of EMON OVERRUNS: it records every customer, sale and payment, keeps each account's
balance and monthly statement up to date, and routes corrections and official orders to the Director for approval.
Every document it produces (invoices, receipts, order letters, certificates, payslips) prints on A4 with the company
letterhead, the Director's signature and a scannable code that anyone can check on the public **Verify** page.

## Key features

| Area | What it covers |
|---|---|
| **Customers** | Applications with photo and requirements, one-person-one-account checks, credit limits, Public ID cards with QR code, automatic monthly statements of account |
| **Sales and payments** | Invoices with payment terms and due dates, payments by cash, bank or online transfer, credit memos; balances are settled oldest first, so every invoice shows Paid, Partial Payment or Unpaid |
| **E-Bills** | Shipments in BDT from Ship to Released, Sales and Paid, with the released charge, sales report, payments and profit or loss on one statement |
| **Director Portal** | Order letters (closures, reactivations, charges, settlements, certificates, memos), each approved before it takes effect |
| **People** | Employees, job applications, payroll and payslips, ID cards, e-signatures, login accounts and access levels |
| **Office and community** | Projects and budgets, billing companies and vouchers, company posts and chat, contact messages from the website |
| **Verification** | Any printed record can be checked online by its number or by scanning its QR or PDF417 code, without signing in |
| **Alerts** | Phone and computer notifications through web push and Firebase Cloud Messaging |

The full description of every module is in the **[Feature guide](docs/FEATURES.md)**.

## Platforms

| Platform | Version | Get it |
|---|---|---|
| Web | 3.99.736 | [www.emonoverruns.online](https://www.emonoverruns.online) |
| Android | 3.5 | [Download the APK](https://github.com/EmonOverrunsinc/EMON_OVERRUNS_E-PORTAL/releases/tag/android-v3.5) |
| Windows 11 | 1.9.2 | [Download the installer](https://github.com/EmonOverrunsinc/EMON_OVERRUNS_E-PORTAL/releases/tag/windows-v1.9.2) (updates itself) |
| Linux (Ubuntu) | 1.0.1 | [Download the .deb](https://github.com/EmonOverrunsinc/EMON_OVERRUNS_E-PORTAL/releases/tag/linux-v1.0.1) |

The apps open the live portal, so every portal update reaches them at once. The Windows app adds document scanning
with the computer's scanner. How the apps are built and signed: [apps/README.md](apps/README.md).

## Technology

| Layer | Technology |
|---|---|
| Front end | Plain JavaScript single-page app, no framework (`public/`) |
| Back end | [Supabase](https://supabase.com): PostgreSQL with row level security, authentication, file storage, Edge Functions (Singapore region) |
| Hosting | [Cloudflare Workers](https://workers.cloudflare.com) with static assets; `worker.js` adds the `/api/push` alert endpoint |
| Android app | Java / Android WebView with Firebase Cloud Messaging (`apps/android`) |
| Windows app | Electron with NSIS installer and automatic updates (`apps/windows`) |
| Linux app | The same Electron app packaged as an Ubuntu `.deb` (`apps/linux`) |
| Build and release | GitHub Actions (`.github/workflows`): app builds, releases and CodeQL code scanning |

## Repository structure

```
.
├── public/            The web portal (HTML, JavaScript, styles, images, public pages)
├── worker.js          Cloudflare Worker: serves the site and sends alerts
├── wrangler.jsonc     Cloudflare configuration
├── supabase/          Numbered database scripts and the card-login Edge Function
├── apps/
│   ├── android/       Android app
│   ├── linux/         Linux (Ubuntu) app
│   └── windows/       Windows app
├── tools/             Release helper (stamp-files.mjs), screen checks, unused style check, backup and standby server
├── docs/              Feature guide, setup guide, server and Play Store notes
├── legal-docs/        Customer agreement, employee agreement and terms of use (PDF)
└── .github/           Workflows (app builds, code scanning) and issue / pull request templates
```

## Getting started

The portal has no build step. To run it on a new server, follow the **[Setup guide](docs/SETUP.md)**. In short:

1. Create a Supabase project and run `supabase/NEW_SERVER_SETUP.sql`, then the numbered scripts after it.
2. Point `public/config.js` to the project.
3. Deploy to Cloudflare with `npm install` and `npx wrangler deploy`, or connect the repository so every push to
   `main` goes live.

### Releasing a new version

1. Raise the version in `public/version.json` and `BUILD` in `public/app.js`.
2. Run `node tools/stamp-files.mjs`.
3. Merge to `main`. Cloudflare publishes it and open portals offer **Update now**.

Commit messages start with the version number (for example `3.99.697: …`), so the commit history is the changelog.

## Documentation

| Document | Contents |
|---|---|
| [Feature guide](docs/FEATURES.md) | Every module and rule of the portal in detail |
| [Setup guide](docs/SETUP.md) | Hosting, first-time setup, database scripts, releases, Supabase plan |
| [Server notes](docs/SINGAPORE_SERVER.md) | The Supabase server, its settings and email texts |
| [Apps](apps/README.md) | Building and signing the Android and Windows apps |
| [Google Play](docs/PLAY_STORE.md) | Publishing the Android app on the Play Store |
| [Backups](tools/backup/README.md) | Daily backup of the database and files to a PC |
| [Security policy](SECURITY.md) | How the portal is protected and how to report a problem |

## Security

Every table is protected by row level security, files are private and opened only with short-lived links, and no
secret keys are kept in this repository. To report a security problem, please follow the [Security policy](SECURITY.md)
and do not open a public issue.

## Contact

**EMON OVERRUNS**
Pasay City, Metro Manila, Philippines
[www.emonoverruns.online](https://www.emonoverruns.online) · emonoverruns@gmail.com

## License

Copyright © 2026 EMON OVERRUNS. All rights reserved. This is proprietary software; see [LICENSE](LICENSE).
