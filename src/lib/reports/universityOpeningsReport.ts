// Universities open for applications (2026-12-04): a country's universities —
// every one, one, or several — and the rounds (calls) open now, in a chosen
// month, or at any time; and the same report with, under each university, the
// registered students who have applied there or are about to.
//
// "Open" comes from the catalogue's deadlines alone, as the office asked: a
// round accepts applications from the day after the programme's round before
// it closes until its own Apply by date. A programme's first round has no
// earlier date on file, so it counts as open any time up to its deadline. A
// round whose deadline is in words ("Rolling") cannot be judged, so it is
// shown with those words wherever a round could be open, for staff to read.
//
// The applications are each student's current intake only, Submitted (at or
// past Application Submitted, an offer included) or To be submitted — the
// categories the Applications report uses (appCategory).
//
// Pure — no portal imports — so the unit tests load it under plain Node.
import { day } from "../studentReport.ts";
import { appCategory } from "./applicationsStatusReport.ts";
import { stageLabel } from "../applicationTable.ts";
import { LEVEL_LABELS, atLevel, deadlineStatus, type DeadlineUniversity, type ReportLevel } from "./universityDeadlinesReport.ts";
import type { RowTone, TableReport, TableRow } from "./tableReport.ts";

export type OpeningsWhen = "now" | "month" | "any";
export const WHEN_LABELS: Record<OpeningsWhen, string> = { now: "Open now", month: "Open in a month", any: "Any time" };

export type OpeningsFilters = {
  /** A destination id; nothing is shown without one. */
  country: string;
  /** The universities chosen; none means every university of the country. */
  universities: string[];
  when: OpeningsWhen;
  /** "YYYY-MM", for when = "month". */
  month: string;
  level: ReportLevel;
};

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const MONTH = /^(\d{4})-(0[1-9]|1[0-2])$/;
const MONTH_NAMES = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];

/** "2027-03" → "March 2027". */
export function monthLabel(month: string): string {
  const m = MONTH.exec(month);
  return m ? `${MONTH_NAMES[Number(m[2]) - 1]} ${m[1]}` : month;
}

/** The first and last day of a "YYYY-MM" month. */
export function monthBounds(month: string): { start: string; end: string } {
  const m = MONTH.exec(month);
  if (!m) return { start: "", end: "" };
  const last = new Date(Date.UTC(Number(m[1]), Number(m[2]), 0)).getUTCDate();
  return { start: `${month}-01`, end: `${month}-${String(last).padStart(2, "0")}` };
}

/** The Month dropdown: six months back to eighteen ahead of today's, today's preselected by the caller. */
export function monthOptions(today: string): { value: string; label: string }[] {
  const y = Number(today.slice(0, 4));
  const m = Number(today.slice(5, 7)) - 1;
  const out: { value: string; label: string }[] = [];
  for (let i = -6; i <= 18; i++) {
    const d = new Date(Date.UTC(y, m + i, 1));
    const value = `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, "0")}`;
    out.push({ value, label: monthLabel(value) });
  }
  return out;
}

export function parseOpeningsFilters(
  params: URLSearchParams | Record<string, string | string[] | undefined>,
  { today, defaultWhen }: { today: string; defaultWhen: OpeningsWhen }
): OpeningsFilters {
  const get = (k: string) => {
    const raw = params instanceof URLSearchParams ? params.get(k) : params[k];
    return ((Array.isArray(raw) ? raw[0] : raw) ?? "").trim();
  };
  const country = get("country");
  const when = get("when");
  const month = get("month");
  const level = get("level");
  const universities = [
    ...new Set(
      get("universities")
        .split(",")
        .map((s) => s.trim().toLowerCase())
        .filter((s) => UUID.test(s))
    ),
  ];
  return {
    country: UUID.test(country) ? country.toLowerCase() : "",
    universities,
    when: when in WHEN_LABELS ? (when as OpeningsWhen) : defaultWhen,
    month: MONTH.test(month) ? month : today.slice(0, 7),
    level: level in LEVEL_LABELS ? (level as ReportLevel) : "all",
  };
}

/** Nothing chosen yet, as a panel off the report page starts: this month, every level. */
export function blankOpeningsFilters(today: string, when: OpeningsWhen, country = "", universities: string[] = []): OpeningsFilters {
  return { country: country.toLowerCase(), universities: universities.map((u) => u.toLowerCase()), when, month: today.slice(0, 7), level: "all" };
}

