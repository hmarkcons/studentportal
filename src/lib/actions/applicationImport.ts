"use server";

import { revalidatePath, revalidateTag } from "next/cache";
import { getStaffSession } from "@/lib/auth/session";
import { hasPermission } from "@/lib/auth/permissions";
import { hasRole } from "@/lib/auth/roles";
import { parseCsvWithHeader, readCsvFile } from "@/lib/csv";
import { MAX_UPLOAD_BYTES, fileSizeError } from "@/lib/fileSize";
import { uploadedFile } from "@/lib/stagedUpload";
import { fileDigest, importIntent } from "@/lib/importIntent";
import { readAll } from "@/lib/catalogueReads";
import { emptyReport, finishReport, type ImportResult } from "@/lib/importMerge";
import { ensureCurrentCycleId } from "@/lib/ensureCycle";
import { syncStudentStages } from "@/lib/autoStagesSync";
import { APP_KNOWN_HEADERS, APP_SHEET, normalizeAppRow, unreadAppColumns } from "@/lib/applicationImportSheet";
import {
  planApplicationImport,
  type CurrentApplication,
  type ImportDestination,
  type ImportProgram,
  type ImportRound,
  type ImportStudent,
  type ImportUniversity,
  type Ref,
} from "@/lib/applicationImportPlan";

// Importing applications from a spreadsheet: preview, then apply, as the
// catalogue and scholarship-body imports do (src/components/PreviewedImport).
//
// What each row does is decided in src/lib/applicationImportPlan.ts, pure and
// unit-tested, and the preview and the apply run that same plan — only the
// apply sends the writes. This file gates, reads and writes, through the
// signed-in person's own session, so RLS decides whose students they can
// name and whose applications they can add to or change. Every write asks for
// its row back: an UPDATE that RLS refuses matches nothing and says nothing.

type Supabase = Awaited<ReturnType<typeof getStaffSession>>["supabase"];

const DENIED = "You do not have permission to add applications.";

/** Applications for every student this person can see, from the Applications page. */
export async function importApplications(_prevState: unknown, formData: FormData): Promise<ImportResult> {
  return runImport(formData, null);
}

/** One student's applications, from their Applications tab: every row is theirs. */
export async function importStudentApplications(studentId: string, _prevState: unknown, formData: FormData): Promise<ImportResult> {
  if (!studentId) return { error: "No student was given." };
  return runImport(formData, studentId);
}

