-- Local development data (never run against production). Signs in via the Inbucket mailbox at http://127.0.0.1:54324.
-- Users: alice@example.test (owner), bob@example.test (contributor), carol@example.test (admin).

-- GoTrue cannot read users whose token columns are NULL ("Database error loading user"), so they are set to ''.
insert into auth.users (id, instance_id, aud, role, email, email_confirmed_at, raw_user_meta_data, raw_app_meta_data, created_at, updated_at,
  confirmation_token, recovery_token, email_change, email_change_token_new, email_change_token_current, phone_change, phone_change_token, reauthentication_token)
values
  ('11111111-1111-1111-1111-111111111111', '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', 'alice@example.test', now(), '{"name":"Alice"}', '{"provider":"email","providers":["email"]}', now(), now(), '', '', '', '', '', '', '', ''),
  ('22222222-2222-2222-2222-222222222222', '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', 'bob@example.test', now(), '{"name":"Bob"}', '{"provider":"email","providers":["email"]}', now(), now(), '', '', '', '', '', '', '', ''),
  ('33333333-3333-3333-3333-333333333333', '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', 'carol@example.test', now(), '{"name":"Carol"}', '{"provider":"email","providers":["email"]}', now(), now(), '', '', '', '', '', '', '', '')
on conflict (id) do nothing;

insert into auth.identities (id, user_id, provider_id, provider, identity_data, last_sign_in_at, created_at, updated_at)
select gen_random_uuid(), u.id, u.id::text, 'email', jsonb_build_object('sub', u.id::text, 'email', u.email, 'email_verified', true), now(), now(), now()
from auth.users u where u.id in ('11111111-1111-1111-1111-111111111111', '22222222-2222-2222-2222-222222222222', '33333333-3333-3333-3333-333333333333')
on conflict do nothing;

update public.profiles set role = 'admin' where id = '33333333-3333-3333-3333-333333333333';
update public.profile_settings set onboarded = true;
