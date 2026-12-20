-- Console strings (`consolestring_XXXXXX ~...~`: menus and status screens) join the catalog next to dialogue
-- strings. They use the console font, so they are checked against `settings.console.charset`, may not contain the
-- `~` delimiter, and are published as `consolestring_` lines.
alter table public.catalog_strings
  add column type text not null default 'string' check (type in ('string', 'console'));
grant select (type) on public.catalog_strings to anon, authenticated;

-- Returns null when the text is acceptable, otherwise the id of the first violated rule.
create or replace function public.validate_variant_text(p_game uuid, p_key text, p_text text) returns text
language plpgsql stable security definer set search_path = '' as $$
declare
  v_settings jsonb;
  v_ref text;
  v_type text;
  v_stripped text;
  v_charset text;
begin
  select g.settings into v_settings from public.games g where g.id = p_game;
  select c.us, c.type into v_ref, v_type from public.catalog_strings c where c.game_id = p_game and c.key = p_key;
  if v_settings is null or v_ref is null then
    return 'unknown-string';
  end if;
  if btrim(p_text) = '' then return 'empty'; end if;
  if char_length(p_text) > coalesce((v_settings ->> 'maxLength')::integer, 1500) then return 'too-long'; end if;
  if position(chr(96) in p_text) > 0 then return 'backtick'; end if;
  if v_type = 'console' and position('~' in p_text) > 0 then return 'tilde'; end if;
  if p_text ~ '[[:cntrl:]]' then return 'control-char'; end if;
  v_stripped := regexp_replace(p_text, '\[[^\[\]]*\]', '', 'g');
  if v_stripped ~ '[\[\]]' then return 'bracket'; end if;
  v_charset := case when v_type = 'console' then coalesce(v_settings -> 'console' ->> 'charset', v_settings ->> 'charset') else v_settings ->> 'charset' end;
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
