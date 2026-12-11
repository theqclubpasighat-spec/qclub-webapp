create table if not exists public.qclub_snooker_match_live (
  table_key text primary key check (table_key in ('t1','t2')),
  snapshot jsonb not null default '{}'::jsonb,
  revision integer not null default 0 check (revision >= 0),
  updated_at timestamptz not null default now(),
  updated_by text not null default 'system'
);
alter table public.qclub_snooker_match_live enable row level security;
revoke all on table public.qclub_snooker_match_live from public, anon, authenticated;
grant all on table public.qclub_snooker_match_live to service_role;

create or replace function public.qclub_publish_snooker_match_live(
 p_table_key text,p_snapshot jsonb,p_expected_revision integer,p_updated_by text
) returns table(table_key text,snapshot jsonb,revision integer,updated_at timestamptz,updated_by text)
language plpgsql security invoker set search_path=public,pg_temp as $snooker$
declare saved public.qclub_snooker_match_live%rowtype;
begin
 if p_table_key not in ('t1','t2') or p_expected_revision is null or p_expected_revision<0
    or p_snapshot is null or jsonb_typeof(p_snapshot)<>'object' then
  raise exception 'INVALID_SNOOKER_MATCH_UPDATE';
 end if;
 if p_expected_revision=0 then
  insert into public.qclub_snooker_match_live(table_key,snapshot,revision,updated_at,updated_by)
  values(p_table_key,p_snapshot,1,now(),coalesce(nullif(left(p_updated_by,100),''),'staff'))
  on conflict on constraint qclub_snooker_match_live_pkey do nothing returning * into saved;
 else
  update public.qclub_snooker_match_live as q
     set snapshot=p_snapshot,
         revision=q.revision+1,
         updated_at=now(),
         updated_by=coalesce(nullif(left(p_updated_by,100),''),'staff')
   where q.table_key=p_table_key and q.revision=p_expected_revision
  returning q.* into saved;
 end if;
 if saved.table_key is not null then
  return query select saved.table_key,saved.snapshot,saved.revision,saved.updated_at,saved.updated_by;
 end if;
end; $snooker$;
revoke all on function public.qclub_publish_snooker_match_live(text,jsonb,integer,text) from public,anon,authenticated;
grant execute on function public.qclub_publish_snooker_match_live(text,jsonb,integer,text) to service_role;