/** The filters as the address carries them, for the report page and its downloads. */
export function openingsQuery(f: OpeningsFilters): string {
  const q = new URLSearchParams();
  if (f.country) q.set("country", f.country);
  if (f.universities.length) q.set("universities", f.universities.join(","));
  q.set("when", f.when);
  if (f.when === "month") q.set("month", f.month);
  if (f.level !== "all") q.set("level", f.level);
  return q.toString();
}

export type OpeningRound = {
  label: string | null;
  startDate: string | null;
  deadline: string | null;
  startText: string | null;
  deadlineText: string | null;
  sortOrder: number;
};
export type OpeningProgramme = { id: string; universityId: string; name: string; level: string | null; rounds: OpeningRound[] };

/** A round with when it accepts applications: from the day after the round before it closes (null: no earlier date on file) to its deadline. */
export type RoundWindow = OpeningRound & { from: string | null; kind: "dated" | "words" | "none" };

const addDays = (iso: string, n: number) => new Date(Date.parse(`${iso}T00:00:00Z`) + n * 86_400_000).toISOString().slice(0, 10);

/** A programme's rounds, each with the window it accepts applications in. */
export function roundWindows(rounds: readonly OpeningRound[]): RoundWindow[] {
  const dated = rounds
    .filter((r) => r.deadline)
    .sort((a, b) => a.deadline!.localeCompare(b.deadline!) || a.sortOrder - b.sortOrder || (a.label ?? "").localeCompare(b.label ?? ""));
  const out: RoundWindow[] = [];
  // The last deadline before this one; two rounds closing the same day share a window.
  let before: string | null = null;
  let last: string | null = null;
  for (const r of dated) {
    if (last !== null && r.deadline! > last) before = last;
    out.push({ ...r, from: before ? addDays(before, 1) : null, kind: "dated" });
    last = r.deadline!;
  }
  for (const r of rounds) {
    if (r.deadline) continue;
    out.push({ ...r, from: null, kind: r.deadlineText?.trim() ? "words" : "none" });
  }
  return out;
}

/** Whether a round is in the period asked for, and how it stands then. */
export function roundInPeriod(w: RoundWindow, when: OpeningsWhen, month: string, today: string): { in: boolean; label: string; tone: RowTone | null } {
  if (w.kind === "none") return { in: when === "any", label: "No deadline on file", tone: "muted" };
  if (w.kind === "words") return { in: true, label: w.deadlineText!.trim(), tone: null };
  const to = w.deadline!;
  if (when === "now") {
    const open = (!w.from || w.from <= today) && today <= to;
    return { in: open, ...deadlineStatus(w, today) };
  }
  if (when === "month") {
    const { start, end } = monthBounds(month);
    const open = (!w.from || w.from <= end) && to >= start;
    return to <= end ? { in: open, label: `Closes in ${monthLabel(month)}`, tone: "warn" } : { in: open, label: "Open", tone: "good" };
  }
  // Any time: as it stands today. A later round not yet accepting is Upcoming, not Open.
  if (w.from && w.from > today) return { in: true, label: `Opens ${day(w.from) ?? w.from}`, tone: null };
  return { in: true, ...deadlineStatus(w, today) };
}

export type OpeningsInput = {
  countryName: string | null;
  /** The country's application stages, for Submitted / To be submitted. */
  pipeline: string[];
  universities: readonly DeadlineUniversity[];
  programmes: readonly OpeningProgramme[];
};

export type OpeningApplication = {
  id: string;
  studentId: string;
  studentName: string;
  studentCode: string | null;
  universityId: string;
  programName: string | null;
  level: string | null;
  roundLabel: string | null;
  deadline: string | null;
  /** The round's deadline in words ("Not yet published…"), shown when no date is on file. */
  deadlineText: string | null;
  stage: string;
  createdAt: string;
  submittedAt: string | null;
  officer: string | null;
  /** Its intake, and the student's current and first ones: an application from before intakes existed belongs to the first. */
  cycleId: string | null;
};

