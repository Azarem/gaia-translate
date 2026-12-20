-- Language codes become unique URL slugs that the creator picks ("gaialabs", "north-america", "pt-br-casual"):
-- several sets can translate into the same language with different wording, so the code no longer names the
-- language. The language itself moves to `locale` (a BCP 47 tag such as en, ja, pt-br), which picks the game font.
alter table public.languages drop constraint languages_code_check;

-- Lower-case letters and digits in hyphen-separated words, 2-40 characters. Codes are also module folder names
-- (modules/lang-<code>), so nothing else is allowed.
create function public.is_language_slug(p_code text) returns boolean
language sql immutable as $$
  select p_code ~ '^[a-z0-9]+(-[a-z0-9]+)*$' and char_length(p_code) between 2 and 40;
$$;

alter table public.languages add constraint languages_code_check check (public.is_language_slug(code));
alter table public.languages add column locale text not null default 'en' check (locale ~ '^[a-z]{2,3}(-[a-z0-9]{2,8})*$');

-- Existing sets: the old codes were language tags, so they are the locale.
update public.languages set locale = code where code ~ '^[a-z]{2,3}(-[a-z0-9]{2,8})*$';
-- Seeded sets get descriptive slugs.
update public.languages set code = 'north-america', locale = 'en' where id = '55555555-5555-5555-5555-555555555555';
update public.languages set code = 'japan', locale = 'ja' where id = '66666666-6666-6666-6666-666666666666';
update public.languages l set code = 'gaialabs', locale = 'en', publish_target = coalesce(l.publish_target, 'lang-gaialabs')
from public.games g
where g.id = l.game_id and g.slug = 'robotrek' and l.code = 'en' and l.owner_id = '00000000-0000-0000-0000-000000000001'
  and not exists (select 1 from public.languages x where x.game_id = l.game_id and x.code = 'gaialabs');

-- Whether a code is free for a new set of this game. Private sets count too, so it answers without showing them.
create function public.language_code_available(p_game text, p_code text) returns boolean
language sql stable security definer set search_path = '' as $$
  select public.is_language_slug(lower(btrim(p_code))) and not exists (
    select 1 from public.languages l join public.games g on g.id = l.game_id
    where g.slug = p_game and l.code = lower(btrim(p_code))
  );
$$;
revoke all on function public.language_code_available(text, text) from public;
grant execute on function public.language_code_available(text, text) to anon, authenticated;

drop function public.create_language(text, text, text, text, text, uuid);
create function public.create_language(
  p_game text, p_code text, p_name text, p_native_name text default null, p_description text default '', p_fallback uuid default null,
  p_locale text default 'en'
) returns uuid
language plpgsql security definer set search_path = '' as $$
declare
  v_game uuid;
  v_id uuid;
  v_code text := lower(btrim(p_code));
  v_name text := btrim(p_name);
  v_locale text := lower(btrim(coalesce(p_locale, 'en')));
begin
  if auth.uid() is null then
    raise exception 'not_authenticated' using errcode = '28000';
  end if;
  if public.is_banned() then
    raise exception 'banned' using errcode = '42501';
  end if;
  select id into v_game from public.games where slug = p_game;
  if v_game is null then
    raise exception 'unknown_game';
  end if;
  if not public.is_language_slug(v_code) then
    raise exception 'invalid_code';
  end if;
  if v_locale !~ '^[a-z]{2,3}(-[a-z0-9]{2,8})*$' then
    raise exception 'invalid_locale';
  end if;
  if char_length(v_name) not between 2 and 60 then
    raise exception 'invalid_name';
  end if;
  if not public.is_admin() and (
    select count(*) from public.languages where owner_id = auth.uid() and status <> 'archived'
  ) >= 3 then
    raise exception 'language_limit';
  end if;
  perform public.check_rate_limit('create_language', 5, interval '1 day');
  if exists (select 1 from public.languages where game_id = v_game and code = v_code) then
    raise exception 'code_taken';
  end if;
  if exists (select 1 from public.languages where game_id = v_game and lower(name) = lower(v_name)) then
    raise exception 'name_taken';
  end if;
  if p_fallback is not null and not exists (select 1 from public.languages where id = p_fallback and game_id = v_game and public.can_view_language(id)) then
    raise exception 'invalid_fallback';
  end if;
  insert into public.languages (game_id, code, locale, name, native_name, description, owner_id, fallback_language_id, publish_target)
  values (v_game, v_code, v_locale, v_name, nullif(btrim(p_native_name), ''), coalesce(p_description, ''), auth.uid(), p_fallback, 'lang-' || v_code)
  returning id into v_id;
  insert into public.language_members (language_id, user_id, role) values (v_id, auth.uid(), 'owner');
  perform public.log_activity(v_id, 'language_created', jsonb_build_object('code', v_code, 'locale', v_locale, 'name', v_name));
  return v_id;
