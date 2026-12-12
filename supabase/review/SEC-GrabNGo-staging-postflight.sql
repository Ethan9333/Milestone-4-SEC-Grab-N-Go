-- Read-only catalog verification. Run only after the migration in SEC-GrabNGo-Staging.
WITH table_names(name) AS (
  VALUES ('profiles'), ('stalls'), ('menu_items'), ('orders'),
         ('order_items'), ('notifications'), ('vendor_applications')
), app_tables AS (
  SELECT c.oid, c.relname::text AS name, c.relrowsecurity
  FROM table_names AS t
  JOIN pg_catalog.pg_class AS c ON c.oid = to_regclass(format('public.%I', t.name))
  WHERE c.relkind = 'r'
), app_sequences AS (
  SELECT c.oid
  FROM table_names AS t
  JOIN pg_catalog.pg_class AS c ON c.oid = to_regclass(format('public.%I', t.name || '_id_seq'))
  WHERE t.name <> 'profiles' AND c.relkind = 'S'
), routine_names(signature, client_exec, definer) AS (
  VALUES
    ('admin_get_system_overview()', true, true),
    ('admin_list_stalls()', true, true),
    ('admin_list_users()', true, true),
    ('admin_set_stall_status(bigint,boolean)', true, true),
    ('admin_update_stall_description(bigint,text)', true, true),
    ('check_order_account_status()', false, true),
    ('check_vendor_application_account_status()', false, true),
    ('create_customer_order(bigint,jsonb,text,text)', false, true),
    ('create_customer_order(bigint,jsonb,text,text,uuid)', true, true),
    ('get_stall_queue_counts()', true, true),
    ('guard_vendor_order_status_transition()', false, false),
    ('handle_new_user()', false, true),
    ('notify_order_status_change()', false, true),
    ('prevent_closed_stall_orders()', false, true),
    ('review_vendor_application(bigint,text,text)', true, true),
    ('set_account_suspension(uuid,boolean)', true, true),
    ('submit_vendor_application(text,text)', true, true)
), app_routines AS (
  SELECT p.oid, p.prosecdef, p.proconfig, r.client_exec, r.definer
  FROM routine_names AS r
  JOIN pg_catalog.pg_proc AS p ON p.oid = to_regprocedure('public.' || r.signature)
), trigger_names(relation_name, trigger_name, routine_signature) AS (
  VALUES
    ('auth.users', 'on_auth_user_created', 'public.handle_new_user()'),
    ('public.orders', 'check_order_account_status_trigger', 'public.check_order_account_status()'),
    ('public.orders', 'guard_vendor_order_status_transition', 'public.guard_vendor_order_status_transition()'),
    ('public.orders', 'on_order_status_change', 'public.notify_order_status_change()'),
    ('public.orders', 'prevent_closed_stall_orders_trigger', 'public.prevent_closed_stall_orders()'),
    ('public.vendor_applications', 'check_vendor_application_account_status_trigger', 'public.check_vendor_application_account_status()')
), app_triggers AS (
  SELECT t.tgenabled
  FROM trigger_names AS e
  JOIN pg_catalog.pg_trigger AS t
    ON t.tgrelid = to_regclass(e.relation_name)
    AND t.tgname = e.trigger_name
    AND t.tgfoid = to_regprocedure(e.routine_signature)
    AND NOT t.tgisinternal
), column_access AS (
  SELECT t.name, t.oid, a.attnum, a.attname::text AS column_name
  FROM app_tables AS t
  JOIN pg_catalog.pg_attribute AS a ON a.attrelid = t.oid
  WHERE a.attnum > 0 AND NOT a.attisdropped
)
SELECT
  (SELECT count(*) FROM app_tables) AS tables,
  (SELECT count(*) FROM app_sequences) AS identity_sequences,
  (SELECT count(*) FROM pg_catalog.pg_constraint c
   JOIN app_tables t ON t.oid = c.conrelid WHERE c.contype <> 'n') AS constraints,
  (SELECT count(*) FROM pg_catalog.pg_index i
   JOIN app_tables t ON t.oid = i.indrelid WHERE i.indisvalid) AS valid_indexes,
  (SELECT count(*) FROM app_routines) AS routines,
  (SELECT count(*) FROM app_triggers WHERE tgenabled = 'O') AS enabled_triggers,
  (SELECT count(*) FROM pg_catalog.pg_policy p JOIN app_tables t ON t.oid = p.polrelid) AS rls_policies,
  (SELECT count(*) = 7 AND bool_and(relrowsecurity) FROM app_tables) AS rls_enabled_on_all_tables,
  (SELECT count(*) = 7 AND bool_and(
     NOT has_table_privilege('anon', oid, 'SELECT, INSERT, UPDATE, DELETE, TRUNCATE, REFERENCES, TRIGGER, MAINTAIN')
     AND has_table_privilege('authenticated', oid, 'SELECT')
     AND NOT has_table_privilege('authenticated', oid, 'INSERT, UPDATE, DELETE, TRUNCATE, REFERENCES, TRIGGER, MAINTAIN')
   ) FROM app_tables) AS table_grants_ok,
  (SELECT count(*) = 53 AND bool_and(
     NOT has_column_privilege('anon', oid, attnum, 'SELECT, INSERT, UPDATE, REFERENCES')
     AND NOT has_column_privilege('authenticated', oid, attnum, 'INSERT, REFERENCES')
     AND has_column_privilege('authenticated', oid, attnum, 'UPDATE') =
       ((name = 'orders' AND column_name = 'order_status')
        OR (name = 'notifications' AND column_name = 'is_read'))
   ) FROM column_access) AS column_grants_ok,
  (SELECT count(*) = 6 AND bool_and(
     NOT has_sequence_privilege('anon', oid, 'SELECT, UPDATE, USAGE')
     AND NOT has_sequence_privilege('authenticated', oid, 'SELECT, UPDATE, USAGE')
   ) FROM app_sequences) AS sequence_grants_ok,
  (SELECT count(*) = 17 AND bool_and(
     NOT has_function_privilege('anon', oid, 'EXECUTE')
     AND has_function_privilege('authenticated', oid, 'EXECUTE') = client_exec
     AND prosecdef = definer
     AND coalesce(proconfig @> ARRAY['search_path=""'], false)
   ) FROM app_routines) AS routine_grants_and_security_ok,
  (SELECT count(*) = 2 AND bool_and(NOT r.rolsuper AND NOT r.rolbypassrls AND NOT EXISTS (
     SELECT 1 FROM pg_catalog.pg_auth_members AS m WHERE m.member = r.oid
   )) FROM pg_catalog.pg_roles AS r
   WHERE r.rolname IN ('anon', 'authenticated')) AS api_roles_ok;
