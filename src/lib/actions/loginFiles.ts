"use server";

import { revalidatePath } from "next/cache";
import { getStaffSession } from "@/lib/auth/session";
import { createAdminClient } from "@/lib/supabase/admin";
import { uploadedFiles } from "@/lib/stagedUpload";
import { sanitizeFilename, validateDocumentFile } from "@/lib/documentUpload";
import { removeStorageFiles } from "@/lib/fileTrash";
import { credentialLabel, PORTAL_LOGIN } from "@/lib/studentCredentials";
import { scholarshipPortalLabel } from "@/lib/scholarshipPortal";
import { loginAnchor } from "@/lib/studentLogins";
import { LOGIN_FILES_BUCKET, MAX_LOGIN_FILES_AT_ONCE, loginFileAlert, loginFilePath, type LoginOwnerType } from "@/lib/loginFiles";

// Files kept with a student's login (0369). Whoever may save the login may
// attach, show and remove its files — the database's own test
// (staff_can_view_student), as for the login itself; a refusal there is said
// here, never reported as done.

type Result = { success: true; message: string } | { error: string };

const REFUSED = "You can't change this student's logins.";
const GONE = "That file is no longer there — reload the page.";

type Supabase = Awaited<ReturnType<typeof getStaffSession>>["supabase"];

async function signedInStaff() {
  const { supabase, staff } = await getStaffSession();
  if (!staff || staff.status !== "active") return null;
  return supabase;
}

/** The student a login belongs to: the student, or the student whose application it is kept against. */
async function studentOf(supabase: Supabase, ownerType: LoginOwnerType, ownerId: string): Promise<string | null> {
  if (ownerType === "student") {
    const { data } = await supabase.from("leads").select("id").eq("id", ownerId).maybeSingle();
    return (data?.id as string | undefined) ?? null;
  }
  const { data } = await supabase.from("applications").select("student_id").eq("id", ownerId).maybeSingle();
  return (data?.student_id as string | undefined) ?? null;
}

/** Attaches one or more files to a login, each kept as a file of its own. */
export async function uploadLoginFiles(
  ownerType: LoginOwnerType,
  ownerId: string,
  credentialType: string,
  revalidateTo: string,
  _prev: unknown,
  formData: FormData
): Promise<Result> {
  const supabase = await signedInStaff();
  if (!supabase) return { error: "You are signed out — reload the page." };
  const type = credentialType.trim();
  if ((ownerType !== "student" && ownerType !== "application") || !type || type.length > 200 || type === PORTAL_LOGIN) {
    return { error: "Files can't be kept with this login." };
  }
  const studentId = await studentOf(supabase, ownerType, ownerId);
  if (!studentId) return { error: REFUSED };

  const { files, sent } = await uploadedFiles(formData, "files", { max: MAX_LOGIN_FILES_AT_ONCE });
  if (sent > MAX_LOGIN_FILES_AT_ONCE) return { error: `Attach at most ${MAX_LOGIN_FILES_AT_ONCE} files at once.` };
  if (!files.length) return { error: "Choose the files to attach." };
  if (files.length < sent) return { error: "Some of the files could not be read — choose them again." };
  for (const f of files) {
    const problem = validateDocumentFile(f, "file");
    if (problem) return { error: `${f.name}: ${problem}` };
  }

  const stored: { file: File; path: string }[] = [];
  const failed: string[] = [];
  await Promise.all(
    files.map(async (file) => {
      const path = loginFilePath(studentId, crypto.randomUUID(), sanitizeFilename(file.name));
      const { error } = await supabase.storage.from(LOGIN_FILES_BUCKET).upload(path, file, {
        contentType: file.type || "application/octet-stream",
        upsert: false,
      });
      if (error) failed.push(file.name);
      else stored.push({ file, path });
    })
  );
  // All or none: a half-attached set is harder to put right than a retry.
  // Only just uploaded and recorded nowhere, so storage's own remove is right.
  const discard = () => (stored.length ? supabase.storage.from(LOGIN_FILES_BUCKET).remove(stored.map((s) => s.path)) : null);
  if (failed.length) {
    await discard();
    return { error: `${failed.join(", ")} could not be uploaded — nothing was attached. Try again.` };
  }

  const { data: saved, error } = await supabase
    .from("login_files")
    .insert(
      stored.map(({ file, path }) => ({
        owner_type: ownerType,
        owner_id: ownerId,
        credential_type: type,
        file_path: path,
        file_name: file.name.trim().slice(0, 300) || "file",
        size_bytes: file.size,
      }))
    )
    .select("id");
  if (error || (saved?.length ?? 0) !== stored.length) {
    await discard();
    return { error: error && !/row-level security|permission denied/i.test(error.message) ? error.message : REFUSED };
  }

  revalidatePath(revalidateTo);
  const n = stored.length;
  return { success: true, message: `${n} file${n === 1 ? "" : "s"} attached — hidden from the student until shown.` };
}

