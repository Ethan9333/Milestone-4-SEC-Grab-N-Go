-- Catalog-only inventory for source and staging review. Run in the SQL Editor
-- of the intended project. Every value comes from PostgreSQL metadata.
SELECT pg_catalog.jsonb_pretty(pg_catalog.jsonb_build_object(
  'postgres_version', pg_catalog.current_setting('server_version'),
  'schemas', (
    SELECT pg_catalog.jsonb_agg(n.nspname ORDER BY n.nspname)
    FROM pg_catalog.pg_namespace AS n
    WHERE n.nspname <> 'information_schema' AND n.nspname !~ '^pg_'
  ),
  'extensions', (
    SELECT pg_catalog.jsonb_agg(
      pg_catalog.jsonb_build_object('name', e.extname, 'schema', n.nspname, 'version', e.extversion)
      ORDER BY e.extname
    )
    FROM pg_catalog.pg_extension AS e
    JOIN pg_catalog.pg_namespace AS n ON n.oid = e.extnamespace
  ),
  'managed_schema_triggers', (
    SELECT coalesce(pg_catalog.jsonb_agg(
      pg_catalog.jsonb_build_object(
        'schema', tn.nspname,
        'table', c.relname,
        'trigger', t.tgname,
        'enabled_mode', t.tgenabled,
        'definition', pg_catalog.pg_get_triggerdef(t.oid),
        'function', pg_catalog.format(
          '%I.%I(%s)', pn.nspname, p.proname, pg_catalog.pg_get_function_identity_arguments(p.oid)
        )
      ) ORDER BY tn.nspname, c.relname, t.tgname
    ), '[]'::jsonb)
    FROM pg_catalog.pg_trigger AS t
    JOIN pg_catalog.pg_class AS c ON c.oid = t.tgrelid
    JOIN pg_catalog.pg_namespace AS tn ON tn.oid = c.relnamespace
    JOIN pg_catalog.pg_proc AS p ON p.oid = t.tgfoid
    JOIN pg_catalog.pg_namespace AS pn ON pn.oid = p.pronamespace
    WHERE tn.nspname IN ('auth', 'storage') AND NOT t.tgisinternal
  ),
  'managed_schema_policies', (
    SELECT coalesce(pg_catalog.jsonb_agg(
      pg_catalog.jsonb_build_object(
        'schema', schemaname, 'table', tablename, 'name', policyname, 'command', cmd, 'roles', roles
      ) ORDER BY schemaname, tablename, policyname
    ), '[]'::jsonb)
    FROM pg_catalog.pg_policies
    WHERE schemaname IN ('auth', 'storage')
  ),
  'publication_tables', (
    SELECT coalesce(pg_catalog.jsonb_agg(
      pg_catalog.jsonb_build_object('publication', pubname, 'schema', schemaname, 'table', tablename)
      ORDER BY pubname, schemaname, tablename
    ), '[]'::jsonb)
    FROM pg_catalog.pg_publication_tables
    WHERE schemaname <> 'information_schema' AND schemaname !~ '^pg_'
  )
)) AS schema_inventory;
