-- =============================================================================
-- DukaanMitra AI — Multi-Shop Data Isolation & PostgreSQL RLS Migration (v2)
-- =============================================================================
-- BEFORE RUNNING:
--   1. Export JSON backup from Settings -> Export JSON Backup.
--   2. Take a backup snapshot in Supabase Dashboard.
--   3. Configured with primary owner `auth.users.id` UUID for both
--      owner_user_id and shop_id (36d5dc5e-007c-4b67-822a-34b097645e7b).
--   4. Run in Supabase SQL Editor; confirm every null_rows = 0 in the output.
-- =============================================================================

BEGIN;

-- 0. Safety check: abort immediately if owner UUID is invalid or not in auth.users
DO $$
DECLARE
  v_owner_uid text := '36d5dc5e-007c-4b67-822a-34b097645e7b';
BEGIN
  IF v_owner_uid !~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' THEN
    RAISE EXCEPTION 'Invalid owner UUID: %', v_owner_uid;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM auth.users WHERE id::text = v_owner_uid) THEN
    RAISE EXCEPTION 'Owner user % not found in auth.users. Create and confirm the account first.', v_owner_uid;
  END IF;
END $$;

-- 1. Create shops table (one shop per Supabase Auth user)
CREATE TABLE IF NOT EXISTS public.shops (
  id VARCHAR(64) PRIMARY KEY,
  owner_user_id VARCHAR(64) NOT NULL UNIQUE,
  shop_name VARCHAR(200) NOT NULL DEFAULT 'My Kirana Shop',
  created_at VARCHAR(64) NOT NULL,
  updated_at VARCHAR(64) NOT NULL
);

-- 2. Add nullable shop_id columns to all 9 data tables (no data deleted or overwritten)
ALTER TABLE public.shop_settings   ADD COLUMN IF NOT EXISTS shop_id VARCHAR(64);
ALTER TABLE public.customers       ADD COLUMN IF NOT EXISTS shop_id VARCHAR(64);
ALTER TABLE public.products        ADD COLUMN IF NOT EXISTS shop_id VARCHAR(64);
ALTER TABLE public.bills           ADD COLUMN IF NOT EXISTS shop_id VARCHAR(64);
ALTER TABLE public.bill_items      ADD COLUMN IF NOT EXISTS shop_id VARCHAR(64);
ALTER TABLE public.ledger_entries  ADD COLUMN IF NOT EXISTS shop_id VARCHAR(64);
ALTER TABLE public.payments        ADD COLUMN IF NOT EXISTS shop_id VARCHAR(64);
ALTER TABLE public.offers          ADD COLUMN IF NOT EXISTS shop_id VARCHAR(64);
ALTER TABLE public.offer_send_logs ADD COLUMN IF NOT EXISTS shop_id VARCHAR(64);

-- 3. Seed owner shop (idempotent) and backfill all 9 tables using the ACTUAL stored shop id
DO $$
DECLARE
  v_owner_uid text := '36d5dc5e-007c-4b67-822a-34b097645e7b';
  v_shop_id   text := '36d5dc5e-007c-4b67-822a-34b097645e7b';
  v_actual_id text;
  tbl         text;
BEGIN
  INSERT INTO public.shops (id, owner_user_id, shop_name, created_at, updated_at)
  VALUES (
    v_shop_id,
    v_owner_uid,
    COALESCE((SELECT shop_name FROM public.shop_settings LIMIT 1), 'My Kirana Shop'),
    NOW()::text,
    NOW()::text
  )
  ON CONFLICT (owner_user_id) DO NOTHING;

  SELECT id INTO v_actual_id
  FROM public.shops
  WHERE owner_user_id = v_owner_uid;

  IF v_actual_id IS NULL THEN
    RAISE EXCEPTION 'Failed to resolve shop id for owner %', v_owner_uid;
  END IF;

  FOREACH tbl IN ARRAY ARRAY[
    'shop_settings','customers','products','bills','bill_items',
    'ledger_entries','payments','offers','offer_send_logs'
  ] LOOP
    EXECUTE format(
      'UPDATE public.%I SET shop_id = $1 WHERE shop_id IS NULL',
      tbl
    ) USING v_actual_id;
  END LOOP;
END $$;

-- 4. Drop existing non-shop_id foreign keys, widen ID/FK columns (lossless),
--    recreate all 9 original foreign keys verbatim (preserving exact names and ON DELETE actions),
--    and verify all 9 relationships are intact.
CREATE TEMP TABLE _saved_fks (
  table_name  text NOT NULL,
  con_name    text NOT NULL,
  con_def     text NOT NULL
) ON COMMIT DROP;

DO $$
DECLARE
  r record;
