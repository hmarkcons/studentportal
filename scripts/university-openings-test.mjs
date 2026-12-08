// Universities open for applications, and with the students' applications
// (src/lib/reports/universityOpeningsReport.ts, 2026-12-04; open from the day
// applications open to the deadline, 2026-12-07).
import { test } from "node:test";
import assert from "node:assert/strict";
import {
  TO_CHECK,
  blankOpeningsFilters,
  buildOpeningsReport,
  buildUniversityApplicationsReport,
  currentIntakeOnly,
  monthBounds,
  monthLabel,
  monthOptions,
  openingsQuery,
  parseOpeningsFilters,
  roundInPeriod,
} from "../src/lib/reports/universityOpeningsReport.ts";

const TODAY = "2026-12-04";
const U1 = "11111111-1111-1111-1111-111111111111";
const U2 = "22222222-2222-2222-2222-222222222222";
const U3 = "33333333-3333-3333-3333-333333333333";
const C = "99999999-9999-9999-9999-999999999999";
const META = { preparedOn: "4 Dec 2026", preparedBy: "Tester", today: TODAY };
const round = (label, startDate, deadline, extra = {}) => ({ label, startDate, deadline, startText: null, deadlineText: null, sortOrder: 0, ...extra });

test("the filters read from the address: several universities, a month; Open now when none is said", () => {
  const f = parseOpeningsFilters({ country: C.toUpperCase(), universities: `${U1}, ${U2},nonsense,${U1}`, when: "month", month: "2027-03", level: "masters" }, { today: TODAY });
  assert.deepEqual(f, { country: C, universities: [U1, U2], when: "month", month: "2027-03", level: "masters" });
  const plain = parseOpeningsFilters(new URLSearchParams(""), { today: TODAY });
  assert.deepEqual(plain, { country: "", universities: [], when: "now", month: "2026-12", level: "all" }, "no When given: Open now; no month: this month");
  assert.equal(parseOpeningsFilters({ month: "2027-13", when: "soon" }, { today: TODAY }).month, "2026-12");
  assert.equal(parseOpeningsFilters({ when: "soon" }, { today: TODAY }).when, "now");
  // The address the panel writes reads back as the same filters.
  assert.deepEqual(parseOpeningsFilters(new URLSearchParams(openingsQuery(f)), { today: TODAY }), f);
  assert.deepEqual(blankOpeningsFilters(TODAY, C.toUpperCase(), [U1.toUpperCase()]), { country: C, universities: [U1], when: "now", month: "2026-12", level: "all" });
  assert.equal(blankOpeningsFilters(TODAY).when, "now", "every panel starts on Open now");
});

test("months: their bounds, names and the dropdown around today", () => {
  assert.deepEqual(monthBounds("2028-02"), { start: "2028-02-01", end: "2028-02-29" }, "a leap year's February");
  assert.deepEqual(monthBounds("2027-02"), { start: "2027-02-01", end: "2027-02-28" });
  assert.equal(monthLabel("2027-03"), "March 2027");
  const options = monthOptions(TODAY);
  assert.equal(options.length, 25);
  assert.equal(options[0].value, "2026-06");
  assert.ok(options.some((o) => o.value === "2026-12" && o.label === "December 2026"));
  assert.equal(options.at(-1).value, "2028-06");
});

test("a round is open from the day its applications open until its deadline", () => {
  const open = round("Open", "2026-11-01", "2026-12-20");
  assert.deepEqual(roundInPeriod(open, "now", "", TODAY), { kind: "open", label: "Closes in 16 days", tone: "warn" });
  assert.deepEqual(roundInPeriod(round("Opens today", TODAY, "2027-05-01"), "now", "", TODAY), { kind: "open", label: "Open", tone: "good" });

  // The bug of 2026-12-07: a round whose applications have not opened was shown as open.
  const later = round("Later", "2027-01-10", "2027-03-31");
  assert.equal(roundInPeriod(later, "now", "", TODAY), null, "not open yet: left out of Open now");
  assert.deepEqual(roundInPeriod(later, "any", "", TODAY), { kind: "later", label: "Opens 10 Jan 2027", tone: null });
  assert.equal(roundInPeriod(later, "month", "2026-12", TODAY), null, "it opens after December");
  assert.deepEqual(roundInPeriod(later, "month", "2027-01", TODAY), { kind: "open", label: "Open", tone: "good" }, "it opens within January");
  assert.deepEqual(roundInPeriod(later, "month", "2027-03", TODAY), { kind: "open", label: "Closes in March 2027", tone: "warn" });
  assert.equal(roundInPeriod(later, "month", "2027-04", TODAY), null, "closed before April");

  const closed = round("Closed", "2026-08-01", "2026-10-01");
  assert.equal(roundInPeriod(closed, "now", "", TODAY), null);
  assert.deepEqual(roundInPeriod(closed, "any", "", TODAY), { kind: "closed", label: "Closed", tone: "muted" });
  assert.equal(roundInPeriod(round("Old, no opening date", null, "2026-10-01"), "now", "", TODAY), null, "a passed deadline is closed, with or without an opening date");
});

