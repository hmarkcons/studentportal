// The applications import sheet: its columns, what each one says, and how an
// uploaded row is read into them.
//
// One sheet serves two places. On the Applications page every row names its
// student; on a student's Applications tab every row is that student's, so
// the template drops the student column there. Both read through the same
// planner (applicationImportPlan.ts) and write through the same action
// (src/lib/actions/applicationImport.ts).
//
// Pure, with relative imports, because the unit tests read it under plain
// Node (scripts/application-import-test.mjs).

import { normalizeHeader } from "./catalogueSheet.ts";

export const APP_SHEET = "Applications";
export const APP_HELP_SHEET = "How to fill";
export const APP_PROGRAMMES_SHEET = "Programmes";
export const APP_LIST_SHEET = "Lists";

/** Where the import runs: every student's applications, or one student's. */
export type AppImportScope = "all" | "student";

export type AppColumnKey =
  | "student"
  | "student_id"
  | "student_email"
  | "country"
  | "university"
  | "city"
  | "programme"
  | "level"
  | "round"
  | "intake"
  | "deadline"
  | "stage"
  | "application_fee"
  | "application_fee_currency"
  | "special_requirements"
  | "remark";

type AppColumn = {
  key: AppColumnKey;
  width: number;
  note: string;
  /** Only on the Applications page's template; a student's tab knows whose rows they are. */
  scope?: AppImportScope;
  /** Read when present, never written into the template: the export's "Student ID", say. */
  readOnly?: boolean;
};

/** Every column, in the order the template writes them. */
export const APP_COLUMNS: readonly AppColumn[] = [
  {
    key: "student",
    width: 34,
    scope: "all",
    note:
      "Required. The student, from the dropdown — their name and Student ID. Their Student ID or email on its own also works. " +
      "Only registered students you can see are matched.",
  },
  { key: "student_id", width: 22, readOnly: true, note: "Optional, instead of student: the Student ID." },
  { key: "student_email", width: 26, readOnly: true, note: "Optional, instead of student: the student's email." },
  {
    key: "country",
    width: 22,
    note:
      "The university's country, from the dropdown. Needed only when a university of that name is in two countries, " +
      "or for a new university a Super Admin's upload adds.",
  },
  {
    key: "university",
    width: 40,
    note:
      "Required. The university as the catalogue names it — the dropdown lists them all. One that is not in the catalogue " +
      "is added by a Super Admin's upload (fill in country and city); anyone else's row is not imported.",
  },
  {
    key: "city",
    width: 16,
    note: "Only for a new university a Super Admin's upload adds — required then. Ignored for a university already on file.",
  },
  {
    key: "programme",
    width: 40,
    note:
      "The programme as the catalogue names it — copy it from the Programmes sheet. Leave blank for an application with " +
      "no programme chosen yet. One that is not in the catalogue is added by a Super Admin's upload (level is required then).",
  },
  {
    key: "level",
    width: 14,
    note: "bachelors, masters, phd, or what the university calls it. Needed only to tell two programmes of one name apart, or for a new programme.",
  },
  {
    key: "round",
    width: 18,
    note: "The programme's intake round, as the Programmes sheet lists it. Leave blank when it has none or none is chosen.",
  },
  { key: "intake", width: 14, note: "The intake applied for, e.g. Fall 2027." },
  {
    key: "deadline",
    width: 14,
    note:
      "This application's own deadline: 2027-03-15 or 15 Mar 2027, or a date cell. Leave blank and the round's or programme's " +
      "deadline applies. 03/04/2027 is refused — it is two different days.",
  },
  {
    key: "stage",
    width: 26,
    note:
      "From the dropdown: one of the university's country's stages, or Rejected, Not eligible or Withdrawn. Leave blank and a new " +
      "application starts at its country's first stage. Pre-Enrolled and University Finalized come from finalizing the university " +
      "in the table, not from here.",
  },
  { key: "application_fee", width: 16, note: "An amount — 30, €30 — or words, e.g. Free for EU students." },
  {
    key: "application_fee_currency",
    width: 14,
    note: "EUR, GBP, USD… Only beside a fee. Leave blank and it follows the € £ $ in the fee, or the programme's, university's or country's own.",
  },
  { key: "special_requirements", width: 36, note: "Anything this university asks of this student in particular." },
  { key: "remark", width: 40, note: "A staff-only remark. It is saved as a new version; the remark on file is kept in its history." },
];

/** The columns the template for `scope` writes, in order. */
export function appTemplateColumns(scope: AppImportScope): AppColumn[] {
  return APP_COLUMNS.filter((c) => !c.readOnly && (!c.scope || c.scope === scope));
}

/** 1-based position of a column in the template for `scope`. */
export function appColumnIndex(scope: AppImportScope, key: AppColumnKey): number {
  const at = appTemplateColumns(scope).findIndex((c) => c.key === key);
  if (at === -1) throw new Error(`The ${scope} template has no ${key} column`);
  return at + 1;
}

