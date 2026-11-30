// What an applications upload will do, row by row — worked out without
// writing anything, so the preview and the apply are this one plan.
//
// The rules, as the How to fill sheet states them:
//
//   - A row matching an application the student already has in their current
//     intake (same university, programme and round) updates it. A filled cell
//     replaces what is on file; a blank cell changes nothing.
//   - Any other row is a new application in the student's current intake.
//   - A university or programme the catalogue does not have is added by a
//     Super Admin's upload, and refused for anyone else (0039 keeps the
//     catalogue a Super Admin's). A name close to one on file is never added
//     — it is a misspelling far more often than a new university.
//   - **A row is imported whole or not at all.** Anything wrong in it — a
//     student who cannot be found, a date that cannot be read, a stage the
//     country does not have — keeps the whole row out, said in the preview.
//     Importing the rest of it would add an application at the wrong stage or
//     with no deadline, which looks right and is not.
//
// Pure, with relative imports, so scripts/application-import-test.mjs runs it
// under plain Node. The action (src/lib/actions/applicationImport.ts) reads,
// gates and writes.

import { FEE_TEXT_MAX, parseFeeCurrency, parseFeeText } from "./applicationFee.ts";
import { MANUAL_STAGES, stageLabel } from "./applicationTable.ts";
import { type AppRow, isAppExampleRow } from "./applicationImportSheet.ts";
import { parseDay, programInsertValues, resolveDestination, sameLevel, universityInsertValues, type DestinationRef } from "./catalogueRows.ts";
import { LEVEL_MAX, normalizeLevel } from "./catalogueText.ts";
import { isFinalizedStage } from "./finalizedStage.ts";
import { findNearMisses, normalizeName } from "./importMerge.ts";
import { REMARK_MAX, normalizeRemark, remarkChanged } from "./leadRemarks.ts";

// ------------------------------------------------------------------ inputs

export type ImportStudent = { id: string; name: string; code: string | null; legacyCodes: string[]; email: string | null };
export type ImportDestination = DestinationRef & { pipeline: string[] };
export type ImportUniversity = { id: string; name: string; destinationId: string; active: boolean };
export type ImportProgram = { id: string; universityId: string; name: string; level: string | null };
export type ImportRound = { id: string; programId: string; label: string };

/** An application in its student's current intake, as the import compares against it. */
export type CurrentApplication = {
  id: string;
  studentId: string;
  universityId: string;
  programId: string | null;
  roundId: string | null;
  intake: string | null;
  /** The application's own deadline, not the round's or the programme's. */
  deadline: string | null;
  stage: string;
  fee: string | null;
  feeCurrency: string | null;
  requirements: string | null;
  finalized: boolean;
  remark: string | null;
};

export type PlanContext = {
  students: readonly ImportStudent[];
  destinations: readonly ImportDestination[];
  universities: readonly ImportUniversity[];
  programs: readonly ImportProgram[];
  rounds: readonly ImportRound[];
  /** Only the current intake's: an earlier intake's applications are a record, not something to update. */
  applications: readonly CurrentApplication[];
  /** A student's Applications tab: every row is this student's. */
  fixedStudentId?: string;
  /** A Super Admin's upload adds universities and programmes the catalogue lacks. */
  canAddCatalogue: boolean;
  /** student.applications.edit — without it a matching row is refused, not applied. */
  canEdit: boolean;
};

// ----------------------------------------------------------------- outputs

/** An id on file, or one that the apply will create first (a new university or programme). */
export type Ref = { id: string; pending?: undefined } | { pending: string; id?: undefined };

export type NewUniversity = { key: string; values: ReturnType<typeof universityInsertValues>; line: string };
export type NewProgram = { key: string; university: Ref; values: Omit<ReturnType<typeof programInsertValues>, "university_id">; line: string };

export type ApplicationValues = {
  intake: string | null;
  deadline: string | null;
  application_fee: string | null;
  application_fee_currency: string | null;
  special_requirements: string | null;
  /** Absent: the country's first stage, which the database sets (0011). */
  current_stage?: string;
};

