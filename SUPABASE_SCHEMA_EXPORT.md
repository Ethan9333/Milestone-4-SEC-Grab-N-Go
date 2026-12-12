# Prepare a schema-only staging migration

## Step 1. Export the original schema

Use your own terminal on a trusted machine with Node.js 22+, npm, and Docker running. Open **Connect** in the dashboard for the original **SEC-GrabNGo** project. Verify its project reference. Copy the **Session pooler** connection URI on port 5432, or the **Direct connection** URI if your network supports it.

Use your existing database login. Replace the password placeholder locally and URL-encode any special characters in the password. Enter the completed URI only at the script's hidden prompt. Keep it out of command history, Cloud chat, GitHub, screenshots, and shared terminals. If you do not have the existing password, stop and have an authorized project owner run the export. Changing the production password or creating a production role is outside this step.

Run from the repository root on the PR branch.

```bash
./scripts/export-supabase-schema.sh
```

The script uses the official Supabase CLI 3.5.0 and checks the project reference in the URI before connecting. It uses certificate-verified TLS and writes two files to a private temporary directory outside the checkout. If system trust fails, download the original project's root certificate from the Supabase Dashboard, then set `SEC_GRABNGO_SOURCE_CA_FILE` to that file's path before rerunning the script.

| File | Contents |
| --- | --- |
| `application-schema.sql` | Supabase's default schema-only dump of application objects, including table definitions, foreign keys, indexes, constraints, functions, triggers, RLS, and SQL grants. |
| `managed-schema-reference.sql` | Schema-only DDL from `auth` and `storage`, including triggers attached to `auth.users`. This is a review reference containing built-in Supabase objects and any project customizations. Applying it wholesale would conflict with a fresh project's managed schema. |

The export reads definitions without changing either project. It uses no data dump, global role dump, or backup restore. This keeps account records, password hashes, customer orders, and other table rows out of the export. Before sharing, review both files for hard-coded credentials, project-specific tokens, personal information in function bodies or defaults, and connection strings. If you find any, keep the files private and tell me which object needs review without including the sensitive value. Share only the reviewed files through a private attachment or agreed secure transfer, outside Git. [Official Supabase CLI migration guide](https://supabase.com/docs/guides/platform/migrating-within-supabase/backup-restore)

### Dashboard inspection

If you cannot run the CLI yet, open **SQL Editor** in the original project and run the single catalog query below. Its output identifies installed extensions, managed-schema triggers and policies, and publication membership without reading application or Auth rows. Use it to identify the actual profile-creation trigger and the function it executes. The catalog inventory supplements the CLI dumps. [Catalog inventory SQL](supabase/review/schema_inventory.sql)

## Review before preparing a migration

Once the reviewed exports are available, compare the managed-schema reference with a schema-only reference or catalog inventory from the new staging project. Keep the staged Supabase-managed objects and extract only application additions or changes. Inspect the profile-creation trigger on `auth.users`, its exact function definition, trigger status, owner, privileges, and function search path. Review any other project-specific Auth or Storage objects the same way. Inspect source extensions, dependencies in other schemas, application-specific roles, and publications separately where the default CLI dump excludes managed objects.

Prepare versioned SQL with the application DDL in dependency order and the verified managed-schema customizations after their dependencies. Review grants and default privileges so staging does not acquire broader access than the source. Preserve role restrictions and revoked grants, including the legacy order RPC if present. Keep credentials, Auth records, and production data out of all migration files.

## Validation before and after approval

- Compare source and proposed migration object lists. Check tables, foreign keys, indexes, unique and check constraints, functions by full signature, triggers by target and enabled mode, RLS policies, and effective API privileges for `anon` and `authenticated`. Check privileged function owners, security mode and `search_path`.
- Verify exact source definitions for duplicate-order prevention, account suspension, vendor application and assignment, stall management, and order access. Include custom Auth profile creation. Confirm that the migration targets only the new staging project before requesting approval to apply.
- After approval to apply in staging, compare the resulting catalog with the reviewed plan. Use synthetic staging accounts to test signup and profile creation, duplicate retries, ownership isolation, suspended sessions, vendor approvals, and closed-stall restrictions. [Application staging checks](SUPABASE_STAGING.md#verify-the-live-staging-installation)

The reviewed [staging baseline](supabase/review/SEC-GrabNGo-staging-schema-review.sql) and [read-only postflight](supabase/review/SEC-GrabNGo-staging-postflight.sql) are folded into the development branch for review. The baseline is for an approved, fresh staging database with Supabase Auth. Applying the SQL is a separate operation from merging the repository changes.
