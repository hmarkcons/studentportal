"use server";

import { getStaffSession } from "@/lib/auth/session";
import { hasRole } from "@/lib/auth/roles";

type Result = { success: boolean; shown: boolean; message: string } | { error: string };

/**
 * "Show to the student" under a student's Gmail login (0368): a Super Admin
 * puts it on the student's Dashboard and Logins page, or takes it off. The
 * database refuses anyone else too (set_gmail_shown_to_student).
 *
 * encrypted_credentials is not audited, so a note on the student's timeline
 * says who did it. Nothing is revalidated: the switch shows what it saved, and
 * the student's pages read the login afresh on every visit.
 */
export async function setGmailShown(studentId: string, shown: boolean): Promise<Result> {
  const { supabase, staff } = await getStaffSession();
  if (!staff) return { error: "You are signed out — reload the page." };
  if (!hasRole(staff, "super_admin")) return { error: "Only a Super Admin can show or hide a student's Gmail login." };

  const { data, error } = await supabase.rpc("set_gmail_shown_to_student", { p_student: studentId, p_shown: shown });
  if (error) return { error: error.message };
  const now = data === true;

  await supabase.from("messages").insert({
    entity_type: "student",
    entity_id: studentId,
    channel: "internal_note",
    direction: "outbound",
    body: now ? "Showed the student their Gmail login on their portal." : "Hid the student's Gmail login from their portal.",
    sent_by: staff.id,
    delivery_status: "sent",
  });
  return { success: true, shown: now, message: now ? "Shown to the student." : "Hidden from the student." };
}
