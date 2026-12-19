-- Client RPCs, part 1: profiles, languages, membership.
-- Errors are raised as short machine ids (`forbidden`, `version_conflict`, ...) that the web app maps to messages.

-- ---------------------------------------------------------------------------
-- Profile
-- ---------------------------------------------------------------------------
create function public.my_profile() returns jsonb
language sql stable security definer set search_path = '' as $$
  select jsonb_build_object(
    'id', p.id, 'handle', p.handle, 'display_name', p.display_name, 'avatar_url', p.avatar_url, 'bio', p.bio,
    'role', p.role, 'xp', p.xp, 'banned', p.banned_at is not null, 'created_at', p.created_at,
    'settings', jsonb_build_object(
      'locale', s.locale, 'notify_prefs', s.notify_prefs, 'discord_id', s.discord_id, 'github_login', s.github_login,
      'credit_opt_in', s.credit_opt_in, 'onboarded', s.onboarded),
    'unread', (select count(*) from public.notifications n where n.user_id = p.id and n.read_at is null)
  )
  from public.profiles p join public.profile_settings s on s.user_id = p.id
  where p.id = auth.uid() and p.deleted_at is null;
$$;

-- Copies provider identifiers (Discord id for @mentions, GitHub login for commit credits) into private settings.
create function public.sync_identities() returns void
language plpgsql security definer set search_path = '' as $$
declare
  v_discord text;
  v_github text;
begin
  if auth.uid() is null then
    return;
  end if;
  select coalesce(i.identity_data ->> 'provider_id', i.identity_data ->> 'sub') into v_discord
    from auth.identities i where i.user_id = auth.uid() and i.provider = 'discord' limit 1;
  select coalesce(i.identity_data ->> 'user_name', i.identity_data ->> 'preferred_username') into v_github
    from auth.identities i where i.user_id = auth.uid() and i.provider = 'github' limit 1;
  update public.profile_settings
     set discord_id = coalesce(v_discord, discord_id), github_login = coalesce(v_github, github_login)
   where user_id = auth.uid();
end;
$$;

create function public.complete_onboarding(p_handle text, p_display_name text, p_credit boolean default true) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_handle text := lower(btrim(p_handle));
begin
  if auth.uid() is null then
    raise exception 'not_authenticated' using errcode = '28000';
  end if;
  if v_handle !~ '^[a-z0-9_]{3,24}$' then
    raise exception 'handle_invalid';
  end if;
  if char_length(btrim(p_display_name)) not between 1 and 40 then
    raise exception 'display_name_invalid';
  end if;
  if exists (select 1 from public.profiles where handle = v_handle and id <> auth.uid()) then
    raise exception 'handle_taken';
  end if;
  update public.profiles set handle = v_handle, display_name = btrim(p_display_name) where id = auth.uid();
  update public.profile_settings set onboarded = true, credit_opt_in = coalesce(p_credit, true) where user_id = auth.uid();
  return public.my_profile();
end;
$$;

create function public.update_my_settings(p_locale text default null, p_notify_prefs jsonb default null, p_credit boolean default null) returns jsonb
language plpgsql security definer set search_path = '' as $$
begin
  if auth.uid() is null then
    raise exception 'not_authenticated' using errcode = '28000';
  end if;
  update public.profile_settings
     set locale = coalesce(p_locale, locale),
         notify_prefs = coalesce(p_notify_prefs, notify_prefs),
         credit_opt_in = coalesce(p_credit, credit_opt_in)
   where user_id = auth.uid();
  return public.my_profile();
end;
$$;

-- ---------------------------------------------------------------------------
-- Languages
-- ---------------------------------------------------------------------------
create function public.create_language(
  p_game text, p_code text, p_name text, p_native_name text default null, p_description text default '', p_fallback uuid default null
) returns uuid
language plpgsql security definer set search_path = '' as $$
declare
  v_game uuid;
  v_id uuid;
  v_code text := lower(btrim(p_code));
  v_name text := btrim(p_name);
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
  if v_code !~ '^[a-z]{2,3}(-[a-z0-9]{2,8})*$' then
    raise exception 'invalid_code';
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
  insert into public.languages (game_id, code, name, native_name, description, owner_id, fallback_language_id, publish_target)
  values (v_game, v_code, v_name, nullif(btrim(p_native_name), ''), coalesce(p_description, ''), auth.uid(), p_fallback, 'lang-' || v_code)
  returning id into v_id;
  insert into public.language_members (language_id, user_id, role) values (v_id, auth.uid(), 'owner');
  perform public.log_activity(v_id, 'language_created', jsonb_build_object('code', v_code, 'name', v_name));
  return v_id;