/** Each student's current-intake applications only. */
export function currentIntakeOnly<A extends { studentId: string; cycleId: string | null }>(
  applications: readonly A[],
  cycles: readonly { id: string; studentId: string; sequence: number; isCurrent: boolean }[]
): A[] {
  const byStudent = new Map<string, { id: string; sequence: number; isCurrent: boolean }[]>();
  for (const c of cycles) byStudent.set(c.studentId, [...(byStudent.get(c.studentId) ?? []), c]);
  const current = new Map<string, string | null>();
  const first = new Map<string, string | null>();
  for (const [student, list] of byStudent) {
    const sorted = [...list].sort((a, b) => a.sequence - b.sequence);
    current.set(student, (sorted.find((c) => c.isCurrent) ?? sorted.at(-1))?.id ?? null);
    first.set(student, sorted[0]?.id ?? null);
  }
  return applications.filter((a) => (a.cycleId ?? first.get(a.studentId) ?? null) === (current.get(a.studentId) ?? null));
}

type Shown = { u: DeadlineUniversity; rows: { w: RoundWindow; status: { label: string; tone: RowTone | null }; programmes: number; of: number }[]; programmeIds: Set<string> };

const groupName = (u: DeadlineUniversity) =>
  [u.name, u.city, u.type ? (u.type === "public" ? "Public" : u.type === "private" ? "Private" : u.type) : null].filter(Boolean).join(" · ");

/** Each university chosen, with its rounds in the period (the same round, across programmes, once). */
function universitiesInPeriod(input: OpeningsInput, f: OpeningsFilters, today: string): { chosen: DeadlineUniversity[]; shown: Shown[] } {
  const wanted = new Set(f.universities);
  const chosen = input.universities
    .filter((u) => wanted.size === 0 || wanted.has(u.id.toLowerCase()))
    .sort((a, b) => a.name.localeCompare(b.name, "en", { sensitivity: "base" }));
  const shown: Shown[] = [];
  for (const u of chosen) {
    const own = input.programmes.filter((p) => p.universityId === u.id && atLevel(p.level, f.level));
    if (own.length === 0) continue;
    const same = new Map<string, Shown["rows"][number]>();
    const programmeIds = new Set<string>();
    for (const p of own) {
      const windows = p.rounds.length ? roundWindows(p.rounds) : roundWindows([{ label: null, startDate: null, deadline: null, startText: null, deadlineText: null, sortOrder: 0 }]);
      for (const w of windows) {
        const status = roundInPeriod(w, f.when, f.month, today);
        if (!status.in) continue;
        programmeIds.add(p.id);
        const key = [w.label ?? "", w.from ?? "", w.deadline ?? "", w.deadlineText ?? "", w.startDate ?? "", w.startText ?? ""].join("|");
        const at = same.get(key);
        if (at) at.programmes++;
        else same.set(key, { w, status: { label: status.label, tone: status.tone }, programmes: 1, of: own.length });
      }
    }
    const rows = [...same.values()].sort(
      (a, b) =>
        (a.w.deadline ?? "9999").localeCompare(b.w.deadline ?? "9999") ||
        a.w.sortOrder - b.w.sortOrder ||
        (a.w.label ?? "").localeCompare(b.w.label ?? "")
    );
    if (rows.length) shown.push({ u, rows, programmeIds });
  }
  return { chosen, shown };
}

function describe(input: OpeningsInput, f: OpeningsFilters, chosen: DeadlineUniversity[]): string {
  const unis = f.universities.length === 0 ? "All universities" : chosen.length === 1 ? chosen[0].name : `${chosen.length} universities`;
  const when = f.when === "month" ? `Open in ${monthLabel(f.month)}` : WHEN_LABELS[f.when];
  return [input.countryName ?? "Choose a country", unis, when, LEVEL_LABELS[f.level]].join(" · ");
}

const periodWord = (f: OpeningsFilters) => (f.when === "now" ? "Open now" : f.when === "month" ? `Open in ${monthLabel(f.month)}` : "With a round on file");

const OPEN_RULE =
  "Open comes from the deadlines on file: a round accepts applications from the day after the programme's round before it closes (Accepting from) until its Apply by date. " +
  "A programme's first round has no earlier date on file, so it counts as open any time up to its deadline (Accepting from shows —). " +
  "A deadline written in words, such as Rolling, cannot be judged and is shown as written.";
const OPEN_NOTE = `${OPEN_RULE} Each round is shown once per university, with how many of its programmes share it.`;

