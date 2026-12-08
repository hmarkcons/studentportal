// Universities open for applications (2026-12-04): a country's universities —
// every one, one, or several — and the rounds (calls) open now, in a chosen
// month, or at any time; and the same report with, under each university, the
// registered students who have applied there or are about to.
//
// "Open" comes from the catalogue's dates alone (2026-12-07): a round is open
// from its start_date — the day its applications open, which the catalogue
// once labelled "Course starts" — until its Apply by date. A round missing
// either date, or with them in words ("Not yet published - expected
// Mar-2027"), cannot be judged: it is listed under To check, after the open
// ones, with what the catalogue says, and is never counted as open.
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

/** The filters from the address. Both reports start on Open now (2026-12-07). */
export function parseOpeningsFilters(params: URLSearchParams | Record<string, string | string[] | undefined>, { today }: { today: string }): OpeningsFilters {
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
    when: when in WHEN_LABELS ? (when as OpeningsWhen) : "now",
    month: MONTH.test(month) ? month : today.slice(0, 7),
    level: level in LEVEL_LABELS ? (level as ReportLevel) : "all",
  };
}

/** Nothing chosen yet, as a panel off the report page starts: open now, this month, every level. */
export function blankOpeningsFilters(today: string, country = "", universities: string[] = []): OpeningsFilters {
  return { country: country.toLowerCase(), universities: universities.map((u) => u.toLowerCase()), when: "now", month: today.slice(0, 7), level: "all" };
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
  /** The day applications open (program_intake_rounds.start_date). */
  startDate: string | null;
  deadline: string | null;
  startText: string | null;
  deadlineText: string | null;
  sortOrder: number;
};
export type OpeningProgramme = { id: string; universityId: string; name: string; level: string | null; rounds: OpeningRound[] };

/**
 * How a round stands: open; to check (its dates do not say); not open yet;
 * closed; nothing on file. Open now and Open in a month only ever see the
 * first two — a round closed before the period or opening after it is left out.
 */
export type RoundKind = "open" | "check" | "later" | "closed" | "none";
export type RoundStatus = { kind: RoundKind; label: string; tone: RowTone | null };

