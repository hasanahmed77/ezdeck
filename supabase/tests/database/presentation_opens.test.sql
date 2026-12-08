-- G-03: presentation counts are server-only. Rolls back.
begin;
create extension if not exists pgtap with schema extensions;
select plan(5);

insert into auth.users (id, email) values ('e5e5e5e5-0000-4000-8000-000000000005', 'eve@test.local');
insert into public.profiles (id, username) values ('e5e5e5e5-0000-4000-8000-000000000005', 'eve-opens-test');
insert into public.folders (id, owner_id, slug) values
  ('e5e5e5e5-1111-4000-8000-000000000005', 'e5e5e5e5-0000-4000-8000-000000000005', 'talk');
insert into public.presentation_opens (folder_id) values ('e5e5e5e5-1111-4000-8000-000000000005');

select hasnt_column('public', 'presentation_opens', 'ip_hash', 'No visitor data is stored with an open');

set local role anon;
select throws_ok(
  $$ insert into public.presentation_opens (folder_id) values ('e5e5e5e5-1111-4000-8000-000000000005') $$,
  '42501', null, 'Visitors cannot record opens directly'
);
select throws_ok($$ select count(*) from public.presentation_opens $$, '42501', null, 'Visitors cannot read counts');

reset role;
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"e5e5e5e5-0000-4000-8000-000000000005","role":"authenticated"}', true);
select throws_ok($$ select count(*) from public.presentation_opens $$, '42501', null, 'Not even the folder owner can read raw opens');

reset role;
delete from public.folders where id = 'e5e5e5e5-1111-4000-8000-000000000005';
select is(
  (select count(*)::int from public.presentation_opens where folder_id = 'e5e5e5e5-1111-4000-8000-000000000005'),
  0, 'Deleting a folder deletes its opens'
);

select * from finish();
rollback;