end;
$$;
revoke all on function public.create_language(text, text, text, text, text, uuid, text) from public, anon, authenticated;
grant execute on function public.create_language(text, text, text, text, text, uuid, text) to authenticated;

create or replace function public.list_languages(p_game text) returns jsonb
language sql stable security definer set search_path = '' as $$
  select coalesce(jsonb_agg(card order by (card ->> 'base')::boolean desc, (card ->> 'sort_order')::integer, card ->> 'name'), '[]'::jsonb)
  from (
    select jsonb_build_object(
      'id', l.id, 'code', l.code, 'locale', l.locale, 'name', l.name, 'native_name', l.native_name, 'description', l.description,
      'status', l.status, 'visibility', l.visibility, 'publish_target', l.publish_target,
      'base', l.base, 'sort_order', l.sort_order,
      'updated_at', l.updated_at, 'last_published_at', l.last_published_at,
      'owner', case when o.id is null then null else jsonb_build_object('handle', o.handle, 'display_name', o.display_name, 'avatar_url', o.avatar_url) end,
      'my_role', public.member_role(l.id),
      'total', (select count(*) from public.catalog_strings c where c.game_id = l.game_id),
      'with_variants', (select count(*) from public.string_state s where s.language_id = l.id and s.variant_count > 0),
      'selected', (select count(*) from public.string_state s where s.language_id = l.id and s.selected_variant_id is not null),
      'contributors', (select count(distinct v.author_id) from public.variants v where v.language_id = l.id and v.status = 'active')
    ) as card
    from public.languages l
    join public.games g on g.id = l.game_id and g.slug = p_game
    left join public.profiles o on o.id = l.owner_id
    where (l.visibility = 'public' and l.status <> 'archived') or public.member_role(l.id) is not null or public.is_admin()
  ) q;
$$;

create or replace function public.string_board(p_game text, p_key text) returns jsonb
language sql stable security definer set search_path = '' as $$
  select coalesce(jsonb_agg(card order by (card ->> 'base')::boolean desc, (card ->> 'sort_order')::integer, card ->> 'name'), '[]'::jsonb)
  from (
    select jsonb_build_object(
      'id', l.id, 'code', l.code, 'locale', l.locale, 'name', l.name, 'native_name', l.native_name,
      'base', l.base, 'sort_order', l.sort_order, 'status', l.status,
      'variant', case when v.id is null then null else jsonb_build_object(
        'id', v.id, 'text', v.text, 'up', v.up, 'down', v.down, 'wilson', v.wilson,
        'updated_at', v.updated_at, 'selected', s.selected_variant_id = v.id,
        'author', coalesce(p.display_name, v.credit), 'handle', p.handle
      ) end
    ) as card
    from public.languages l
    join public.games g on g.id = l.game_id and g.slug = p_game
    left join public.string_state s on s.language_id = l.id and s.string_key = upper(p_key)
    left join lateral (
      select v.* from public.variants v
      where v.language_id = l.id and v.string_key = upper(p_key) and v.status = 'active'
        and (s.selected_variant_id is null or v.id = s.selected_variant_id)
      order by (v.id = s.selected_variant_id) desc, v.wilson desc, v.net desc, v.created_at
      limit 1
    ) v on true
    left join public.profiles p on p.id = v.author_id
    where public.can_view_language(l.id)
      and exists (select 1 from public.catalog_strings c where c.game_id = g.id and c.key = upper(p_key))
  ) q;
$$;
