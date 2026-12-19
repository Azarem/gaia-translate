-- The chosen text of every string in one language, so the string list can preview it
-- (and say "Unmapped" where the language has no variant). One row per string: the selected
-- variant when the string has one, otherwise the highest-rated active variant.

create function public.language_previews(p_game text, p_code text) returns jsonb
language sql stable security definer set search_path = '' as $$
  select coalesce(jsonb_object_agg(q.string_key, q.text), '{}'::jsonb)
  from (
    select distinct on (v.string_key) v.string_key, v.text
    from public.variants v
    join public.languages l on l.id = v.language_id
    join public.games g on g.id = l.game_id
    left join public.string_state s on s.language_id = l.id and s.string_key = v.string_key
    where g.slug = p_game and l.code = lower(p_code) and l.status <> 'archived'
      and public.can_view_language(l.id) and v.status = 'active'
      and (s.selected_variant_id is null or v.id = s.selected_variant_id)
    order by v.string_key, (v.id = s.selected_variant_id) desc, v.wilson desc, v.net desc, v.created_at
  ) q;
$$;

grant execute on function public.language_previews(text, text) to anon, authenticated;