test("a round whose dates do not say is To check, never open", () => {
  const noOpening = round("Call", null, "2027-02-01");
  assert.deepEqual(roundInPeriod(noOpening, "now", "", TODAY), { kind: "check", label: "Opening date not on file", tone: null });
  assert.deepEqual(roundInPeriod(noOpening, "any", "", TODAY), { kind: "check", label: "Opening date not on file", tone: null });
  const openingInWords = round("Call", null, "2027-02-01", { startText: "Not yet published - expected Jan-2027" });
  assert.deepEqual(roundInPeriod(openingInWords, "now", "", TODAY), { kind: "check", label: "Opens: Not yet published - expected Jan-2027", tone: null });
  const words = round("Round 1", null, null, { deadlineText: "Not yet published - expected May-2027", startText: "Not yet published - expected Mar-2027" });
  assert.deepEqual(roundInPeriod(words, "now", "", TODAY), { kind: "check", label: "Not yet published - expected May-2027", tone: null });
  assert.deepEqual(roundInPeriod(round("No deadline", "2026-11-01", null), "now", "", TODAY), { kind: "check", label: "No deadline on file", tone: null });
  const nothing = round(null, null, null);
  assert.equal(roundInPeriod(nothing, "now", "", TODAY), null, "nothing on file: nothing to check");
  assert.deepEqual(roundInPeriod(nothing, "any", "", TODAY), { kind: "none", label: "No deadline on file", tone: "muted" });
});

const UNIS = [
  { id: U1, name: "Alpha University", city: "Rome", type: "public" },
  { id: U2, name: "Beta University", city: "Milan", type: "private" },
  { id: U3, name: "Gamma University", city: "Pisa", type: "public" },
];
const prog = (id, universityId, level, rounds) => ({ id, universityId, name: `Programme ${id}`, level, rounds });
const R1 = round("Round 1", "2026-11-01", "2026-12-20");
const R2 = round("Round 2", "2026-12-21", "2027-03-31");
const INPUT = {
  countryName: "Italy (Public)",
  pipeline: ["documents_pending", "documents_verified", "application_submitted", "under_review", "offer_received", "visa_stage"],
  universities: UNIS,
  programmes: [
    // Alpha: two masters programmes share Round 1 (open, closing 20 Dec) and Round 2 (opens 21 Dec);
    // a bachelors call open until March; a masters call with no opening date on file.
    prog("a1", U1, "Masters", [R1, R2]),
    prog("a2", U1, "Master's", [R1, R2]),
    prog("a3", U1, "Bachelors", [round("Single call", "2026-10-15", "2027-03-15")]),
    prog("a4", U1, "Masters", [round("Call", null, "2027-02-28")]),
    // Beta: one closed round; one with its dates in words.
    prog("b1", U2, "Masters", [round("Round 1", "2026-06-01", "2026-09-01")]),
    prog("b2", U2, "Masters", [round("Round 1", null, null, { deadlineText: "Not yet published - expected May-2027", startText: "Not yet published - expected Mar-2027" })]),
    // Gamma: one programme with no rounds; one opening in February.
    prog("g1", U3, "Masters", []),
    prog("g2", U3, "Masters", [round("Round 1", "2027-02-01", "2027-04-30")]),
  ],
};
const groups = (r) => [...new Set(r.rows.map((x) => x.group))];
const sum = (r) => Object.fromEntries(r.summary.map((s) => [s.label, s.value]));