async function runImport(formData: FormData, studentId: string | null): Promise<ImportResult> {
  const { supabase, staff } = await getStaffSession();
  if (!staff || staff.status !== "active") return { error: "You are signed out — reload the page." };
  // Whoever may add applications (Role Permissions, 0343) — the people "+ Add application" is shown to.
  const [canAdd, canEdit] = await Promise.all([hasPermission("student.applications.add"), hasPermission("student.applications.edit")]);
  if (!canAdd) return { error: DENIED };

  const read = await readSheet(await uploadedFile(formData, "file"));
  if ("error" in read) return { error: read.error };

  const intent = importIntent(formData, read.digest, [studentId ?? "all"], "This is not the file that was previewed. Preview it again, then apply.");
  if ("error" in intent) return { error: intent.error };

  let loaded: Awaited<ReturnType<typeof loadContext>>;
  try {
    loaded = await loadContext(supabase, studentId);
  } catch (error) {
    return { error: `Could not read what is on file: ${(error as Error).message}` };
  }
  if (studentId && !loaded.students.some((s) => s.id === studentId)) return { error: "That student is not one you can see." };

  const plan = planApplicationImport(read.rows, {
    ...loaded,
    fixedStudentId: studentId ?? undefined,
    // The catalogue is a Super Admin's (0039); the database lets any staff
    // member insert into it, so the role is checked here.
    canAddCatalogue: hasRole(staff, "super_admin"),
    canEdit,
  });
  if (plan.creates.length + plan.updates.length + plan.unchanged + plan.problems.length === 0) {
    return {
      error:
        plan.exampleRows > 0
          ? "The sheet has only the template's example row in it. Fill in your applications under the header, then upload it."
          : "The file has no applications in it.",
    };
  }

  const report = emptyReport([
    { one: "application", many: "applications" },
    { one: "university", many: "universities" },
    { one: "programme", many: "programmes" },
  ]);
  const [applications, universities, programmes] = report.tallies!;
  report.problems.push(...read.unread, ...plan.problems);
  applications.unchanged = plan.unchanged;

  if (intent.dryRun) {
    universities.added = plan.universities.length;
    programmes.added = plan.programs.length;
    applications.added = plan.creates.length;
    applications.updated = plan.updates.length;
    report.additions.push(...plan.universities.map((u) => u.line), ...plan.programs.map((p) => p.line), ...plan.creates.map((c) => c.line));
    report.changes.push(...plan.updates.flatMap((u) => u.lines));
    return finishReport(report, "preview", intent.fingerprint);
  }

  // ------------------------------------------------------------ the catalogue
  // Universities first, then their programmes, so each application can name
  // what it is for. Anything that fails takes the rows that needed it with it.
  const ids = new Map<string, string>();
  const failed = new Map<string, string>();
  for (const u of plan.universities) {
    const { data, error } = await supabase.from("universities").insert(u.values).select("id").single();
    if (error || !data) {
      failed.set(u.key, `${u.values.name} could not be added to the catalogue: ${error?.message ?? "the database refused it"}`);
      report.failures.push(failed.get(u.key)!);
      continue;
    }
    ids.set(u.key, data.id as string);
    universities.added += 1;
    report.additions.push(u.line);
  }
  for (const p of plan.programs) {
    const universityId = resolve(p.university);
    if (!universityId) {
      failed.set(p.key, failed.get(p.university.pending!) ?? "its university was not added");
      continue;
    }
    const { data, error } = await supabase.from("programs").insert({ ...p.values, university_id: universityId }).select("id").single();
    if (error || !data) {
      failed.set(p.key, `${p.values.name} could not be added to the catalogue: ${error?.message ?? "the database refused it"}`);
      report.failures.push(failed.get(p.key)!);
      continue;
    }
    ids.set(p.key, data.id as string);
    programmes.added += 1;
    report.additions.push(p.line);
  }
  if (plan.universities.length + plan.programs.length > 0) revalidateTag("universities", { expire: 0 });

  // --------------------------------------------------------- the applications
  const touched = new Set<string>();
  const cycleOf = new Map(loaded.currentCycle);
  for (const c of plan.creates) {
    const universityId = resolve(c.university);
    const programId = c.program ? resolve(c.program) : null;
    if (!universityId || (c.program && !programId)) {
      const why = failed.get(c.university.pending ?? "") ?? failed.get(c.program?.pending ?? "") ?? "what it is for was not added";
      report.failures.push(`${c.label} — not added: ${why}`);
      continue;
    }
    // The intake being worked: created for a student who has none yet, as
    // "+ Add application" does, so their first application is already filed
    // under one.
    if (!cycleOf.get(c.studentId)) cycleOf.set(c.studentId, await ensureCurrentCycleId(c.studentId));
    const { data, error } = await supabase
      .from("applications")
      .insert({ student_id: c.studentId, university_id: universityId, program_id: programId, round_id: c.roundId, cycle_id: cycleOf.get(c.studentId) ?? null, ...c.values })
      .select("id")
      .single();
    if (error || !data) {
      const why =
        error?.code === "23505"
          ? "the student already has this programme in this intake round"
          : (error?.message ?? "the database refused it");
      report.failures.push(`${c.label} — not added: ${why}`);
      continue;
    }
    applications.added += 1;
    report.additions.push(c.line);
    touched.add(c.studentId);
    if (c.remark) {
      const failure = await saveRemark(supabase, data.id as string, c.remark, staff.id);
      if (failure) report.failures.push(`${c.label} — added, but its remark was not saved: ${failure}`);
    }
  }

  for (const u of plan.updates) {
    if (Object.keys(u.patch).length > 0) {
      const { data, error } = await supabase.from("applications").update(u.patch).eq("id", u.id).select("id");
      if (error || !data?.length) {
        report.failures.push(`${u.label} — not changed: ${error?.message ?? "you may not change this application"}`);
        continue;
      }
    }
    if (u.remark !== null) {
      const failure = await saveRemark(supabase, u.id, u.remark, staff.id);
      if (failure) {
        report.failures.push(`${u.label} — its remark was not saved: ${failure}`);
        if (Object.keys(u.patch).length === 0) continue;
      }
    }
    applications.updated += 1;
    report.changes.push(...u.lines);
    touched.add(u.studentId);
  }

  // A submitted application puts the country's Admission in process, and so
  // on — as a stage chosen in the table does.
  for (const id of touched) await syncStudentStages(id);

  revalidatePath("/applications");
  for (const id of touched) revalidatePath(`/students/${id}/applications`);
  return finishReport(report, "applied", intent.fingerprint);

  function resolve(ref: Ref): string | null {
    return ref.id ?? ids.get(ref.pending!) ?? null;
  }
}

