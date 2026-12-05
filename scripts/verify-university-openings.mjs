// Universities open for applications, and with the students' applications
// (2026-12-04) — end to end against a portal:
//
//   VERIFY_AGAINST_PRODUCTION=yes npm run check:uniopen
//
//   * three zztmp universities in Italy (Public), ticked in the panel: Alpha
//     with two masters programmes sharing a round closing in 10 days (and a
//     second round after it) and a bachelors call closing in 40; Beta, closed
//     a month ago; Gamma, with no round on file;
//   * Open now lists Alpha alone — its shared round once, "2 of 3" — and
//     counts the other two as not open; a month shows the round open then,
//     and Any time shows Beta closed and Gamma with no deadline;
//   * the applications version lists, under each university, the registered
//     students who have applied (Submitted, with the day) or are about to
//     (To be submitted) — never the one rejected — and says so where nobody has;
//   * both download as PDF and Excel;
//   * Processing finds the panel on Setup › Universities, a university's page,
//     Applications and Registered Students; a counsellor is refused the
//     reports, their downloads, and is shown none of the panels.
//
// Everything is named zztmp and removed in a finally.
import { BASE, clients, fixtures, openBrowser, reporter, requireConfirmation, signIn } from "./verify-portal-lib.mjs";

requireConfirmation("check:uniopen");

const { admin } = clients();
const fx = fixtures(admin);
const { ok, finish } = reporter();

const RUN = Date.now().toString(36);
const NAMES = { alpha: `zztmp Openings Alpha ${RUN}`, beta: `zztmp Openings Beta ${RUN}`, gamma: `zztmp Openings Gamma ${RUN}` };

// Today in Karachi, as the portal reckons it.
const today = new Date(Date.now() + 5 * 3600_000).toISOString().slice(0, 10);
const plus = (n) => new Date(Date.parse(`${today}T00:00:00Z`) + n * 86_400_000).toISOString().slice(0, 10);
const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sept", "Oct", "Nov", "Dec"];
const shortDay = (iso) => `${Number(iso.slice(8, 10))} ${MONTHS[Number(iso.slice(5, 7)) - 1]} ${iso.slice(0, 4)}`;

async function poll(fn, seconds = 30) {
  const until = Date.now() + seconds * 1000;
  for (;;) {
    const v = await fn().catch(() => null);
    if (v || Date.now() > until) return v;
    await new Promise((r) => setTimeout(r, 400));
  }
}

let browser = null;
const uniIds = [];
const studentIds = [];