export type NewApplication = {
  studentId: string;
  university: Ref;
  program: Ref | null;
  roundId: string | null;
  values: ApplicationValues;
  remark: string | null;
  label: string;
  line: string;
};

export type ApplicationPatch = Partial<Omit<ApplicationValues, "current_stage"> & { current_stage: string }>;

export type ApplicationUpdate = {
  id: string;
  studentId: string;
  patch: ApplicationPatch;
  /** A new version of the remark, or null to leave it. */
  remark: string | null;
  label: string;
  lines: string[];
};

export type ApplicationPlan = {
  universities: NewUniversity[];
  programs: NewProgram[];
  creates: NewApplication[];
  updates: ApplicationUpdate[];
  /** Rows matching an application exactly as it is on file. */
  unchanged: number;
  /** Each row not imported, and why. */
  problems: string[];
  /** The template's example row, skipped. */
  exampleRows: number;
};

// ------------------------------------------------------------------ helpers

const lower = (s: string | null | undefined) => (s ?? "").trim().toLowerCase();
const clean = (s: string | undefined) => (s ?? "").trim().replace(/\s+/g, " ");
/** "Application Submitted", "application_submitted" and "application-submitted" are one stage. */
const stageText = (s: string) => s.toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();
const short = (s: string, n = 60) => (s.length > n ? `${s.slice(0, n - 1)}…` : s);
const shown = (v: string | null | undefined) => (v === null || v === undefined || v === "" ? "—" : v);

/** A Student ID or email inside a cell, as a whole word: HMC-FALL26-IT-0012 is not inside HMC-FALL26-IT-00123. */
function containsToken(cell: string, token: string): boolean {
  if (!token) return false;
  const escaped = token.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  return new RegExp(`(^|[^a-z0-9@._-])${escaped}($|[^a-z0-9@._-])`, "i").test(cell);
}

/** What is left of a cell once the ID or email in it is taken out: the name written beside it. */
function nameBeside(cell: string, token: string): string {
  const escaped = token.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  return cell
    .replace(new RegExp(escaped, "i"), " ")
    .replace(/[()[\]]/g, " ")
    .replace(/^[\s—–\-|·,:]+|[\s—–\-|·,:]+$/g, "")
    .trim();
}

type Found<T> = { value: T; error?: undefined } | { error: string; value?: undefined };

/**
 * Which student a row means: the Student ID column, else the email column,
 * else the student column — which may carry an ID or an email beside the name
 * (the dropdown writes "Name — ID"). A name written beside an ID must be that
 * student's, or the row is refused: one of the two is a mistake, and there is
 * no telling which.
 */
export function resolveStudent(row: AppRow, students: readonly ImportStudent[]): Found<ImportStudent> | null {
  const idCell = clean(row.student_id);
  const emailCell = clean(row.student_email);
  const nameCell = clean(row.student);
  if (!idCell && !emailCell && !nameCell) return null;

  const codesOf = (s: ImportStudent) => [s.code, ...s.legacyCodes].filter((c): c is string => Boolean(c)).map(lower);
  const checkName = (s: ImportStudent, written: string): Found<ImportStudent> => {
    if (written && normalizeName(written) !== normalizeName(s.name)) {
      return { error: `names "${written}", but that Student ID / email is ${s.name}'s — correct one of them` };
    }
    return { value: s };
  };

  if (idCell) {
    const found = students.filter((s) => codesOf(s).includes(lower(idCell)));
    if (found.length === 1) return checkName(found[0], nameCell && !containsToken(nameCell, lower(idCell)) ? nameCell : nameBeside(nameCell, idCell));
    return { error: `Student ID "${idCell}" is not a registered student you can see` };
  }
  if (emailCell) {
    const found = students.filter((s) => s.email && lower(s.email) === lower(emailCell));
    if (found.length === 1) return checkName(found[0], nameCell && !containsToken(nameCell, lower(emailCell)) ? nameCell : nameBeside(nameCell, emailCell));
    if (found.length > 1) return { error: `more than one student has the email "${emailCell}" — use their Student ID` };
    return { error: `"${emailCell}" is not the email of a registered student you can see` };
  }

  const byCode = students.filter((s) => codesOf(s).some((c) => containsToken(nameCell, c)));
  if (byCode.length === 1) {
    const code = codesOf(byCode[0]).find((c) => containsToken(nameCell, c))!;
    return checkName(byCode[0], nameBeside(nameCell, code));
  }
  const byEmail = students.filter((s) => s.email && containsToken(nameCell, lower(s.email)));
  if (byEmail.length === 1) return checkName(byEmail[0], nameBeside(nameCell, byEmail[0].email!));

  const byName = students.filter((s) => normalizeName(s.name) === normalizeName(nameCell));
  if (byName.length === 1) return { value: byName[0] };
  if (byName.length > 1) return { error: `more than one student is called "${nameCell}" — use the dropdown, which adds their Student ID` };
  return { error: `"${nameCell}" is not a registered student you can see` };
}