/** A new version of an application's remark (0319), as the table's remark cell saves one. */
async function saveRemark(supabase: Supabase, applicationId: string, body: string, staffId: string): Promise<string | null> {
  const { data, error } = await supabase
    .from("application_remarks")
    .insert({ application_id: applicationId, body, written_by: staffId })
    .select("id")
    .single();
  return error || !data ? (error?.message ?? "the database refused it") : null;
}

/** The uploaded sheet, keyed the way the planner reads it, with its fingerprint. */
async function readSheet(
  file: File | null
): Promise<{ rows: ReturnType<typeof normalizeAppRow>[]; digest: string; unread: string[] } | { error: string }> {
  if (file) {
    const tooLarge = fileSizeError(file.size, MAX_UPLOAD_BYTES, "file");
    if (tooLarge) return { error: `${tooLarge} A spreadsheet this large is usually a mistake — split it and import in batches.` };
  }
  if (!file || file.size === 0) return { error: "Choose a spreadsheet first — .xlsx or .csv." };

  const { isXlsx, parseXlsx } = await import("@/lib/spreadsheet");
  let raw: Record<string, string>[];
  try {
    raw = isXlsx(file) ? await parseXlsx(file, { sheet: APP_SHEET, knownHeaders: APP_KNOWN_HEADERS }) : parseCsvWithHeader(await readCsvFile(file));
  } catch {
    return { error: "That file could not be read as a spreadsheet. Save it as .xlsx (or .csv) and try again." };
  }
  if (raw.length === 0) return { error: "The file has no data rows." };
  return { rows: raw.map(normalizeAppRow), digest: fileDigest(await file.arrayBuffer()), unread: unreadAppColumns(Object.keys(raw[0])) };
}

type Raw = {
  id: string;
  student_id: string;
  university_id: string;
  program_id: string | null;
  round_id: string | null;
  cycle_id: string | null;
  intake: string | null;
  deadline: string | null;
  current_stage: string;
  application_fee: string | number | null;
  application_fee_currency: string | null;
  special_requirements: string | null;
  is_finalized: boolean;
  remark: { body: string | null } | { body: string | null }[] | null;
};

/**
 * Everything the plan compares a sheet against, read as the signed-in person:
 * the students they can see, the catalogue, and the applications in each
 * student's current intake. Paged — PostgREST stops at 1000 rows without
 * saying so, and the programmes alone are past that.
 */
