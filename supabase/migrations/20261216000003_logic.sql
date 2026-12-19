-- Internal logic: scoring, text validation, XP, notifications, per-string state and triggers.
-- Nothing in this file is callable by clients (EXECUTE is revoked); RPCs in 0004 wrap it.

-- ---------------------------------------------------------------------------
-- Scoring
-- ---------------------------------------------------------------------------
-- Lower bound of the Wilson score interval (95%). Mirrors packages/shared/src/score.ts.
create function public.wilson(p_up integer, p_down integer) returns double precision
language sql immutable as $$
  select case when p_up + p_down = 0 then 0::float8 else
    (
      (p_up::float8 / (p_up + p_down)) + 1.9208 / (p_up + p_down)
      - 1.96 * sqrt(((p_up::float8 / (p_up + p_down)) * (1 - p_up::float8 / (p_up + p_down)) + 0.9604 / (p_up + p_down)) / (p_up + p_down))
    ) / (1 + 3.8416 / (p_up + p_down))
  end;
$$;

-- ---------------------------------------------------------------------------
-- Rate limiting, XP, notifications, activity
-- ---------------------------------------------------------------------------
create function public.check_rate_limit(p_bucket text, p_max integer, p_window interval) returns void
language plpgsql security definer set search_path = '' as $$
declare
  n integer;
begin
  if auth.uid() is null then
    raise exception 'not_authenticated' using errcode = '28000';
  end if;
  select count(*) into n from public.rate_limit_hits
   where user_id = auth.uid() and bucket = p_bucket and at > now() - p_window;
  if n >= p_max then
    raise exception 'rate_limited' using errcode = 'P0429';
  end if;
  insert into public.rate_limit_hits (user_id, bucket) values (auth.uid(), p_bucket);
end;
$$;

create function public.award_xp(p_user uuid, p_language uuid, p_kind text, p_ref text, p_points integer) returns boolean
language plpgsql security definer set search_path = '' as $$
declare
  v_id bigint;
begin
  if p_user is null or p_points = 0 then
    return false;
  end if;
  if not exists (select 1 from public.profiles where id = p_user and deleted_at is null) then
    return false;
  end if;
  insert into public.xp_events (user_id, language_id, kind, ref, points)
  values (p_user, p_language, p_kind, p_ref, p_points)
  on conflict (user_id, kind, ref) do nothing
  returning id into v_id;
  if v_id is null then
    return false;
  end if;
  update public.profiles set xp = greatest(0, xp + p_points) where id = p_user;
  return true;
end;
$$;

create function public.notify_user(p_user uuid, p_type text, p_payload jsonb) returns void
language plpgsql security definer set search_path = '' as $$
begin
  if p_user is null or p_user = auth.uid() then
    return;
  end if;
  if not exists (
    select 1 from public.profile_settings s
    where s.user_id = p_user and coalesce((s.notify_prefs ->> 'inapp')::boolean, true)
  ) then
    return;
  end if;
  insert into public.notifications (user_id, type, payload) values (p_user, p_type, p_payload);
end;
$$;

create function public.log_activity(p_language uuid, p_type text, p_payload jsonb) returns void
language plpgsql security definer set search_path = '' as $$
declare
  v_game uuid;
begin
  select game_id into v_game from public.languages where id = p_language;
  insert into public.activity_events (game_id, language_id, actor_id, type, payload)
  values (v_game, p_language, auth.uid(), p_type, coalesce(p_payload, '{}'::jsonb));
end;
$$;

-- ---------------------------------------------------------------------------
-- Text validation (server side guard; the client runs the same rules plus layout warnings)
-- ---------------------------------------------------------------------------
create function public.string_tokens(p_text text)
returns table (ord integer, is_code boolean, body text, name text)
language sql immutable as $$
  select t.ord::integer,
         t.m[1] is not null,
         coalesce(t.m[1], t.m[2]),
         case when t.m[1] is not null then split_part(t.m[1], ':', 1) end
  from regexp_matches(p_text, '\[([^\[\]]*)\]|([^\[\]]+)', 'g') with ordinality as t(m, ord)
  order by t.ord;
$$;

create function public.code_category(p_settings jsonb, p_name text) returns text
language sql immutable as $$
  select coalesce((select c ->> 'category' from jsonb_array_elements(p_settings -> 'codes') c where c ->> 'name' = p_name limit 1), 'struct');
$$;

create function public.code_known(p_settings jsonb, p_name text) returns boolean
language sql immutable as $$
  select exists (select 1 from jsonb_array_elements(p_settings -> 'codes') c where c ->> 'name' = p_name);
$$;