/**
 * Which of the country's stages a cell names, by key or by label. Rejected,
 * Not eligible and Withdrawn close any application, whatever its country.
 */
export function resolveStage(cell: string, pipeline: readonly string[]): Found<string> {
  const wanted = stageText(cell);
  const candidates = [...pipeline, ...MANUAL_STAGES.filter((m) => !pipeline.includes(m))];
  const key = candidates.find((k) => stageText(k) === wanted || stageText(stageLabel(k)) === wanted);
  if (key) return { value: key };
  const offered = candidates.filter((k) => !isFinalizedStage(k)).map(stageLabel);
  return { error: `stage "${cell}" is not one of this country's stages (${offered.join(", ")})` };
}

// ------------------------------------------------------------------- the plan

/** A university the sheet names: one on file, one to add, or why neither. */
type UniversityPick =
  | { kind: "existing"; university: ImportUniversity; destination: ImportDestination | null }
  /** `add` is the university to add, when no earlier row of the sheet has already added it. */
  | { kind: "new"; key: string; name: string; destination: ImportDestination; add?: NewUniversity };

export function planApplicationImport(rows: readonly AppRow[], ctx: PlanContext): ApplicationPlan {
  const plan: ApplicationPlan = { universities: [], programs: [], creates: [], updates: [], unchanged: 0, problems: [], exampleRows: 0 };

  const destinationById = new Map(ctx.destinations.map((d) => [d.id, d]));
  const fixed = ctx.fixedStudentId ? ctx.students.find((s) => s.id === ctx.fixedStudentId) ?? null : null;
  const programsOf = new Map<string, ImportProgram[]>();
  for (const p of ctx.programs) programsOf.set(p.universityId, [...(programsOf.get(p.universityId) ?? []), p]);
  const roundsOf = new Map<string, ImportRound[]>();
  for (const r of ctx.rounds) roundsOf.set(r.programId, [...(roundsOf.get(r.programId) ?? []), r]);

  const newUniversities = new Map<string, NewUniversity>();
  const newPrograms = new Map<string, NewProgram>();
  /** Each application an accepted row has already spoken for, so a repeated row is caught. */
  const seen = new Set<string>();

  if (ctx.fixedStudentId && !fixed) {
    plan.problems.push("That student is not one you can see, so nothing was imported.");
    return plan;
  }

  /** The university a row names — on file, to be added, or why it can be neither. */
  const pickUniversity = (row: AppRow, name: string): UniversityPick | { error: string } => {
    const countryCell = clean(row.country);
    let destination: ImportDestination | null = null;
    if (countryCell) {
      const resolved = resolveDestination(countryCell, ctx.destinations);
      if (resolved.error) return { error: resolved.error };
      destination = destinationById.get(resolved.destination!.id) ?? null;
    }

    const sameName = ctx.universities.filter((u) => normalizeName(u.name) === normalizeName(name));
    const here = destination ? sameName.filter((u) => u.destinationId === destination!.id) : sameName;
    if (here.length === 1) return { kind: "existing", university: here[0], destination: destinationById.get(here[0].destinationId) ?? null };
    if (here.length > 1) {
      const where = here.map((u) => destinationById.get(u.destinationId)?.display_name ?? "another country");
      return { error: `there is a ${name} in more than one country (${where.join(", ")}) — fill in country` };
    }
    if (destination && sameName.length > 0) {
      const where = sameName.map((u) => destinationById.get(u.destinationId)?.display_name ?? "another country");
      return { error: `${name} is in the catalogue under ${where.join(", ")}, not ${destination.display_name} — correct the country, or leave it blank` };
    }

    // Added by an earlier row of this sheet.
    if (destination) {
      const key = `${destination.id}::${normalizeName(name)}`;
      if (newUniversities.has(key)) return { kind: "new", key, name, destination };
    } else {
      const pending = [...newUniversities.values()].filter((u) => normalizeName(u.values.name) === normalizeName(name));
      if (pending.length === 1) return { kind: "new", key: pending[0].key, name, destination: destinationById.get(pending[0].values.destination_id)! };
    }

    const pool = destination ? ctx.universities.filter((u) => u.destinationId === destination!.id) : ctx.universities;
    const near = findNearMisses(name, pool.map((u) => u.name));
    if (near.length > 0) {
      return { error: `${name} is not in the catalogue — did you mean ${near.map((n) => `"${n}"`).join(" or ")}? Write it as the dropdown does` };
    }
    if (!ctx.canAddCatalogue) {
      return { error: `${name} is not in the catalogue. Only a Super Admin's upload adds universities — ask one, or add it under Setup › Universities first` };
    }
    if (!destination) return { error: `${name} is a new university, so it needs its country — fill in country` };
    const city = clean(row.city);
    if (!city) return { error: `${name} is a new university, so it needs its city — fill in city` };

    // Added only once the whole row is accepted: a refused row adds nothing, not even its university.
    const key = `${destination.id}::${normalizeName(name)}`;
    const add: NewUniversity = {
      key,
      values: universityInsertValues(blankUniversity(name, city), destination.id, destination.track),
      line: `${destination.display_name} · ${name} (${city}) — new university in the catalogue`,
    };
    return { kind: "new", key, name, destination, add };
  };

  for (const row of rows) {
    if (isAppExampleRow(row)) {
      plan.exampleRows += 1;
      continue;
    }
    const universityCell = clean(row.university);
    const programmeCell = clean(row.programme);
    const roundCell = clean(row.round);

    // ------------------------------------------------------------- student
    const named = resolveStudent(row, fixed ? [fixed] : ctx.students);
    const who = fixed?.name ?? named?.value?.name ?? (clean(row.student) || clean(row.student_id) || clean(row.student_email));
    const label = [who || "(no student)", universityCell || "(no university)", programmeCell, roundCell].filter(Boolean).join(" · ");
    const refuse = (why: string) => plan.problems.push(`${label} — ${why}. Not imported.`);

    if (fixed && named?.error) {
      const written = clean(row.student) || clean(row.student_id) || clean(row.student_email);
      refuse(`this is ${fixed.name}'s Applications tab, but the row names "${written}" — upload other students' rows on the Applications page`);
      continue;
    }
    if (!fixed && !named) {
      refuse("no student given");
      continue;
    }
    if (named?.error) {
      refuse(named.error);
      continue;
    }
    const student: ImportStudent = fixed ?? named!.value!;

    // ---------------------------------------------------------- university
    if (!universityCell) {
      refuse("no university given");
      continue;
    }
    const pick = pickUniversity(row, universityCell);
    if ("error" in pick) {
      refuse(pick.error);
      continue;
    }
    const pipeline = pick.destination?.pipeline ?? [];

    // ----------------------------------------------------------- programme
    const levelCell = clean(row.level);
    const level = normalizeLevel(levelCell);
    if (!programmeCell && levelCell) {
      refuse("a level is given but no programme");
      continue;
    }
    if (level && level.length > LEVEL_MAX) {
      refuse(`the level is longer than ${LEVEL_MAX} characters`);
      continue;
    }
    let program: { kind: "existing"; program: ImportProgram } | { kind: "new"; key: string; add?: NewProgram } | null = null;
    if (programmeCell) {
      const onFile = pick.kind === "existing" ? programsOf.get(pick.university.id) ?? [] : [];
      const sameName = onFile.filter((p) => normalizeName(p.name) === normalizeName(programmeCell));
      const matched = level ? sameName.filter((p) => sameLevel(p.level, level)) : sameName;
      const universityName = pick.kind === "existing" ? pick.university.name : pick.name;
      if (matched.length === 1) {
        program = { kind: "existing", program: matched[0] };
      } else if (matched.length > 1) {
        refuse(`${universityName} has more than one "${programmeCell}" (${matched.map((p) => p.level ?? "no level").join(", ")}) — fill in level`);
        continue;
      } else if (sameName.length > 0) {
        refuse(`${universityName}'s "${programmeCell}" is ${sameName.map((p) => p.level ?? "no level").join(" / ")}, not ${level} — correct the level, or leave it blank`);
        continue;
      } else {
        const near = findNearMisses(programmeCell, onFile.map((p) => p.name));
        if (near.length > 0) {
          refuse(`"${programmeCell}" is not one of ${universityName}'s programmes — did you mean ${near.map((n) => `"${n}"`).join(" or ")}? Write it as the Programmes sheet does`);
          continue;
        }
        if (!ctx.canAddCatalogue) {
          refuse(`"${programmeCell}" is not one of ${universityName}'s programmes in the catalogue. Only a Super Admin's upload adds programmes — ask one, or add it under Setup › Universities first`);
          continue;
        }
        if (!level) {
          refuse(`"${programmeCell}" is a new programme for ${universityName}, so it needs a level (bachelors, masters, phd…)`);
          continue;
        }
        const universityKey = pick.kind === "existing" ? pick.university.id : pick.key;
        const key = `${universityKey}::${normalizeName(programmeCell)}::${level.toLowerCase()}`;
        if (newPrograms.has(key)) {
          program = { kind: "new", key };
        } else {
          const { university_id: _ignored, ...values } = programInsertValues(blankProgram(programmeCell, level), universityKey);
          program = {
            kind: "new",
            key,
            add: {
              key,
              university: pick.kind === "existing" ? { id: pick.university.id } : { pending: pick.key },
              values,
              line: `${universityName} · ${programmeCell} (${level}) — new programme in the catalogue`,
            },
          };
        }
      }
    }

    // --------------------------------------------------------------- round
    let roundId: string | null = null;
    if (roundCell) {
      if (!program) {
        refuse("a round is given but no programme — a round belongs to one");
        continue;
      }
      if (program.kind === "new") {
        refuse(`"${programmeCell}" is new, so it has no rounds yet — leave round blank, and add its rounds under Setup › Universities`);
        continue;
      }
      const rounds = roundsOf.get(program.program.id) ?? [];
      const match = rounds.filter((r) => normalizeName(r.label) === normalizeName(roundCell));
      if (match.length !== 1) {
        refuse(
          rounds.length === 0
            ? `${program.program.name} has no intake rounds — leave round blank`
            : `round "${roundCell}" is not one of ${program.program.name}'s (${rounds.map((r) => r.label).join(", ")})`
        );
        continue;
      }
      roundId = match[0].id;
    }

    // ------------------------------------------------- which application
    const universityRef: Ref = pick.kind === "existing" ? { id: pick.university.id } : { pending: pick.key };
    const programRef: Ref | null = !program ? null : program.kind === "existing" ? { id: program.program.id } : { pending: program.key };
    const identity = [student.id, universityRef.id ?? universityRef.pending, programRef ? programRef.id ?? programRef.pending : "", roundId ?? ""].join("|");
    if (seen.has(identity)) {
      refuse("the same application is on an earlier row of this sheet — only the first is used");
      continue;
    }
    /** The row is accepted: what it adds to the catalogue, and the application it speaks for, are now taken. */
    const accept = () => {
      seen.add(identity);
      if (pick.kind === "new" && pick.add) newUniversities.set(pick.key, pick.add);
      if (program?.kind === "new" && program.add) newPrograms.set(program.key, program.add);
    };

    const existing =
      pick.kind === "existing" && (!program || program.kind === "existing")
        ? ctx.applications.find(
            (a) =>
              a.studentId === student.id &&
              a.universityId === pick.university.id &&
              a.programId === (program ? program.program.id : null) &&
              a.roundId === roundId
          ) ?? null
        : null;

    if (!existing && pick.kind === "existing" && !pick.university.active) {
      refuse(`${pick.university.name} is inactive — applications can't be added for it`);
      continue;
    }

    // -------------------------------------------------------------- cells
    const cells = readCells(row, pipeline, existing);
    if ("error" in cells) {
      refuse(cells.error);
      continue;
    }

    if (!existing) {
      const values: ApplicationValues = {
        intake: cells.intake,
        deadline: cells.deadline,
        application_fee: cells.fee,
        application_fee_currency: cells.feeCurrency,
        special_requirements: cells.requirements,
        ...(cells.stage ? { current_stage: cells.stage } : {}),
      };
      const firstStage = pipeline[0] ? stageLabel(pipeline[0]) : null;
      const said = [
        cells.stage ? `stage ${stageLabel(cells.stage)}` : firstStage ? `starts at ${firstStage}` : null,
        cells.intake ? `intake ${cells.intake}` : null,
        cells.deadline ? `deadline ${cells.deadline}` : null,
        cells.fee ? `fee ${cells.fee}${cells.feeCurrency ? ` ${cells.feeCurrency}` : ""}` : null,
        cells.requirements ? "special requirements" : null,
        cells.remark ? "a remark" : null,
      ].filter(Boolean);
      accept();
      plan.creates.push({
        studentId: student.id,
        university: universityRef,
        program: programRef,
        roundId,
        values,
        remark: cells.remark,
        label,
        line: `${label} — new application${said.length ? `: ${said.join(", ")}` : ""}`,
      });
      continue;
    }

    const { patch, lines } = diff(existing, cells);
    const remark = cells.remark !== null && remarkChanged(existing.remark, cells.remark) ? cells.remark : null;
    if (remark !== null) lines.push(`remark "${short(shown(existing.remark))}" → "${short(remark)}"`);
    if (lines.length === 0) {
      accept();
      plan.unchanged += 1;
      continue;
    }
    if (!ctx.canEdit) {
      refuse("it would change an application the student already has, and your role may add applications but not change them");
      continue;
    }
    accept();
    plan.updates.push({ id: existing.id, studentId: student.id, patch, remark, label, lines: lines.map((l) => `${label} · ${l}`) });
  }

  plan.universities = [...newUniversities.values()];
  plan.programs = [...newPrograms.values()];
  return plan;
}