/** How a round stands in the period asked for; null when it is left out of it. */
export function roundInPeriod(r: OpeningRound, when: OpeningsWhen, month: string, today: string): RoundStatus | null {
  const opens = r.startDate;
  const closes = r.deadline;
  const { start, end } = when === "month" ? monthBounds(month) : { start: today, end: today };
  if (closes && closes < start) return when === "any" ? { kind: "closed", label: "Closed", tone: "muted" } : null;
  if (opens && opens > end) return when === "any" ? { kind: "later", label: `Opens ${day(opens) ?? opens}`, tone: null } : null;
  if (opens && closes) {
    if (when === "month") return { kind: "open", ...(closes <= end ? { label: `Closes in ${monthLabel(month)}`, tone: "warn" as const } : { label: "Open", tone: "good" as const }) };
    return { kind: "open", ...deadlineStatus({ deadline: closes, deadlineText: null }, today) };
  }
  const deadlineWords = r.deadlineText?.trim();
  const openWords = r.startText?.trim();
  if (!closes && !deadlineWords && !opens && !openWords) return when === "any" ? { kind: "none", label: "No deadline on file", tone: "muted" } : null;
  if (!closes) return { kind: "check", label: deadlineWords || "No deadline on file", tone: null };
  return { kind: "check", label: openWords ? `Opens: ${openWords}` : "Opening date not on file", tone: null };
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

type Line = { r: OpeningRound; s: RoundStatus; programmes: number };
/** A university chosen, with its programmes at the level and its rounds in the period (the same round, across programmes, once). */
type UniLines = { u: DeadlineUniversity; of: number; lines: Line[]; openProgrammes: number };

const NO_ROUND: OpeningRound = { label: null, startDate: null, deadline: null, startText: null, deadlineText: null, sortOrder: 0 };
/** Said before a university's name in the second section: its rounds whose dates do not say whether they are open. */
export const TO_CHECK = "To check · ";

const groupName = (u: DeadlineUniversity) =>
  [u.name, u.city, u.type ? (u.type === "public" ? "Public" : u.type === "private" ? "Private" : u.type) : null].filter(Boolean).join(" · ");
const ofKind = (x: UniLines, kind: RoundKind) => x.lines.filter((l) => l.s.kind === kind);

function universitiesInPeriod(input: OpeningsInput, f: OpeningsFilters, today: string): { chosen: DeadlineUniversity[]; unis: UniLines[] } {
  const wanted = new Set(f.universities);
  const chosen = input.universities
    .filter((u) => wanted.size === 0 || wanted.has(u.id.toLowerCase()))
    .sort((a, b) => a.name.localeCompare(b.name, "en", { sensitivity: "base" }));
  const unis: UniLines[] = [];
  for (const u of chosen) {
    const own = input.programmes.filter((p) => p.universityId === u.id && atLevel(p.level, f.level));
    if (own.length === 0) continue;
    const same = new Map<string, Line>();
    const openProgrammes = new Set<string>();
    for (const p of own) {
      for (const r of p.rounds.length ? p.rounds : [NO_ROUND]) {
        const s = roundInPeriod(r, f.when, f.month, today);
        if (!s) continue;
        if (s.kind === "open") openProgrammes.add(p.id);
        const key = [r.label ?? "", r.startDate ?? "", r.deadline ?? "", r.deadlineText ?? "", r.startText ?? ""].join("|");
        const at = same.get(key);
        if (at) at.programmes++;
        else same.set(key, { r, s, programmes: 1 });
      }
    }
    const lines = [...same.values()].sort(
      (a, b) => (a.r.deadline ?? "9999").localeCompare(b.r.deadline ?? "9999") || a.r.sortOrder - b.r.sortOrder || (a.r.label ?? "").localeCompare(b.r.label ?? "")
    );
    unis.push({ u, of: own.length, lines, openProgrammes: openProgrammes.size });
  }
  return { chosen, unis };
}

function describe(input: OpeningsInput, f: OpeningsFilters, chosen: DeadlineUniversity[]): string {
  const unis = f.universities.length === 0 ? "All universities" : chosen.length === 1 ? chosen[0].name : `${chosen.length} universities`;
  const when = f.when === "month" ? `Open in ${monthLabel(f.month)}` : WHEN_LABELS[f.when];
  return [input.countryName ?? "Choose a country", unis, when, LEVEL_LABELS[f.level]].join(" · ");
}

const periodWord = (f: OpeningsFilters) => (f.when === "month" ? `Open in ${monthLabel(f.month)}` : "Open now");

const OPEN_RULE =
  "Open comes from the dates in the catalogue: a round is open from its Applications open date until its Apply by date" +
  " (in a month: it opens by the month's last day and closes on or after its first). " +
  "A round missing either date, or with them in words, cannot be judged: it is listed under To check with what the catalogue says, and not counted as open.";
const OPEN_NOTE = `${OPEN_RULE} Each round is shown once per university, with how many of its programmes share it.`;

const emptySaid = (input: OpeningsInput, f: OpeningsFilters) =>
  !input.countryName
    ? "Choose a country to see its universities."
    : f.when === "any"
      ? "None of the universities chosen has a programme at this level."
      : `None of the universities chosen is open ${f.when === "now" ? "now" : `in ${monthLabel(f.month)}`}, and none has dates to check.`;

/** Open now or in a month: the open universities, then those with rounds to check. Any time: every one. */
function sections(unis: UniLines[], f: OpeningsFilters) {
  if (f.when === "any") return { open: unis, check: [] as UniLines[] };
  return { open: unis.filter((x) => ofKind(x, "open").length), check: unis.filter((x) => ofKind(x, "check").length) };
}

/** The universities open for applications, round by round. */
export function buildOpeningsReport(input: OpeningsInput, f: OpeningsFilters, meta: { preparedOn: string; preparedBy: string | null; today: string }): TableReport {
  const { chosen, unis } = universitiesInPeriod(input, f, meta.today);
  const { open, check } = sections(unis, f);
  const rows: TableRow[] = [];
  const push = (x: UniLines, lines: Line[], prefix: string) => {
    for (const l of lines) {
      rows.push({
        group: `${prefix}${groupName(x.u)}`,
        tone: l.s.tone,
        cells: {
          round: l.r.label?.trim() || "—",
          opens: day(l.r.startDate) ?? (l.r.startText?.trim() || "—"),
          applyBy: day(l.r.deadline) ?? (l.r.deadlineText?.trim() || "—"),
          programmes: `${l.programmes} of ${x.of}`,
          status: l.s.label,
        },
      });
    }
  };
  if (f.when === "any") for (const x of open) push(x, x.lines, "");
  else {
    for (const x of open) push(x, ofKind(x, "open"), "");
    for (const x of check) push(x, ofKind(x, "check"), TO_CHECK);
  }

  const openLines = open.flatMap((x) => ofKind(x, "open"));
  const closing = openLines.filter((l) => l.s.tone === "warn" || l.s.tone === "bad").length;
  const notOpen = chosen.length - new Set([...open, ...check].map((x) => x.u.id)).size;
  const summary: TableReport["summary"] =
    f.when === "any"
      ? [
          { label: "Universities chosen", value: String(chosen.length) },
          { label: "Open now", value: String(unis.filter((x) => ofKind(x, "open").length).length), tone: "good" },
          { label: "Programmes", value: String(unis.reduce((n, x) => n + x.of, 0)) },
        ]
      : [
          { label: "Universities chosen", value: String(chosen.length) },
          { label: periodWord(f), value: String(open.length), tone: "good" },
          { label: "With dates to check", value: String(check.length) },
          { label: "Not open", value: String(notOpen), tone: "muted" },
          { label: "Programmes open", value: String(open.reduce((n, x) => n + x.openProgrammes, 0)) },
          { label: f.when === "now" ? "Closing within 30 days" : `Closing in ${monthLabel(f.month)}`, value: String(closing), tone: "warn" },
        ];
  return {
    title: "Universities open for applications",
    filters: describe(input, f, chosen),
    preparedOn: meta.preparedOn,
    preparedBy: meta.preparedBy,
    summary,
    columns: [
      { key: "round", header: "Round / call", width: 1.4 },
      { key: "opens", header: "Applications open", width: 1.3 },
      { key: "applyBy", header: "Apply by", width: 1.3 },
      { key: "programmes", header: "Programmes", width: 0.9 },
      { key: "status", header: "Status", width: 1.5 },
    ],
    rows,
    empty: emptySaid(input, f),
    note: OPEN_NOTE,
  };
}

/** How a university stands in the period, said once on its heading. */
function standing(x: UniLines | undefined, f: OpeningsFilters): string {
  if (!x) return "No programme at this level";
  const open = ofKind(x, "open");
  if (open.length) {
    const next = day(open.map((l) => l.r.deadline!).sort()[0]);
    return f.when === "month" ? `Open in ${monthLabel(f.month)} · Apply by ${next}` : `Open now · next Apply by ${next}`;
  }
  const later = ofKind(x, "later");
  if (later.length) return `Opens ${day(later.map((l) => l.r.startDate!).sort()[0])}`;
  const [check] = ofKind(x, "check");
  if (check) return check.r.deadline ? `${check.s.label} · Apply by ${day(check.r.deadline)}` : check.s.label;
  const closed = ofKind(x, "closed");
  if (closed.length) return `Closed · last Apply by ${day(closed.map((l) => l.r.deadline!).sort().at(-1))}`;
  return "No deadline on file";
}

/**
 * The same universities, and under each the registered students who have
 * applied there or are about to: their current intake, Submitted or To be
 * submitted. A university with none says so, so the report shows every one.
 * Open now or in a month, each university is listed once: with the open ones
 * if it has an open round, else under To check.
 */
export function buildUniversityApplicationsReport(
  input: OpeningsInput,
  applications: readonly OpeningApplication[],
  f: OpeningsFilters,
  meta: { preparedOn: string; preparedBy: string | null; today: string }
): TableReport {
  const { chosen, unis } = universitiesInPeriod(input, f, meta.today);
  const linesOf = new Map(unis.map((x) => [x.u.id, x]));
  const { open, check } = sections(unis, f);
  const checkOnly = check.filter((x) => !open.includes(x));
  const listed: { u: DeadlineUniversity; prefix: string }[] =
    f.when === "any"
      ? chosen.filter((u) => linesOf.has(u.id) || applications.some((a) => a.universityId === u.id)).map((u) => ({ u, prefix: "" }))
      : [...open.map((x) => ({ u: x.u, prefix: "" })), ...checkOnly.map((x) => ({ u: x.u, prefix: TO_CHECK }))];
  const rows: TableRow[] = [];
  let submitted = 0;
  let pending = 0;
  const students = new Set<string>();
  for (const { u, prefix } of listed) {
    const group = `${prefix}${groupName(u)} — ${standing(linesOf.get(u.id), f)}`;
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
      ...(f.when === "any"
        ? []
        : [
            { label: periodWord(f), value: String(open.length), tone: "good" as const },
            { label: "With dates to check", value: String(checkOnly.length) },
          ]),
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