-- Leading run of header codes, skipping palette/timing codes (same rule as headerOf in codec.ts), reduced to the
-- locked part: 'F' when the run starts with a window frame (which may be swapped), then the remaining header codes.
create function public.lead_header(p_settings jsonb, p_text text) returns text
language plpgsql immutable as $$
declare
  r record;
  out text := '';
  cat text;
  first boolean := true;
  frame boolean := false;
begin
  for r in select * from public.string_tokens(p_text) loop
    exit when not r.is_code;
    cat := public.code_category(p_settings, r.name);
    if cat = 'header' then
      if first and r.body ~ (p_settings -> 'lock' ->> 'frame') then
        frame := true;
      else
        out := out || '[' || r.body || ']';
      end if;
      first := false;
    elsif cat in ('style', 'timing') then
      continue;
    else
      exit;
    end if;
  end loop;
  return case when frame then 'F' else '' end || out;
end;
$$;

create function public.string_terminator(p_settings jsonb, p_text text) returns text
language plpgsql immutable as $$
declare
  r record;
begin
  for r in select * from public.string_tokens(p_text) order by ord desc loop
    if r.is_code then
      if public.code_category(p_settings, r.name) = 'end' then
        return r.body;
      end if;
    elsif btrim(r.body) <> '' then
      return null;
    end if;
  end loop;
  return null;
end;
$$;

-- Structural codes by name (codes whose arguments are free compare by name only), order independent.
create function public.locked_structure(p_settings jsonb, p_text text) returns text
language sql immutable as $$
  select coalesce(string_agg(case when (p_settings -> 'lock' -> 'freeArgs') ? t.name then t.name else t.body end, '|'
                             order by case when (p_settings -> 'lock' -> 'freeArgs') ? t.name then t.name else t.body end), '')
  from public.string_tokens(p_text) t
  where t.is_code and public.code_category(p_settings, t.name) = 'struct';
$$;

create function public.var_bodies(p_settings jsonb, p_text text) returns text[]
language sql immutable as $$
  select coalesce(array_agg(distinct t.body), '{}')
  from public.string_tokens(p_text) t
  where t.is_code and public.code_category(p_settings, t.name) = 'var';
$$;

-- Returns null when the text is acceptable, otherwise the id of the first violated rule.
create function public.validate_variant_text(p_game uuid, p_key text, p_text text) returns text
language plpgsql stable security definer set search_path = '' as $$
declare
  v_settings jsonb;
  v_ref text;
  v_stripped text;
  v_charset text;
begin
  select g.settings into v_settings from public.games g where g.id = p_game;
  select c.us into v_ref from public.catalog_strings c where c.game_id = p_game and c.key = p_key;
  if v_settings is null or v_ref is null then
    return 'unknown-string';
  end if;
  if btrim(p_text) = '' then return 'empty'; end if;
  if char_length(p_text) > coalesce((v_settings ->> 'maxLength')::integer, 1500) then return 'too-long'; end if;
  if position(chr(96) in p_text) > 0 then return 'backtick'; end if;
  if p_text ~ '[[:cntrl:]]' then return 'control-char'; end if;
  v_stripped := regexp_replace(p_text, '\[[^\[\]]*\]', '', 'g');
  if v_stripped ~ '[\[\]]' then return 'bracket'; end if;
  v_charset := v_settings ->> 'charset';
  if v_charset is not null and translate(v_stripped, v_charset, '') <> '' then return 'bad-char'; end if;
  if exists (
    select 1 from public.string_tokens(p_text) t where t.is_code and not public.code_known(v_settings, t.name)
  ) then
    return 'unknown-code';
  end if;
  if v_ref <> '' then
    if not exists (select 1 from public.string_tokens(v_ref) t where (not t.is_code and btrim(t.body) <> '')
                   or (t.is_code and public.code_category(v_settings, t.name) = 'var')) then
      return 'not-translatable';
    end if;
    if public.lead_header(v_settings, p_text) is distinct from public.lead_header(v_settings, v_ref) then return 'header-changed'; end if;
    if public.string_terminator(v_settings, p_text) is distinct from public.string_terminator(v_settings, v_ref) then return 'terminator-changed'; end if;
    if public.locked_structure(v_settings, p_text) <> public.locked_structure(v_settings, v_ref)
       or not (public.var_bodies(v_settings, p_text) <@ public.var_bodies(v_settings, v_ref)) then
      return 'codes-changed';
    end if;
  end if;
  if not exists (select 1 from public.string_tokens(p_text) t where not t.is_code and btrim(t.body) <> '')
     and not exists (select 1 from public.string_tokens(p_text) t where t.is_code and public.code_category(v_settings, t.name) = 'var') then
    return 'empty';
  end if;
  return null;
end;
$$;