/** A university the sheet adds: its name and city, everything else left for Setup. */
function blankUniversity(name: string, city: string) {
  return {
    name,
    short_name: null,
    city,
    region: null,
    type: null,
    levels_offered: [],
    fields_offered: [],
    contact_email: null,
    application_fee: null,
    application_fee_currency: null,
    dsu_body: null,
  };
}

/** A programme the sheet adds: its name and level, everything else left for Setup. */
function blankProgram(name: string, level: string) {
  return {
    level,
    name,
    core_field: null,
    sub_field: null,
    page_link: null,
    interview_required: null,
    interview_details: null,
    admission_test_required: null,
    admission_test_type: null,
    application_portal_name: null,
    application_portal_link: null,
    intake_dates: [],
    tuition_fee: null,
    duration: null,
    language_requirement: null,
    application_fee: null,
    application_fee_currency: null,
    coordinator_email: null,
  };
}

type Cells = {
  intake: string | null;
  deadline: string | null;
  stage: string | null;
  fee: string | null;
  feeCurrency: string | null;
  requirements: string | null;
  remark: string | null;
};

const INTAKE_MAX = 120;
const REQUIREMENTS_MAX = 4000;

/** The row's own cells, read — null where the sheet said nothing — or the first thing wrong with them. */
function readCells(row: AppRow, pipeline: readonly string[], existing: CurrentApplication | null): Cells | { error: string } {
  const intake = clean(row.intake) || null;
  if (intake && intake.length > INTAKE_MAX) return { error: `the intake is longer than ${INTAKE_MAX} characters` };

  const dateProblems: string[] = [];
  const deadline = parseDay(row.deadline, dateProblems, "deadline");
  if (dateProblems.length > 0) return { error: dateProblems[0].replace(/; ignored$/, "") };

  let stage: string | null = null;
  const stageCell = clean(row.stage);
  if (stageCell) {
    const resolved = resolveStage(stageCell, pipeline);
    if (resolved.error) return { error: resolved.error };
    stage = resolved.value!;
    if (isFinalizedStage(stage) && !existing?.finalized) {
      return { error: `${stageLabel(stage)} comes from finalizing the university for the visa, in the applications table — leave stage blank or choose another` };
    }
  }

  const feeCell = clean(row.application_fee);
  const currencyCell = clean(row.application_fee_currency);
  const fee = parseFeeText(feeCell);
  if (fee.text && fee.text.length > FEE_TEXT_MAX) return { error: `the application fee is longer than ${FEE_TEXT_MAX} characters` };
  const currencyProblems: string[] = [];
  const currency = parseFeeCurrency(currencyCell, feeCell, currencyProblems, "application_fee_currency");
  if (currencyProblems.length > 0) return { error: currencyProblems[0].replace(/ — left unchanged$/, "") };
  if (currencyCell && fee.symbolCurrency && currency && fee.symbolCurrency !== currency) {
    return { error: `the fee says ${fee.symbolCurrency} but application_fee_currency says ${currency}` };
  }
  if (currencyCell && !fee.text && !existing?.fee) {
    return { error: "application_fee_currency is given without an application fee" };
  }

  const requirements = normalizeRemark(row.special_requirements) || null;
  if (requirements && requirements.length > REQUIREMENTS_MAX) return { error: `the special requirements are longer than ${REQUIREMENTS_MAX} characters` };
  const remark = normalizeRemark(row.remark) || null;
  if (remark && remark.length > REMARK_MAX) return { error: `the remark is longer than ${REMARK_MAX} characters` };

  return { intake, deadline, stage, fee: fee.text, feeCurrency: currency, requirements, remark };
}

