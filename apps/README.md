# EMON OVERRUNS ONE apps for Windows, Linux (Ubuntu) and Android

Both apps open the live EMON OVERRUNS ONE (https://www.emonoverruns.online). Records, prints and uploads come from the
site, so a change to EMON OVERRUNS ONE reaches the apps at once and the apps rarely need a new version.

## Windows 11: `windows/`
An Electron window with EMON OVERRUNS ONE:
- Links to other sites, e-mail and phone open outside the app.
- EMON OVERRUNS ONE pages and uploaded files that open in a new tab get their own app window.
- The camera (scanning codes) and the clipboard are allowed for EMON OVERRUNS ONE only.
- Without internet it shows a page that tries again by itself.
- **Ubuntu 1.1.0**: scanning.
- **Ubuntu 1.2.0**: **Print** sends the paper straight to the default printer, without the print window (App Menu > Printer
  chooses another printer or brings the window back; Ctrl+Shift+P opens the window one time, for copies or pages).
- **1.9.6** (Ubuntu 1.2.2): the new clean app icon: flat colours, no thin black lines, no Christmas and New Year pictures.
- **1.9.5** (Ubuntu 1.2.1): the name is only EMON OVERRUNS ONE, also on the window, the shortcuts and Settings › Apps.
- **1.9.4** (Ubuntu 1.0.3): the Christmas and New Year 2027 app icon.
- **1.9.3**: the new name, EMON OVERRUNS BUSINESS MANAGEMENT SOFTWARE; the shortcuts say EMON OVERRUNS BMS.
- **1.9.2**: the new name, EMON OVERRUNS ERP SYSTEM, on the window, the shortcuts and Settings › Apps. The program folder and file names keep the old name, so updates and the sign-in on the PC go on.
- **1.9.1**: updates reach the installed apps again (the update address uses the repository's first name, which GitHub sends on).
- **1.9**: the logo and a loading circle show while EMON OVERRUNS ONE opens; **Print** opens the Windows print window at
  once; **Download** saves the file in Downloads at once (same name again gets (1), (2)…), with a message in the page.
- Only one copy of the app runs at a time, and it remembers its window size.
- **Scanning (1.4)**: every document upload of EMON OVERRUNS ONE (signed copies, requirements, receipts, e-bill files,
  signatures, forms) has a **Scan** button. It scans the page with the scanner of the computer (any scanner Windows
  knows, by USB cable or on the same Wi-Fi: the same scanner the Windows Scan app uses; no HP Smart app is needed) and
  puts it in that upload; where the upload saves at once it is saved, and a green ✔ shows it. Nothing else is
  installed: the app uses the Windows scanner driver (Windows Image Acquisition, through PowerShell). From version 2.2
  **Scan** always opens the Windows scanner window: choose the scanner, colour and size there and press **Scan**; the
  page comes back and is saved by itself. In a browser or on a phone there is no Scan button (a website cannot reach a
  scanner).

The Setup program installs for the signed-in Windows user, with no administrator rights. It adds Start menu and
desktop shortcuts, and an uninstaller in **Settings › Apps**.

GitHub builds it when `apps/windows` changes (`.github/workflows/windows-app.yml`): open **Actions › Windows app**,
then the newest run, and download **EMON-OVERRUNS-E-Portal-Setup-<version>.exe** under Artifacts (sign in to GitHub).
Artifacts are kept for 90 days, so keep a copy of the installer.

Build it yourself (Linux, macOS or Windows; needs Node.js and NSIS's `makensis`):

    cd apps/windows
    npm install
    npm run build      # → dist/EMON-OVERRUNS-E-Portal-Setup-<version>.exe

The program is not code-signed, so Windows SmartScreen asks once: **More info › Run anyway**.

## Linux (Ubuntu): `linux/`
The Windows app's code (`windows/main.js`, `preload.js`, `updater.js` and its pages) packaged for Ubuntu 22.04 and
newer (64-bit PC) as a `.deb`. It does everything the Windows app does (own window, logo and loading circle, Print,
Download to Downloads, links outside the app, one copy at a time, window size remembered) and scans
(1.1): every **Scan** button scans the page at once with the scanner of the computer (HP and others, by USB cable or on
the same Wi-Fi). It uses Ubuntu's own scanner system, SANE (`sane.js`); `sane-utils` and `sane-airscan` are installed
with the app. **App Menu › Scanner** chooses the scanner and the quality. `linux/` holds only its version (`package.json`), the menu entry, the AppArmor
profile that Ubuntu 23.10+ needs for the Chromium sandbox, the App Center details
(`emon-overruns-e-portal.metainfo.xml`: add a `<release>` line for each new version) and `build.sh`.

Install: download `emon-overruns-e-portal_<version>_amd64.deb`, open it and press **Install** (App Center), or

    sudo apt install ./emon-overruns-e-portal_<version>_amd64.deb

Then open **EMON OVERRUNS ONE** from the app list (or run `emon-overruns-e-portal`). Remove it with
`sudo apt remove emon-overruns-e-portal`.

GitHub builds it when `apps/linux` or the shared Windows files change (`.github/workflows/linux-app.yml`): the `.deb`
is under **Actions › Linux app › newest run › Artifacts**. A new version in `apps/linux/package.json` on main is
published as the release `linux-v<version>`, and its `linux-update.json` is copied to the release `linux-latest`.
The installed app checks that file at start and every 4 hours and offers **Download** for a newer version (it opens
the `.deb` in the browser; installing it replaces the old version).

Build it yourself on Linux (needs Node.js and `dpkg-deb`):

    cd apps/windows && npm install && cd ../linux
    bash build.sh      # → dist/emon-overruns-e-portal_<version>_amd64.deb

## Android: `android/`
From 3.0 the app has its own browser (Android WebView, package `com.emonoverruns.eportal`), not Chrome: no address
bar ever, the logo and a loading circle while EMON OVERRUNS ONE opens, **Print** opens the Android print window at once,
**Download** saves the file in Downloads › EMON OVERRUNS at once, and uploads, the camera, the microphone and the
location work inside the app. Passkeys work through `public/.well-known/assetlinks.json` (fingerprint of the key);
a passkey made in Chrome may need to be added again once. Web push alerts need Chrome, so the app has none.

Build: GitHub Actions (`.github/workflows/android-app.yml`) builds an **unsigned** APK when `apps/android` changes,
and keeps it with the build log under the run's Artifacts (**Actions › Android app**). The release key is **not** in this public repository. EMON
OVERRUNS keeps it (`eportal-release.jks`, alias `eportal`). Sign the downloaded APK with it:

    zipalign -p -f 4 E-Portal-unsigned.apk E-Portal-aligned.apk
    apksigner sign --ks eportal-release.jks --ks-key-alias eportal --out EMON-OVERRUNS-E-Portal.apk E-Portal-aligned.apk

For the **Google Play Store** (from 1.4) the same run also makes `app-release.aab`, an unsigned App Bundle. Sign it
with the same key (Java's `jarsigner`) and upload the signed `.aab` in Play Console:

    jarsigner -sigalg SHA256withRSA -digestalg SHA-256 -keystore eportal-release.jks \
      -signedjar EMON-OVERRUNS-E-Portal-1.5.aab app-release.aab eportal

Google signs the app for the phones with its own key (Play App Signing). Its fingerprint (Play Console › Test and
release › App integrity › App signing key certificate › SHA-256) goes into `assetlinks.json` next to ours, so the
Play Store app opens full screen too. All steps: [docs/PLAY_STORE.md](../docs/PLAY_STORE.md).

From 1.4 the app opens **https://www.emonoverruns.online** (Android 16, API 36, as Google Play needs).

**Phones get at most one update a night, after 1:00 AM in Manila.** A merge only builds the app as a check. The night
run of the same workflow publishes everything merged since the last update as one version, and does nothing when
`versionCode` has not gone up. GitHub starts scheduled runs hours late, so a start is asked for every hour from 5:10 PM to
5:10 AM; only one that really starts between 1:00 and 5:59 AM publishes, one time a night. So when several changes are merged in one day:

- raise `versionCode` and `versionName` when the version in `build.gradle` was already published; the phones only ever
  see the newest one;
- `android/whats-new.txt` is the text of the update window: replace it after a published update, and **add** a line to
  it while the last change has not been published yet;
- for an urgent repair only: **Actions › Android app › Run workflow** on `main` with **Publish now** ticked.

Raise `versionCode` in `android/app/build.gradle` for each new APK, so phones accept it as an update. Always sign
with the same key: a different key cannot update the installed app, and it would also need a new fingerprint in
`assetlinks.json`.