-- ---------------------------------------------------------------------------
-- Winner selection and per-string state
-- ---------------------------------------------------------------------------
-- Mirrors pickWinner in packages/shared/src/score.ts.
create function public.pick_winner(p_language uuid, p_key text, p_policy jsonb) returns uuid
language plpgsql stable security definer set search_path = '' as $$
declare
  r record;
  top_id uuid;
  top_net integer;
  top_wilson double precision;
  n integer := 0;
begin
  if coalesce(p_policy ->> 'mode', 'auto') <> 'auto' then
    return null;
  end if;
  for r in
    select v.id, v.up, v.down, v.wilson
    from public.variants v
    where v.language_id = p_language and v.string_key = p_key and v.status = 'active'
    order by v.wilson desc, v.net desc, v.created_at asc
    limit 2
  loop
    n := n + 1;
    if n = 1 then
      top_id := r.id;
      top_net := r.up - r.down;
      top_wilson := r.wilson;
      if top_net < coalesce((p_policy ->> 'minNet')::integer, 3) then
        return null;
      end if;
    else
      if top_wilson - r.wilson < coalesce((p_policy ->> 'margin')::double precision, 0.05) then
        return null;
      end if;
    end if;
  end loop;
  return top_id;
end;
$$;

create function public.language_coverage(p_language uuid) returns integer
language sql stable security definer set search_path = '' as $$
  select case when total = 0 then 0 else (100 * done / total)::integer end
  from (
    select
      (select count(*) from public.catalog_strings c join public.languages l on l.game_id = c.game_id where l.id = p_language) as total,
      (select count(*) from public.string_state s where s.language_id = p_language and s.selected_variant_id is not null) as done
  ) q;
$$;

-- Side effects of a variant becoming the winner of a string (activity, XP, notification, milestones).
create function public.on_variant_selected(p_language uuid, p_key text, p_variant uuid) returns void
language plpgsql security definer set search_path = '' as $$
declare
  v_author uuid;
  v_pct integer;
  v_threshold integer;
  v_rows integer;
begin
  select author_id into v_author from public.variants where id = p_variant;
  perform public.log_activity(p_language, 'variant_selected', jsonb_build_object('key', p_key, 'variant_id', p_variant, 'author_id', v_author));
  if public.award_xp(v_author, p_language, 'winner', p_variant::text, 100) then
    perform public.notify_user(v_author, 'variant_selected', jsonb_build_object('language_id', p_language, 'key', p_key, 'variant_id', p_variant));
  end if;
  v_pct := public.language_coverage(p_language);
  foreach v_threshold in array array[25, 50, 75, 100] loop
    if v_pct >= v_threshold then
      insert into public.milestones_reached (language_id, pct) values (p_language, v_threshold) on conflict do nothing;
      get diagnostics v_rows = row_count;
      if v_rows > 0 then
        perform public.log_activity(p_language, 'milestone', jsonb_build_object('pct', v_threshold));
      end if;
    end if;
  end loop;
end;
$$;

create function public.refresh_string_state(p_language uuid, p_key text) returns void
language plpgsql security definer set search_path = '' as $$
declare
  v_lang public.languages;
  v_state public.string_state;
  v_n integer;
  v_top double precision;
  v_sel uuid;
  v_mode text;
  v_changed boolean;
begin
  select * into v_lang from public.languages where id = p_language;
  if not found then
    return;
  end if;
  insert into public.string_state (language_id, string_key, game_id)
  values (p_language, p_key, v_lang.game_id)
  on conflict (language_id, string_key) do nothing;
  select * into v_state from public.string_state where language_id = p_language and string_key = p_key for update;

  select count(*), coalesce(max(wilson), 0) into v_n, v_top
  from public.variants where language_id = p_language and string_key = p_key and status = 'active';

  v_sel := v_state.selected_variant_id;
  v_mode := v_state.selection_mode;
  if v_mode in ('manual', 'locked') and (
    v_sel is null or not exists (select 1 from public.variants where id = v_sel and status = 'active')
  ) then
    v_mode := 'auto';
    v_sel := null;
  end if;
  if v_mode = 'auto' then
    v_sel := public.pick_winner(p_language, p_key, v_lang.selection_policy);
  end if;

  v_changed := v_sel is distinct from v_state.selected_variant_id or v_mode <> v_state.selection_mode;
  update public.string_state
     set variant_count = v_n,
         top_wilson = v_top,
         selected_variant_id = v_sel,
         selection_mode = v_mode,
         version = version + case when v_changed then 1 else 0 end,
         updated_at = now()
   where language_id = p_language and string_key = p_key;

  if v_sel is not null and v_sel is distinct from v_state.selected_variant_id then
    perform public.on_variant_selected(p_language, p_key, v_sel);
  end if;
end;
$$;

-- ---------------------------------------------------------------------------
-- Triggers
-- ---------------------------------------------------------------------------
create function public.trg_variant_before_insert() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  select game_id into new.game_id from public.languages where id = new.language_id;
  return new;
