import writeXlsxFile from "write-excel-file/node";
import { getStaffSession } from "@/lib/auth/session";
import { hasPermission } from "@/lib/auth/permissions";
import { readAll } from "@/lib/catalogueReads";
import { levelsPresent } from "@/lib/catalogueText";
import { FEE_CURRENCIES } from "@/lib/applicationFee";
import { MANUAL_STAGES, stageLabel } from "@/lib/applicationTable";
import { isFinalizedStage } from "@/lib/finalizedStage";
import { studentChoice } from "@/lib/applicationImportSheet";
import { applicationImportWorkbook, type ProgrammeListRow } from "@/lib/applicationImportWorkbook";
import { XLSX } from "@/lib/leadWorkbook";

/**
 * The applications import template (Download Excel sample): the Applications
 * page's, where each row names its student, or with ?student= one student's,
 * where every row is theirs and there is no student column.
 *
 * Built on the server because its lists are live: the students are the ones
 * the downloader can see (RLS), and the universities, programmes, rounds and
 * stages are the catalogue as it stands — so what the sheet offers is what the
 * import will find. Only for those who may import (student.applications.add).
 */
export async function GET(request: Request) {
  const { supabase, staff } = await getStaffSession();
  if (!staff) return new Response("Not authorized", { status: 403 });
  // For whoever may import: it lists the students they can see, by name and Student ID.
  if (!(await hasPermission("student.applications.add"))) return new Response("You do not have permission to add applications.", { status: 403 });

  const studentId = new URL(request.url).searchParams.get("student") || null;

  const [student, students, destinations, universities, programs, rounds] = await Promise.all([
    studentId ? supabase.from("students").select("full_name").eq("id", studentId).maybeSingle().then((r) => r.data) : Promise.resolve(null),
    studentId
      ? Promise.resolve([])
      : readAll((from, to) =>
          supabase
            .from("students")
            .select("id, full_name, student_code, email")
            .order("full_name")
            .order("id")
            .range(from, to)
            .returns<{ id: string; full_name: string | null; student_code: string | null; email: string | null }[]>()
        ),
    readAll((from, to) =>
      supabase
        .from("destinations")
        .select("id, display_name, pipeline_stages")
        .order("display_name")
        .range(from, to)
        .returns<{ id: string; display_name: string; pipeline_stages: string[] | null }[]>()
    ),
    readAll((from, to) =>
      supabase
        .from("universities")
        .select("id, name, destination_id")
        .eq("status", "active")
        .order("name")
        .order("id")
        .range(from, to)
        .returns<{ id: string; name: string; destination_id: string }[]>()
    ),
    readAll((from, to) =>
      supabase
        .from("programs")
        .select("id, university_id, name, level")
        .order("id")
        .range(from, to)
        .returns<{ id: string; university_id: string; name: string; level: string | null }[]>()
    ),
    readAll((from, to) =>
      supabase
        .from("program_intake_rounds")
        .select("program_id, label, sort_order")
        .order("id")
        .range(from, to)
        .returns<{ program_id: string; label: string; sort_order: number | null }[]>()
    ),
  ]);
  if (studentId && !student) return new Response("That student is not one you can see.", { status: 404 });

  const countryOf = new Map(destinations.map((d) => [d.id, d.display_name]));
  const universityOf = new Map(universities.map((u) => [u.id, u]));
  const roundsOf = new Map<string, { label: string; sort_order: number | null }[]>();
  for (const r of rounds) roundsOf.set(r.program_id, [...(roundsOf.get(r.program_id) ?? []), r]);

  const programmes: ProgrammeListRow[] = programs
    .filter((p) => universityOf.has(p.university_id))
    .map((p) => {
      const u = universityOf.get(p.university_id)!;
      const labels = (roundsOf.get(p.id) ?? [])
        .sort((a, b) => (a.sort_order ?? 0) - (b.sort_order ?? 0) || a.label.localeCompare(b.label))
        .map((r) => r.label);
      return { country: countryOf.get(u.destination_id) ?? "", university: u.name, programme: p.name, level: p.level ?? "", rounds: labels.join("; ") };
    })
    .sort((a, b) => a.country.localeCompare(b.country) || a.university.localeCompare(b.university) || a.programme.localeCompare(b.programme) || a.level.localeCompare(b.level));

  // Every stage any country has, in the order they come, then the three that
  // close an application anywhere. The finalized step is not offered: it comes
  // from finalizing the university, not from a sheet.
  const stageKeys: string[] = [];
  for (const d of destinations) for (const s of d.pipeline_stages ?? []) if (!isFinalizedStage(s) && !stageKeys.includes(s)) stageKeys.push(s);
  for (const m of MANUAL_STAGES) if (!stageKeys.includes(m)) stageKeys.push(m);
  const stages = [...new Set(stageKeys.map(stageLabel))];

  const { sheets, options, finish } = applicationImportWorkbook({
    scope: studentId ? "student" : "all",
    students: students.map((s) => studentChoice({ name: s.full_name ?? "", code: s.student_code, email: s.email })),
    countries: destinations.map((d) => d.display_name),
    universities: [...new Set(universities.map((u) => u.name))],
    stages,
    levels: levelsPresent(programs.map((p) => p.level)),
    currencies: FEE_CURRENCIES,
    programmes,
  });
  const buffer = finish(await writeXlsxFile(sheets as never, options).toBuffer());

  const who = studentId
    ? `-${((student?.full_name as string | null) ?? "student").replace(/[^\w-]+/g, "-").replace(/^-+|-+$/g, "").toLowerCase()}`
    : "";
  return new Response(buffer as unknown as ArrayBuffer, {
    headers: {
      "Content-Type": XLSX,
      "Content-Disposition": `attachment; filename="applications-template${who}.xlsx"`,
      // Live data — the students someone can see, the catalogue as it stands.
      "Cache-Control": "no-store",
    },
  });
}