BEGIN
  FOR r IN
    SELECT
      cls.relname AS table_name,
      con.conname AS con_name,
      pg_get_constraintdef(con.oid) AS con_def
    FROM pg_constraint con
    JOIN pg_class cls ON cls.oid = con.conrelid
    JOIN pg_namespace ns ON ns.oid = cls.relnamespace
    WHERE ns.nspname = 'public'
      AND con.contype = 'f'
      AND cls.relname = ANY (ARRAY[
        'shop_settings','customers','products','bills','bill_items',
        'ledger_entries','payments','offers','offer_send_logs'
      ])
      AND con.conname NOT LIKE 'fk_%_shop_id'
    ORDER BY cls.relname, con.conname
  LOOP
    INSERT INTO _saved_fks (table_name, con_name, con_def)
    VALUES (r.table_name, r.con_name, r.con_def);

    EXECUTE format('ALTER TABLE public.%I DROP CONSTRAINT %I', r.table_name, r.con_name);
  END LOOP;
END $$;

-- Widen ID/FK columns to match updated SQLAlchemy models (prevents VARCHAR(32) truncation on new signups)
ALTER TABLE public.shop_settings   ALTER COLUMN id TYPE VARCHAR(96);
ALTER TABLE public.customers       ALTER COLUMN id TYPE VARCHAR(160);
ALTER TABLE public.products        ALTER COLUMN id TYPE VARCHAR(160);
ALTER TABLE public.bills           ALTER COLUMN id TYPE VARCHAR(160);
ALTER TABLE public.bills           ALTER COLUMN customer_id TYPE VARCHAR(160);
ALTER TABLE public.bill_items      ALTER COLUMN id TYPE VARCHAR(200);
ALTER TABLE public.bill_items      ALTER COLUMN bill_id TYPE VARCHAR(160);
ALTER TABLE public.bill_items      ALTER COLUMN product_id TYPE VARCHAR(160);
ALTER TABLE public.ledger_entries  ALTER COLUMN id TYPE VARCHAR(160);
ALTER TABLE public.ledger_entries  ALTER COLUMN customer_id TYPE VARCHAR(160);
ALTER TABLE public.ledger_entries  ALTER COLUMN bill_id TYPE VARCHAR(160);
ALTER TABLE public.payments        ALTER COLUMN id TYPE VARCHAR(160);
ALTER TABLE public.payments        ALTER COLUMN ledger_entry_id TYPE VARCHAR(160);
ALTER TABLE public.payments        ALTER COLUMN customer_id TYPE VARCHAR(160);
ALTER TABLE public.payments        ALTER COLUMN bill_id TYPE VARCHAR(160);
ALTER TABLE public.offers          ALTER COLUMN id TYPE VARCHAR(160);
ALTER TABLE public.offer_send_logs ALTER COLUMN id TYPE VARCHAR(160);
ALTER TABLE public.offer_send_logs ALTER COLUMN offer_id TYPE VARCHAR(160);
ALTER TABLE public.offer_send_logs ALTER COLUMN customer_id TYPE VARCHAR(160);

-- Recreate every saved original foreign key with its exact original name & ON DELETE behavior
DO $$
DECLARE
  r record;
BEGIN
  FOR r IN SELECT table_name, con_name, con_def FROM _saved_fks ORDER BY table_name, con_name LOOP
    EXECUTE format('ALTER TABLE public.%I ADD CONSTRAINT %I %s', r.table_name, r.con_name, r.con_def);
  END LOOP;
END $$;

-- Assert all 9 original foreign keys exist with their expected ON DELETE rules ('c' = CASCADE, 'n' = SET NULL)
DO $$
DECLARE
  expected record;
  actual_deltype char;
