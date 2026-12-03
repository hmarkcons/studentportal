-- Files kept with a student's login (2026-12-03).
--
-- Wherever staff save a student's login — Portal credentials on the student
-- (Gmail, the university and visa portals, any added), each application's
-- university portal, the scholarship portals, the visa appointment portal —
-- they can attach files to it: the registration confirmation, a screenshot of
-- the account, the recovery codes. Several per login, each its own file.
--
-- Who: whoever may save that login, which is whoever may see the student
-- (store_credential's own test, staff_can_view_student). The student never
-- uploads, changes or removes one.
--
-- The student sees a file only once staff tick "Show to the student" on that
-- file, and only while they see the login itself: a Gmail login hidden from
-- them (0368) hides its files too, ticked or not. Hidden means hidden
-- everywhere they could look — the rows (RLS), the files in storage (a bucket
-- of their own, read only through a row the reader may see), and alerts (they
-- are told when a file is shown, never before).
--
-- The files live in their own private bucket, login-files, under
-- <student>/<random>/<name>: nothing that reads or lists the documents bucket
-- (a student's own folder, a partner's letters, Download all) can reach them.

do $$
begin
  if to_regprocedure('public.resolve_credential_student_id(text, uuid)') is null
     or to_regprocedure('public.staff_can_view_student(uuid)') is null
     or to_regprocedure('public.is_own_student(uuid)') is null
     or to_regprocedure('public.student_sees_credential(text, boolean)') is null then
    raise exception '0369: expects the credential functions of 0012 and 0368';
  end if;
  if to_regprocedure('public.notify(uuid, text, text, text, text, text, text, text, uuid, boolean, boolean)') is null
     or to_regprocedure('public.notify_student_user(uuid)') is null then
    raise exception '0369: expects the alerts of 0320';
  end if;
  if to_regprocedure('public.log_audit_event()') is null and not exists (select 1 from pg_proc where proname = 'log_audit_event') then
    raise exception '0369: expects the audit log of 0322';
  end if;
  if to_regprocedure('public.safe_uuid(text)') is null then
    raise exception '0369: expects safe_uuid (0047)';
  end if;
end $$;

-- 1 ------------------------------------------------------------- the table
create table if not exists public.login_files (
  id uuid primary key default gen_random_uuid(),
  -- The login it is kept with: the same three values encrypted_credentials
  -- is keyed by, so a file belongs to a login whether or not one is saved yet.
  owner_type text not null check (owner_type in ('student', 'application')),
  owner_id uuid not null,
  credential_type text not null check (credential_type <> 'portal_login' and length(btrim(credential_type)) between 1 and 200),
  -- Worked out from the owner (below), for access, and so the rows go with
  -- the student or the application.
  student_id uuid not null references public.leads (id) on delete cascade,
  application_id uuid references public.applications (id) on delete cascade,
  file_path text not null unique,
  file_name text not null check (length(btrim(file_name)) between 1 and 300),
  size_bytes bigint,
  shown_to_student boolean not null default false,
  uploaded_by uuid default auth.uid() references public.staff (id) on delete set null,
  created_at timestamptz not null default now(),
  constraint login_files_owner_check check (
    (owner_type = 'student' and owner_id = student_id and application_id is null)
    or (owner_type = 'application' and owner_id = application_id)
  )
);

comment on table public.login_files is
  'Files kept with a student''s login (0369), by the login''s owner_type/owner_id/credential_type. Hidden from the student until shown_to_student, and while the login itself is hidden from them.';

create index if not exists login_files_login_idx on public.login_files (owner_type, owner_id, credential_type);
create index if not exists login_files_student_idx on public.login_files (student_id);
create index if not exists login_files_application_idx on public.login_files (application_id) where application_id is not null;

-- The student (and the application) from the login's owner — never taken
-- from the caller. Once filed, only shown_to_student changes (the grants
-- below), so nothing re-derives on update.
create or replace function public.login_files_owner() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  new.student_id := resolve_credential_student_id(new.owner_type, new.owner_id);
  if new.student_id is null then
    raise exception 'That login''s student or application was not found.';
  end if;
  new.application_id := case when new.owner_type = 'application' then new.owner_id end;
  return new;
end;
$$;

drop trigger if exists trg_login_files_owner on public.login_files;
create trigger trg_login_files_owner before insert on public.login_files
  for each row execute function public.login_files_owner();

-- 2 ----------------------------------------------------------- the rule
-- Whether the student sees a file: ticked, and kept with a login they see.
-- Security definer because a student cannot read encrypted_credentials, and
-- answers only yes or no.
create or replace function public.login_file_shown(p_owner_type text, p_owner_id uuid, p_credential_type text, p_shown boolean)
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select coalesce(p_shown, false)
    and p_credential_type <> 'portal_login'
    and public.student_sees_credential(
      p_credential_type,
      (select c.shown_to_student from public.encrypted_credentials c
        where c.owner_type = p_owner_type and c.owner_id = p_owner_id and c.credential_type = p_credential_type)
    );
$$;

revoke all on function public.login_file_shown(text, uuid, text, boolean) from public, anon;
grant execute on function public.login_file_shown(text, uuid, text, boolean) to authenticated;

-- 3 ------------------------------------------------------- who reads, who writes
alter table public.login_files enable row level security;

drop policy if exists login_files_select on public.login_files;
create policy login_files_select on public.login_files for select
  using (
    staff_can_view_student(student_id)
    or (is_own_student(student_id) and login_file_shown(owner_type, owner_id, credential_type, shown_to_student))
  );

drop policy if exists login_files_insert on public.login_files;
create policy login_files_insert on public.login_files for insert
  with check (staff_can_view_student(student_id) and uploaded_by = (select auth.uid()));

drop policy if exists login_files_update on public.login_files;
create policy login_files_update on public.login_files for update
  using (staff_can_view_student(student_id))
  with check (staff_can_view_student(student_id));

drop policy if exists login_files_delete on public.login_files;
create policy login_files_delete on public.login_files for delete
  using (staff_can_view_student(student_id));

revoke all on public.login_files from anon;
revoke update on public.login_files from authenticated;
grant select, insert, delete on public.login_files to authenticated;
grant update (shown_to_student) on public.login_files to authenticated;

-- Audited (0322), so a file removed by mistake can be restored from the
-- audit log; removeStorageFiles keeps the file itself for 90 days.
drop trigger if exists trg_audit_login_files on public.login_files;
create trigger trg_audit_login_files after insert or update or delete on public.login_files
  for each row execute function public.log_audit_event('id');

-- 4 ------------------------------------------------------- the files themselves
insert into storage.buckets (id, name, public, file_size_limit)
values ('login-files', 'login-files', false, 5242880)
on conflict (id) do update set public = false, file_size_limit = excluded.file_size_limit;

-- Staff who may see the student file, open and remove under the student's
-- folder. trash/ (fileTrash.ts) is no student's folder, so nobody reaches it.
drop policy if exists "login_files_storage_staff_select" on storage.objects;
create policy "login_files_storage_staff_select" on storage.objects for select
  using (bucket_id = 'login-files' and staff_can_view_student(safe_uuid((storage.foldername(name))[1])));

drop policy if exists "login_files_storage_staff_insert" on storage.objects;
create policy "login_files_storage_staff_insert" on storage.objects for insert
  with check (bucket_id = 'login-files' and staff_can_view_student(safe_uuid((storage.foldername(name))[1])));

drop policy if exists "login_files_storage_staff_delete" on storage.objects;
create policy "login_files_storage_staff_delete" on storage.objects for delete
  using (bucket_id = 'login-files' and staff_can_view_student(safe_uuid((storage.foldername(name))[1])));

-- The student opens a file only through a row of theirs that is shown to them.
drop policy if exists "login_files_storage_student_select" on storage.objects;
create policy "login_files_storage_student_select" on storage.objects for select
  using (
    bucket_id = 'login-files'
    and is_own_student(safe_uuid((storage.foldername(name))[1]))
    and exists (
      select 1 from public.login_files f
      where f.file_path = storage.objects.name
        and f.student_id = safe_uuid((storage.foldername(storage.objects.name))[1])
        and public.login_file_shown(f.owner_type, f.owner_id, f.credential_type, f.shown_to_student)
    )
  );

-- 5 ------------------------------------------------------------ alerts
-- The student's alert when a file is shown to them; one unread alert per
-- login, however many are shown. The wording comes from the server, which
-- knows what the login is called. Called with the service role only.
create or replace function public.notify_login_file(p_file uuid, p_title text, p_title_many text, p_link text)
returns void
language plpgsql security definer set search_path = public as $$
declare
  v public.login_files%rowtype;
begin
  select * into v from public.login_files where id = p_file;
  if v.id is null or not public.login_file_shown(v.owner_type, v.owner_id, v.credential_type, v.shown_to_student) then
    return;
  end if;
  perform notify(
    notify_student_user(v.student_id), 'login_file', 'login_file:' || v.owner_id || ':' || v.credential_type,
    coalesce(nullif(btrim(p_title), ''), 'A file was added to one of your logins'),
    coalesce(nullif(btrim(p_title_many), ''), '{n} files were added to one of your logins'),
    'Open it from Your logins.',
    coalesce(nullif(btrim(p_link), ''), '/portal/logins'), null, v.student_id, true, true
  );
end;
$$;

revoke execute on function public.notify_login_file(uuid, text, text, text) from public, anon, authenticated;

notify pgrst, 'reload schema';