end;
$$;

-- Re-evaluates every string of a language (after a selection policy change).
create function public.refresh_language_states(p_language uuid) returns void
language plpgsql security definer set search_path = '' as $$
declare
  r record;
begin
  for r in select string_key from public.string_state where language_id = p_language loop
    perform public.refresh_string_state(p_language, r.string_key);
  end loop;
end;
$$;

create function public.update_language(p_language uuid, p_patch jsonb, p_version integer default null) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_lang public.languages;
  v_owner boolean;
  v_policy jsonb;
  v_status text;
  v_visibility text;
  v_target text;
  v_policy_changed boolean := false;
  v_made_public boolean := false;
begin
  select * into v_lang from public.languages where id = p_language for update;
  if not found or not public.can_view_language(p_language) then
    raise exception 'not_found';
  end if;
  if not public.can_manage_language(p_language) then
    raise exception 'forbidden' using errcode = '42501';
  end if;
  if p_version is not null and p_version <> v_lang.version then
    raise exception 'version_conflict' using errcode = '40001';
  end if;
  v_owner := public.member_role(p_language) = 'owner' or public.is_admin();

  if (p_patch ? 'visibility' or p_patch ? 'status' or p_patch ? 'fallback_language_id' or p_patch ? 'publish_target') and not v_owner then
    raise exception 'forbidden' using errcode = '42501';
  end if;

  v_policy := v_lang.selection_policy;
  if p_patch ? 'selection_policy' then
    v_policy := p_patch -> 'selection_policy';
    if coalesce(v_policy ->> 'mode', '') not in ('auto', 'manual')
       or coalesce((v_policy ->> 'minNet')::integer, -1) < 0
       or coalesce((v_policy ->> 'margin')::double precision, -1) not between 0 and 1 then
      raise exception 'invalid_policy';
    end if;
    v_policy_changed := v_policy is distinct from v_lang.selection_policy;
  end if;

  v_status := coalesce(p_patch ->> 'status', v_lang.status);
  if v_status not in ('draft', 'active', 'frozen', 'archived') then
    raise exception 'invalid_status';
  end if;
  if v_lang.status = 'archived' and v_status <> 'archived' and not public.is_admin() then
    raise exception 'forbidden' using errcode = '42501';
  end if;
  v_visibility := coalesce(p_patch ->> 'visibility', v_lang.visibility);
  if v_visibility not in ('private', 'unlisted', 'public') then
    raise exception 'invalid_visibility';
  end if;
  if v_visibility = 'public' and v_lang.became_public_at is null then
    v_made_public := true;
    if v_status = 'draft' then
      v_status := 'active';
    end if;
  end if;

  v_target := v_lang.publish_target;
  if p_patch ? 'publish_target' then
    v_target := nullif(btrim(p_patch ->> 'publish_target'), '');
    if v_target is not null and v_target !~ '^[a-z0-9][a-z0-9_-]{1,40}$' then
      raise exception 'invalid_publish_target';
    end if;
    if v_target is not null and v_target <> 'lang-' || v_lang.code and not public.is_admin() then
      raise exception 'forbidden' using errcode = '42501';
    end if;
  end if;

  update public.languages set
    name = coalesce(nullif(btrim(p_patch ->> 'name'), ''), name),
    native_name = case when p_patch ? 'native_name' then nullif(btrim(p_patch ->> 'native_name'), '') else native_name end,
    description = coalesce(p_patch ->> 'description', description),
    style_guide = coalesce(p_patch ->> 'style_guide', style_guide),
    selection_policy = v_policy,
    status = v_status,
    visibility = v_visibility,
    publish_target = v_target,
    fallback_language_id = case when p_patch ? 'fallback_language_id' then nullif(p_patch ->> 'fallback_language_id', '')::uuid else fallback_language_id end,
    became_public_at = case when v_made_public then now() else became_public_at end,
    version = version + 1,
    updated_at = now()
  where id = p_language
  returning * into v_lang;

  if v_policy_changed then
    perform public.refresh_language_states(p_language);
  end if;
  if v_made_public then
    perform public.log_activity(p_language, 'language_public', jsonb_build_object('code', v_lang.code, 'name', v_lang.name));
  end if;
  if p_patch ? 'status' and v_status = 'frozen' then
    perform public.log_activity(p_language, 'language_frozen', jsonb_build_object('code', v_lang.code, 'name', v_lang.name));
  end if;
  return to_jsonb(v_lang);
