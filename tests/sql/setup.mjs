// Builds the database for the balance tests: the small tables (tables.sql), then the two balance views exactly as the
// project's own SQL files make them: 031_settle_by.sql, then the later updates that change invoice_balances
// (083 due date extension, 088 COD, 106 thirty days, 107 PAID), in that order.
import { readFileSync } from "node:fs";
import { execFileSync } from "node:child_process";

const SUPA = new URL("../../supabase/", import.meta.url);
const read = (f) => readFileSync(new URL(f, SUPA), "utf8").replace(/\r/g, "");

// one "create or replace view public.<name> ..." statement (it ends at the first line that ends with ";")
function viewOf(file, name) {
  const src = read(file), at = src.indexOf(`create or replace view public.${name} with`);
  if (at < 0) throw new Error(`${file}: view ${name} not found`);
  const end = src.slice(at).search(/;\s*\n/);
  return src.slice(at, at + end + 1);
}
// every "do $$ ... pg_get_viewdef('public.invoice_balances') ... end $$;" block of an update
function viewPatches(file) {
  const blocks = read(file).match(/^do \$\$\ndeclare def text := pg_get_viewdef\('public\.invoice_balances'::regclass\);[\s\S]*?^end \$\$;/gm);
  if (!blocks) throw new Error(`${file}: no change of invoice_balances found`);
  return blocks.join("\n");
}

export function buildSql() {
  return [
    readFileSync(new URL("tables.sql", import.meta.url), "utf8"),
    viewOf("031_settle_by.sql", "customer_balances"),
    viewOf("031_settle_by.sql", "invoice_balances"),
    ...["083_insurance_due_extension.sql", "088_cod.sql", "106_invoice_due_30_days.sql", "107_terms_paid.sql"].map(viewPatches),
  ].join("\n\n");
}

// DATABASE_URL: an empty PostgreSQL database for the tests (everything in it is replaced)
export const DB = process.env.DATABASE_URL;
export function psql(sql) {
  return execFileSync("psql", [DB, "-X", "-q", "-At", "-v", "ON_ERROR_STOP=1"], { input: sql, encoding: "utf8" });
}
export function resetDb() {
  psql("drop schema if exists public cascade; create schema public;\n" + buildSql());
}