/** What a matching row changes on the application: each filled cell that differs. A blank cell is not a change. */
function diff(existing: CurrentApplication, cells: Cells): { patch: ApplicationPatch; lines: string[] } {
  const patch: ApplicationPatch = {};
  const lines: string[] = [];
  if (cells.stage && cells.stage !== existing.stage) {
    patch.current_stage = cells.stage;
    lines.push(`stage ${stageLabel(existing.stage)} → ${stageLabel(cells.stage)}`);
  }
  if (cells.intake && cells.intake !== clean(existing.intake ?? "")) {
    patch.intake = cells.intake;
    lines.push(`intake ${shown(existing.intake)} → ${cells.intake}`);
  }
  if (cells.deadline && cells.deadline !== existing.deadline) {
    patch.deadline = cells.deadline;
    lines.push(`deadline ${shown(existing.deadline)} → ${cells.deadline}`);
  }
  const storedFee = parseFeeText(existing.fee).text;
  if (cells.fee && cells.fee !== storedFee) {
    patch.application_fee = cells.fee;
    lines.push(`fee ${shown(storedFee)} → ${cells.fee}`);
  }
  if (cells.feeCurrency && cells.feeCurrency !== existing.feeCurrency) {
    patch.application_fee_currency = cells.feeCurrency;
    lines.push(`fee currency ${shown(existing.feeCurrency)} → ${cells.feeCurrency}`);
  }
  if (cells.requirements && cells.requirements !== normalizeRemark(existing.requirements)) {
    patch.special_requirements = cells.requirements;
    lines.push(`special requirements "${short(shown(existing.requirements))}" → "${short(cells.requirements)}"`);
  }
  return { patch, lines };
}
