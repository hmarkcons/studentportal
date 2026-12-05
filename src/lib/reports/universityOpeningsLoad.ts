import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import { readAllIn } from "@/lib/catalogueReads";
import { applicationDeadline } from "@/lib/applicationDeadline";
import { firstSubmittedAt, type StageEntry } from "@/lib/applicationSubmissionOrder";
import { loadCountryUniversities, loadProgrammesWithRounds } from "./universityDeadlinesLoad";
import { currentIntakeOnly, type OpeningApplication, type OpeningsFilters, type OpeningsInput } from "./universityOpeningsReport";

/** The country, its universities as chosen (all when none is), and their programmes with every round. */
export async function loadOpeningsInput(supabase: SupabaseClient, f: OpeningsFilters): Promise<OpeningsInput> {
  if (!f.country) return { countryName: null, pipeline: [], universities: [], programmes: [] };
  const [{ data: country }, all] = await Promise.all([
    supabase.from("destinations").select("display_name, pipeline_stages").eq("id", f.country).maybeSingle(),
    loadCountryUniversities(supabase, f.country),
  ]);
  const wanted = new Set(f.universities);
  const universities = wanted.size ? all.filter((u) => wanted.has(u.id.toLowerCase())) : all;
  const programmes = await loadProgrammesWithRounds(
    supabase,
    universities.map((u) => u.id)
  );
  return {
    countryName: (country?.display_name as string | null) ?? null,
    pipeline: ((country?.pipeline_stages as string[] | null) ?? []).slice(),
    universities,
    programmes: programmes.map((p) => ({ id: p.id, universityId: p.universityId, name: p.name, level: p.level, rounds: p.rounds })),
  };
}

type One<T> = T | T[] | null;
const one = <T>(v: One<T>): T | null => (Array.isArray(v) ? (v[0] ?? null) : v);

type Raw = {
  id: string;
  student_id: string;
  university_id: string;
  cycle_id: string | null;
  current_stage: string;
  deadline: string | null;
  created_at: string;
  program: One<{ name: string; level: string | null; application_deadline: string | null }>;
  round: One<{ label: string | null; application_deadline: string | null; deadline_text: string | null }>;
  student: One<{ full_name: string | null; student_code: string | null; registered_at: string | null; processing_officer: One<{ full_name: string | null }> }>;
};

const SELECT = `id, student_id, university_id, cycle_id, current_stage, deadline, created_at,
  program:programs(name, level, application_deadline),
  round:program_intake_rounds(label, application_deadline, deadline_text),
  student:leads(full_name, student_code, registered_at, processing_officer:staff!processing_officer_id(full_name))`;

/**
 * The registered students' applications at these universities, each student's
 * current intake only, with when each was first submitted. Read through the
 * viewer's own session.
 */
export async function loadApplicationsAt(supabase: SupabaseClient, universityIds: readonly string[], pipeline: readonly string[]): Promise<OpeningApplication[]> {
  if (universityIds.length === 0) return [];
  const raw = (
    await readAllIn<Raw>(universityIds, (chunk, from, to) =>
      supabase.from("applications").select(SELECT).in("university_id", chunk).order("created_at").order("id").range(from, to).returns<Raw[]>()
    )
  ).filter((a) => one(a.student)?.registered_at);
  if (raw.length === 0) return [];

  const studentIds = [...new Set(raw.map((a) => a.student_id))];
  const ids = raw.map((a) => a.id);
  const [cycles, history] = await Promise.all([
    readAllIn<{ id: string; student_id: string; sequence: number; is_current: boolean }>(studentIds, (chunk, from, to) =>
      supabase
        .from("student_cycles")
        .select("id, student_id, sequence, is_current")
        .in("student_id", chunk)
        .order("id")
        .range(from, to)
        .returns<{ id: string; student_id: string; sequence: number; is_current: boolean }[]>()
    ),
    readAllIn<{ application_id: string; stage: string; entered_at: string }>(ids, (chunk, from, to) =>
      supabase
        .from("application_stage_history")
        .select("application_id, stage, entered_at")
        .in("application_id", chunk)
        .order("entered_at")
        .order("id")
        .range(from, to)
        .returns<{ application_id: string; stage: string; entered_at: string }[]>()
    ),
  ]);
  const historyOf = new Map<string, StageEntry[]>();
  for (const h of history) historyOf.set(h.application_id, [...(historyOf.get(h.application_id) ?? []), { stage: h.stage, enteredAt: h.entered_at }]);

  const applications: OpeningApplication[] = raw.map((a) => {
    const program = one(a.program);
    const round = one(a.round);
    const student = one(a.student);
    return {
      id: a.id,
      studentId: a.student_id,
      studentName: student?.full_name?.trim() || "Unnamed student",
      studentCode: student?.student_code ?? null,
      universityId: a.university_id,
      programName: program?.name ?? null,
      level: program?.level ?? null,
      roundLabel: round?.label ?? null,
      deadline: applicationDeadline(a.deadline, round?.application_deadline, program?.application_deadline),
      deadlineText: round?.deadline_text ?? null,
      stage: a.current_stage,
      createdAt: a.created_at,
      submittedAt: firstSubmittedAt({ stage: a.current_stage, pipeline, createdAt: a.created_at }, historyOf.get(a.id) ?? []),
      officer: one(student?.processing_officer ?? null)?.full_name ?? null,
      cycleId: a.cycle_id,
    };
  });
  return currentIntakeOnly(
    applications,
    cycles.map((c) => ({ id: c.id, studentId: c.student_id, sequence: c.sequence, isCurrent: c.is_current }))
  );
}

/** A country's universities for the Universities list: "Name · City". */
export async function loadOpeningsUniversityOptions(supabase: SupabaseClient, country: string): Promise<{ value: string; label: string }[]> {
  const list = await loadCountryUniversities(supabase, country);
  return list.map((u) => ({ value: u.id, label: u.city ? `${u.name} · ${u.city}` : u.name }));
}

