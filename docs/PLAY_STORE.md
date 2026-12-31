# Putting EMON OVERRUNS ONE on the Google Play Store

Everything the Play Store asks for is ready in this repository. This page lists what to type and upload, in order.
In the commands and file names below, `<version>` is the app version, currently **3.2.1**.

| Ready | Where |
|---|---|
| Android app 3.2.1 (versionCode 12; targets Android 16, API 36; App Bundle `.aab`) | GitHub › Actions › **Android app** › newest run |
| Privacy Policy | https://www.emonoverruns.online/privacy |
| Delete Account page | https://www.emonoverruns.online/delete-account |
| App icon 512 × 512 | `apps/android/play/app-icon-512.png` |
| Feature graphic 1024 × 500 | `apps/android/play/feature-graphic-1024x500.png` |
| Phone screenshots 1080 × 1920 | must be taken again for a public listing (old name); not needed for *Internal testing* |

**No personal data on Google Play** (Emon's rule): no name, photo, home address or private phone of the Director, staff
or customers in the listing, the pictures, the release notes or the developer profile. Use only the business name and
the office address, email and phone. Google always shows an organization's legal name, address, email, phone and
D-U-N-S number. Take new pictures signed in as a sample account, never as the Director.

## 1. Before you start (one time)

1. **Google Play Console account**: https://play.google.com/console, US$25 once. Choose **Organization** and give the
   D-U-N-S number of EMON OVERRUNS (free at dnb.com). A **Personal** account must first test the app with 12 testers
   for 14 days in a row before it can be published.
2. **Database update 2.4**: in Supabase › SQL Editor, paste `supabase/017_play_store.sql` and press **Run**. It should
   say `UPDATE 2.4 READY`. This adds the **Delete** button on Login Accounts.
3. **The app key in GitHub** (so GitHub signs the app for you; you never send the key or passwords to anybody):
   GitHub › EMON_OVERRUNS_E-PORTAL › **Settings › Secrets and variables › Actions › New repository secret**, four times:

   | Name | Value |
   |---|---|
   | `ANDROID_KEYSTORE_BASE64` | the key file `eportal-release.jks` as text (below) |
   | `ANDROID_KEYSTORE_PASSWORD` | the key file's password |
   | `ANDROID_KEY_ALIAS` | `eportal` |
   | `ANDROID_KEY_PASSWORD` | the key's password (often the same) |

   The key file as text, on Windows (PowerShell, in the folder of the file), copied to the clipboard:

       [Convert]::ToBase64String([IO.File]::ReadAllBytes("eportal-release.jks")) | Set-Clipboard

   Then GitHub › **Actions › Android app › Run workflow**. When it is done, download **E-Portal-Android-signed**:
   it holds `EMON-OVERRUNS-E-Portal-<version>.aab` (for the Play Store) and `EMON-OVERRUNS-E-Portal-<version>.apk`.

4. **A login for Google's reviewers**: in the app tap **Create Account** with
   `emonoverruns+playreview@gmail.com` (the code arrives in emonoverruns@gmail.com), name `Play Review`. Then give
   it viewer access **without any customer records** (Google's reviewers must not see real
   customers). Type its password only in Play Console.

## 2. Create the app in Play Console

**Create app**: name `EMON OVERRUNS ONE`, language English (United States), **App**, **Free**, accept the declarations.

### App content (Policy › App content)
- **Privacy policy**: `https://www.emonoverruns.online/privacy`
- **App access**: *All or some functionality is restricted* › add instructions: name `Reviewer login`, username
  `emonoverruns+playreview@gmail.com`, password (the one you chose), note: *Sign in on the first screen. The account
  has viewer access without customer records. This account needs location: press Continue on the Location Notice,
  then allow location.*
- **Ads**: No, the app has no ads.
- **Content rating**: email emonoverruns@gmail.com, category *All other app types*. Violence, sexuality, language,
  drugs, gambling: **No**. Users can interact or exchange content: **Yes** (staff chat messages). Shares location:
  **Yes** (an employee's location is seen by the Director only). Digital purchases: **No**.
- **Target audience**: **18 and over** only. Not designed for children.
- **News app**: No. **COVID-19 app**: No. **Government app**: No.
- **Financial features**: *My app doesn't provide any financial features* (it keeps business records; no loans,
  payments or banking).
- **Health**: no health features.
- **Data safety** (answers):
  - Collects or shares data: **Yes**. Encrypted in transit: **Yes**. People can ask for their data to be deleted:
    **Yes**, link `https://www.emonoverruns.online/delete-account`.
  - Shared with third parties: **No** (Supabase, Cloudflare and Google work for us as service providers; that is not
    "sharing" in Google's form).
  - Collected (all **required**, purpose **App functionality** and **Account management**, not used for ads):
    - Personal info: Name, Email address, User IDs (username), Address, Phone number, Political or religious beliefs
      (religion on job applications), Other info (gender, date of birth, ID number on job applications)
    - Health info (blood group on job applications)
    - Financial info: Other financial info (invoices, payments, salary)
    - Messages: Other in-app messages
    - Photos and videos: Photos
    - Files and docs
    - App info and performance: Diagnostics (page speed, purpose **Analytics**, not linked to a person)
    - Location: **Precise location** (employee accounts only: when EMON OVERRUNS ONE opens and every 5 minutes while it is
      open on the screen, never in the background), purpose **App functionality** and **Fraud prevention, security, and
      compliance**, not shared. The app shows a **Location Notice** before the phone asks for the location.
    - Device or other IDs: the phone alert address (Firebase Cloud Messaging token, from app 3.1), purpose
      **App functionality**, not shared
  - Not collected: contacts, calendar, web browsing, audio.

### Store listing (Grow users › Store presence › Main store listing)
- **App name**: `EMON OVERRUNS ONE`
- **Short description** (74 of 80 letters): `Customer accounts, invoices, payments and record checks for EMON OVERRUNS.`
- **Full description**:

      The official app of EMON OVERRUNS, Pasay City, Metro Manila.

      For our staff, customers and job applicants:
      • Customer accounts with account numbers, monthly statements (SOA) and balances
      • Invoices, payments received and credit memos
      • Verify a printed record: scan its QR code or barcode to check that it is genuine
      • Employees, payslips and job applications
      • Order letters approved by the Director, with signatures
      • Messages between staff, and Contact Us with a reference number
      • Scan documents with the phone camera; pictures are made smaller and stay clear in print

      Sign-in is needed for the portal. New accounts are checked by the Director.
      Privacy Policy: https://www.emonoverruns.online/privacy

- **App icon**: `app-icon-512.png` · **Feature graphic**: `feature-graphic-1024x500.png`
- **Phone screenshots**: new ones, without any person's name (see the rule at the top)
- **Category**: Business · **Email**: emonoverruns@gmail.com · **Website**: https://www.emonoverruns.online

## 3. Upload the app

The Play Store does not allow an app that installs its own updates. The `.aab` is therefore built without the updater
(`-Pplay`, see `apps/android/app/src/play`); the APK for direct download keeps it.

For staff only, *Internal testing* is the simplest: up to 100 people by email address, not visible in the store.

1. **Test and release** › *Production* (Organization account) or *Closed testing* (Personal account) ›
   **Create new release**.
2. **App signing**: choose **your own key** (`eportal-release.jks`), not the Google-generated key. The phones have the
   app signed with that key, so they can move to the Play Store version without uninstalling. This cannot be changed
   later. (With the Google-generated key every phone must uninstall the old app first.)
3. Upload `EMON-OVERRUNS-E-Portal-<version>.aab`. Release name: the version, for example `3.2`. Release notes: `First release on Google Play.`
4. **Next › Save › Send for review.** Google's review usually takes a few days.

## 4. After the first upload: passkeys in the Play Store app

Play Console › **Test and release › App integrity › App signing** › copy **SHA-256 certificate fingerprint** of the
*App signing key certificate* (it looks like `AB:CD:12:…`, it is not a password) and add it to
`public/.well-known/assetlinks.json` next to the current one, so passkeys work in the app installed from the Play Store.

Phones that have the old EMON OVERRUNS ONE APK: with your own key (step 3.2) just install EMON OVERRUNS ONE from the Play Store over it. Only
with a Google-generated key must the old app be uninstalled first.

## Every later update
Raise `versionCode` (and `versionName`) in `apps/android/app/build.gradle`; GitHub builds and signs the new `.aab`;
upload it in Play Console as a new release. Most changes need no new app at all: the app always opens the live EMON OVERRUNS ONE.