end;
$$;

create function public.list_languages(p_game text) returns jsonb
language sql stable security definer set search_path = '' as $$
  select coalesce(jsonb_agg(card order by (card ->> 'selected')::integer desc, card ->> 'name'), '[]'::jsonb)
  from (
    select jsonb_build_object(
      'id', l.id, 'code', l.code, 'name', l.name, 'native_name', l.native_name, 'description', l.description,
      'status', l.status, 'visibility', l.visibility, 'publish_target', l.publish_target,
      'updated_at', l.updated_at, 'last_published_at', l.last_published_at,
      'owner', jsonb_build_object('handle', o.handle, 'display_name', o.display_name, 'avatar_url', o.avatar_url),
      'my_role', public.member_role(l.id),
      'total', (select count(*) from public.catalog_strings c where c.game_id = l.game_id),
      'with_variants', (select count(*) from public.string_state s where s.language_id = l.id and s.variant_count > 0),
      'selected', (select count(*) from public.string_state s where s.language_id = l.id and s.selected_variant_id is not null),
      'contributors', (select count(distinct v.author_id) from public.variants v where v.language_id = l.id and v.status = 'active')
    ) as card
    from public.languages l
    join public.games g on g.id = l.game_id and g.slug = p_game
    join public.profiles o on o.id = l.owner_id
    where (l.visibility = 'public' and l.status <> 'archived') or public.member_role(l.id) is not null or public.is_admin()
  ) q;
$$;

create function public.language_by_code(p_game text, p_code text) returns jsonb
language sql stable security definer set search_path = '' as $$
  select to_jsonb(l) || jsonb_build_object('my_role', public.member_role(l.id), 'game_slug', g.slug)
  from public.languages l join public.games g on g.id = l.game_id
  where g.slug = p_game and l.code = lower(p_code) and public.can_view_language(l.id);
$$;

-- ---------------------------------------------------------------------------
-- Membership
-- ---------------------------------------------------------------------------
create function public.invite_member(p_language uuid, p_handle text, p_role text) returns void
language plpgsql security definer set search_path = '' as $$
declare
  v_user uuid;
  v_lang public.languages;
begin
  if not public.can_manage_language(p_language) then
    raise exception 'forbidden' using errcode = '42501';
  end if;
  if p_role not in ('maintainer', 'contributor', 'viewer') then
    raise exception 'invalid_role';
  end if;
  if p_role = 'maintainer' and public.member_role(p_language) <> 'owner' and not public.is_admin() then
    raise exception 'forbidden' using errcode = '42501';
  end if;
  select id into v_user from public.profiles where handle = lower(btrim(p_handle)) and deleted_at is null;
  if v_user is null then
    raise exception 'user_not_found';
  end if;
  select * into v_lang from public.languages where id = p_language;
  if exists (select 1 from public.language_members where language_id = p_language and user_id = v_user and state = 'active') then
    raise exception 'already_member';
  end if;
  perform public.check_rate_limit('invite', 30, interval '1 day');
  insert into public.language_members (language_id, user_id, role, state, invited_by)
  values (p_language, v_user, p_role, 'invited', auth.uid())
  on conflict (language_id, user_id) do update set role = excluded.role, invited_by = excluded.invited_by;
  perform public.notify_user(v_user, 'language_invite', jsonb_build_object('language_id', p_language, 'name', v_lang.name, 'role', p_role));
end;
$$;

create function public.respond_invite(p_language uuid, p_accept boolean) returns void
language plpgsql security definer set search_path = '' as $$
begin
  if auth.uid() is null then
    raise exception 'not_authenticated' using errcode = '28000';
  end if;
  if not exists (select 1 from public.language_members where language_id = p_language and user_id = auth.uid() and state = 'invited') then
    raise exception 'not_found';
  end if;
  if p_accept then
    update public.language_members set state = 'active' where language_id = p_language and user_id = auth.uid();
    perform public.log_activity(p_language, 'member_joined', jsonb_build_object('user_id', auth.uid()));
  else
    delete from public.language_members where language_id = p_language and user_id = auth.uid();
  end if;
end;
$$;

