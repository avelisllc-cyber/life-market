-- Read-only. Lists the current policies, grants, functions, views and triggers.
-- Run in the Supabase SQL Editor and download the result as CSV.
select 'policy' as kind, schemaname || '.' || tablename as name,
       policyname || ' | ' || cmd || ' | ' || array_to_string(roles, ',')
       || ' | using: ' || coalesce(qual, '-') || ' | check: ' || coalesce(with_check, '-') as detail
from pg_policies where schemaname in ('public', 'storage')
union all
select 'grant', table_name, grantee || ': ' || string_agg(privilege_type, ',')
from information_schema.role_table_grants
where table_schema = 'public' and grantee in ('anon', 'authenticated', 'service_role')
group by table_name, grantee
union all
select 'function', p.oid::regprocedure::text,
       'anon=' || has_function_privilege('anon', p.oid, 'execute')
       || ' authenticated=' || has_function_privilege('authenticated', p.oid, 'execute')
       || E'\n' || pg_get_functiondef(p.oid)
from pg_proc p where p.pronamespace = 'public'::regnamespace and p.prokind = 'f'
union all
select 'view', viewname, definition from pg_views where schemaname = 'public'
union all
select 'trigger', tgrelid::regclass::text, pg_get_triggerdef(oid)
from pg_trigger where not tgisinternal
order by 1, 2;