test("open now: the open universities and only their open rounds, then the rounds to check", () => {
  const r = buildOpeningsReport(INPUT, { country: C, universities: [], when: "now", month: "2026-12", level: "all" }, META);
  assert.deepEqual(groups(r), ["Alpha University · Rome · Public", `${TO_CHECK}Alpha University · Rome · Public`, `${TO_CHECK}Beta University · Milan · Private`]);
  assert.deepEqual(
    r.rows.map((x) => [x.cells.round, x.cells.opens, x.cells.applyBy, x.cells.programmes, x.cells.status]),
    [
      ["Round 1", "1 Nov 2026", "20 Dec 2026", "2 of 4", "Closes in 16 days"],
      ["Single call", "15 Oct 2026", "15 Mar 2027", "1 of 4", "Open"],
      ["Call", "—", "28 Feb 2027", "1 of 4", "Opening date not on file"],
      ["Round 1", "Not yet published - expected Mar-2027", "Not yet published - expected May-2027", "1 of 2", "Not yet published - expected May-2027"],
    ]
  );
  assert.ok(!r.rows.some((x) => x.cells.round === "Round 2"), "Round 2 opens on 21 Dec: not open now");
  assert.ok(!r.rows.some((x) => x.group.includes("Gamma")), "Gamma opens in February and has nothing to check");
  assert.deepEqual(
    [sum(r)["Universities chosen"], sum(r)["Open now"], sum(r)["With dates to check"], sum(r)["Not open"], sum(r)["Programmes open"], sum(r)["Closing within 30 days"]],
    ["3", "1", "2", "1", "3", "1"]
  );
  assert.match(r.filters, /^Italy \(Public\) · All universities · Open now · All levels$/);
  assert.match(r.note, /from its Applications open date until its Apply by date/);
  assert.ok(r.rows.filter((x) => x.group.startsWith(TO_CHECK)).every((x) => x.tone === null), "rounds to check are not coloured as open");
});

test("a month, several universities ticked, a level", () => {
  const march = buildOpeningsReport(INPUT, { country: C, universities: [U1, U2], when: "month", month: "2027-03", level: "masters" }, META);
  assert.deepEqual(
    march.rows.map((x) => [x.group, x.cells.round, x.cells.status]),
    [
      ["Alpha University · Rome · Public", "Round 2", "Closes in March 2027"],
      [`${TO_CHECK}Beta University · Milan · Private`, "Round 1", "Not yet published - expected May-2027"],
    ],
    "masters only; the call that closed in February is gone"
  );
  assert.equal(march.rows[0].tone, "warn");
  assert.match(march.filters, /2 universities · Open in March 2027 · Masters/);
  assert.equal(sum(march)["Open in March 2027"], "1");

  const december = buildOpeningsReport(INPUT, { country: C, universities: [U1], when: "month", month: "2026-12", level: "masters" }, META);
  assert.deepEqual(december.rows.filter((x) => !x.group.startsWith(TO_CHECK)).map((x) => [x.cells.round, x.cells.status]), [["Round 1", "Closes in December 2026"], ["Round 2", "Open"]], "Round 2 opens on 21 December");

  const gamma = (month) => buildOpeningsReport(INPUT, { country: C, universities: [U3], when: "month", month, level: "all" }, META);
  assert.equal(gamma("2027-01").rows.length, 0, "Gamma opens in February");
  assert.equal(gamma("2027-01").empty, "None of the universities chosen is open in January 2027, and none has dates to check.");
  assert.deepEqual(gamma("2027-02").rows.map((x) => x.cells.status), ["Open"]);
});

test("any time: every chosen university, every round, how each stands today, in one list", () => {
  const r = buildOpeningsReport(INPUT, { country: C, universities: [], when: "any", month: "2026-12", level: "all" }, META);
  assert.ok(!r.rows.some((x) => x.group.startsWith(TO_CHECK)));
  const status = (uni) => r.rows.filter((x) => x.group.startsWith(uni)).map((x) => x.cells.status);
  assert.deepEqual(status("Alpha"), ["Closes in 16 days", "Opening date not on file", "Open", "Opens 21 Dec 2026"]);
  assert.deepEqual(status("Beta"), ["Closed", "Not yet published - expected May-2027"]);
  assert.deepEqual(status("Gamma"), ["Opens 1 Feb 2027", "No deadline on file"]);
  assert.deepEqual([sum(r)["Universities chosen"], sum(r)["Open now"], sum(r).Programmes], ["3", "1", "8"]);
});

test("only each student's current intake: an application with no intake belongs to the first", () => {
  const cycles = [
    { id: "c1", studentId: "s1", sequence: 1, isCurrent: false },
    { id: "c2", studentId: "s1", sequence: 2, isCurrent: true },
    { id: "d1", studentId: "s2", sequence: 1, isCurrent: false },
  ];
  const apps = [
    { id: "old", studentId: "s1", cycleId: "c1" },
    { id: "now", studentId: "s1", cycleId: "c2" },
    { id: "legacy", studentId: "s1", cycleId: null },
    { id: "only", studentId: "s2", cycleId: null },
    { id: "nocycles", studentId: "s3", cycleId: null },
  ];
  assert.deepEqual(currentIntakeOnly(apps, cycles).map((a) => a.id), ["now", "only", "nocycles"], "the last by sequence when none is marked current");
});