create function public.set_member_role(p_language uuid, p_user uuid, p_role text) returns void
language plpgsql security definer set search_path = '' as $$
begin
  if public.member_role(p_language) <> 'owner' and not public.is_admin() then
    raise exception 'forbidden' using errcode = '42501';
  end if;
  if p_role not in ('maintainer', 'contributor', 'viewer') then
    raise exception 'invalid_role';
  end if;
  update public.language_members set role = p_role
   where language_id = p_language and user_id = p_user and role <> 'owner';
  if not found then
    raise exception 'not_found';
  end if;
end;
$$;

create function public.remove_member(p_language uuid, p_user uuid) returns void
language plpgsql security definer set search_path = '' as $$
declare
  v_role text;
begin
  select role into v_role from public.language_members where language_id = p_language and user_id = p_user;
  if v_role is null then
    raise exception 'not_found';
  end if;
  if v_role = 'owner' then
    raise exception 'owner_cannot_leave';
  end if;
  if p_user <> auth.uid() then
    if not public.can_manage_language(p_language) then
      raise exception 'forbidden' using errcode = '42501';
    end if;
    if v_role = 'maintainer' and public.member_role(p_language) <> 'owner' and not public.is_admin() then
      raise exception 'forbidden' using errcode = '42501';
    end if;
  end if;
  delete from public.language_members where language_id = p_language and user_id = p_user;
end;
$$;

create function public.transfer_ownership(p_language uuid, p_handle text) returns void
language plpgsql security definer set search_path = '' as $$
declare
  v_new uuid;
  v_old uuid;
begin
  select owner_id into v_old from public.languages where id = p_language;
  if v_old is null then
    raise exception 'not_found';
  end if;
  if v_old <> auth.uid() and not public.is_admin() then
    raise exception 'forbidden' using errcode = '42501';
  end if;
  select id into v_new from public.profiles where handle = lower(btrim(p_handle)) and deleted_at is null;
  if v_new is null then
    raise exception 'user_not_found';
  end if;
  update public.languages set owner_id = v_new, version = version + 1, updated_at = now() where id = p_language;
  insert into public.language_members (language_id, user_id, role) values (p_language, v_new, 'owner')
  on conflict (language_id, user_id) do update set role = 'owner', state = 'active';
  update public.language_members set role = 'maintainer' where language_id = p_language and user_id = v_old and v_old <> v_new;
end;
$$;

create function public.list_members(p_language uuid) returns jsonb
language sql stable security definer set search_path = '' as $$
  select coalesce(jsonb_agg(jsonb_build_object(
    'user_id', m.user_id, 'role', m.role, 'state', m.state, 'handle', p.handle, 'display_name', p.display_name,
    'avatar_url', p.avatar_url, 'xp', p.xp,
    'variants', (select count(*) from public.variants v where v.language_id = m.language_id and v.author_id = m.user_id and v.status = 'active')
  ) order by case m.role when 'owner' then 0 when 'maintainer' then 1 when 'contributor' then 2 else 3 end, p.handle), '[]'::jsonb)
  from public.language_members m join public.profiles p on p.id = m.user_id
  where m.language_id = p_language and public.can_view_language(p_language)
    and (m.state = 'active' or public.can_manage_language(p_language));
$$;

revoke all on function
  public.my_profile(), public.sync_identities(), public.complete_onboarding(text, text, boolean),
  public.update_my_settings(text, jsonb, boolean), public.create_language(text, text, text, text, text, uuid),
  public.refresh_language_states(uuid), public.update_language(uuid, jsonb, integer), public.list_languages(text),
  public.language_by_code(text, text), public.invite_member(uuid, text, text), public.respond_invite(uuid, boolean),
  public.set_member_role(uuid, uuid, text), public.remove_member(uuid, uuid), public.transfer_ownership(uuid, text),
  public.list_members(uuid)
from public, anon, authenticated;

grant execute on function
  public.my_profile(), public.sync_identities(), public.complete_onboarding(text, text, boolean),
  public.update_my_settings(text, jsonb, boolean), public.create_language(text, text, text, text, text, uuid),
  public.update_language(uuid, jsonb, integer), public.invite_member(uuid, text, text), public.respond_invite(uuid, boolean),
  public.set_member_role(uuid, uuid, text), public.remove_member(uuid, uuid), public.transfer_ownership(uuid, text)
to authenticated;
grant execute on function public.list_languages(text), public.language_by_code(text, text), public.list_members(uuid)
to anon, authenticated;
