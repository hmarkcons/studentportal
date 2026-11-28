-- A student's Gmail login is hidden from them until a Super Admin shows it
-- (0368).
--
-- The office opens a Gmail account for each student and runs it: every
-- university and visa portal sends its codes and resets there. Since 0333 the
-- student has seen its username and password on their Dashboard and Logins
-- page. Now they see it only once a Super Admin ticks "Show to the student"
-- under the Gmail login in the student's Portal credentials. Every other
-- login is shown to the student as before.
--
-- 1. encrypted_credentials.shown_to_student, false on every row: each Gmail
--    login saved today is hidden from the moment this runs, a new one starts
--    hidden, and saving over one keeps what it was (store_credential's upsert
--    does not name the column). It is read only for Gmail.
-- 2. student_sees_credential(type, shown): that rule, in one place.
-- 3. my_logins() leaves a hidden Gmail out, and read_credential() answers the
--    student as if none were saved, so the API gives them nothing their pages
--    do not. Staff read it as before.
-- 4. gmail_shown_to_student(student): for staff who can see the student,
--    null when no Gmail is saved, else whether it is shown.
-- 5. set_gmail_shown_to_student(student, shown): a Super Admin only.
--
-- encrypted_credentials is in audit_excluded() (credentials), so who showed or
-- hid it is recorded as a note on the student's timeline by the action.

do $$
begin
  if to_regprocedure('public.my_logins()') is null
     or to_regprocedure('public.read_credential(text, uuid, text)') is null
     or to_regprocedure('public.resolve_credential_student_id(text, uuid)') is null
     or to_regprocedure('public.staff_can_view_student(uuid)') is null
     or to_regprocedure('public.is_own_student(uuid)') is null
     or to_regprocedure('public.is_super_admin()') is null then
    raise exception '0368: a function this builds on is missing';
  end if;
end $$;

-- 1 ------------------------------------------------------------ the switch
alter table public.encrypted_credentials
  add column shown_to_student boolean not null default false;

comment on column public.encrypted_credentials.shown_to_student is
  'Whether the student sees this login on their own pages (0368). Read only for gmail, which is hidden until a Super Admin shows it; every other login is always shown. See student_sees_credential().';

-- 2 -------------------------------------------------------------- the rule
create or replace function public.student_sees_credential(p_credential_type text, p_shown boolean)
returns boolean
language sql
immutable
as $$
  select p_credential_type <> 'gmail' or coalesce(p_shown, false);
$$;

-- 3 ------------------------------------------------------- what they read
create or replace function public.my_logins()
returns table (owner_type text, owner_id uuid, credential_type text, university text, plaintext text, updated_at timestamptz)
language plpgsql
security definer
stable
set search_path = public
as $$
declare
  v_key text;
begin
  select decrypted_secret into v_key from vault.decrypted_secrets where name = 'credential_encryption_key';
  return query
    with mine as (
      select l.id from public.leads l where l.auth_user_id = auth.uid()
    )
    select c.owner_type, c.owner_id, c.credential_type, null::text, extensions.pgp_sym_decrypt(c.encrypted_value, v_key), c.updated_at
    from public.encrypted_credentials c
    where c.owner_type = 'student' and c.owner_id in (select id from mine) and c.credential_type <> 'portal_login'
      and public.student_sees_credential(c.credential_type, c.shown_to_student)
    union all
    select c.owner_type, c.owner_id, c.credential_type, u.name, extensions.pgp_sym_decrypt(c.encrypted_value, v_key), c.updated_at
    from public.encrypted_credentials c
    join public.applications a on a.id = c.owner_id
    left join public.universities u on u.id = a.university_id
    where c.owner_type = 'application' and a.student_id in (select id from mine) and c.credential_type <> 'portal_login'
      and public.student_sees_credential(c.credential_type, c.shown_to_student);
end;
$$;

revoke all on function public.my_logins() from public, anon;
grant execute on function public.my_logins() to authenticated;

-- read_credential as 0012 made it, but the student reads only what their own
-- pages would show them.
create or replace function read_credential(
  p_owner_type text, p_owner_id uuid, p_credential_type text
) returns text
language plpgsql security definer as $$
declare
  v_student_id uuid;
  v_staff boolean;
  v_key text;
  v_val bytea;
  v_shown boolean;
begin
  v_student_id := resolve_credential_student_id(p_owner_type, p_owner_id);
  v_staff := staff_can_view_student(v_student_id);
  if not (v_staff or is_own_student(v_student_id)) then
    raise exception 'not authorized';
  end if;

  select encrypted_value, shown_to_student into v_val, v_shown from encrypted_credentials
    where owner_type = p_owner_type and owner_id = p_owner_id and credential_type = p_credential_type;
  if v_val is null then
    return null;
  end if;
  if not v_staff and not student_sees_credential(p_credential_type, v_shown) then
    return null;
  end if;

  select decrypted_secret into v_key from vault.decrypted_secrets where name = 'credential_encryption_key';
  return pgp_sym_decrypt(v_val, v_key);
end;
$$;

-- 4 ------------------------------------------------------ staff read it
create or replace function public.gmail_shown_to_student(p_student uuid)
returns boolean
language plpgsql
security definer
stable
set search_path = public
as $$
begin
  if not public.staff_can_view_student(p_student) then
    raise exception 'not authorized';
  end if;
  return (
    select c.shown_to_student from public.encrypted_credentials c
    where c.owner_type = 'student' and c.owner_id = p_student and c.credential_type = 'gmail'
  );
end;
$$;

revoke all on function public.gmail_shown_to_student(uuid) from public, anon;
grant execute on function public.gmail_shown_to_student(uuid) to authenticated;

-- 5 ------------------------------------------------ a Super Admin sets it
-- updated_at is left alone: it is when the login itself last changed, which
-- the student is shown under it.
create or replace function public.set_gmail_shown_to_student(p_student uuid, p_shown boolean)
returns boolean
language plpgsql
security definer
set search_path = public
as $$
declare
  v_shown boolean;
begin
  if not public.is_super_admin() then
    raise exception 'Only a Super Admin can show or hide a student''s Gmail login.';
  end if;
  update public.encrypted_credentials c
    set shown_to_student = coalesce(p_shown, false)
    where c.owner_type = 'student' and c.owner_id = p_student and c.credential_type = 'gmail'
    returning c.shown_to_student into v_shown;
  if not found then
    raise exception 'No Gmail login is saved for this student yet. Save it first.';
  end if;
  return v_shown;
end;
$$;

revoke all on function public.set_gmail_shown_to_student(uuid, boolean) from public, anon;
grant execute on function public.set_gmail_shown_to_student(uuid, boolean) to authenticated;

-- Every Gmail login is hidden now.
do $$
begin
  if exists (select 1 from public.encrypted_credentials where credential_type = 'gmail' and shown_to_student) then
    raise exception '0368: a Gmail login is still shown to its student';
  end if;
end $$;