const emptySaid = (input: OpeningsInput, f: OpeningsFilters) =>
  !input.countryName
    ? "Choose a country to see its universities."
    : f.when === "any"
      ? "None of the universities chosen has a programme at this level."
      : `None of the universities chosen is open ${f.when === "now" ? "now" : `in ${monthLabel(f.month)}`}.`;

/** The universities open for applications, round by round. */
export function buildOpeningsReport(input: OpeningsInput, f: OpeningsFilters, meta: { preparedOn: string; preparedBy: string | null; today: string }): TableReport {
  const { chosen, shown } = universitiesInPeriod(input, f, meta.today);
  const rows: TableRow[] = [];
  let closing = 0;
  let words = 0;
  for (const s of shown) {
    for (const r of s.rows) {
      if (r.status.tone === "warn" || r.status.tone === "bad") closing++;
      if (r.w.kind === "words") words++;
      rows.push({
        group: groupName(s.u),
        tone: r.status.tone,
        cells: {
          round: r.w.label?.trim() || "—",
          from: r.w.kind === "dated" ? (day(r.w.from) ?? "—") : "—",
          applyBy: r.w.kind === "dated" ? (day(r.w.deadline) ?? "—") : (r.w.deadlineText?.trim() || "—"),
          starts: day(r.w.startDate) ?? r.w.startText?.trim() ?? "—",
          programmes: `${r.programmes} of ${r.of}`,
          status: r.status.label,
        },
      });
    }
  }
  const programmes = shown.reduce((n, s) => n + s.programmeIds.size, 0);
  return {
    title: "Universities open for applications",
    filters: describe(input, f, chosen),
    preparedOn: meta.preparedOn,
    preparedBy: meta.preparedBy,
    summary: [
      { label: "Universities chosen", value: String(chosen.length) },
      { label: periodWord(f), value: String(shown.length), tone: "good" },
      ...(f.when === "any" ? [] : [{ label: "Not open then", value: String(chosen.length - shown.length), tone: "muted" as const }]),
      { label: "Programmes", value: String(programmes) },
      ...(f.when === "now" ? [{ label: "Closing within 30 days", value: String(closing), tone: "warn" as const }] : []),
      ...(f.when === "month" ? [{ label: `Closing in ${monthLabel(f.month)}`, value: String(closing), tone: "warn" as const }] : []),
      ...(words ? [{ label: "Dates in words", value: String(words) }] : []),
    ],
    columns: [
      { key: "round", header: "Round / call", width: 1.4 },
      { key: "from", header: "Accepting from", width: 1.2 },
      { key: "applyBy", header: "Apply by", width: 1.2 },
      { key: "starts", header: "Course starts", width: 1.2 },
      { key: "programmes", header: "Programmes", width: 0.9 },
      { key: "status", header: "Status", width: 1.4 },
    ],
    rows,
    empty: emptySaid(input, f),
    note: OPEN_NOTE,
  };
}

/** How a university stands in the period, said once on its heading. */
function standing(s: Shown | undefined, f: OpeningsFilters, today: string): string {
  if (!s) return f.when === "any" ? "No programme at this level" : "Not open then";
  const dated = s.rows.filter((r) => r.w.kind === "dated");
  const next = (list: typeof dated) => list.map((r) => r.w.deadline!).sort()[0];
  if (f.when === "now") return dated.length ? `Open now · next Apply by ${day(next(dated))}` : "Open now · dates in words";
  if (f.when === "month") {
    const { start } = monthBounds(f.month);
    const upcoming = dated.filter((r) => r.w.deadline! >= start);
    return upcoming.length ? `Open in ${monthLabel(f.month)} · Apply by ${day(next(upcoming))}` : `Open in ${monthLabel(f.month)} · dates in words`;
  }
  const openNow = dated.filter((r) => (!r.w.from || r.w.from <= today) && r.w.deadline! >= today);
  if (openNow.length) return `Open now · next Apply by ${day(next(openNow))}`;
  const later = dated.filter((r) => r.w.deadline! >= today);
  if (later.length) return `Opens later · next Apply by ${day(next(later))}`;
  if (dated.length) return `Closed · last Apply by ${day(dated.map((r) => r.w.deadline!).sort().at(-1))}`;
  return s.rows.some((r) => r.w.kind === "words") ? "Dates in words" : "No deadline on file";
}