const app = (id, universityId, stage, extra = {}) => ({
  id,
  studentId: `stu-${id}`,
  studentName: `Student ${id}`,
  studentCode: `HMC-${id}`,
  universityId,
  programName: "Programme a1",
  level: "Masters",
  roundLabel: "Round 1",
  deadline: "2026-12-20",
  deadlineText: null,
  stage,
  createdAt: "2026-11-01T00:00:00Z",
  submittedAt: null,
  officer: "Officer O",
  cycleId: null,
  ...extra,
});

test("with the students' applications: submitted first, then to be submitted; rejections left out; each university once", () => {
  const apps = [
    app("p", U1, "documents_pending"),
    app("s2", U1, "offer_received", { submittedAt: "2026-11-20T00:00:00Z" }),
    app("s1", U1, "application_submitted", { submittedAt: "2026-11-10T00:00:00Z" }),
    app("r", U1, "rejected"),
    app("w", U2, "withdrawn"),
    app("bach", U1, "documents_pending", { level: "Bachelors" }),
  ];
  const any = buildUniversityApplicationsReport(INPUT, apps, { country: C, universities: [], when: "any", month: "2026-12", level: "all" }, META);
  const alpha = any.rows.filter((x) => x.group.startsWith("Alpha"));
  assert.equal(alpha[0].group, "Alpha University · Rome · Public — Open now · next Apply by 20 Dec 2026");
  assert.deepEqual(alpha.map((x) => [x.cells.student, x.cells.status]), [
    ["Student s1", "Submitted 10 Nov 2026"],
    ["Student s2", "Submitted 20 Nov 2026"],
    ["Student bach", "To be submitted"],
    ["Student p", "To be submitted"],
  ]);
  assert.deepEqual(alpha.map((x) => x.tone), ["good", "good", "warn", "warn"]);
  assert.notEqual(alpha[1].cells.stage, "offer_received", "the stage is said as its label, not its key");
  const beta = any.rows.filter((x) => x.group.startsWith("Beta"));
  assert.deepEqual(beta.map((x) => [x.group, x.cells.student]), [["Beta University · Milan · Private — Not yet published - expected May-2027", "No registered student has applied or is applying here"]], "a withdrawal is not an application here");
  assert.equal(any.rows.filter((x) => x.group.startsWith("Gamma"))[0].group, "Gamma University · Pisa · Public — Opens 1 Feb 2027");
  assert.deepEqual([sum(any).Universities, sum(any).Applications, sum(any).Submitted, sum(any)["To be submitted"], sum(any).Students], ["3", "4", "2", "2", "4"]);

  // Open now: Alpha with the open ones (though it has a round to check too), Beta under To check, Gamma left out.
  const now = buildUniversityApplicationsReport(INPUT, apps, { country: C, universities: [], when: "now", month: "2026-12", level: "all" }, META);
  assert.deepEqual(groups(now), [
    "Alpha University · Rome · Public — Open now · next Apply by 20 Dec 2026",
    `${TO_CHECK}Beta University · Milan · Private — Not yet published - expected May-2027`,
  ]);
  assert.deepEqual([sum(now).Universities, sum(now)["Open now"], sum(now)["With dates to check"]], ["2", "1", "1"]);

  const masters = buildUniversityApplicationsReport(INPUT, apps, { country: C, universities: [U1], when: "now", month: "2026-12", level: "masters" }, META);
  assert.ok(!masters.rows.some((x) => x.cells.student === "Student bach"), "the level filter takes the applications too");
  assert.equal(masters.rows.length, 3);

  const january = buildUniversityApplicationsReport(INPUT, apps, { country: C, universities: [U3], when: "month", month: "2027-01", level: "all" }, META);
  assert.equal(january.rows.length, 0, "the same universities as the open report: Gamma opens in February");

  const worded = buildUniversityApplicationsReport(
    INPUT,
    [app("t", U1, "documents_pending", { deadline: null, deadlineText: "Not yet published - expected Feb 2027" }), app("n", U1, "documents_pending", { deadline: null })],
    { country: C, universities: [U1], when: "any", month: "2026-12", level: "all" },
    META
  );
  assert.deepEqual(
    worded.rows.map((x) => x.cells.applyBy),
    ["—", "Not yet published - expected Feb 2027"],
    "a round's deadline in words is shown in place of the date; nothing on file is a dash"
  );
});
