import { test } from "node:test";
import assert from "node:assert/strict";
import writeXlsxFile from "write-excel-file/node";
import { planApplicationImport, resolveStage, resolveStudent } from "../src/lib/applicationImportPlan.ts";
import {
  APP_KNOWN_HEADERS,
  APP_LIST_SHEET,
  APP_PROGRAMMES_SHEET,
  APP_SHEET,
  appTemplateColumns,
  normalizeAppRow,
  studentChoice,
  unreadAppColumns,
} from "../src/lib/applicationImportSheet.ts";
import { applicationImportWorkbook } from "../src/lib/applicationImportWorkbook.ts";
import { parseXlsx, parseXlsxSheets } from "../src/lib/spreadsheet.ts";

// What an applications sheet does, decided from its rows alone. The rules
// under test are the ones that would fail without a sound: a row naming the
// wrong student, a misspelt university quietly added to the catalogue, a
// stage the country does not have, a blank cell wiping what is on file, and a
// half-readable row imported with the half that could not be read missing.

// ------------------------------------------------------------ fixtures

const IT = ["documents_pending", "application_submitted", "under_review", "conditional_offer", "acceptance_letter", "pre_enrolled", "visa_applied"];
const DE = ["documents_pending", "application_submitted", "admission_letter", "university_finalized"];

const DESTINATIONS = [
  { id: "d-it", display_name: "Italy (Public)", country: "Italy", country_code: "IT", track: "public", pipeline: IT },
  { id: "d-de", display_name: "Germany (Public)", country: "Germany", country_code: "DE", track: "public", pipeline: DE },
];
const UNIVERSITIES = [
  { id: "u-sap", name: "Sapienza University of Rome", destinationId: "d-it", active: true },
  { id: "u-pad", name: "University of Padua", destinationId: "d-it", active: true },
  { id: "u-tum", name: "Technical University of Munich", destinationId: "d-de", active: true },
  { id: "u-twin-it", name: "Twin University", destinationId: "d-it", active: true },
  { id: "u-twin-de", name: "Twin University", destinationId: "d-de", active: true },
  { id: "u-old", name: "Old Closed Academy", destinationId: "d-it", active: false },
];
const PROGRAMS = [
  { id: "p-cs-m", universityId: "u-sap", name: "Computer Science", level: "masters" },
  { id: "p-cs-b", universityId: "u-sap", name: "Computer Science", level: "bachelors" },
  { id: "p-ds", universityId: "u-sap", name: "Data Science", level: "masters" },
  { id: "p-eng", universityId: "u-pad", name: "Engineering", level: "masters" },
  { id: "p-inf", universityId: "u-tum", name: "Informatics", level: "masters" },
  { id: "p-old", universityId: "u-old", name: "History", level: "bachelors" },
];
const ROUNDS = [
  { id: "r-ds-1", programId: "p-ds", label: "Round 1" },
  { id: "r-ds-2", programId: "p-ds", label: "Round 2" },
];
const STUDENTS = [
  { id: "s-jane", name: "Jane Doe", code: "HMC-FALL26-IT-0001", legacyCodes: [], email: "jane@example.com" },
  { id: "s-john", name: "John Smith", code: "HMC-FALL26-IT-0002", legacyCodes: ["HMC-OLD-0002"], email: "john@example.com" },
  { id: "s-ali-it", name: "Ali Khan", code: "HMC-FALL26-IT-0003", legacyCodes: [], email: null },
  { id: "s-ali-de", name: "Ali Khan", code: "HMC-FALL26-DE-0001", legacyCodes: [], email: null },
  { id: "s-sara", name: "Sara Ahmed", code: null, legacyCodes: [], email: "sara@example.com" },
];
const APPLICATIONS = [
  {
    id: "a-jane-ds",
    studentId: "s-jane",
    universityId: "u-sap",
    programId: "p-ds",
    roundId: "r-ds-1",
    intake: "Fall 2026",
    deadline: "2026-12-01",
    stage: "application_submitted",
    fee: "30",
    feeCurrency: "EUR",
    requirements: "Portfolio",
    finalized: false,
    remark: "Waiting for the portal",
  },
  {
    id: "a-john-eng",
    studentId: "s-john",
    universityId: "u-pad",
    programId: "p-eng",
    roundId: null,
    intake: null,
    deadline: null,
    stage: "documents_pending",
    fee: null,
    feeCurrency: null,
    requirements: null,
    finalized: false,
    remark: null,
  },
];