/**
 * Other spellings of a column, as people head them in their own sheets — and
 * as the applications export heads them ("Student ID", "Programme",
 * "Special requirements"), which normalizeHeader turns into these.
 */
const ALIASES: Record<string, AppColumnKey> = {
  student_name: "student",
  full_name: "student",
  student_code: "student_id",
  email: "student_email",
  destination: "country",
  university_name: "university",
  program: "programme",
  program_name: "programme",
  programme_name: "programme",
  course: "programme",
  intake_round: "round",
  application_deadline: "deadline",
  current_stage: "stage",
  status: "stage",
  fee: "application_fee",
  currency: "application_fee_currency",
  fee_currency: "application_fee_currency",
  requirements: "special_requirements",
  remarks: "remark",
  note: "remark",
  notes: "remark",
  comment: "remark",
  comments: "remark",
};

const KEYS = new Set<string>(APP_COLUMNS.map((c) => c.key));

/** The column a header means, or null when the import does not read it. */
export function appColumnFor(header: string): AppColumnKey | null {
  const h = normalizeHeader(header);
  if (KEYS.has(h)) return h as AppColumnKey;
  return ALIASES[h] ?? null;
}

/** Headers that tell the data sheet apart from the template's other sheets. */
export const APP_KNOWN_HEADERS = ["university", "programme", "stage", "intake"];

export type AppRow = Partial<Record<AppColumnKey, string>>;

/**
 * A row keyed by the columns the import reads. Two headers meaning one column
 * ("Remark" beside "Notes"): the filled cell wins.
 */
export function normalizeAppRow(raw: Record<string, string>): AppRow {
  const out: AppRow = {};
  for (const [header, value] of Object.entries(raw)) {
    const key = appColumnFor(header);
    if (!key) continue;
    const text = (value ?? "").trim();
    if (!(key in out) || (!out[key] && text)) out[key] = text;
  }
  return out;
}

/**
 * A line for each column the import does not read, so no filled-in column is
 * dropped without a word. On a student's tab the student columns are read —
 * to check every row is theirs — so they are never reported as unread.
 */
export function unreadAppColumns(headers: readonly string[]): string[] {
  return headers
    .filter((h) => h.trim() && !appColumnFor(h))
    .map((h) => `column "${h.trim()}" is not one this upload reads, so its values were ignored`);
}

/**
 * The template's greyed-out example. Its university says to delete it, and a
 * row still naming it is skipped rather than imported — a Super Admin's
 * upload would otherwise add "Example University" to the catalogue.
 */
export const EXAMPLE_UNIVERSITY = "Example University (delete this row)";

export function isAppExampleRow(row: AppRow): boolean {
  return (row.university ?? "").trim().toLowerCase().startsWith("example university");
}

export const EXAMPLE_ROW: Record<AppColumnKey, string> = {
  student: "Jane Doe — HMC-EXAMPLE",
  student_id: "",
  student_email: "",
  country: "Italy (Public)",
  university: EXAMPLE_UNIVERSITY,
  city: "",
  programme: "Computer Science",
  level: "masters",
  round: "Round 1",
  intake: "Fall 2027",
  deadline: "2027-03-15",
  stage: "Application Submitted",
  application_fee: "30",
  application_fee_currency: "EUR",
  special_requirements: "Portfolio and a motivation letter",
  remark: "Applied on the university portal",
};

/**
 * What the student dropdown offers for one student: their name and Student
 * ID, or their email until they have an ID — either is what the import
 * matches on, and the name beside it is checked against it.
 */
export function studentChoice(s: { name: string; code: string | null; email: string | null }): string {
  const name = s.name.trim() || "Unnamed student";
  if (s.code) return `${name} — ${s.code}`;
  if (s.email) return `${name} — ${s.email.trim()}`;
  return name;
}

/** The rules that apply to every row, for the top of the How to fill sheet. */
export function appGuideLines(scope: AppImportScope): string[] {
  return [
    "One row per application. Delete the grey example row before uploading (a row still naming it is skipped).",
    scope === "all"
      ? "Each row names its student. Upload on the Applications page."
      : "Every row is this student's. For several students at once, use the template on the Applications page.",
    "A row that matches an application the student already has in their current intake — same university, programme and round — updates it: " +
      "each filled cell replaces what is on file, and a blank cell changes nothing.",
    "Anything else is added as a new application, to the student's current intake.",
    "A row with something wrong in it is not imported at all, and the preview says what to fix. Nothing is saved until you press Apply.",
  ];
}

/** One line per column, for the How to fill sheet. */
export function appHelpRows(scope: AppImportScope): { column: string; note: string }[] {
  return appTemplateColumns(scope).map((c) => ({ column: c.key, note: c.note }));
}
