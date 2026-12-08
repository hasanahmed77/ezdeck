-- G-03: count presentations, privately. One row each time present mode opens a file: which folder
-- and file, and when. Nothing about who: no IP, no visitor id, no user agent.
-- Written and read only by the server (service role), after its own checks; visitors and owners
-- can't see or forge counts.

create table public.presentation_opens (
  id bigint generated always as identity primary key,
  folder_id uuid not null references public.folders (id) on delete cascade,
  file_id uuid references public.files (id) on delete set null,
  opened_at timestamptz not null default now()
);

comment on table public.presentation_opens is
  'One row per presentation opened (G-03). No visitor data. Service role only.';

create index presentation_opens_opened_at_idx on public.presentation_opens (opened_at);
create index presentation_opens_folder_idx on public.presentation_opens (folder_id);

alter table public.presentation_opens enable row level security;
-- No policies: with RLS on and no grants, only the service role can read or write.
revoke all on public.presentation_opens from anon, authenticated;