const ctx = (over = {}) => ({
  students: STUDENTS,
  destinations: DESTINATIONS,
  universities: UNIVERSITIES,
  programs: PROGRAMS,
  rounds: ROUNDS,
  applications: APPLICATIONS,
  canAddCatalogue: false,
  canEdit: true,
  ...over,
});
const plan = (rows, over) => planApplicationImport(rows.map((r) => normalizeAppRow(r)), ctx(over));
const only = (p) => {
  assert.equal(p.problems.length, 0, p.problems.join("\n"));
  return p;
};
const refused = (p, pattern) => {
  assert.equal(p.creates.length + p.updates.length, 0, "nothing is imported from a refused row");
  assert.equal(p.problems.length, 1, p.problems.join("\n"));
  assert.match(p.problems[0], pattern);
  assert.match(p.problems[0], /Not imported\.$/);
};

// ------------------------------------------------------------ the student

test("a student is found by the dropdown's name and ID, by ID, by email, or by a name only they have", () => {
  const found = (row) => resolveStudent(normalizeAppRow(row), STUDENTS);
  assert.equal(found({ student: studentChoice(STUDENTS[0]) }).value.id, "s-jane");
  assert.equal(found({ student: "hmc-fall26-it-0001" }).value.id, "s-jane");
  assert.equal(found({ student: "HMC-OLD-0002" }).value.id, "s-john", "a student's earlier ID still finds them");
  assert.equal(found({ student: "Sara Ahmed — sara@example.com" }).value.id, "s-sara");
  assert.equal(found({ student: "sara@example.com" }).value.id, "s-sara");
  assert.equal(found({ student: "  john   smith " }).value.id, "s-john");
  // The export's two columns, Student and Student ID.
  assert.equal(found({ Student: "Jane Doe", "Student ID": "HMC-FALL26-IT-0001" }).value.id, "s-jane");
  assert.equal(found({ email: "JOHN@example.com" }).value.id, "s-john");
  assert.equal(found({ student: "" }), null);
});

