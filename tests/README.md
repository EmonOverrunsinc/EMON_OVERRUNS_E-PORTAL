# Tests

Automated checks for the portal's money rules and for who can see what. They run on every push to `main` and every pull request
(`.github/workflows/tests.yml`), and on a computer with:

```
npm test
```

| File | What it checks |
| --- | --- |
| `statement.test.mjs` | Statement of account (`public/modules.js`): which records are on it, debit or credit, the beginning, running and ending balances, AMOUNT DUE and OVERPAID. |
| `allocation.test.mjs` | The balance and the oldest-first order of payments that EVA and the Gate Pass read (`public/modules11.js`, `public/modules8.js`), and the Gate Pass check (overdue, credit limit, account status). |
| `sql/balances.test.mjs` | The server's own `invoice_balances` and `customer_balances` views, built from `supabase/031_settle_by.sql` and the later updates 083, 088, 106 and 107: paid, balance, PAID / PARTIAL / UNPAID, overpayment, credits, charges, adjustments and due dates. |
| `sql/security.test.mjs` | Runs **every** SQL file of `supabase/` in an empty database (on top of `sql/supabase-shim.sql`, a small copy of what Supabase gives a project), then tries the rules as a visitor, a login not approved yet, staff with few menus and the Director: no private table, chat file, name or amount leaks, and robots are stopped. A new SQL file that cannot run fails here. |

The browser tests load the real `public/*.js` files in a sandbox (`load-portal.mjs`); nothing reaches Supabase or the
network. The SQL tests need `DATABASE_URL` pointing to an **empty** PostgreSQL database (everything in it is replaced);
without it they are skipped. Never point it at the live Supabase project.

When a money rule is changed on purpose, change the test that describes it in the same commit.
