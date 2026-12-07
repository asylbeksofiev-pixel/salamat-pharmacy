-- Separate database roles for the SALAMAT site on Neon (PostgreSQL 16).
-- STATUS: a plan for the database owner. NOT applied automatically and not applied by the developers' tools.
-- Run it in the Neon SQL editor of the production branch as the owner role (neondb_owner), after a backup/branch
-- snapshot, step by step, checking each result. Never commit the passwords: set them in Neon and in Vercel only.
--
-- Why: the site (runtime) should connect with a role that can read and change rows but cannot change the schema,
-- drop tables or create roles. Migrations (prisma migrate deploy at build time) use a different role.
-- Neon: roles created with SQL are NOT members of neon_superuser (roles created in the Console/API/CLI without
-- --access are) — https://neon.com/docs/manage/roles — so salamat_app below is created with SQL.
--
-- Result:
--   salamat_app      — DATABASE_URL in Vercel (pooled host, sslmode=require): SELECT/INSERT/UPDATE/DELETE only.
--   neondb_owner     — MIGRATION_DATABASE_URL in Vercel (direct host, sslmode=require): migrations and seed at build.
--                      (Or a dedicated salamat_migrator role created in the Neon Console; then repeat step 3 FOR ROLE it.)

-- 0. Before: note who owns the tables (public.pharmacy_products is loaded by SALAMAT's own process, not by migrations).
SELECT tableowner, count(*) FROM pg_tables WHERE schemaname = 'public' GROUP BY 1;

-- 1. Runtime role. Password: generated in a password manager, at least 60 bits of entropy (Neon requirement for SQL roles).
CREATE ROLE salamat_app WITH LOGIN PASSWORD '<set-in-neon-never-commit>';
-- If the role already exists:  ALTER ROLE salamat_app WITH LOGIN PASSWORD '<…>';

-- 2. Rights on what exists now.
GRANT CONNECT ON DATABASE neondb TO salamat_app;
GRANT USAGE ON SCHEMA public TO salamat_app;
REVOKE CREATE ON SCHEMA public FROM PUBLIC;
GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA public TO salamat_app;
GRANT USAGE, SELECT ON ALL SEQUENCES IN SCHEMA public TO salamat_app;
-- The site never needs the migration history:
REVOKE ALL ON TABLE public."_prisma_migrations" FROM salamat_app;

-- 3. Rights on tables that future migrations create (owner role = the role that runs migrations).
ALTER DEFAULT PRIVILEGES FOR ROLE neondb_owner IN SCHEMA public GRANT SELECT, INSERT, UPDATE, DELETE ON TABLES TO salamat_app;
ALTER DEFAULT PRIVILEGES FOR ROLE neondb_owner IN SCHEMA public GRANT USAGE, SELECT ON SEQUENCES TO salamat_app;

-- 4. Check (expected: salamat_app is not a member of neon_superuser, cannot create, can read/write rows).
SELECT r.rolname, r.rolsuper, r.rolcreaterole, r.rolcreatedb,
       pg_has_role('salamat_app', 'neon_superuser', 'member') AS in_neon_superuser
FROM pg_roles r WHERE r.rolname = 'salamat_app';
SELECT has_schema_privilege('salamat_app', 'public', 'CREATE') AS can_create_tables;            -- expected: false
-- (has_table_privilege with a list is true if ANY listed right is held, so each right is checked separately.)
SELECT bool_and(has_table_privilege('salamat_app', 'public."Order"', p)) AS order_rw                -- expected: true
FROM unnest(ARRAY['SELECT', 'INSERT', 'UPDATE', 'DELETE']) AS p;
SELECT has_table_privilege('salamat_app', 'public.pharmacy_products', 'SELECT');                 -- expected: true
SELECT count(*) AS tables_without_rights FROM pg_tables t                                            -- expected: 0
WHERE t.schemaname = 'public' AND t.tablename <> '_prisma_migrations'
  AND NOT (SELECT bool_and(has_table_privilege('salamat_app', format('%I.%I', t.schemaname, t.tablename), p))
           FROM unnest(ARRAY['SELECT', 'INSERT', 'UPDATE', 'DELETE']) AS p);
SELECT has_table_privilege('salamat_app', 'public."_prisma_migrations"', 'SELECT') AS sees_migrations;  -- expected: false

-- 5. Switch (in Vercel → Project → Settings → Environment Variables, Production only):
--    MIGRATION_DATABASE_URL = owner role, DIRECT host (without -pooler), ?sslmode=require
--    DATABASE_URL           = salamat_app, POOLED host (-pooler), ?sslmode=require
--    Redeploy, then check: the site opens, a test request can be created and seen in the admin panel,
--    and the dashboard card "Настройки production требуют внимания" no longer lists the database role.
--
-- Rollback: put the previous DATABASE_URL back in Vercel and redeploy (nothing in the data changes).
-- The role can then be removed:
--    REASSIGN OWNED BY salamat_app TO neondb_owner; DROP OWNED BY salamat_app; DROP ROLE salamat_app;
