-- Base languages are the original ROM text (North America, Japan). They are fixed: no owner, no contributors,
-- and nothing about them can be edited or published. Community languages are unchanged.

alter table public.languages add column base boolean not null default false;
alter table public.languages add column sort_order integer not null default 100;
alter table public.languages alter column owner_id drop not null;
alter table public.languages add constraint languages_base_owner check (base = (owner_id is null));

-- A base language has no team, so nobody (including admins) can manage it.
create or replace function public.can_manage_language(p_language uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select not exists (select 1 from public.languages l where l.id = p_language and l.base)
    and (coalesce(public.member_role(p_language) in ('owner', 'maintainer'), false) or public.is_admin());
$$;

create or replace function public.can_contribute(p_language uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select auth.uid() is not null
    and not public.is_banned()
    and exists (
      select 1 from public.languages l
      where l.id = p_language
        and not l.base
        and l.status in ('draft', 'active')
        and (
          (l.visibility in ('public', 'unlisted') and public.member_role(l.id) is distinct from 'viewer')
          or public.member_role(l.id) in ('owner', 'maintainer', 'contributor')
        )
    );
$$;

create or replace function public.can_vote(p_language uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select auth.uid() is not null
    and not public.is_banned()
    and exists (
      select 1 from public.languages l
      where l.id = p_language
        and not l.base
        and l.status <> 'archived'
        and (
          (l.visibility in ('public', 'unlisted') and public.member_role(l.id) is distinct from 'viewer')
          or public.member_role(l.id) in ('owner', 'maintainer', 'contributor')
        )
    );
$$;

create or replace function public.list_languages(p_game text) returns jsonb
language sql stable security definer set search_path = '' as $$
  select coalesce(jsonb_agg(card order by (card ->> 'base')::boolean desc, (card ->> 'sort_order')::integer, card ->> 'name'), '[]'::jsonb)
  from (
    select jsonb_build_object(
      'id', l.id, 'code', l.code, 'name', l.name, 'native_name', l.native_name, 'description', l.description,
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

-- One card per visible language for a string: the chosen variant, or the highest rated one when none is chosen.
create function public.string_board(p_game text, p_key text) returns jsonb
language sql stable security definer set search_path = '' as $$
  select coalesce(jsonb_agg(card order by (card ->> 'base')::boolean desc, (card ->> 'sort_order')::integer, card ->> 'name'), '[]'::jsonb)
  from (
    select jsonb_build_object(
      'id', l.id, 'code', l.code, 'name', l.name, 'native_name', l.native_name,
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

revoke all on function public.string_board(text, text) from public;
grant execute on function public.string_board(text, text) to anon, authenticated;
