# Feature guide

A detailed description of what EMON OVERRUNS ONE does, module by module. For an overview of the project,
see the [README](../README.md). Version numbers in brackets, for example (2.4), name the update that introduced or
changed the behaviour.

**Layout.** The portal follows the familiar layout of desktop accounting software: an option panel, then
**Inquiry**, **Preview** and **Print**, then a results grid, with printable A4 report pages.

## Core modules

The side menu has grown well beyond these core modules (EO Office, customer orders and boxes, outlets, ID cards,
e-signatures, insurance, legal papers, phone alerts and more; see the commit history and `supabase/`). The table
below describes the core of the portal as of update 2.6.

| Menu | What it does |
|---|---|
| Dashboard | Totals, what is waiting for the Director (applications, orders, corrections, credit memos) and the monthly chart |
| Analysis | For Emon Hasan only: what to follow up today, money in and out for 12 months, unpaid invoices by age, stores, best customers, box stock and payments that may be recorded twice (Payments and Collection Voucher); the follow-ups also come as a notification at 8:00 AM. **Credit Notes** lists every approved credit memo and return, each with a printed CREDIT NOTE that shows what is still to pay: each unpaid invoice with its date, its payments, returns and discounts, and the total. Fully paid invoices are left out. **Hold Account** follows up every overdue account until it is paid |
| Reach Customers | Who to contact today: a problem to solve, bought last week (are they happy?), stopped buying, never bought; a message ready to paste on their Facebook, and the answer they gave |
| Budget | Emon Hasan makes it; the office employees can look (without salaries and money in), store employees cannot open it: the office has its own monthly budget (office expenses, salaries, cash vouchers, billing payments) and each store has its own; every card shows what is left, what is spent and where it went. What is spent is counted from the saved records, and a new budget starts with the average of the last 3 months |
| Office Ledger | Every expense of the office in one book, month by month: date, type, who was paid, amount and the receipt photo. The Budget and the Analysis count it by themselves. Emon Hasan and the office employees see it; an employee writes with the access "11 Manila Office" and corrects only the own expense on the same day. Nothing is deleted: a cancelled expense stays in the book and is not counted. The same amount written twice is asked first (`supabase/340_office_ledger.sql`). Every salary payment also stands in the book by itself, in the month of its payslip, with the real pay date and a mark when its signed receipt is saved: only Emon Hasan sees these lines. They are read from Payroll and counted once, as Salaries; the Budget and the Analysis use the same month (`supabase/342_salary_month.sql`) |
| Manufacturing | Every approved lot in one line: received in the warehouse, completed (or rejected), packed in boxes and shipped with its e-bill, each step typed once in pcs and boxes; the cost of one good piece in BDT (price and warehouse costs); the boxes arrived and sold; and what is left to pay to the manufacturing company. Lots come from Lot Purchases, bills from E-Bills (`supabase/310_manufacturing.sql`) |
| Inventory | For Emon Hasan only: where the goods are now (factory, boxes, stores), and each product with its ready stock, what is on the way, what sold in 90 days and how long the stock lasts |
| Internet Bill | **Internet** on a store page (the Director) and in the Office Ledger. **Add Connection** once: the Account No and the service (SMART HOME WIFI). Then **Pay Bill**: the amount and the days paid (30). It shows CONNECTED with a plug and the day it expires, yellow from 2 days before, and DISCONNECTED with an unplugged plug after it. A paid bill is locked until its day, on the server too; EMON HASAN gets a warning at 8 AM 2 days before and on the day. The receipt shows the service and the Account No. A paid rent is locked the same way until the next rent date (SQL 373) |
| Stores > Stock and Accounts | For the Director: the pcs each store must have (last count + invoiced to its Store Account − returned − sold), what was short or over at the last count, and what each Store Account still has to pay. A store's employee saves a count with **Stock Count** on the store page |
| 1. Customer | Application with photo and requirements, account number (shown as a preview on the form), Facebook name and Facebook account link, LOCATION check (FOUND, NO NEED TO CHECK LOCATION or NOT FOUND), one person one account (see below), credit limit, opening balance, wallet-style Public ID with its QR, approval, profile with balance, monthly SOA and history |
| 2. Invoice | Sales for ACTIVE customers: one date (the invoice date), boxes, pieces, amount, the invoice copy, receipts and delivery receipt; payment terms and due date (2.4) and the Purchase Order (2.6, see below) |
| 3. Payment | Cash, bank transfer, online transfer or deposit, with a printable acknowledgement receipt |
| 4. Credit Memo | Complaints and defect claims; approved credits and discounts reduce the balance due |
| 5. Employee | Employees, job applications, positions, payroll and payslips |
| 6. Community | Company posts (kept 30 days) and chat |
| 7. Project | Projects with their budget (each line with its amount; the quantity is optional) and payments |
| 8. Billing | Billing companies (PHP, BDT or both) and payment vouchers (e-bills are paid with a memo in the Director Portal) |
| 9. Director Portal | Order letters for customers, employees, billing companies and e-bills (closure, reactivation, additional charge, settlement adjustment, balance certificate, Released Notice, memo and more). A memo to a company can have an amount in PESOS with the exchange rate of the day (the BDT amount is calculated automatically) and can name one e-bill of the company: once approved, the BDT amount is paid on that e-bill and its balance goes down. Every order waits for approval first and can be changed until then (Edit Order, by the person who sent it or the Director); once the Director approves it, it is carried out at once. The letter shows only the customer's name and account number (all details for a closed, reactivated or reopened account), or the company's name and authorized person |
| 10. E-Bill | E-bills in BDT with their own item columns and rows and the uploaded bill (batch number and total boxes needed; shipping company name and code); Released Notice: an order letter found by the batch no, price per box (PHP) × boxes = total (PHP), × the exchange rate of the day = released charge (BDT), plus the shipping fee, all shown in BDT and added to the e-bill's total cost once approved; Sales Report (net sales, EOO fees, other fees and penalties with their receipts; more can be added after PAID); payments by memo with the paid amount and the balance; steps 1 SHIP → 2 RELEASED → 3 SALES → 4 PAID (no payment is needed to mark it PAID); the profit or loss shows after the Director marks it PAID. One document, **E-BILL** with its batch number (for example E-BILL I-17), shows every record like a statement of account: the account summary, items, statement with the running balance, Sales Report, Released Notice, payments, history and files; after PAID also the profit or loss and the secret code |
| Verification | Anyone can check a record by its number or by scanning its QR / PDF417 code, without signing in. An e-bill is shown only for the secret code printed on its E-Bill once it is PAID |
| Phone Calls | The phone button in **Messages** (and **Settings > Office Phones**): call an office phone by its short number with Linphone, free on the office WiFi, or type any other number and the phone's own SIM makes the call. The Director writes the numbers and the address of the Ubuntu PC (SQL 343; setup: [tools/phone-system](../tools/phone-system/README.md)). Employees and customers with a phone number have a Call button on their page |
| Contact Messages | **Contact Us** on the sign-in page (no sign-in needed): the visitor's name, how to reply (email, phone call, SMS, WhatsApp, Viber or Facebook) and the message; they get a reference number like **MS-202609010001** (MS-, the date, then 0001, 0002 … that day). The Director reads them here (the dashboard counts the new ones), replies with one click on the email, number or Facebook link, and marks them replied or deletes them (2.2) |
| Corrections | Records are only added; corrections and cancellations are approved by the Director. Approve puts the new details on the record, Reject leaves the record as it is, and either way the correction is then removed: it leaves no record (2.2; the person who asked is told when it is rejected). A customer's details are corrected by the main Director only (see Edit Customer below). What the Director deletes is gone for good, with its files, history lines and notices |
| User | Logins, access levels, which modules each person can open, and everyone's signature: approve, reject, remove or upload it (Director) |
| Download Forms | Blank company forms, and the built-in **SIGNATURE VERIFICATION FORM** (A4 PDF with boxes for three specimen signatures, the initials and the Director's approval) |
| My Profile | Photo, username, password, payslips, and **My Signature**: upload a photo of your signature (the white background is removed automatically) and print your Signature Verification Form |

### Signatures (2.0)

Everyone uploads their signature in My Profile. The Director's signature counts at once; anyone
else's waits until the Director approves it in User, and then their Signature Verification Form carries the Director's
signature. Every document the Director approves (order letters and certificates, customer applications, credit memos,
job applications, projects) prints the Director's signature, name and date by itself, so no signed copy is uploaded
after approval. A customer's or applicant's own signed form can still be uploaded before approval. The signature stands
above its line and never covers the name, the date or any other words (2.1).

### Edit Customer (2.2)

Only the **main Director** (the first Director account, EMON HASAN) has **Edit Customer** on a
customer. It changes every detail at once: name, phone, email, address and LOCATION, application date, credit limit,
opening balance, business start date and name, Facebook name and link, the additional Facebook account and the
Facebook check. The customer shows the new details straight away and the edit leaves no history. A new opening balance
or application date also updates the customer's monthly statements (signed copies stay). The one-person-one-account
check runs on the form, so a Facebook link that is on another account is refused. The account number, the application
number, the Public ID, the status and the photo do not change here (the photo has its own Change / Remove). Any other
account, including the second Director account, sends **Request Correction** instead, and only the main Director
approves or rejects it.

### Statement of account (2.2)

One SOA a month, made automatically on the 1st for the month just ended (no button
to press). The first SOA is the month the account was opened (its application date): old receipts and purchases
recorded later with their own earlier dates are in that first SOA, which starts from zero, so there is no SOA for the
months before the account was opened. An old paper recorded after a month's SOA was made updates that SOA and the ones
after it by itself. The lines are short, in capitals: **INVOICE** (with the invoice number), **PAYMENT RECEIVED**,
**CREDIT MEMO** or **DISCOUNT**, **ADDITIONAL CHARGE**, **SETTLEMENT ADJUSTMENT** and **OPENING BALANCE**. A payment
shows **PAYMENT RECEIVED** on its page and receipt (and the invoice it is for, if any; no longer "General payment").

### Invoice payment status and terms (2.4)

Payments, credit memos (discounts) and official orders are for the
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

### Cleaner screens (2.4)

The screens no longer show the company header (logo, Pasay City, email and website) at the
top; the printed documents and PDFs keep it. Every page except the Dashboard has a **Back** button on the green band
(it goes to the page before, and never leaves the portal). The browser tab and an installed app are named
**EMON OVERRUNS**.

### Invoice Purchase Order and paper copies (2.6)

Record Invoice has a **Purchase Order** section: PO Number, PO
Date and the PO paper (scan or upload). The invoice page shows three documents: the **invoice made by EMON OVERRUNS ONE**
(print / PDF), the **Invoice Paper Copy** and the **Purchase Order** paper, each with **Add / Scan** when it is still
missing. Every detail of an invoice can be corrected with **Add Correction**, also the invoice date and the total
amount (`supabase/018_invoice_po.sql`): the Director's correction changes it at once, and the balance, the PAID /
PARTIAL PAYMENT / UNPAID status and the statements of account follow.

### Update 2.5 (faster and cleaner)

The website no longer loads the unused chart library, and loads the barcode
maker and the code reader only when they are needed (a print waits for its barcodes), so the sign-in page and the
Dashboard open sooner. Files with a version number are kept by the browser, so a repeat visit downloads almost
nothing. The Dashboard loads only what it shows. A customer waiting for approval no longer shows "null" where the
account number will be; the Corrections page no longer fails when another page is opened while it loads; headlines
read Payroll, Job Positions, Job Applications, Add Company, New Payment Voucher, Payment Voucher, Statements of
Account and Login Accounts.

### Watermark (2.4.2)

On printed A4 documents the company seal stands in the middle of the filled part of each page
(from under the letterhead down to the last line, box or signature) and is as big as fits there: a short document has
it behind its details, a full page in the middle of the page. The preview measures every page, on the screen and as on
A4 paper (a phone shows a narrower page than the A4 it prints), so the printout and the PDF have it in the same place.

### Privacy and account deletion (2.4, for the Google Play Store)

The **Privacy Policy** is at
`/privacy` (www.emonoverruns.online/privacy) and **Delete Account** at `/delete-account`, both linked on the sign-in page.
A person asks for deletion on that page (no sign-in), in **My Profile › Request Account Deletion**, or on the applicant
page; the request arrives in **Contact Messages** with a reference number. The Director then presses **Delete** on
**Login Accounts**: the login, name, photo, signature, chat messages, community posts and a job application that was not
approved go (with their files). Records the business must keep stay, and their account shows **Deleted User**
(`supabase/017_play_store.sql`, `delete_user_account`).

### Smaller uploads (2.2.2)

Every uploaded or scanned picture is made smaller before it is saved, so storage lasts
longer and files open faster, while a printed page stays clear: a document or scan keeps about 4.2 million pixels (an A4
page at about 200 dpi; a 300 dpi scan of 2.6 MB is saved as about 0.6 MB), a customer's or employee's photo about 1.2
million and a profile picture about 0.5 million, as JPEG. PDFs, small pictures and pictures that would not get smaller
are saved as they are (`slimFile` in `public/app.js`).

### Company details on every page (2.2)

Headers, prints and PDFs show **Pasay City, Metro Manila**, the email
**emonoverruns@gmail.com** and the website **emonoverruns.online**; no phone number is shown anywhere. They are set in
`public/config.js` (`company`). Report listings end with **REPORT** (what the report shows) instead of "Report
Criteria".

### One person, one account (2.1)

The customer check looks only at the name, the Facebook name and the Facebook account
link (not the address, phone or email), while the application is typed and again at Check & Verify and Approve. It is
**BLOCKED** when the same Facebook link is already on another account, or the same name or Facebook name is on a CLOSED
account: a person whose account was closed cannot open a new one. The same name as an open account is only a warning
(two people can share a name), and the Director can still verify.

### Printed pages (2.1)

Every page starts 20 mm from the top edge, so the holes of a 2-hole punch (about 9–15 mm from
the top) never cut a barcode, the logo or any words. The company address line also shows emonoverruns.online.

### New versions (2.1)

`public/version.json` names the version on the server. When it changes, an open portal shows
"A new version … is ready — Update now" and loads it at the next page change. When you release a version, change it
in two places, `version.json` and `BUILD` in `app.js`, then run `node tools/stamp-files.mjs` (3.99.522): it puts a
fingerprint of each file in `index.html` (`?v=`), so after an update the browser downloads only the files that changed.

### Website QR (2.1)

Every printed page and PDF ends with a small QR code (13 mm) of the website
**https://emonoverruns.online**, with the address under "Scan to visit". Scanning it opens the website. The address is
set in `public/config.js` (`company.website`).

## Conventions

### Money and dates

Amounts are in **PHP (₱)** (Billing also uses BDT; E-Bill uses BDT). Dates show as MONTH DD YYYY in capitals, for example AUGUST 01 2026 or OCTOBER 09 2026, in Manila time (on screens, cards, prints and PDFs; the date fields still open the calendar). Vouchers print the amount in words, for example "PESOS ONE THOUSAND … AND 50/100 ONLY".


### Document numbers

| Document | Format | Example |
|---|---|---|
| Customer account | initials-YYYYMM### | EH-202610001 |
| Payment receipt | A-YYYY-MMDD-### | A-2026-1009-001 |
| Credit memo | EOC-YYYYMM### | EOC-202610001 |
| Order letter | EO-YYYY-MM-#### | EO-2026-10-0001 (orders before 2.0 keep ORDER-YYYY-###) |
| E-bill | company letters-YYYY-#### | MF-2026-0001 |
| Contact message | MS-YYYYMMDD#### | MS-202609010001 |

## Everyday use
- New staff click **Create Account**. They wait as *Pending* until the Director opens **User**, sets the role and status to *Active*, and presses Save.
- **Upload**: fill in the document, attach the scan, and press Save. The record gets its number and PDF417 code and appears in **Verification**.
- **Preview** shows the report on A4 paper. **Print / Save PDF** opens the browser's print dialog.
- Scan the QR or PDF417 code on any printed document in **Verification** to open the record straight away.