/** Removes one file. Kept in the trash for 90 days, so a restore from the audit log brings it back too. */
export async function removeLoginFile(fileId: string, revalidateTo: string): Promise<Result> {
  const supabase = await signedInStaff();
  if (!supabase) return { error: "You are signed out — reload the page." };
  const { data: file } = await supabase.from("login_files").select("id, file_path").eq("id", fileId).maybeSingle();
  if (!file) return { error: GONE };
  const { data: deleted, error } = await supabase.from("login_files").delete().eq("id", fileId).select("id");
  if (error) return { error: error.message };
  if (!deleted?.length) return { error: REFUSED };
  await removeStorageFiles(supabase, LOGIN_FILES_BUCKET, [file.file_path as string]);
  revalidatePath(revalidateTo);
  return { success: true, message: "Removed." };
}

/** What the student calls the login, for their alert: "Gmail", "DSU Toscana", "Roma Tre University portal". */
async function loginName(supabase: Supabase, ownerType: string, ownerId: string, credentialType: string): Promise<string> {
  if (ownerType === "application") {
    const { data } = await supabase.from("applications").select("university:universities(name)").eq("id", ownerId).maybeSingle();
    const uni = data?.university as { name?: string | null } | { name?: string | null }[] | null | undefined;
    const name = (Array.isArray(uni) ? uni[0]?.name : uni?.name)?.trim();
    return name ? `${name} portal` : "university portal";
  }
  return scholarshipPortalLabel(credentialType) ?? credentialLabel(credentialType);
}

/** Shows one file to the student, or hides it again. Shown, the student is told. */
export async function setLoginFileShown(fileId: string, shown: boolean, revalidateTo: string): Promise<Result> {
  const supabase = await signedInStaff();
  if (!supabase) return { error: "You are signed out — reload the page." };
  const { data: file } = await supabase
    .from("login_files")
    .select("id, owner_type, owner_id, credential_type, shown_to_student")
    .eq("id", fileId)
    .maybeSingle();
  if (!file) return { error: GONE };
  const said = shown ? "Shown to the student." : "Hidden from the student.";
  if (Boolean(file.shown_to_student) === shown) return { success: true, message: said };

  const { data: saved, error } = await supabase.from("login_files").update({ shown_to_student: shown }).eq("id", fileId).select("id");
  if (error) return { error: error.message };
  if (!saved?.length) return { error: REFUSED };
  revalidatePath(revalidateTo);
  if (!shown) return { success: true, message: said };

  // Ticked, but kept with a login the student does not see (a hidden Gmail):
  // they see it once the login is shown, and are not told before.
  const { data: visible } = await supabase.rpc("login_file_shown", {
    p_owner_type: file.owner_type,
    p_owner_id: file.owner_id,
    p_credential_type: file.credential_type,
    p_shown: true,
  });
  if (visible !== true) return { success: true, message: "Ticked — the student sees it once this login is shown to them." };

  const ownerId = file.owner_id as string;
  const credentialType = file.credential_type as string;
  const alert = loginFileAlert(await loginName(supabase, file.owner_type as string, ownerId, credentialType));
  const { error: told } = await createAdminClient().rpc("notify_login_file", {
    p_file: fileId,
    p_title: alert.title,
    p_title_many: alert.titleMany,
    p_link: `/portal/logins#${loginAnchor({ ownerId, credentialType })}`,
  });
  if (told) console.error("[loginFiles] the student's alert failed:", told.message);
  return { success: true, message: "Shown to the student — they have been told." };
}