test("a name and an ID that disagree, two students of one name, or nobody, are refused", () => {
  const found = (row) => resolveStudent(normalizeAppRow(row), STUDENTS);
  assert.match(found({ student: "John Smith — HMC-FALL26-IT-0001" }).error, /names "John Smith", but that Student ID \/ email is Jane Doe's/);
  assert.match(found({ Student: "John Smith", "Student ID": "HMC-FALL26-IT-0001" }).error, /Jane Doe's/);
  assert.match(found({ student: "Ali Khan" }).error, /more than one student is called "Ali Khan"/);
  assert.equal(found({ student: "Ali Khan — HMC-FALL26-DE-0001" }).value.id, "s-ali-de");
  assert.match(found({ student: "Nobody Here" }).error, /not a registered student you can see/);
  assert.match(found({ student_id: "HMC-FALL26-IT-9999" }).error, /not a registered student you can see/);
  // An ID is a whole word: one digit more is a different student.
  assert.match(found({ student: "HMC-FALL26-IT-00012" }).error, /not a registered student/);
});

// --------------------------------------------------------------- the stage

test("a stage is the country's, by label or key; the three closing results work anywhere", () => {
  assert.equal(resolveStage("Application Submitted", IT).value, "application_submitted");
  assert.equal(resolveStage("under_review", IT).value, "under_review");
  assert.equal(resolveStage("  UNDER   review ", IT).value, "under_review");
  assert.equal(resolveStage("Not eligible", DE).value, "declined");
  assert.equal(resolveStage("Rejected", DE).value, "rejected");
  assert.equal(resolveStage("withdrawn", IT).value, "withdrawn");
  const wrong = resolveStage("Under Review", DE);
  assert.match(wrong.error, /not one of this country's stages \(Documents Pending, Application Submitted, Admission Letter, Rejected, Not eligible, Withdrawn\)/);
  assert.doesNotMatch(wrong.error, /University Finalized/, "the finalized step is not offered");
});

// ------------------------------------------------------------ new applications

test("a new application carries every cell it was given, read the one way", () => {
  const p = only(
    plan([
      {
        student: "Jane Doe — HMC-FALL26-IT-0001",
        university: "sapienza university of rome",
        programme: "Data Science",
        round: "round 2",
        intake: "Fall 2027",
        deadline: "15 Mar 2027",
        stage: "Under Review",
        application_fee: "€30",
        special_requirements: "Two references",
        remark: "Applied on the portal",
      },
    ])
  );
  assert.equal(p.creates.length, 1);
  const c = p.creates[0];
  assert.deepEqual(
    { studentId: c.studentId, university: c.university, program: c.program, roundId: c.roundId },
    { studentId: "s-jane", university: { id: "u-sap" }, program: { id: "p-ds" }, roundId: "r-ds-2" }
  );
  assert.deepEqual(c.values, {
    intake: "Fall 2027",
    deadline: "2027-03-15",
    application_fee: "30",
    application_fee_currency: "EUR",
    special_requirements: "Two references",
    current_stage: "under_review",
  });
  assert.equal(c.remark, "Applied on the portal");
  assert.match(c.line, /new application: stage Under Review, intake Fall 2027, deadline 2027-03-15, fee 30 EUR/);
});

test("a blank stage leaves a new application to start at its country's first stage", () => {
  const p = only(plan([{ student: "John Smith", university: "Technical University of Munich", programme: "Informatics" }]));
  assert.equal("current_stage" in p.creates[0].values, false);
  assert.match(p.creates[0].line, /starts at Documents Pending/);
});

test("an application with no programme yet is a new application at the university", () => {
  const p = only(plan([{ student: "John Smith", university: "Sapienza University of Rome" }]));
  assert.equal(p.creates[0].program, null);
  assert.equal(p.creates[0].roundId, null);
});

// ------------------------------------------------------------ matching rows

test("a row matching an application in the current intake updates only what it changes; a blank cell wipes nothing", () => {
  const p = only(
    plan([
      {
        student: "HMC-FALL26-IT-0001",
        university: "Sapienza University of Rome",
        programme: "Data Science",
        round: "Round 1",
        stage: "Conditional Offer",
        application_fee: "30",
        // intake, deadline, currency, requirements and remark all blank
      },
    ])
  );
  assert.equal(p.creates.length, 0);
  assert.equal(p.updates.length, 1);
  assert.deepEqual(p.updates[0].patch, { current_stage: "conditional_offer" });
  assert.equal(p.updates[0].remark, null);
  assert.deepEqual(p.updates[0].lines, ["Jane Doe · Sapienza University of Rome · Data Science · Round 1 · stage Application Submitted → Conditional Offer"]);
});

test("a row that says what is already on file changes nothing, and is counted as such", () => {
  const p = only(
    plan([
      {
        student: "HMC-FALL26-IT-0001",
        university: "Sapienza University of Rome",
        programme: "Data Science",
        round: "Round 1",
        intake: "Fall 2026",
        deadline: "2026-12-01",
        stage: "application_submitted",
        application_fee: "€30.00",
        application_fee_currency: "eur",
        special_requirements: "Portfolio",
        remark: "Waiting for the portal",
      },
    ])
  );
  assert.equal(p.updates.length + p.creates.length, 0);
  assert.equal(p.unchanged, 1);
});

test("every changed cell is said, old beside new, and a changed remark is a new version", () => {
  const p = only(
    plan([
      {
        student: "John Smith",
        university: "University of Padua",
        programme: "Engineering",
        intake: "Spring 2027",
        deadline: "2027-01-31",
        application_fee: "50",
        application_fee_currency: "GBP",
        special_requirements: "Interview",
        remark: "Called the office",
      },
    ])
  );
  const u = p.updates[0];
  assert.equal(u.id, "a-john-eng");
  assert.deepEqual(u.patch, {
    intake: "Spring 2027",
    deadline: "2027-01-31",
    application_fee: "50",
    application_fee_currency: "GBP",
    special_requirements: "Interview",
  });
  assert.equal(u.remark, "Called the office");
  assert.equal(u.lines.length, 6);
  assert.ok(u.lines.some((l) => l.endsWith("intake — → Spring 2027")));
  assert.ok(u.lines.some((l) => l.endsWith('remark "—" → "Called the office"')));
});

test("the same programme in another round is another application", () => {
  const p = only(plan([{ student: "Jane Doe — HMC-FALL26-IT-0001", university: "Sapienza University of Rome", programme: "Data Science", round: "Round 2" }]));
  assert.equal(p.creates.length, 1);
  assert.equal(p.updates.length, 0);
});

test("without permission to change applications, a matching row is refused — but one that changes nothing is not", () => {
  const change = plan([{ student: "John Smith", university: "University of Padua", programme: "Engineering", intake: "Fall 2027" }], { canEdit: false });
  refused(change, /may add applications but not change them/);
  const same = only(plan([{ student: "John Smith", university: "University of Padua", programme: "Engineering" }], { canEdit: false }));
  assert.equal(same.unchanged, 1);
});

test("the same application twice in one sheet: the first is used, the second refused", () => {
  const p = plan([
    { student: "John Smith", university: "Technical University of Munich", programme: "Informatics", stage: "Application Submitted" },
    { student: "HMC-FALL26-IT-0002", university: "technical university of munich", programme: "informatics", stage: "Rejected" },
  ]);
  assert.equal(p.creates.length, 1);
  assert.equal(p.creates[0].values.current_stage, "application_submitted");
  assert.equal(p.problems.length, 1);
  assert.match(p.problems[0], /same application is on an earlier row/);
});

// ------------------------------------------------------- whole row or nothing

test("a row with anything unreadable in it is not imported at all", () => {
  const base = { student: "John Smith", university: "Technical University of Munich", programme: "Informatics" };
  refused(plan([{ ...base, deadline: "03/04/2027" }]), /deadline "03\/04\/2027" is not a date this can read/);
  refused(plan([{ ...base, stage: "Under Review" }]), /stage "Under Review" is not one of this country's stages/);
  refused(plan([{ ...base, application_fee: "30", application_fee_currency: "Rupees" }]), /is not a currency this knows/);
  refused(plan([{ ...base, application_fee: "€30", application_fee_currency: "GBP" }]), /fee says EUR but application_fee_currency says GBP/);
  refused(plan([{ ...base, application_fee_currency: "EUR" }]), /currency is given without an application fee/);
  refused(plan([{ ...base, intake: "x".repeat(121) }]), /intake is longer than 120/);
  refused(plan([{ ...base, remark: "x".repeat(4001) }]), /remark is longer than 4000/);
  refused(plan([{ university: "Technical University of Munich" }]), /no student given/);
  refused(plan([{ student: "John Smith" }]), /no university given/);
});

test("Pre-Enrolled is not set from a sheet: it comes from finalizing the university", () => {
  refused(
    plan([{ student: "John Smith", university: "Sapienza University of Rome", programme: "Data Science", stage: "Pre-Enrolled" }]),
    /Pre-Enrolled comes from finalizing the university/
  );
  // On an application already finalized, saying Pre-Enrolled is allowed — it is what it is.
  const finalized = APPLICATIONS.map((a) => (a.id === "a-jane-ds" ? { ...a, finalized: true, stage: "pre_enrolled" } : a));
  const p = only(
    plan([{ student: "Jane Doe — HMC-FALL26-IT-0001", university: "Sapienza University of Rome", programme: "Data Science", round: "Round 1", stage: "Pre-Enrolled" }], {
      applications: finalized,
    })
  );
  assert.equal(p.unchanged, 1);
});

test("an inactive university takes no new application", () => {
  refused(plan([{ student: "John Smith", university: "Old Closed Academy", programme: "History" }]), /inactive/);
});

// ------------------------------------------------------------- the catalogue

test("a university of one name in two countries needs its country", () => {
  refused(plan([{ student: "John Smith", university: "Twin University" }]), /more than one country \(Italy \(Public\), Germany \(Public\)\) — fill in country/);
  const p = only(plan([{ student: "John Smith", university: "Twin University", country: "Germany" }]));
  assert.deepEqual(p.creates[0].university, { id: "u-twin-de" });
});

test("a country that is not the university's is refused, not taken as a new university", () => {
  refused(
    plan([{ student: "John Smith", university: "University of Padua", country: "Germany (Public)" }], { canAddCatalogue: true }),
    /in the catalogue under Italy \(Public\), not Germany \(Public\)/
  );
  refused(plan([{ student: "John Smith", university: "University of Padua", country: "Narnia" }]), /destination "Narnia" is not one the portal has/);
});

test("a university the catalogue lacks: refused for staff, added by a Super Admin with its country and city", () => {
  const row = { student: "John Smith", university: "Politecnico di Bari", country: "Italy", city: "Bari", programme: "Mechanical Engineering", level: "Master's", stage: "Application Submitted" };
  refused(plan([row]), /not in the catalogue\. Only a Super Admin's upload adds universities/);
  refused(plan([{ ...row, country: "" }], { canAddCatalogue: true }), /new university, so it needs its country/);
  refused(plan([{ ...row, city: "" }], { canAddCatalogue: true }), /new university, so it needs its city/);

  const p = only(plan([row, { ...row, student: "Jane Doe — HMC-FALL26-IT-0001", country: "", programme: "Architecture", level: "bachelors" }], { canAddCatalogue: true }));
  assert.equal(p.universities.length, 1, "a university two rows name is added once");
  const [u] = p.universities;
  assert.equal(u.key, "d-it::politecnico di bari");
  assert.deepEqual({ name: u.values.name, city: u.values.city, destination_id: u.values.destination_id, type: u.values.type }, {
    name: "Politecnico di Bari",
    city: "Bari",
    destination_id: "d-it",
    type: "public",
  });
  assert.equal(p.programs.length, 2);
  assert.deepEqual(p.programs.map((x) => [x.values.name, x.values.level, x.university.pending]), [
    ["Mechanical Engineering", "masters", u.key],
    ["Architecture", "bachelors", u.key],
  ]);
  assert.deepEqual(p.creates.map((c) => [c.studentId, c.university.pending, c.program.pending]), [
    ["s-john", u.key, p.programs[0].key],
    ["s-jane", u.key, p.programs[1].key],
  ]);
  assert.equal(p.creates[0].values.current_stage, "application_submitted", "the new university's country's stages apply");
});

test("a refused row adds nothing to the catalogue, not even the university it names", () => {
  const row = { student: "John Smith", university: "Politecnico di Bari", country: "Italy", city: "Bari", programme: "Robotics", level: "masters" };
  const bad = plan([{ ...row, deadline: "03/04/2027" }], { canAddCatalogue: true });
  refused(bad, /is not a date this can read/);
  assert.equal(bad.universities.length + bad.programs.length, 0);
  const badStage = plan([{ ...row, stage: "Admission Letter" }], { canAddCatalogue: true });
  assert.equal(badStage.universities.length + badStage.programs.length, 0);
  // A later row that is right still adds them — once — and is not taken for a repeat of the refused one.
  const later = plan([{ ...row, deadline: "03/04/2027" }, row, { ...row, student: "Jane Doe — HMC-FALL26-IT-0001" }], { canAddCatalogue: true });
  assert.equal(later.problems.length, 1);
  assert.equal(later.universities.length, 1);
  assert.equal(later.programs.length, 1);
  assert.deepEqual(later.creates.map((c) => c.studentId), ["s-john", "s-jane"]);
});

test("a name close to one on file is never added, even by a Super Admin — it is a misspelling", () => {
  refused(
    plan([{ student: "John Smith", university: "Sapeinza University of Rome", country: "Italy", city: "Rome" }], { canAddCatalogue: true }),
    /not in the catalogue — did you mean "Sapienza University of Rome"\?/
  );
  refused(
    plan([{ student: "John Smith", university: "Sapienza University of Rome", programme: "Data Sciense", level: "masters" }], { canAddCatalogue: true }),
    /did you mean "Data Science"\?/
  );
});

test("a programme: its level tells two of one name apart, and a new one needs a level", () => {
  refused(plan([{ student: "John Smith", university: "Sapienza University of Rome", programme: "Computer Science" }]), /more than one "Computer Science" \(masters, bachelors\) — fill in level/);
  const p = only(plan([{ student: "John Smith", university: "Sapienza University of Rome", programme: "computer science", level: "Bachelor's" }]));
  assert.deepEqual(p.creates[0].program, { id: "p-cs-b" });
  refused(plan([{ student: "John Smith", university: "Sapienza University of Rome", programme: "Data Science", level: "phd" }]), /is masters, not phd/);
  refused(plan([{ student: "John Smith", university: "Sapienza University of Rome", level: "masters" }]), /level is given but no programme/);
  refused(plan([{ student: "John Smith", university: "University of Padua", programme: "Robotics" }]), /Only a Super Admin's upload adds programmes/);
  refused(plan([{ student: "John Smith", university: "University of Padua", programme: "Robotics" }], { canAddCatalogue: true }), /new programme .* needs a level/);
  const added = only(plan([{ student: "John Smith", university: "University of Padua", programme: "Robotics", level: "masters" }], { canAddCatalogue: true }));
  assert.deepEqual(added.programs[0].university, { id: "u-pad" });
  assert.deepEqual(added.creates[0].program, { pending: added.programs[0].key });
});

test("a round must be one of the programme's", () => {
  refused(plan([{ student: "John Smith", university: "Sapienza University of Rome", programme: "Data Science", round: "Round 3" }]), /round "Round 3" is not one of Data Science's \(Round 1, Round 2\)/);
  refused(plan([{ student: "John Smith", university: "University of Padua", programme: "Engineering", round: "Round 1" }]), /Engineering has no intake rounds/);
  refused(plan([{ student: "John Smith", university: "University of Padua", round: "Round 1" }]), /a round is given but no programme/);
  refused(
    plan([{ student: "John Smith", university: "University of Padua", programme: "Robotics", level: "masters", round: "Round 1" }], { canAddCatalogue: true }),
    /is new, so it has no rounds yet/
  );
});

// ------------------------------------------------------- one student's tab

test("on a student's tab every row is theirs; a row naming someone else is refused", () => {
  const tab = { fixedStudentId: "s-john" };
  const p = only(plan([{ university: "Technical University of Munich", programme: "Informatics" }, { student: "John Smith — HMC-FALL26-IT-0002", university: "Twin University", country: "Italy" }], tab));
  assert.deepEqual(p.creates.map((c) => c.studentId), ["s-john", "s-john"]);
  refused(plan([{ student: "Jane Doe — HMC-FALL26-IT-0001", university: "Technical University of Munich" }], tab), /this is John Smith's Applications tab, but the row names "Jane Doe — HMC-FALL26-IT-0001" — upload other students' rows on the Applications page/);
  const unseen = plan([{ university: "Technical University of Munich" }], { fixedStudentId: "s-nobody" });
  assert.equal(unseen.creates.length, 0);
  assert.match(unseen.problems[0], /not one you can see/);
});

test("the template's example row is skipped and counted", () => {
  const p = plan([{ student: "Jane Doe — HMC-EXAMPLE", university: "Example University (delete this row)", programme: "Computer Science" }], { canAddCatalogue: true });
  assert.equal(p.exampleRows, 1);
  assert.equal(p.creates.length + p.universities.length + p.problems.length, 0);
});

// ------------------------------------------------------------ the sheet

test("headers are read the way people write them, and a column the import ignores is named", () => {
  assert.deepEqual(normalizeAppRow({ "Student ID": "X", Programme: "P", "Special requirements": "S", Notes: "N", "Application fee": "30", Currency: "EUR", Country: "Italy" }), {
    student_id: "X",
    programme: "P",
    special_requirements: "S",
    remark: "N",
    application_fee: "30",
    application_fee_currency: "EUR",
    country: "Italy",
  });
  // Two headers for one column: the filled cell wins.
  assert.equal(normalizeAppRow({ Remark: "", Notes: "kept" }).remark, "kept");
  assert.deepEqual(unreadAppColumns(["University", "Tasks", " ", "Counsellor"]), [
    'column "Tasks" is not one this upload reads, so its values were ignored',
    'column "Counsellor" is not one this upload reads, so its values were ignored',
  ]);
});

const workbook = async (scope) => {
  const { sheets, options, finish } = applicationImportWorkbook({
    scope,
    students: scope === "all" ? STUDENTS.map(studentChoice) : [],
    countries: DESTINATIONS.map((d) => d.display_name),
    universities: UNIVERSITIES.map((u) => u.name),
    stages: ["Documents Pending", "Application Submitted", "Rejected", "Not eligible", "Withdrawn"],
    levels: ["bachelors", "masters", "phd"],
    currencies: ["EUR", "GBP"],
    programmes: [{ country: "Italy (Public)", university: "Sapienza University of Rome", programme: "Data Science", level: "masters", rounds: "Round 1; Round 2" }],
  });
  const bytes = finish(await writeXlsxFile(sheets, options).toBuffer());
  return new File([bytes], "applications-template.xlsx", { type: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" });
};

test("the Applications page's template reads back as its example row alone, which the import skips", async () => {
  const file = await workbook("all");
  const sheets = await parseXlsxSheets(file);
  assert.deepEqual(sheets.map((s) => s.name), [APP_SHEET, "How to fill", APP_PROGRAMMES_SHEET, APP_LIST_SHEET]);
  assert.deepEqual(sheets[0].headers, appTemplateColumns("all").map((c) => c.key));
  assert.equal(sheets[0].headers[0], "student");
  const rows = await parseXlsx(file, { sheet: APP_SHEET, knownHeaders: APP_KNOWN_HEADERS });
  assert.equal(rows.length, 1);
  assert.equal(rows[0].deadline, "2027-03-15", "the example's deadline is a date cell, read back as the day");
  const p = planApplicationImport(rows.map(normalizeAppRow), ctx({ canAddCatalogue: true }));
  assert.equal(p.exampleRows, 1);
  assert.equal(p.creates.length + p.universities.length + p.problems.length, 0);
  assert.equal(sheets[2].rows[0].rounds, "Round 1; Round 2");
});

test("a student's template has no student column, and its rows are that student's", async () => {
  const file = await workbook("student");
  const rows = await parseXlsx(file, { sheet: APP_SHEET, knownHeaders: APP_KNOWN_HEADERS });
  assert.equal("student" in rows[0], false);
  const filled = [{ ...rows[0], university: "University of Padua", programme: "Engineering", round: "", stage: "Application Submitted", application_fee: "", application_fee_currency: "" }];
  const p = only(planApplicationImport(filled.map(normalizeAppRow), ctx({ fixedStudentId: "s-john" })));
  assert.equal(p.updates[0].id, "a-john-eng");
  assert.deepEqual(p.updates[0].patch, { current_stage: "application_submitted", intake: "Fall 2027", deadline: "2027-03-15", special_requirements: "Portfolio and a motivation letter" });
});
