import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import { signedUrlMap } from "@/lib/storageUrls";
import { LOGIN_FILES_BUCKET, loginFilesFromRows, type LoginFile, type LoginFileRow } from "@/lib/loginFiles";

const COLUMNS = "id, owner_type, owner_id, credential_type, file_name, file_path, shown_to_student, created_at, uploader:staff!login_files_uploaded_by_fkey(full_name)";

/**
 * The files kept with a student's logins (0369) — their own and their
 * applications' — or with one application's, signed for the page. Read
 * through the viewer's own session, so only staff who may see the student get
 * any; none on any error, as if none were kept.
 */
export async function loadLoginFiles(supabase: SupabaseClient, where: { studentId: string } | { applicationId: string }): Promise<LoginFile[]> {
  const query = supabase.from("login_files").select(COLUMNS);
  const { data, error } = await ("studentId" in where ? query.eq("student_id", where.studentId) : query.eq("application_id", where.applicationId)).order("created_at");
  if (error || !data?.length) return [];
  const rows = data as unknown as LoginFileRow[];
  const urls = await signedUrlMap(supabase, LOGIN_FILES_BUCKET, rows.map((r) => r.file_path));
  return loginFilesFromRows(rows, urls);
}
