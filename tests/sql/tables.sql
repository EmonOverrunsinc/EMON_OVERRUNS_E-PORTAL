-- Only the tables and columns the balance views read, for the tests (the real tables have more columns, rules and security).
create table public.customers (
  id uuid primary key default gen_random_uuid(), first_name text, last_name text, account_no text, business_name text,
  status text default 'active', opening_balance numeric(14,2) not null default 0, application_date date default current_date,
  created_at timestamptz not null default now());
create table public.customer_invoices (
  id uuid primary key default gen_random_uuid(), invoice_no text, customer_id uuid not null references public.customers,
  invoice_date date not null, purchase_date date, po_number text, total_boxes numeric, total_pcs numeric,
  total_amount numeric(14,2) not null, created_by uuid, created_by_name text, created_at timestamptz not null default now(),
  payment_terms text, due_extension_days int not null default 0);
create table public.payments_received (
  id uuid primary key default gen_random_uuid(), receipt_no text, customer_id uuid not null references public.customers,
  paid_date date not null, amount numeric(14,2) not null, created_at timestamptz not null default now());
create table public.payment_links (
  id uuid primary key default gen_random_uuid(), payment_id uuid not null references public.payments_received,
  invoice_id uuid not null references public.customer_invoices, customer_id uuid, amount numeric(14,2) not null, removed_at timestamptz);
create table public.credit_memos (
  id uuid primary key default gen_random_uuid(), customer_id uuid not null references public.customers, invoice_id uuid,
  status text not null, requested_action text, settle_by text, request_amount numeric(14,2) not null, off_balance boolean not null default true,
  approved_at timestamptz);
create table public.order_letters (
  id uuid primary key default gen_random_uuid(), customer_id uuid references public.customers, status text not null,
  subject_type text not null, adjust_type text, amount numeric(14,2), applied_at timestamptz, created_at timestamptz not null default now());
