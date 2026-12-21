-- A language can have several owners. Every active owner has the same rights: availability, publishing target,
-- roles (including other owners) and publishing. `languages.owner_id` stays as the primary owner (shown on cards and
-- counted for the creation limit); it always points at one of the active owners.
--
-- Site admins manage every community language: they add people directly (no invitation), make anyone an owner and
-- can remove the placeholder owner of seeded sets (gaia_team on gaialabs) once a real owner exists. Base languages
-- still have no team.

-- Active owners of a language.
create function public.owner_count(p_language uuid) returns integer
language sql stable security definer set search_path = '' as $$
  select count(*)::integer from public.language_members
  where language_id = p_language and role = 'owner' and state = 'active';
$$;

-- Keeps languages.owner_id on an active owner: the earliest one when the primary owner stepped down or left.
create function public.sync_primary_owner(p_language uuid) returns void
language plpgsql security definer set search_path = '' as $$
declare
  v_owner uuid;
begin
  if exists (
    select 1 from public.languages l join public.language_members m on m.language_id = l.id and m.user_id = l.owner_id
    where l.id = p_language and m.role = 'owner' and m.state = 'active'
  ) then
    return;
  end if;
  select user_id into v_owner from public.language_members
   where language_id = p_language and role = 'owner' and state = 'active'
   order by created_at, user_id limit 1;
  if v_owner is not null then
    update public.languages set owner_id = v_owner, version = version + 1, updated_at = now() where id = p_language;
  end if;
end;
$$;

