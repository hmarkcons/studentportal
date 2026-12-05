// Universities open for applications, and with the students' applications
// (src/lib/reports/universityOpeningsReport.ts, 2026-12-04).
import { test } from "node:test";
import assert from "node:assert/strict";
import {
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
  roundWindows,
} from "../src/lib/reports/universityOpeningsReport.ts";

const TODAY = "2026-12-04";
const U1 = "11111111-1111-1111-1111-111111111111";
const U2 = "22222222-2222-2222-2222-222222222222";
const U3 = "33333333-3333-3333-3333-333333333333";
const C = "99999999-9999-9999-9999-999999999999";
const META = { preparedOn: "4 Dec 2026", preparedBy: "Tester", today: TODAY };
const round = (label, deadline, extra = {}) => ({ label, startDate: null, deadline, startText: null, deadlineText: null, sortOrder: 0, ...extra });

test("the filters read from the address: several universities, a month, the default When", () => {
  const f = parseOpeningsFilters({ country: C.toUpperCase(), universities: `${U1}, ${U2},nonsense,${U1}`, when: "month", month: "2027-03", level: "masters" }, { today: TODAY, defaultWhen: "now" });
  assert.deepEqual(f, { country: C, universities: [U1, U2], when: "month", month: "2027-03", level: "masters" });
  const plain = parseOpeningsFilters(new URLSearchParams(""), { today: TODAY, defaultWhen: "any" });
  assert.deepEqual(plain, { country: "", universities: [], when: "any", month: "2026-12", level: "all" }, "no month given: this month");
  assert.equal(parseOpeningsFilters({ month: "2027-13", when: "soon" }, { today: TODAY, defaultWhen: "now" }).month, "2026-12");
  assert.equal(parseOpeningsFilters({ when: "soon" }, { today: TODAY, defaultWhen: "now" }).when, "now");
  // The address the panel writes reads back as the same filters.
  assert.deepEqual(parseOpeningsFilters(new URLSearchParams(openingsQuery(f)), { today: TODAY, defaultWhen: "now" }), f);
  assert.deepEqual(blankOpeningsFilters(TODAY, "now", C.toUpperCase(), [U1.toUpperCase()]), { country: C, universities: [U1], when: "now", month: "2026-12", level: "all" });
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

test("a round accepts applications from the day after the round before closes", () => {
  const w = roundWindows([round("Round 2", "2027-03-31"), round("Round 1", "2027-01-15"), round("Round 3", "2027-05-31"), round("Rolling", null, { deadlineText: "Rolling" }), round("Later", null, { startDate: "2027-10-01" })]);
  const by = Object.fromEntries(w.map((r) => [r.label, r]));
  assert.equal(by["Round 1"].from, null, "the first has no earlier date on file");
  assert.equal(by["Round 2"].from, "2027-01-16");
  assert.equal(by["Round 3"].from, "2027-04-01");
  assert.equal(by.Rolling.kind, "words");
  assert.equal(by.Later.kind, "none");
  const same = roundWindows([round("A", "2027-01-15"), round("B", "2027-01-15"), round("C", "2027-02-15")]);
  assert.deepEqual(same.map((r) => r.from), [null, null, "2027-01-16"], "two rounds closing the same day share a window");
});

test("open now, in a month, or any time", () => {
  const [r1, r2] = roundWindows([round("Round 1", "2026-12-20"), round("Round 2", "2027-03-31")]);
  assert.deepEqual(roundInPeriod(r1, "now", "", TODAY), { in: true, label: "Closes in 16 days", tone: "warn" });
  assert.equal(roundInPeriod(r2, "now", "", TODAY).in, false, "round 2 only opens after round 1 closes");
  assert.equal(roundInPeriod(r1, "month", "2027-02", TODAY).in, false, "closed before February");
  assert.deepEqual(roundInPeriod(r2, "month", "2027-02", TODAY), { in: true, label: "Open", tone: "good" });
  assert.deepEqual(roundInPeriod(r2, "month", "2027-03", TODAY), { in: true, label: "Closes in March 2027", tone: "warn" });
  assert.equal(roundInPeriod(r2, "month", "2026-12", TODAY).in, true, "its window starts 21 Dec, inside December");
  assert.equal(roundInPeriod(r2, "month", "2026-11", TODAY).in, false, "but not in November");
  assert.deepEqual(roundInPeriod(r2, "any", "", TODAY), { in: true, label: "Opens 21 Dec 2026", tone: null });
  const [closed] = roundWindows([round("Old", "2026-10-01")]);
  assert.equal(roundInPeriod(closed, "now", "", TODAY).in, false);
  assert.equal(roundInPeriod(closed, "any", "", TODAY).label, "Closed");
  const [words, none] = roundWindows([round("Rolling", null, { deadlineText: "Rolling" }), round("No date", null)]);
  assert.deepEqual(roundInPeriod(words, "now", "", TODAY), { in: true, label: "Rolling", tone: null }, "words are shown as written");
  assert.equal(roundInPeriod(none, "now", "", TODAY).in, false);
  assert.equal(roundInPeriod(none, "any", "", TODAY).label, "No deadline on file");
});

const UNIS = [
  { id: U1, name: "Alpha University", city: "Rome", type: "public" },
  { id: U2, name: "Beta University", city: "Milan", type: "private" },
  { id: U3, name: "Gamma University", city: "Pisa", type: "public" },
];
const prog = (id, universityId, level, rounds) => ({ id, universityId, name: `Programme ${id}`, level, rounds });
const INPUT = {
  countryName: "Italy (Public)",
  pipeline: ["documents_pending", "documents_verified", "application_submitted", "under_review", "offer_received", "visa_stage"],
  universities: UNIS,
  programmes: [
    // Alpha: open now (round 1, 20 Dec), shared by two masters programmes; a bachelors one closes in March.
    prog("a1", U1, "Masters", [round("Round 1", "2026-12-20"), round("Round 2", "2027-03-31")]),
    prog("a2", U1, "Master's", [round("Round 1", "2026-12-20"), round("Round 2", "2027-03-31")]),
    prog("a3", U1, "Bachelors", [round("Single call", "2027-03-15")]),
    // Beta: closed for good.
    prog("b1", U2, "Masters", [round("Round 1", "2026-09-01")]),
    // Gamma: one programme with no rounds at all.
    prog("g1", U3, "Masters", []),
  ],
};

test("open now: only universities with a round open today, each round once with how many share it", () => {
  const f = { country: C, universities: [], when: "now", month: "2026-12", level: "all" };
  const r = buildOpeningsReport(INPUT, f, META);
  assert.deepEqual([...new Set(r.rows.map((x) => x.group))], ["Alpha University · Rome · Public"]);
  const cells = r.rows.map((x) => [x.cells.round, x.cells.applyBy, x.cells.programmes, x.cells.status]);
  assert.deepEqual(cells, [
    ["Round 1", "20 Dec 2026", "2 of 3", "Closes in 16 days"],
    ["Single call", "15 Mar 2027", "1 of 3", "Open"],
  ]);
  const sum = Object.fromEntries(r.summary.map((s) => [s.label, s.value]));
  assert.equal(sum["Universities chosen"], "3");
  assert.equal(sum["Open now"], "1");
  assert.equal(sum["Not open then"], "2");
  assert.equal(sum.Programmes, "3");
  assert.equal(sum["Closing within 30 days"], "1");
  assert.match(r.filters, /^Italy \(Public\) · All universities · Open now · All levels$/);
  assert.match(r.note, /day after the programme's round before it closes/);
});

test("a month, several universities ticked, a level", () => {
  const march = buildOpeningsReport(INPUT, { country: C, universities: [U1, U2], when: "month", month: "2027-03", level: "masters" }, META);
  assert.deepEqual(march.rows.map((x) => [x.cells.round, x.cells.from, x.cells.status]), [["Round 2", "21 Dec 2026", "Closes in March 2027"]], "masters only: the bachelors call is left out");
  assert.equal(march.rows[0].tone, "warn");
  assert.match(march.filters, /2 universities · Open in March 2027 · Masters/);
  const july = buildOpeningsReport(INPUT, { country: C, universities: [U1, U2], when: "month", month: "2027-07", level: "all" }, META);
  assert.equal(july.rows.length, 0);
  assert.equal(july.empty, "None of the universities chosen is open in July 2027.");
  const one = buildOpeningsReport(INPUT, { country: C, universities: [U2], when: "now", month: "2026-12", level: "all" }, META);
  assert.match(one.filters, /Beta University/);
});

test("any time: every chosen university, closed and dateless rounds included", () => {
  const r = buildOpeningsReport(INPUT, { country: C, universities: [], when: "any", month: "2026-12", level: "all" }, META);
  const status = (uni) => r.rows.filter((x) => x.group.startsWith(uni)).map((x) => x.cells.status);
  assert.deepEqual(status("Alpha"), ["Closes in 16 days", "Open", "Opens 21 Dec 2026"]);
  assert.deepEqual(status("Beta"), ["Closed"]);
  assert.deepEqual(status("Gamma"), ["No deadline on file"]);
  assert.ok(!r.summary.some((s) => s.label === "Not open then"));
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

test("with the students' applications: submitted first, then to be submitted; rejections left out; every university said", () => {
  const apps = [
    app("p", U1, "documents_pending"),
    app("s2", U1, "offer_received", { submittedAt: "2026-11-20T00:00:00Z" }),
    app("s1", U1, "application_submitted", { submittedAt: "2026-11-10T00:00:00Z" }),
    app("r", U1, "rejected"),
    app("w", U2, "withdrawn"),
    app("bach", U1, "documents_pending", { level: "Bachelors" }),
  ];
  const r = buildUniversityApplicationsReport(INPUT, apps, { country: C, universities: [], when: "any", month: "2026-12", level: "all" }, META);
  const alpha = r.rows.filter((x) => x.group.startsWith("Alpha"));
  assert.equal(alpha[0].group, "Alpha University · Rome · Public — Open now · next Apply by 20 Dec 2026");
  assert.deepEqual(alpha.map((x) => [x.cells.student, x.cells.status]), [
    ["Student s1", "Submitted 10 Nov 2026"],
    ["Student s2", "Submitted 20 Nov 2026"],
    ["Student bach", "To be submitted"],
    ["Student p", "To be submitted"],
  ]);
  assert.deepEqual(alpha.map((x) => x.tone), ["good", "good", "warn", "warn"]);
  assert.notEqual(alpha[1].cells.stage, "offer_received", "the stage is said as its label, not its key");
  const beta = r.rows.filter((x) => x.group.startsWith("Beta"));
  assert.equal(beta.length, 1);
  assert.equal(beta[0].group, "Beta University · Milan · Private — Closed · last Apply by 1 Sept 2026");
  assert.equal(beta[0].cells.student, "No registered student has applied or is applying here", "a withdrawal is not an application here");
  assert.equal(r.rows.filter((x) => x.group.startsWith("Gamma"))[0].group, "Gamma University · Pisa · Public — No deadline on file");
  const sum = Object.fromEntries(r.summary.map((s) => [s.label, s.value]));
  assert.deepEqual([sum.Universities, sum.Applications, sum.Submitted, sum["To be submitted"], sum.Students], ["3", "4", "2", "2", "4"]);

  const masters = buildUniversityApplicationsReport(INPUT, apps, { country: C, universities: [U1], when: "now", month: "2026-12", level: "masters" }, META);
  assert.ok(!masters.rows.some((x) => x.cells.student === "Student bach"), "the level filter takes the applications too");
  assert.equal(masters.rows.length, 3);
  assert.equal(masters.rows[0].group, "Alpha University · Rome · Public — Open now · next Apply by 20 Dec 2026");
  const sumNow = Object.fromEntries(masters.summary.map((s) => [s.label, s.value]));
  assert.equal(sumNow["Open now"], "1");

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

  const julyOnly = buildUniversityApplicationsReport(INPUT, apps, { country: C, universities: [], when: "month", month: "2027-07", level: "all" }, META);
  assert.equal(julyOnly.rows.length, 0, "the same universities as the open report: none open in July");
});