try {
  const proc = await fx.staff(`uniopenproc${RUN}`, ["processing"]);
  const coun = await fx.staff(`uniopencoun${RUN}`, ["counselor"]);
  const { data: italy } = await admin.from("destinations").select("id, display_name").eq("display_name", "Italy (Public)").single();

  const uni = async (name) => {
    const { data, error } = await admin.from("universities").insert({ destination_id: italy.id, name, city: "zztmp City", type: "public" }).select("id").single();
    if (error) throw new Error(`university: ${error.message}`);
    uniIds.push(data.id);
    return data.id;
  };
  const alpha = await uni(NAMES.alpha);
  const beta = await uni(NAMES.beta);
  const gamma = await uni(NAMES.gamma);
  const programme = async (universityId, name, level, rounds) => {
    const { data, error } = await admin.from("programs").insert({ university_id: universityId, name, level }).select("id").single();
    if (error) throw new Error(`programme: ${error.message}`);
    if (rounds.length) {
      const { error: rErr } = await admin.from("program_intake_rounds").insert(rounds.map((r, i) => ({ program_id: data.id, label: r.label, application_deadline: r.deadline, sort_order: i + 1 })));
      if (rErr) throw new Error(`rounds: ${rErr.message}`);
    }
    return data.id;
  };
  const R1 = plus(10);
  const R2 = plus(100);
  const CALL = plus(40);
  const a1 = await programme(alpha, "zztmp Openings MSc One", "masters", [{ label: "Round 1", deadline: R1 }, { label: "Round 2", deadline: R2 }]);
  await programme(alpha, "zztmp Openings MSc Two", "masters", [{ label: "Round 1", deadline: R1 }, { label: "Round 2", deadline: R2 }]);
  await programme(alpha, "zztmp Openings BSc", "bachelors", [{ label: "Single call", deadline: CALL }]);
  await programme(beta, "zztmp Openings Closed MSc", "masters", [{ label: "Round 1", deadline: plus(-30) }]);
  await programme(gamma, "zztmp Openings Dateless MSc", "masters", []);

  // Registered students with an application at Alpha: one submitted, one still being prepared, one rejected.
  const student = async (tag, stage) => {
    const id = await fx.lead({
      full_name: `zztmp Openings ${tag} ${RUN}`, email: `zztmp-uniopen-${tag}-${RUN}@example.invalid`, contact_number: "0300-9999921",
      status: "registered", registration_status: "registered", registered_at: new Date().toISOString(),
      date_of_inquiry: today, processing_officer_id: proc.id, date_of_birth: "2002-04-17", address: "12 Test Street, Karachi",
      intake: "Fall 2099", level_applying_for: "masters", country_of_interest: italy.display_name,
    });
    studentIds.push(id);
    const { error } = await admin.from("applications").insert({ student_id: id, university_id: alpha, program_id: a1, intake: "Fall 2099", current_stage: stage });
    if (error) throw new Error(`application: ${error.message}`);
    return `zztmp Openings ${tag} ${RUN}`;
  };
  const SUBMITTED = await student("Sub", "application_submitted");
  const PENDING = await student("Pend", "documents_pending");
  const REJECTED = await student("Rej", "rejected");

  browser = await openBrowser();
  const page = await signIn(browser, proc.email);
  const ticked = `${alpha},${beta},${gamma}`;
  const reportAt = async (path, query) => {
    await page.goto(`${BASE}${path}?${query}`, { waitUntil: "domcontentloaded" });
    await page.locator("[data-table-report]").waitFor({ timeout: 120000 });
    return page.evaluate(() => {
      const out = { groups: [], rows: [], summary: {}, empty: document.querySelector("[data-report-empty]")?.textContent?.trim() ?? null };
      let group = null;
      for (const tr of document.querySelectorAll("[data-table-report] tbody tr")) {
        if (tr.hasAttribute("data-report-group")) {
          group = tr.textContent.trim();
          out.groups.push(group);
        } else {
          const cells = {};
          for (const td of tr.querySelectorAll("td[data-cell]")) cells[td.getAttribute("data-cell")] = td.textContent.trim();
          out.rows.push({ group, cells });
        }
      }
      for (const s of document.querySelectorAll("[data-report-summary]")) out.summary[s.getAttribute("data-report-summary")] = s.querySelector(".text-lg")?.textContent?.trim();
      return out;
    });
  };
  const q = (extra) => `country=${italy.id}&universities=${ticked}&${extra}`;

  // ------------------------------------------------------------ open now
  const now = await reportAt("/reports/universities-open", q("when=now"));
  ok("Open now lists Alpha alone", now.groups.length === 1 && now.groups[0].startsWith(NAMES.alpha), JSON.stringify(now.groups));
  ok(
    "...its round shared by two programmes once, \"2 of 3\", closing in 10 days, and the bachelors call",
    JSON.stringify(now.rows.map((r) => [r.cells.round, r.cells.applyBy, r.cells.programmes, r.cells.status])) ===
      JSON.stringify([
        ["Round 1", shortDay(R1), "2 of 3", "Closes in 10 days"],
        ["Single call", shortDay(CALL), "1 of 3", "Open"],
      ]),
    JSON.stringify(now.rows)
  );
  ok("...and counts the three chosen, one open, two not", now.summary["Universities chosen"] === "3" && now.summary["Open now"] === "1" && now.summary["Not open then"] === "2", JSON.stringify(now.summary));

  // ------------------------------------------------------------ a month, a level
  const month = R2.slice(0, 7);
  const inMonth = await reportAt("/reports/universities-open", q(`when=month&month=${month}&level=masters`));
  ok(
    "Open in the month of Round 2's deadline: Round 2, accepting from the day after Round 1, closing that month",
    inMonth.rows.length === 1 && inMonth.rows[0].cells.round === "Round 2" && inMonth.rows[0].cells.from === shortDay(plus(11)) && inMonth.rows[0].cells.status.startsWith("Closes in "),
    JSON.stringify(inMonth.rows)
  );

  // ------------------------------------------------------------ any time
  const any = await reportAt("/reports/universities-open", q("when=any"));
  const statusOf = (name) => any.rows.filter((r) => r.group?.startsWith(name)).map((r) => r.cells.status);
  ok("Any time: Beta closed, Gamma with no deadline on file", statusOf(NAMES.beta).join() === "Closed" && statusOf(NAMES.gamma).join() === "No deadline on file", JSON.stringify(any.rows));

  // ------------------------------------------------------------ with the applications
  const apps = await reportAt("/reports/university-applications", q("when=any"));
  const under = (name) => apps.rows.filter((r) => r.group?.startsWith(name));
  const alphaRows = under(NAMES.alpha);
  ok(
    "the applications version lists Alpha's submitted student first, then the one to be submitted",
    alphaRows.map((r) => r.cells.student).join("|") === `${SUBMITTED}|${PENDING}` && /^Submitted \d/.test(alphaRows[0].cells.status) && alphaRows[1].cells.status === "To be submitted",
    JSON.stringify(alphaRows)
  );
  ok("...never the rejected one", !apps.rows.some((r) => r.cells.student === REJECTED));
  ok("...Alpha's heading says how it stands", alphaRows[0]?.group === `${NAMES.alpha} · zztmp City · Public — Open now · next Apply by ${shortDay(R1)}`, alphaRows[0]?.group);
  ok(
    "...and Beta and Gamma say nobody has applied there",
    [NAMES.beta, NAMES.gamma].every((n) => under(n).length === 1 && under(n)[0].cells.student === "No registered student has applied or is applying here"),
    JSON.stringify(apps.rows.filter((r) => !r.group?.startsWith(NAMES.alpha)))
  );
  ok("...counting two applications, one submitted, one to be submitted", apps.summary.Applications === "2" && apps.summary.Submitted === "1" && apps.summary["To be submitted"] === "1", JSON.stringify(apps.summary));

  // ------------------------------------------------------------ downloads
  for (const [path, label] of [["/reports/universities-open", "open"], ["/reports/university-applications", "applications"]]) {
    const pdf = await page.request.get(`${BASE}${path}/download?${q("when=any")}&format=pdf`);
    const pdfBody = await pdf.body();
    const xlsx = await page.request.get(`${BASE}${path}/download?${q("when=any")}&format=xlsx`);
    const xlsxBody = await xlsx.body();
    ok(
      `the ${label} report downloads as PDF and Excel`,
      pdf.status() === 200 && pdfBody.subarray(0, 4).toString() === "%PDF" && xlsx.status() === 200 && xlsxBody.subarray(0, 2).toString() === "PK",
      JSON.stringify({ pdf: pdf.status(), xlsx: xlsx.status() })
    );
  }

  // ------------------------------------------------------------ the panel: tick universities, Show
  await page.goto(`${BASE}/reports/universities-open`, { waitUntil: "domcontentloaded" });
  const panel = page.locator('[data-report-panel="universities-open"]');
  await panel.waitFor({ timeout: 60000 });
  await page.waitForLoadState("networkidle").catch(() => {});
  await panel.locator('select[name="country"]').selectOption(italy.id);
  await panel.locator('select[name="universities-mode"]').selectOption("pick");
  const box = panel.locator(`[data-openings-university="${alpha}"]`);
  await box.waitFor({ timeout: 60000 });
  await box.check();
  await panel.locator(`[data-openings-university="${beta}"]`).check();
  await panel.locator("[data-report-show]").click();
  const shown = await poll(async () => (page.url().includes("universities=") ? page.url() : null), 30);
  const picked = shown ? new URL(shown).searchParams.get("universities")?.split(",") ?? [] : [];
  ok("in the panel, two universities ticked and Show: the report is of those two", picked.length === 2 && picked.includes(alpha) && picked.includes(beta), shown);
  await page.locator("[data-table-report]").waitFor({ timeout: 60000 });
  ok("...open now: Alpha", Boolean(await poll(async () => ((await page.locator("[data-report-group]").allTextContents()).join("|").includes(NAMES.alpha) ? true : null), 30)));

  // ------------------------------------------------------------ where else
  const panelOn = async (p, path, kind) => {
    await p.goto(`${BASE}${path}`, { waitUntil: "domcontentloaded" });
    await p.waitForLoadState("networkidle").catch(() => {});
    return (await p.locator(`[data-report-panel="${kind}"]`).count()) > 0;
  };
  ok("Processing finds the panel on Setup › Universities", await panelOn(page, "/setup/universities", "universities-open"));
  ok("...on a university's own page, the university fixed", (await panelOn(page, `/setup/universities/${alpha}`, "universities-open")) && (await page.locator('[data-report-panel="universities-open"] select[name="country"]').count()) === 0);
  ok("...on Applications, the applications version", await panelOn(page, "/applications", "university-applications"));
  ok("...and on Registered Students", await panelOn(page, "/students", "university-applications"));

  // ------------------------------------------------------------ a counsellor
  const cp = await signIn(browser, coun.email);
  await cp.goto(`${BASE}/reports/universities-open?${q("when=now")}`, { waitUntil: "domcontentloaded" });
  // Without page.reports the section's PageGuard refuses in place; with it, requireReportAccess redirects.
  const turnedAway = await poll(async () => (new URL(cp.url()).pathname === "/dashboard" || (await cp.locator("[data-no-page-access]").count()) > 0 ? true : null), 30);
  ok("a counsellor is turned away from the report, shown no table", Boolean(turnedAway) && (await cp.locator("[data-table-report]").count()) === 0, cp.url());
  const refused = await cp.request.get(`${BASE}/reports/university-applications/download?${q("when=any")}&format=pdf`);
  ok("...refused its download", refused.status() === 403, String(refused.status()));
  ok("...and shown no panel on Applications", !(await panelOn(cp, "/applications", "university-applications")));
} catch (e) {
  ok("the run finished", false, e?.stack ?? String(e));
} finally {
  await browser?.close().catch(() => {});
  for (const id of studentIds) await admin.from("applications").delete().eq("student_id", id);
  for (const id of uniIds) {
    const { data: ps } = await admin.from("programs").select("id").eq("university_id", id);
    for (const p of ps ?? []) await admin.from("program_intake_rounds").delete().eq("program_id", p.id);
    await admin.from("programs").delete().eq("university_id", id);
    await admin.from("universities").delete().eq("id", id);
  }
  for (const id of studentIds) await admin.from("student_cycles").delete().eq("student_id", id);
  const removed = await fx.cleanup();
  process.exitCode = finish(removed) > 0 ? 1 : 0;
}