end;
$$;
create trigger variants_before_insert before insert on public.variants
  for each row execute function public.trg_variant_before_insert();

-- Status changes and inserts re-evaluate the per-string state.
create function public.trg_variant_after_change() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if tg_op = 'DELETE' then
    perform public.refresh_string_state(old.language_id, old.string_key);
  else
    perform public.refresh_string_state(new.language_id, new.string_key);
  end if;
  return null;
end;
$$;
create trigger variants_after_insert after insert on public.variants
  for each row execute function public.trg_variant_after_change();
create trigger variants_after_status after update of status on public.variants
  for each row when (old.status is distinct from new.status) execute function public.trg_variant_after_change();
create trigger variants_after_delete after delete on public.variants
  for each row execute function public.trg_variant_after_change();

-- Vote counters are denormalised on the variant (and the Wilson score with them).
create function public.trg_vote_after_change() returns trigger
language plpgsql security definer set search_path = '' as $$
declare
  v_id uuid := coalesce(new.variant_id, old.variant_id);
  v_up integer;
  v_down integer;
  v_lang uuid;
  v_key text;
begin
  select count(*) filter (where value = 1), count(*) filter (where value = -1) into v_up, v_down
  from public.votes where variant_id = v_id;
  update public.variants set up = v_up, down = v_down, wilson = public.wilson(v_up, v_down), updated_at = now()
   where id = v_id
   returning language_id, string_key into v_lang, v_key;
  if v_lang is not null then
    perform public.refresh_string_state(v_lang, v_key);
  end if;
  return null;
end;
$$;
create trigger votes_after_change after insert or update or delete on public.votes
  for each row execute function public.trg_vote_after_change();

-- ---------------------------------------------------------------------------
-- Profile bootstrap on sign-up (email code or SSO)
-- ---------------------------------------------------------------------------
create function public.handle_new_user() returns trigger
language plpgsql security definer set search_path = '' as $$
declare
  v_meta jsonb := coalesce(new.raw_user_meta_data, '{}'::jsonb);
  v_base text;
  v_handle text;
  v_display text;
  v_tries integer := 0;
begin
  v_base := lower(regexp_replace(
    coalesce(nullif(v_meta ->> 'user_name', ''), nullif(v_meta ->> 'preferred_username', ''), nullif(v_meta ->> 'name', ''), nullif(split_part(coalesce(new.email, ''), '@', 1), ''), 'translator'),
    '[^a-zA-Z0-9_]+', '_', 'g'));
  v_base := trim(both '_' from v_base);
  if char_length(v_base) < 3 then
    v_base := v_base || 'user';
  end if;
  v_base := left(v_base, 20);
  v_handle := v_base;
  while exists (select 1 from public.profiles where handle = v_handle) loop
    v_tries := v_tries + 1;
    if v_tries > 25 then
      v_handle := 'user' || substr(replace(gen_random_uuid()::text, '-', ''), 1, 12);
    else
      v_handle := left(v_base, 19) || (floor(random() * 9000) + 1000)::integer::text;
      v_handle := left(v_handle, 24);
    end if;
  end loop;
  v_display := left(coalesce(nullif(v_meta ->> 'full_name', ''), nullif(v_meta ->> 'name', ''), nullif(v_meta ->> 'user_name', ''), v_handle), 40);
  insert into public.profiles (id, handle, display_name, avatar_url)
  values (new.id, v_handle, v_display, coalesce(v_meta ->> 'avatar_url', v_meta ->> 'picture'));
  insert into public.profile_settings (user_id) values (new.id);
  return new;
end;
$$;
create trigger on_auth_user_created after insert on auth.users
  for each row execute function public.handle_new_user();

-- ---------------------------------------------------------------------------
-- Lock internals down
-- ---------------------------------------------------------------------------
revoke all on function
  public.wilson(integer, integer),
  public.check_rate_limit(text, integer, interval),
  public.award_xp(uuid, uuid, text, text, integer),
  public.notify_user(uuid, text, jsonb),
  public.log_activity(uuid, text, jsonb),
  public.string_tokens(text),
  public.code_category(jsonb, text),
  public.code_known(jsonb, text),
  public.lead_header(jsonb, text),
  public.string_terminator(jsonb, text),
  public.locked_structure(jsonb, text),
  public.var_bodies(jsonb, text),
  public.validate_variant_text(uuid, text, text),
  public.pick_winner(uuid, text, jsonb),
  public.language_coverage(uuid),
  public.on_variant_selected(uuid, text, uuid),
  public.refresh_string_state(uuid, text)
from public, anon, authenticated;
grant execute on function public.wilson(integer, integer), public.validate_variant_text(uuid, text, text) to anon, authenticated;
