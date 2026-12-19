-- The Discord interactions endpoint reads public data through the same RPCs as the web app, using the service role.
-- Explicit so it also works on projects whose default privileges were changed.
grant execute on function public.list_languages(text), public.get_leaderboard(uuid, text, integer) to service_role;