/**
 * The same universities, and under each the registered students who have
 * applied there or are about to: their current intake, Submitted or To be
 * submitted. A university with none says so, so the report shows every one.
 */
export function buildUniversityApplicationsReport(
  input: OpeningsInput,
  applications: readonly OpeningApplication[],
  f: OpeningsFilters,
  meta: { preparedOn: string; preparedBy: string | null; today: string }
): TableReport {
  const { chosen, shown } = universitiesInPeriod(input, f, meta.today);
  const shownBy = new Map(shown.map((s) => [s.u.id, s]));
  // Every university chosen at any time; only those open in the period otherwise.
  const listed = f.when === "any" ? chosen.filter((u) => input.programmes.some((p) => p.universityId === u.id && atLevel(p.level, f.level)) || applications.some((a) => a.universityId === u.id)) : shown.map((s) => s.u);
  const rows: TableRow[] = [];
  let submitted = 0;
  let pending = 0;
  const students = new Set<string>();
  for (const u of listed) {
    const group = `${groupName(u)} — ${standing(shownBy.get(u.id), f, meta.today)}`;
    const here = applications
      .filter((a) => a.universityId === u.id && (f.level === "all" || atLevel(a.level, f.level)))
      .map((a) => ({ a, category: appCategory(a.stage, input.pipeline) }))
      .filter((x) => x.category === "submitted" || x.category === "pending")
      .sort(
        (x, y) =>
          (x.category === "submitted" ? 0 : 1) - (y.category === "submitted" ? 0 : 1) ||
          (x.category === "submitted" ? (x.a.submittedAt ?? x.a.createdAt).localeCompare(y.a.submittedAt ?? y.a.createdAt) : 0) ||
          x.a.studentName.localeCompare(y.a.studentName, "en", { sensitivity: "base" }) ||
          x.a.id.localeCompare(y.a.id)
      );
    if (here.length === 0) {
      rows.push({ group, tone: "muted", cells: { student: "No registered student has applied or is applying here" } });
      continue;
    }
    for (const { a, category } of here) {
      students.add(a.studentId);
      if (category === "submitted") submitted++;
      else pending++;
      rows.push({
        group,
        tone: category === "submitted" ? "good" : "warn",
        cells: {
          student: a.studentName,
          code: a.studentCode ?? "—",
          programme: a.programName ?? "—",
          level: a.level ?? "—",
          round: a.roundLabel?.trim() || "—",
          applyBy: day(a.deadline) ?? (a.deadlineText?.trim() || "—"),
          stage: stageLabel(a.stage),
          status: category === "submitted" ? `Submitted${a.submittedAt ? ` ${day(a.submittedAt)}` : ""}` : "To be submitted",
          officer: a.officer ?? "—",
        },
      });
    }
  }
  return {
    title: "Universities and students' applications",
    filters: describe(input, f, chosen),
    preparedOn: meta.preparedOn,
    preparedBy: meta.preparedBy,
    summary: [
      { label: "Universities", value: String(listed.length) },
      ...(f.when === "any" ? [] : [{ label: periodWord(f), value: String(shown.length), tone: "good" as const }]),
      { label: "Applications", value: String(submitted + pending) },
      { label: "Submitted", value: String(submitted), tone: "good" },
      { label: "To be submitted", value: String(pending), tone: "warn" },
      { label: "Students", value: String(students.size) },
    ],
    columns: [
      { key: "student", header: "Student", width: 1.8 },
      { key: "code", header: "Student ID", width: 1.3 },
      { key: "programme", header: "Programme", width: 2.2 },
      { key: "level", header: "Level", width: 0.8 },
      { key: "round", header: "Round", width: 0.9 },
      { key: "applyBy", header: "Apply by", width: 1 },
      { key: "stage", header: "Stage", width: 1.3 },
      { key: "status", header: "Status", width: 1.3 },
      { key: "officer", header: "Processing officer", width: 1.3 },
    ],
    rows,
    empty: emptySaid(input, f),
    note:
      "Each registered student's current intake only: Submitted is at or past Application Submitted, an offer included, with the day it was first submitted; To be submitted is still being prepared. Rejected, withdrawn and not-eligible applications are left out. " +
      OPEN_RULE,
  };
}