async function loadContext(supabase: Supabase, studentId: string | null) {
  const one = <T,>(v: T | T[] | null): T | null => (Array.isArray(v) ? (v[0] ?? null) : v);

  const [studentRows, destinationRows, universityRows, programRows, roundRows, applicationRows, cycleRows] = await Promise.all([
    readAll((from, to) => {
      const q = supabase.from("students").select("id, full_name, student_code, legacy_student_codes, email").order("id").range(from, to);
      return (studentId ? q.eq("id", studentId) : q).returns<
        { id: string; full_name: string | null; student_code: string | null; legacy_student_codes: string[] | null; email: string | null }[]
      >();
    }),
    readAll((from, to) =>
      supabase
        .from("destinations")
        .select("id, display_name, country, country_code, track, pipeline_stages")
        .order("id")
        .range(from, to)
        .returns<{ id: string; display_name: string; country: string; country_code: string; track: string; pipeline_stages: string[] | null }[]>()
    ),
    readAll((from, to) =>
      supabase.from("universities").select("id, name, destination_id, status").order("id").range(from, to).returns<{ id: string; name: string; destination_id: string; status: string }[]>()
    ),
    readAll((from, to) =>
      supabase.from("programs").select("id, university_id, name, level").order("id").range(from, to).returns<{ id: string; university_id: string; name: string; level: string | null }[]>()
    ),
    readAll((from, to) =>
      supabase.from("program_intake_rounds").select("id, program_id, label").order("id").range(from, to).returns<{ id: string; program_id: string; label: string }[]>()
    ),
    readAll((from, to) => {
      const q = supabase
        .from("applications")
        .select(
          "id, student_id, university_id, program_id, round_id, cycle_id, intake, deadline, current_stage, application_fee, application_fee_currency, special_requirements, is_finalized, remark:application_remark_current(body)"
        )
        .order("id")
        .range(from, to);
      return (studentId ? q.eq("student_id", studentId) : q).returns<Raw[]>();
    }),
    readAll((from, to) => {
      const q = supabase.from("student_cycles").select("id, student_id, sequence, is_current").order("id").range(from, to);
      return (studentId ? q.eq("student_id", studentId) : q).returns<{ id: string; student_id: string; sequence: number; is_current: boolean }[]>();
    }),
  ]);

  // Each student's current intake, and their first — which an application
  // from before intakes existed (no cycle_id) belongs to.
  const cyclesOf = new Map<string, { id: string; sequence: number; is_current: boolean }[]>();
  for (const c of cycleRows) cyclesOf.set(c.student_id, [...(cyclesOf.get(c.student_id) ?? []), c]);
  const currentCycle = new Map<string, string | null>();
  const firstCycle = new Map<string, string | null>();
  for (const [student, cycles] of cyclesOf) {
    const bySequence = [...cycles].sort((a, b) => a.sequence - b.sequence);
    currentCycle.set(student, (bySequence.find((c) => c.is_current) ?? bySequence.at(-1))?.id ?? null);
    firstCycle.set(student, bySequence[0]?.id ?? null);
  }

  const students: ImportStudent[] = studentRows.map((s) => ({
    id: s.id,
    name: (s.full_name ?? "").trim() || "Unnamed student",
    code: s.student_code,
    legacyCodes: s.legacy_student_codes ?? [],
    email: s.email,
  }));
  const destinations: ImportDestination[] = destinationRows.map((d) => ({
    id: d.id,
    display_name: d.display_name,
    country: d.country,
    country_code: d.country_code,
    track: d.track,
    pipeline: d.pipeline_stages ?? [],
  }));
  const universities: ImportUniversity[] = universityRows.map((u) => ({ id: u.id, name: u.name, destinationId: u.destination_id, active: u.status === "active" }));
  const programs: ImportProgram[] = programRows.map((p) => ({ id: p.id, universityId: p.university_id, name: p.name, level: p.level }));
  const rounds: ImportRound[] = roundRows.map((r) => ({ id: r.id, programId: r.program_id, label: r.label }));
  const applications: CurrentApplication[] = applicationRows
    .filter((a) => (a.cycle_id ?? firstCycle.get(a.student_id) ?? null) === (currentCycle.get(a.student_id) ?? null))
    .map((a) => ({
      id: a.id,
      studentId: a.student_id,
      universityId: a.university_id,
      programId: a.program_id,
      roundId: a.round_id,
      intake: a.intake,
      deadline: a.deadline,
      stage: a.current_stage,
      fee: a.application_fee === null ? null : String(a.application_fee),
      feeCurrency: a.application_fee_currency,
      requirements: a.special_requirements,
      finalized: a.is_finalized,
      remark: one(a.remark)?.body ?? null,
    }));

  return { students, destinations, universities, programs, rounds, applications, currentCycle };
}
