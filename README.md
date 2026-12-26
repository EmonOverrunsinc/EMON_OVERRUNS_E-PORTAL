<div align="center">

<img src="docs/images/banner.png" alt="EMON OVERRUNS BUSINESS MANAGEMENT SOFTWARE" width="100%">

<br>

[![Website](https://img.shields.io/badge/Website-emonoverruns.online-1d4fb0?style=for-the-badge)](https://www.emonoverruns.online)
[![Version](https://img.shields.io/badge/BMS-3.99.842-f2b705?style=for-the-badge&labelColor=1d4fb0)](public/version.json)

[![Android](https://img.shields.io/badge/Android-3.15-1d4fb0?logo=android&logoColor=white)](https://github.com/EmonOverrunsinc/EMON_OVERRUNS_E-PORTAL/releases/tag/android-v3.15)
[![Windows](https://img.shields.io/badge/Windows-1.9.4-1d4fb0?logo=windows11&logoColor=white)](https://github.com/EmonOverrunsinc/EMON_OVERRUNS_E-PORTAL/releases/tag/windows-v1.9.4)
[![Ubuntu](https://img.shields.io/badge/Ubuntu-1.0.3-1d4fb0?logo=ubuntu&logoColor=white)](https://github.com/EmonOverrunsinc/EMON_OVERRUNS_E-PORTAL/releases/tag/linux-v1.0.3)
[![CodeQL](https://img.shields.io/badge/Security-CodeQL-1d4fb0?logo=github&logoColor=white)](.github/workflows/codeql.yml)
[![License](https://img.shields.io/badge/License-Proprietary-f2b705?labelColor=1d4fb0)](LICENSE)

**[Website](https://www.emonoverruns.online)** &nbsp;·&nbsp;
**[Screenshots](#screenshots)** &nbsp;·&nbsp;
**[Features](#features)** &nbsp;·&nbsp;
**[Download the apps](#download-the-apps)** &nbsp;·&nbsp;
**[Documentation](#documentation)**

</div>

---

## About

**EMON OVERRUNS BUSINESS MANAGEMENT SOFTWARE** (**BMS**) is the business management software of **EMON OVERRUNS**, Pasay City, Metro Manila.
It runs the company's daily work in one place: every customer, sale and payment is recorded, each account's balance
and monthly statement stays up to date, and corrections and official orders go to the Director for approval before
they take effect.

Every document it produces (invoices, receipts, order letters, certificates, payslips) prints on A4 with the company
letterhead, the Director's signature and a scannable code that anyone can check on the public **Verify** page.

<table>
<tr>
<td width="33%" valign="top">

**One system**<br>
Sales, money, people and documents share one database, so every figure matches everywhere.

</td>
<td width="33%" valign="top">

**Approved before it counts**<br>
Corrections, cancellations and official orders wait for the Director, and every change is logged.

</td>
<td width="33%" valign="top">

**Every device**<br>
Use it in any browser, or install the apps for Android, Windows and Ubuntu. Updates reach everyone at once.

</td>
</tr>
</table>

## Screenshots

<table>
<tr>
<td width="50%"><img src="docs/images/dashboard.png" alt="Dashboard"><p align="center"><b>Dashboard</b>: today's work, totals and store sales</p></td>
<td width="50%"><img src="docs/images/invoices.png" alt="Invoices"><p align="center"><b>Invoices</b>: paid, partial, unpaid and overdue at a glance</p></td>
</tr>
<tr>
<td width="50%"><img src="docs/images/customers.png" alt="Customers"><p align="center"><b>Customers</b>: accounts, status and balances</p></td>
<td width="50%"><img src="docs/images/sign-in.png" alt="Sign in"><p align="center"><b>Sign in</b>: fingerprint, ID card or password</p></td>
</tr>
</table>

<p align="center">
<img src="docs/images/phone-dashboard.png" alt="Dashboard on a phone" width="240">
&nbsp;&nbsp;&nbsp;
<img src="docs/images/phone-sign-in.png" alt="Sign in on a phone" width="240">
</p>

<p align="center"><sub>All names, account numbers and amounts in these pictures are made-up sample data.</sub></p>

## Features

| | Module | What it covers |
|---|---|---|
| 👥 | **Customers** | Applications with photo and requirements, one-person-one-account checks, credit limits, Public ID cards with QR code, automatic monthly statements of account |
| 🧾 | **Sales and payments** | Invoices with payment terms and due dates, payments by cash, bank or online transfer, credit memos; balances are settled oldest first, so every invoice shows Paid, Partial Payment or Unpaid |
| 📦 | **Manufacturing** | Each product order followed from buying to receiving, completing, boxing and shipping, with its costs and the supplier account |
| 🚢 | **E-Bills** | Shipments in BDT from Ship to Released, Sales and Paid, with the released charge, sales report, payments and profit or loss on one statement |
| 🏬 | **Stores** | Daily sales and expenses for each store with 30, 60 and 90-day charts, the pcs each store must have, stock counts and the account of each store |
| ✍️ | **Director Portal** | Order letters (closures, reactivations, charges, settlements, certificates, memos), each approved before it takes effect |
| 🧑‍💼 | **People** | Employees, job applications, payroll and payslips, ID cards, e-signatures, login accounts and access levels |
| 💬 | **Office and community** | Projects and budgets, billing companies and vouchers, company posts and chat, contact messages from the website |
| ✅ | **Verification** | Any printed record can be checked online by its number or by scanning its QR or PDF417 code, without signing in |
| 🔔 | **Alerts** | Phone and computer notifications through web push and Firebase Cloud Messaging |

The full description of every module is in the **[Feature guide](docs/FEATURES.md)**.

## Download the apps

| Platform | Version | Download |
|---|---|---|
| 🌐 Web | 3.99.842 | Open **[www.emonoverruns.online](https://www.emonoverruns.online)** in any browser |
| 🤖 Android | 3.15 | [Download the APK](https://github.com/EmonOverrunsinc/EMON_OVERRUNS_E-PORTAL/releases/tag/android-v3.15) |
| 🪟 Windows 11 | 1.9.4 | [Download the installer](https://github.com/EmonOverrunsinc/EMON_OVERRUNS_E-PORTAL/releases/tag/windows-v1.9.4) (updates itself) |
| 🐧 Ubuntu | 1.0.3 | [Download the .deb](https://github.com/EmonOverrunsinc/EMON_OVERRUNS_E-PORTAL/releases/tag/linux-v1.0.3) |

The apps open the live system, so every update reaches them at once. The Windows and Linux apps add document scanning with
the computer's scanner. How the apps are built and signed: [apps/README.md](apps/README.md).

## How it works

```mermaid
flowchart LR
    U["Staff and customers<br>browser · Android · Windows · Ubuntu"] --> CF["Cloudflare Workers<br>website and alerts"]
    CF --> SB[("Supabase · Singapore<br>PostgreSQL · sign-in · files")]
    CF --> FCM["Firebase Cloud Messaging<br>phone alerts"]
    V["Anyone with a printed document"] --> VER["Public Verify page"] --> SB
    classDef blue fill:#1d4fb0,stroke:#f2b705,stroke-width:2px,color:#ffffff
    class U,CF,SB,FCM,V,VER blue
```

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
├── tools/             Release, screen-check, backup and standby-server tools
├── docs/              Feature guide, setup guide, server and Play Store notes
├── legal-docs/        Older agreements: customer, employee and terms of use (PDF)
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

<table>
<tr>
<td>

**EMON OVERRUNS**<br>
Pasay City, Metro Manila, Philippines<br>
🌐 [www.emonoverruns.online](https://www.emonoverruns.online)<br>
✉️ emonoverruns@gmail.com

</td>
</tr>
</table>

## License

Copyright © 2026 EMON OVERRUNS. All rights reserved. This is proprietary software; see [LICENSE](LICENSE).
