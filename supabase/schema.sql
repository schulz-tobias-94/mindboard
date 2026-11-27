-- Run in the Supabase SQL editor for a dedicated Mindboard project.
-- Capability-link access: a cryptographically random 256-bit key grants read/write.
-- No public table access. Only two narrowly scoped RPCs are exposed.
begin;

create schema if not exists mindboard_private;
revoke all on schema mindboard_private from public, anon, authenticated;
create table if not exists mindboard_private.boards (
  board_key text primary key check (board_key ~ '^[a-f0-9]{64}$'),
  board jsonb not null,
  rev bigint not null default 0,
  updated_at timestamptz not null default now()
);
alter table mindboard_private.boards enable row level security;
revoke all on mindboard_private.boards from public, anon, authenticated;

create or replace function public.mindboard_read(p_key text, p_known bigint)
returns jsonb language sql stable security definer set search_path = '' as $$
  select case when b.rev = p_known then pg_catalog.jsonb_build_object('rev', b.rev)
              else pg_catalog.jsonb_build_object('rev', b.rev, 'board', b.board) end
  from mindboard_private.boards b
  where p_key ~ '^[a-f0-9]{64}$' and b.board_key = p_key;
$$;

create or replace function public.mindboard_read(p_key text)
returns jsonb language sql stable security definer set search_path = '' as $$
  select public.mindboard_read(p_key, null::bigint);
$$;

create or replace function public.mindboard_write(p_key text, p_expected bigint, p_board jsonb)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare v_rev bigint;
begin
  if p_key is null or p_key !~ '^[a-f0-9]{64}$' or p_expected is null or p_expected < -1
     or p_board is null or pg_catalog.jsonb_typeof(p_board) is distinct from 'object'
     or pg_catalog.jsonb_typeof(p_board->'groups') is distinct from 'array'
     or pg_catalog.jsonb_typeof(p_board->'title') is distinct from 'string'
     or pg_catalog.octet_length(p_board::text) > 1250000 then
    raise exception 'Invalid board';
  end if;
  if p_expected = -1 then
    insert into mindboard_private.boards(board_key,board)
    values(p_key,p_board) on conflict (board_key) do nothing returning rev into v_rev;
  else
    update mindboard_private.boards set board=p_board, rev=rev+1, updated_at=pg_catalog.now()
    where board_key=p_key and rev=p_expected returning rev into v_rev;
  end if;
  return pg_catalog.jsonb_build_object('ok',v_rev is not null,'rev',v_rev);
end;
$$;
revoke all on function public.mindboard_read(text) from public, anon, authenticated;
revoke all on function public.mindboard_read(text,bigint) from public, anon, authenticated;
revoke all on function public.mindboard_write(text,bigint,jsonb) from public, anon, authenticated;
grant execute on function public.mindboard_read(text) to anon, authenticated;
grant execute on function public.mindboard_read(text,bigint) to anon, authenticated;
grant execute on function public.mindboard_write(text,bigint,jsonb) to anon, authenticated;

notify pgrst, 'reload schema';
commit;