BEGIN
  FOR expected IN
    SELECT * FROM (VALUES
      ('bills',           'customer_id',     'customers',      'id', 'n'),
      ('bill_items',      'bill_id',         'bills',          'id', 'c'),
      ('bill_items',      'product_id',      'products',       'id', 'n'),
      ('ledger_entries',  'customer_id',     'customers',      'id', 'c'),
      ('ledger_entries',  'bill_id',         'bills',          'id', 'n'),
      ('payments',        'ledger_entry_id', 'ledger_entries', 'id', 'c'),
      ('payments',        'customer_id',     'customers',      'id', 'c'),
      ('payments',        'bill_id',         'bills',          'id', 'n'),
      ('offer_send_logs', 'customer_id',     'customers',      'id', 'n')
    ) AS t(src_tbl, src_col, ref_tbl, ref_col, del_type)
  LOOP
    SELECT con.confdeltype INTO actual_deltype
    FROM pg_constraint con
    JOIN pg_class src_c ON src_c.oid = con.conrelid
    JOIN pg_namespace src_ns ON src_ns.oid = src_c.relnamespace
    JOIN pg_attribute src_a ON src_a.attrelid = con.conrelid AND src_a.attnum = con.conkey[1]
    JOIN pg_class ref_c ON ref_c.oid = con.confrelid
    JOIN pg_namespace ref_ns ON ref_ns.oid = ref_c.relnamespace
    JOIN pg_attribute ref_a ON ref_a.attrelid = con.confrelid AND ref_a.attnum = con.confkey[1]
    WHERE con.contype = 'f'
      AND array_length(con.conkey, 1) = 1
      AND src_ns.nspname = 'public' AND src_c.relname = expected.src_tbl AND src_a.attname = expected.src_col
      AND ref_ns.nspname = 'public' AND ref_c.relname = expected.ref_tbl AND ref_a.attname = expected.ref_col
    LIMIT 1;

    IF actual_deltype IS NULL THEN
      RAISE EXCEPTION 'Missing expected foreign key: %.% -> %.%',
        expected.src_tbl, expected.src_col, expected.ref_tbl, expected.ref_col;
    END IF;
    IF actual_deltype <> expected.del_type THEN
      RAISE EXCEPTION 'Unexpected ON DELETE rule for %.% -> %.% (got %, expected %)',
        expected.src_tbl, expected.src_col, expected.ref_tbl, expected.ref_col,
        actual_deltype, expected.del_type;
    END IF;
  END LOOP;
END $$;

-- 5. Enforce NOT NULL on shop_id across all 9 tables
ALTER TABLE public.shop_settings   ALTER COLUMN shop_id SET NOT NULL;
ALTER TABLE public.customers       ALTER COLUMN shop_id SET NOT NULL;
ALTER TABLE public.products        ALTER COLUMN shop_id SET NOT NULL;
ALTER TABLE public.bills           ALTER COLUMN shop_id SET NOT NULL;
ALTER TABLE public.bill_items      ALTER COLUMN shop_id SET NOT NULL;
ALTER TABLE public.ledger_entries  ALTER COLUMN shop_id SET NOT NULL;
ALTER TABLE public.payments        ALTER COLUMN shop_id SET NOT NULL;
ALTER TABLE public.offers          ALTER COLUMN shop_id SET NOT NULL;
ALTER TABLE public.offer_send_logs ALTER COLUMN shop_id SET NOT NULL;

-- 6. Replace global single-tenant constraints with shop-scoped constraints
ALTER TABLE public.shop_settings DROP CONSTRAINT IF EXISTS ck_shop_settings_singleton;

-- Align legacy shop_settings.id ('default') with new backend convention ('<shop_id>:default').
-- Safe to run here because id was widened to VARCHAR(96) in Step 4 and ck_shop_settings_singleton
-- was just dropped above. No foreign keys reference shop_settings.id.
-- Fails clearly if BOTH 'default' and '<shop_id>:default' already exist.
DO $$
DECLARE
  v_legacy_shop_id text;
  v_target_id      text;
BEGIN
  SELECT shop_id INTO v_legacy_shop_id
  FROM public.shop_settings
  WHERE id = 'default';

  IF v_legacy_shop_id IS NOT NULL THEN
    v_target_id := v_legacy_shop_id || ':default';
    IF EXISTS (SELECT 1 FROM public.shop_settings WHERE id = v_target_id) THEN
      RAISE EXCEPTION 'Cannot rename shop_settings.id ''default'' because target id ''%'' already exists.', v_target_id;
    END IF;

    UPDATE public.shop_settings
    SET id = v_target_id
    WHERE id = 'default';
  END IF;
END $$;

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'uq_shop_settings_shop_id') THEN
    ALTER TABLE public.shop_settings ADD CONSTRAINT uq_shop_settings_shop_id UNIQUE (shop_id);
  END IF;
END $$;

DROP INDEX IF EXISTS public.uq_customers_nonempty_phone;
CREATE UNIQUE INDEX IF NOT EXISTS uq_customers_shop_nonempty_phone
  ON public.customers (shop_id, phone)
  WHERE phone <> '';

ALTER TABLE public.bills DROP CONSTRAINT IF EXISTS bills_bill_number_key;
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'uq_bills_shop_bill_number') THEN
    ALTER TABLE public.bills ADD CONSTRAINT uq_bills_shop_bill_number UNIQUE (shop_id, bill_number);
  END IF;
END $$;

