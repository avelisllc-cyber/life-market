-- Apply after phase_e_schema_rls.sql.
create or replace function public.is_life_market_admin()
returns boolean
language sql
stable
security definer
set search_path = public, pg_temp
as $$
  select auth.uid() is not null and (
    lower(coalesce(auth.jwt() ->> 'email', '')) = 'avelis.llc@gmail.com'
    or exists (
      select 1
      from public.profiles
      where id::text = auth.uid()::text and role = 'admin'
    )
  );
$$;

revoke all on function public.is_life_market_admin() from public;
grant execute on function public.is_life_market_admin() to anon, authenticated;