-- Owners and admins may grant or change the owner and maintainer roles.
create function public.can_own_language(p_language uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select not exists (select 1 from public.languages l where l.id = p_language and l.base)
    and (coalesce(public.member_role(p_language) = 'owner', false) or public.is_admin());
$$;

revoke all on function public.owner_count(uuid), public.sync_primary_owner(uuid), public.can_own_language(uuid) from public, anon, authenticated;
grant execute on function public.can_own_language(uuid) to anon, authenticated;

-- Invites someone (or, for an admin, adds them right away). Owners can invite further owners.
create or replace function public.invite_member(p_language uuid, p_handle text, p_role text) returns void
language plpgsql security definer set search_path = '' as $$
declare
  v_user uuid;
  v_lang public.languages;
  v_direct boolean := public.is_admin();
begin
  if not public.can_manage_language(p_language) then
    raise exception 'forbidden' using errcode = '42501';
  end if;
  if p_role not in ('owner', 'maintainer', 'contributor', 'viewer') then
    raise exception 'invalid_role';
  end if;
  if p_role in ('owner', 'maintainer') and not public.can_own_language(p_language) then
    raise exception 'forbidden' using errcode = '42501';
  end if;
  select id into v_user from public.profiles where handle = lower(btrim(ltrim(btrim(p_handle), '@'))) and deleted_at is null;
  if v_user is null then
    raise exception 'user_not_found';
  end if;
  select * into v_lang from public.languages where id = p_language;
  if exists (select 1 from public.language_members where language_id = p_language and user_id = v_user and state = 'active') then
    raise exception 'already_member';
  end if;
  perform public.check_rate_limit('invite', 30, interval '1 day');
  insert into public.language_members (language_id, user_id, role, state, invited_by)
  values (p_language, v_user, p_role, case when v_direct then 'active' else 'invited' end, auth.uid())
  on conflict (language_id, user_id) do update set role = excluded.role, state = excluded.state, invited_by = excluded.invited_by;
  if v_direct then
    perform public.log_activity(p_language, 'member_joined', jsonb_build_object('user_id', v_user));
    perform public.notify_user(v_user, 'language_added', jsonb_build_object('language_id', p_language, 'name', v_lang.name, 'role', p_role));
  else
    perform public.notify_user(v_user, 'language_invite', jsonb_build_object('language_id', p_language, 'name', v_lang.name, 'role', p_role));
  end if;
end;
$$;

-- Owners (and admins) change any role, owners included, as long as one active owner remains.
create or replace function public.set_member_role(p_language uuid, p_user uuid, p_role text) returns void
language plpgsql security definer set search_path = '' as $$
declare
  v_member public.language_members;
begin
  if not public.can_own_language(p_language) then
    raise exception 'forbidden' using errcode = '42501';
  end if;
  if p_role not in ('owner', 'maintainer', 'contributor', 'viewer') then
    raise exception 'invalid_role';
  end if;
  select * into v_member from public.language_members where language_id = p_language and user_id = p_user for update;
  if not found then
    raise exception 'not_found';
  end if;
  if v_member.role = 'owner' and p_role <> 'owner' and v_member.state = 'active' and public.owner_count(p_language) <= 1 then
    raise exception 'last_owner';
  end if;
  update public.language_members set role = p_role where language_id = p_language and user_id = p_user;
  perform public.sync_primary_owner(p_language);
end;
$$;

-- Anyone may leave; managers remove others (owners only by owners or admins). The last active owner stays.
create or replace function public.remove_member(p_language uuid, p_user uuid) returns void
language plpgsql security definer set search_path = '' as $$
declare
  v_member public.language_members;
begin
  select * into v_member from public.language_members where language_id = p_language and user_id = p_user for update;
  if not found then
    raise exception 'not_found';
  end if;
  if p_user is distinct from auth.uid() then
    if not public.can_manage_language(p_language) then
      raise exception 'forbidden' using errcode = '42501';
    end if;
    if v_member.role in ('owner', 'maintainer') and not public.can_own_language(p_language) then
      raise exception 'forbidden' using errcode = '42501';
    end if;
  end if;
  if v_member.role = 'owner' and v_member.state = 'active' and public.owner_count(p_language) <= 1 then
    raise exception 'last_owner';
  end if;
  delete from public.language_members where language_id = p_language and user_id = p_user;
  perform public.sync_primary_owner(p_language);
end;
$$;

-- Hands the primary ownership to someone else; the caller stays on as a maintainer. Any owner (or admin) may do it.
create or replace function public.transfer_ownership(p_language uuid, p_handle text) returns void
language plpgsql security definer set search_path = '' as $$
declare
  v_new uuid;
  v_me uuid := auth.uid();
begin
  if not exists (select 1 from public.languages where id = p_language and not base) then
    raise exception 'not_found';
  end if;
  if not public.can_own_language(p_language) then
    raise exception 'forbidden' using errcode = '42501';
  end if;
  select id into v_new from public.profiles where handle = lower(btrim(ltrim(btrim(p_handle), '@'))) and deleted_at is null;
  if v_new is null then
    raise exception 'user_not_found';
  end if;
  insert into public.language_members (language_id, user_id, role) values (p_language, v_new, 'owner')
  on conflict (language_id, user_id) do update set role = 'owner', state = 'active';
  update public.languages set owner_id = v_new, version = version + 1, updated_at = now() where id = p_language;
  update public.language_members set role = 'maintainer'
   where language_id = p_language and user_id = v_me and v_me <> v_new and role = 'owner';
end;
$$;

-- Account deletion: co-owners carry on; otherwise the best remaining member takes over, else the set is archived.
create or replace function public.anonymize_user(p_user uuid) returns void
language plpgsql security definer set search_path = '' as $$
declare
  l record;
  v_heir uuid;
begin
  for l in
    select distinct x.id from public.languages x
    left join public.language_members m on m.language_id = x.id and m.user_id = p_user and m.role = 'owner'
    where x.owner_id = p_user or m.user_id is not null
  loop
    if not exists (
      select 1 from public.language_members m
      where m.language_id = l.id and m.user_id <> p_user and m.role = 'owner' and m.state = 'active'
    ) then
      select m.user_id into v_heir from public.language_members m
       where m.language_id = l.id and m.user_id <> p_user and m.state = 'active' and m.role in ('maintainer', 'contributor')
       order by (m.role = 'maintainer') desc, m.created_at limit 1;
      if v_heir is null then
        update public.languages set status = 'archived', visibility = 'private', updated_at = now(), version = version + 1 where id = l.id;
        continue;
      end if;
      update public.language_members set role = 'owner' where language_id = l.id and user_id = v_heir;
    end if;
    delete from public.language_members where language_id = l.id and user_id = p_user;
    perform public.sync_primary_owner(l.id);
  end loop;
  delete from public.language_members where user_id = p_user;
  delete from public.notifications where user_id = p_user;
  delete from public.xp_events where user_id = p_user;
  delete from public.rate_limit_hits where user_id = p_user;
  delete from public.profile_settings where user_id = p_user;
  update public.comments set body = '[deleted]', status = 'deleted' where author_id = p_user;
  update public.profiles set
    handle = 'former_' || substr(replace(p_user::text, '-', ''), 1, 12),
    display_name = 'Former contributor', avatar_url = null, bio = '', xp = 0, role = 'user', deleted_at = now()
  where id = p_user;
end;
$$;

-- Cards list every active owner; `owner` stays the primary one.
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
      'owners', (
        select coalesce(jsonb_agg(jsonb_build_object('handle', p.handle, 'display_name', p.display_name, 'avatar_url', p.avatar_url)
                                  order by (p.id = l.owner_id) desc, m.created_at), '[]'::jsonb)
        from public.language_members m join public.profiles p on p.id = m.user_id
        where m.language_id = l.id and m.role = 'owner' and m.state = 'active'
      ),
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