-- 7. Indexes and foreign keys on shop_id (idempotent)
CREATE INDEX IF NOT EXISTS ix_shop_settings_shop_id   ON public.shop_settings (shop_id);
CREATE INDEX IF NOT EXISTS ix_customers_shop_id       ON public.customers (shop_id);
CREATE INDEX IF NOT EXISTS ix_products_shop_id        ON public.products (shop_id);
CREATE INDEX IF NOT EXISTS ix_bills_shop_id           ON public.bills (shop_id);
CREATE INDEX IF NOT EXISTS ix_bill_items_shop_id      ON public.bill_items (shop_id);
CREATE INDEX IF NOT EXISTS ix_ledger_entries_shop_id  ON public.ledger_entries (shop_id);
CREATE INDEX IF NOT EXISTS ix_payments_shop_id        ON public.payments (shop_id);
CREATE INDEX IF NOT EXISTS ix_offers_shop_id          ON public.offers (shop_id);
CREATE INDEX IF NOT EXISTS ix_offer_send_logs_shop_id ON public.offer_send_logs (shop_id);

DO $$
DECLARE
  tbl text;
BEGIN
  FOREACH tbl IN ARRAY ARRAY[
    'shop_settings','customers','products','bills','bill_items',
    'ledger_entries','payments','offers','offer_send_logs'
  ] LOOP
    IF NOT EXISTS (
      SELECT 1 FROM pg_constraint WHERE conname = 'fk_' || tbl || '_shop_id'
    ) THEN
      EXECUTE format(
        'ALTER TABLE public.%I ADD CONSTRAINT %I FOREIGN KEY (shop_id) REFERENCES public.shops(id) ON DELETE CASCADE',
        tbl, 'fk_' || tbl || '_shop_id'
      );
    END IF;
  END LOOP;
END $$;

-- 8. Enable Row Level Security (RLS) on ALL 10 tables and tighten privileges
DO $$
DECLARE
  tbl text;
BEGIN
  FOREACH tbl IN ARRAY ARRAY[
    'shops','shop_settings','customers','products','bills',
    'bill_items','ledger_entries','payments','offers','offer_send_logs'
  ] LOOP
    EXECUTE format('ALTER TABLE public.%I ENABLE ROW LEVEL SECURITY', tbl);
    EXECUTE format('REVOKE ALL ON public.%I FROM PUBLIC, anon, authenticated', tbl);
    EXECUTE format('GRANT SELECT, INSERT, UPDATE, DELETE ON public.%I TO authenticated', tbl);
  END LOOP;
END $$;

DROP POLICY IF EXISTS shops_owner_all ON public.shops;
CREATE POLICY shops_owner_all ON public.shops
  FOR ALL TO authenticated
  USING (owner_user_id = auth.uid()::text)
  WITH CHECK (owner_user_id = auth.uid()::text);

DO $$
DECLARE
  tbl text;
BEGIN
  FOREACH tbl IN ARRAY ARRAY[
    'shop_settings','customers','products','bills','bill_items',
    'ledger_entries','payments','offers','offer_send_logs'
  ] LOOP
    EXECUTE format('DROP POLICY IF EXISTS %I ON public.%I', tbl || '_shop_owner_all', tbl);
    EXECUTE format(
      'CREATE POLICY %I ON public.%I FOR ALL TO authenticated ' ||
      'USING (shop_id IN (SELECT id FROM public.shops WHERE owner_user_id = auth.uid()::text)) ' ||
      'WITH CHECK (shop_id IN (SELECT id FROM public.shops WHERE owner_user_id = auth.uid()::text))',
      tbl || '_shop_owner_all', tbl
    );
  END LOOP;
END $$;

-- 9. Post-migration verification (every null_rows MUST be 0)
SELECT 'shop_settings'   AS tbl, count(*) FILTER (WHERE shop_id IS NULL) AS null_rows, count(*) AS total FROM public.shop_settings
UNION ALL SELECT 'customers',       count(*) FILTER (WHERE shop_id IS NULL), count(*) FROM public.customers
UNION ALL SELECT 'products',        count(*) FILTER (WHERE shop_id IS NULL), count(*) FROM public.products
UNION ALL SELECT 'bills',           count(*) FILTER (WHERE shop_id IS NULL), count(*) FROM public.bills
UNION ALL SELECT 'bill_items',      count(*) FILTER (WHERE shop_id IS NULL), count(*) FROM public.bill_items
UNION ALL SELECT 'ledger_entries',  count(*) FILTER (WHERE shop_id IS NULL), count(*) FROM public.ledger_entries
UNION ALL SELECT 'payments',        count(*) FILTER (WHERE shop_id IS NULL), count(*) FROM public.payments
UNION ALL SELECT 'offers',          count(*) FILTER (WHERE shop_id IS NULL), count(*) FROM public.offers
UNION ALL SELECT 'offer_send_logs', count(*) FILTER (WHERE shop_id IS NULL), count(*) FROM public.offer_send_logs;

COMMIT;
