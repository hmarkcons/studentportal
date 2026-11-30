// Importing applications from Excel, end to end against a deployed portal:
//
//   VERIFY_AGAINST_PRODUCTION=yes npm run check:appimport
//
//   * the Excel sample downloads from the Applications page with a student
//     column, and from a student's tab without one; its dropdowns are filled
//     from live data (the students, the catalogue, the stages) on a hidden
//     Lists sheet, and the Programmes sheet lists each programme's rounds;
//   * a Super Admin's upload on the Applications page previews first and
//     writes nothing; applying it updates the application a row matches
//     (stage, fee, a new remark version), adds new ones in the student's
//     current intake, and adds a university and programme the catalogue
//     lacked — while the rows with something wrong in them are left out,
//     each named;
//   * the same sheet again changes nothing, and a row with blank cells
//     changes only the cells it fills;
//   * on a student's tab, Processing's upload adds to that student only: a
//     row naming another student is refused, and so is a university the
//     catalogue lacks — only a Super Admin's upload adds one;
//   * a counsellor, who may not add applications, is offered no import.
//
// Everything is named zztmp and removed in a finally.
import writeXlsxFile from "write-excel-file/node";
import { unzipSync, strFromU8 } from "fflate";
import { BASE, clients, fixtures, openBrowser, reporter, requireConfirmation, signIn } from "./verify-portal-lib.mjs";
import { parseXlsxSheets } from "../src/lib/spreadsheet.ts";

requireConfirmation("check:appimport");

const { admin } = clients();
const fx = fixtures(admin);
const { ok, finish } = reporter();

const RUN = Date.now().toString(36);
const UNI = `zztmp Appimport University ${RUN}`;
const NEW_UNI = `zztmp Appimport Added University ${RUN}`;
const BRAND_NEW = `zztmp Appimport Refused University ${RUN}`;
const PROG_A = "zztmp Appimport Programme A";
const PROG_B = "zztmp Appimport Programme B";
const NEW_PROG = "zztmp Appimport Added Programme";
const ROUND = "zztmp Round 1";

async function poll(fn, seconds = 30) {
  const until = Date.now() + seconds * 1000;
  for (;;) {
    const v = await fn().catch(() => null);
    if (v || Date.now() > until) return v;
    await new Promise((r) => setTimeout(r, 400));
  }
}

const hydrated = (page, selector) =>
  page.waitForFunction((s) => {
    const el = document.querySelector(s);
    return Boolean(el && Object.keys(el).some((k) => k.startsWith("__reactProps")));
  }, selector, { timeout: 60000 });

/** An .xlsx of these rows under these headers, as staff would fill the sample in. */
async function sheet(headers, rows) {
  const data = [headers.map((h) => ({ value: h, type: String })), ...rows.map((r) => headers.map((h) => ({ value: r[h] || undefined, type: String })))];
  const buffer = await writeXlsxFile([{ data, sheet: "Applications" }]).toBuffer();
  return { name: `zztmp-applications-${RUN}.xlsx`, mimeType: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet", buffer };
}
const HEADERS = ["student", "country", "university", "city", "programme", "level", "round", "intake", "deadline", "stage", "application_fee", "application_fee_currency", "special_requirements", "remark"];

const panelOf = (page) => page.locator("details[data-import-applications]").first();

/** Opens the import, uploads the file, previews; waits for the action's own answer, never for wording. */
async function preview(page, url, file) {
  await page.goto(url, { waitUntil: "domcontentloaded" });
  const panel = panelOf(page);
  await panel.waitFor({ timeout: 60000 });
  await panel.locator("summary").first().click();
  await hydrated(page, "details[data-import-applications] form button[type=submit]");
  await panel.locator('input[type="file"]').setInputFiles(file);
  await panel.getByRole("button", { name: "Preview" }).click();
  const report = panel.locator("[data-import-report]").first();
  await report.waitFor({ timeout: 90000 });
  return { panel, mode: await report.getAttribute("data-import-report"), text: (await report.innerText()).replace(/\s+/g, " ") };
}

async function apply(panel) {
  await panel.getByRole("button", { name: "Apply these changes" }).click();
  const report = panel.locator('[data-import-report="applied"], [data-import-report="error"]').first();
  await report.waitFor({ timeout: 120000 });
  return { mode: await report.getAttribute("data-import-report"), text: (await report.innerText()).replace(/\s+/g, " ") };
}

let browser = null;
const studentIds = [];

try {
  const sup = await fx.staff(`appimpsuper${RUN}`, ["super_admin"]);
  const proc = await fx.staff(`appimpproc${RUN}`, ["processing"]);
  const coun = await fx.staff(`appimpcoun${RUN}`, ["counselor"]);

  const { data: italy } = await admin.from("destinations").select("id, display_name, pipeline_stages").eq("display_name", "Italy (Public)").single();
  for (const s of ["documents_pending", "application_submitted", "under_review"]) {
    if (!italy.pipeline_stages.includes(s)) throw new Error(`Italy (Public)'s pipeline has no ${s}: ${italy.pipeline_stages.join(", ")}`);
  }

  async function student(name, email, counselorId) {
    const id = await fx.lead({
      full_name: name, email, contact_number: "0300-9999972",
      status: "registered", registration_status: "registered", registered_at: new Date().toISOString(),
      date_of_inquiry: new Date().toISOString().slice(0, 10), processing_officer_id: proc.id, assigned_counselor_id: counselorId,
      date_of_birth: "2002-04-17", address: "12 Test Street, Karachi", intake: "Fall 2099", level_applying_for: "masters",
      country_of_interest: italy.display_name,
    });
    studentIds.push(id);
    await admin.from("lead_destinations").insert({ lead_id: id, destination_id: italy.id, is_backup: false });
    const { data } = await admin.from("leads").select("student_code").eq("id", id).single();
    return { id, name, code: data.student_code, choice: data.student_code ? `${name} — ${data.student_code}` : name };
  }
  // A is the counsellor's, so they can open A's tab; B is not.
  const A = await student(`zztmp Appimport Alpha ${RUN}`, `zztmp-appimp-a-${RUN}@example.invalid`, coun.id);
  const B = await student(`zztmp Appimport Beta ${RUN}`, `zztmp-appimp-b-${RUN}@example.invalid`, null);

  const { data: uni, error: uniError } = await admin.from("universities").insert({ destination_id: italy.id, name: UNI, city: "zztmp City", type: "public" }).select("id").single();
  if (uniError) throw new Error(`university: ${uniError.message}`);
  const { data: progs, error: progError } = await admin.from("programs").insert([PROG_A, PROG_B].map((name) => ({ university_id: uni.id, level: "masters", name }))).select("id, name");
  if (progError) throw new Error(`programmes: ${progError.message}`);
  const prog = Object.fromEntries(progs.map((p) => [p.name, p.id]));
  const { data: round, error: roundError } = await admin.from("program_intake_rounds").insert({ program_id: prog[PROG_A], label: ROUND, application_deadline: "2099-01-15", sort_order: 1 }).select("id").single();
  if (roundError) throw new Error(`round: ${roundError.message}`);
  const { data: existing, error: appError } = await admin
    .from("applications")
    .insert({ student_id: A.id, university_id: uni.id, program_id: prog[PROG_A], round_id: round.id, intake: "Fall 2099", current_stage: "documents_pending" })
    .select("id")
    .single();
  if (appError) throw new Error(`application: ${appError.message}`);

  const appsOf = async (id) => (await admin.from("applications").select("*, remark:application_remark_current(body), university:universities(name, city), program:programs(name, level)").eq("student_id", id)).data ?? [];
  const readApp = async (id) => (await admin.from("applications").select("*, remark:application_remark_current(body)").eq("id", id).single()).data;
  const universityNamed = async (name) => (await admin.from("universities").select("id, name, city, destination_id, type").eq("name", name)).data ?? [];

  browser = await openBrowser();
  const page = await signIn(browser, sup.email);

  // ------------------------------------------------------------ the sample
  console.log("\n--- the Excel sample ---");
  await page.goto(`${BASE}/applications`, { waitUntil: "domcontentloaded" });
  await panelOf(page).waitFor({ timeout: 60000 });
  ok("the Applications page offers the import to a Super Admin", (await panelOf(page).count()) === 1);
  const href = await panelOf(page).locator("[data-applications-template]").getAttribute("href");
  ok("its sample is /api/samples/applications", href === "/api/samples/applications", href);

  const download = await page.request.get(`${BASE}/api/samples/applications`);
  ok("the sample downloads as an .xlsx", download.status() === 200 && /spreadsheetml/.test(download.headers()["content-type"] ?? ""), `${download.status()} ${download.headers()["content-type"]}`);
  const bytes = await download.body();
  const sheets = await parseXlsxSheets(new File([bytes], "sample.xlsx"));
  ok("it has the Applications, How to fill, Programmes and Lists sheets", JSON.stringify(sheets.map((s) => s.name)) === JSON.stringify(["Applications", "How to fill", "Programmes", "Lists"]), sheets.map((s) => s.name).join(", "));
  const [data, , programmes, lists] = sheets;
  ok("the first column is the student", data.headers[0] === "student", data.headers.join(", "));
  ok("its one row is the greyed example", data.rows.length === 1 && /^Example University/.test(data.rows[0].university), JSON.stringify(data.rows));
  ok("the student list has the fixture students, by name and Student ID", [A, B].every((s) => lists.rows.some((r) => r.students === s.choice)), A.choice);
  ok("the university list has the fixture university", lists.rows.some((r) => r.universities === UNI));
  ok("the stage list offers Application Submitted and Not eligible, not Pre-Enrolled", lists.rows.some((r) => r.stages === "Application Submitted") && lists.rows.some((r) => r.stages === "Not eligible") && !lists.rows.some((r) => r.stages === "Pre-Enrolled"));
  const listed = programmes.rows.find((r) => r.university === UNI && r.programme === PROG_A);
  ok("the Programmes sheet lists the fixture programme with its country, level and round", listed?.country === "Italy (Public)" && listed?.level === "masters" && listed?.rounds === ROUND, JSON.stringify(listed));
  const files = unzipSync(new Uint8Array(bytes));
  const workbookXml = strFromU8(files["xl/workbook.xml"]);
  // veryHidden, as addDropdownsAndHideSheets writes it: not even Unhide in Excel's menu shows it.
  ok("the Lists sheet is hidden", /<sheet\b(?=[^>]*name="Lists")(?=[^>]*state="(?:very)?[hH]idden")[^>]*>/.test(workbookXml), workbookXml.match(/<sheet\b[^>]*name="Lists"[^>]*>/)?.[0]);
  const sheet1 = strFromU8(files["xl/worksheets/sheet1.xml"]);
  ok("the Applications sheet carries its dropdowns", (sheet1.match(/<dataValidation /g) ?? []).length === 6, String((sheet1.match(/<dataValidation /g) ?? []).length));

  const one = await page.request.get(`${BASE}/api/samples/applications?student=${A.id}`);
  const oneSheets = await parseXlsxSheets(new File([await one.body()], "one.xlsx"));
  ok("a student's sample has no student column", one.status() === 200 && !oneSheets[0].headers.includes("student") && oneSheets[0].headers[0] === "country", oneSheets[0]?.headers.join(", "));

  // ------------------------------------------------- a Super Admin's upload
  console.log("\n--- a Super Admin's upload, on the Applications page ---");
  const upload = await sheet(HEADERS, [
    // Matches A's application: moves its stage, sets a fee, writes a remark.
    { student: A.choice, university: UNI, programme: PROG_A, round: ROUND, stage: "Application Submitted", application_fee: "€40", remark: "zztmp remark one" },
    // New for B.
    { student: B.name, university: UNI, programme: PROG_B, intake: "Fall 2099", deadline: "2099-02-01", stage: "Under Review", special_requirements: "zztmp two references" },
    // New for B at a university and programme the catalogue lacks.
    { student: B.choice, country: "Italy (Public)", university: NEW_UNI, city: "zztmp Town", programme: NEW_PROG, level: "masters" },
    // Left out: nobody of that name; a deadline that is two days.
    { student: `zztmp Nobody ${RUN}`, university: UNI, programme: PROG_B },
    { student: A.choice, university: UNI, programme: PROG_B, deadline: "03/04/2099" },
    // The template's example.
    { student: "Jane Doe — HMC-EXAMPLE", university: "Example University (delete this row)", programme: "Computer Science" },
  ]);
  const shown = await preview(page, `${BASE}/applications`, upload);
  ok("the preview answers as a preview", shown.mode === "preview", shown.text.slice(0, 300));
  ok("it will add 2 applications, 1 university and 1 programme", /Will add 2 applications, 1 university, 1 programme\./.test(shown.text), shown.text.slice(0, 300));
  ok("it will update 1 application", /Will update 1 application\./.test(shown.text), shown.text.slice(0, 300));
  ok("it names the stage change, old beside new", shown.text.includes(`${PROG_A} · ${ROUND} · stage Documents Pending → Application Submitted`), shown.text);
  ok("it names the new university", shown.text.includes(`Italy (Public) · ${NEW_UNI} (zztmp Town) — new university in the catalogue`));
  ok("it leaves out the student it cannot find, saying so", shown.text.includes(`zztmp Nobody ${RUN}`) && /is not a registered student you can see\. Not imported\./.test(shown.text));
  ok("it leaves out the row whose deadline it cannot read", /deadline "03\/04\/2099" is not a date this can read/.test(shown.text));
  ok("the example row is not among the rows reported", !shown.text.includes("Example University"));

  ok("a preview writes nothing", (await readApp(existing.id)).current_stage === "documents_pending" && (await appsOf(B.id)).length === 0 && (await universityNamed(NEW_UNI)).length === 0);

  const applied = await apply(shown.panel);
  ok("applying answers as applied", applied.mode === "applied", applied.text.slice(0, 300));
  ok("it says what it added and updated", /Added 2 applications, 1 university, 1 programme\./.test(applied.text) && /Updated 1 application\./.test(applied.text), applied.text.slice(0, 300));

  const a = await readApp(existing.id);
  ok("the matching application moved to Application Submitted", a.current_stage === "application_submitted", a.current_stage);
  ok("its fee is 40 in EUR", String(a.application_fee) === "40" && a.application_fee_currency === "EUR", `${a.application_fee} ${a.application_fee_currency}`);
  const remark = Array.isArray(a.remark) ? a.remark[0] : a.remark;
  ok("its remark is the sheet's", remark?.body === "zztmp remark one", JSON.stringify(a.remark));
  ok("its intake was left as it was", a.intake === "Fall 2099", a.intake);

  const bApps = await appsOf(B.id);
  const bB = bApps.find((x) => x.program?.name === PROG_B);
  const bNew = bApps.find((x) => x.university?.name === NEW_UNI);
  ok("B has the two new applications", bApps.length === 2 && bB && bNew, JSON.stringify(bApps.map((x) => [x.university?.name, x.program?.name])));
  ok("the first is Under Review, with its intake, deadline and requirements", bB?.current_stage === "under_review" && bB?.intake === "Fall 2099" && bB?.deadline === "2099-02-01" && bB?.special_requirements === "zztmp two references", JSON.stringify(bB));
  ok("the second starts at Italy's first stage, on the added programme", bNew?.current_stage === italy.pipeline_stages[0] && bNew?.program?.name === NEW_PROG && bNew?.program?.level === "masters", JSON.stringify(bNew));
  const { data: bCycles } = await admin.from("student_cycles").select("id, is_current").eq("student_id", B.id);
  const bCurrent = (bCycles ?? []).find((c) => c.is_current)?.id;
  ok("both are filed under B's current intake", Boolean(bCurrent) && bApps.every((x) => x.cycle_id === bCurrent), JSON.stringify(bCycles));
  const [added] = await universityNamed(NEW_UNI);
  ok("the university was added to Italy (Public) with its city, as a public university", added?.destination_id === italy.id && added?.city === "zztmp Town" && added?.type === "public", JSON.stringify(added));
  const { count: nobody } = await admin.from("applications").select("id", { count: "exact", head: true }).eq("student_id", A.id);
  ok("the row with the unreadable deadline added nothing for A", nobody === 1, String(nobody));

  // The table draws only the rows in view (virtualRowHeight), so the new one is found the way
  // staff would find it — by its search — on the page as the apply left it, without a reload.
  await page.getByPlaceholder("Search student, university, programme…").first().fill(NEW_UNI);
  ok(
    "the page shows the new application once applied, without a reload",
    Boolean(await poll(async () => (await page.locator("[data-applications-table]").first().innerText()).includes(NEW_UNI), 30))
  );

  console.log("\n--- the same sheet again, and blank cells ---");
  const again = await preview(page, `${BASE}/applications`, upload);
  ok("the same sheet again changes nothing", /Nothing to add or change\./.test(again.text) && /3 applications already match the sheet/.test(again.text), again.text.slice(0, 300));
  ok("and offers nothing to apply", (await again.panel.getByRole("button", { name: "Apply these changes" }).count()) === 0);

  const partial = await sheet(HEADERS, [{ student: A.choice, university: UNI, programme: PROG_A, round: ROUND, intake: "Spring 2100" }]);
  const shownPartial = await preview(page, `${BASE}/applications`, partial);
  ok("a row filling only the intake changes only the intake", /Will update 1 application\./.test(shownPartial.text) && shownPartial.text.includes("intake Fall 2099 → Spring 2100") && !/ fee |remark "|stage /.test(shownPartial.text), shownPartial.text);
  await apply(shownPartial.panel);
  const a2 = await readApp(existing.id);
  const remark2 = Array.isArray(a2.remark) ? a2.remark[0] : a2.remark;
  ok("the blank cells wiped nothing", a2.intake === "Spring 2100" && String(a2.application_fee) === "40" && a2.current_stage === "application_submitted" && remark2?.body === "zztmp remark one", JSON.stringify(a2));

  // ------------------------------------------------ Processing, on a tab
  console.log("\n--- Processing's upload, on B's tab ---");
  const procPage = await signIn(browser, proc.email);
  const tab = `${BASE}/students/${B.id}/applications`;
  const procHref = await (async () => {
    await procPage.goto(tab, { waitUntil: "domcontentloaded" });
    await panelOf(procPage).waitFor({ timeout: 60000 });
    return panelOf(procPage).locator("[data-applications-template]").getAttribute("href");
  })();
  ok("B's tab offers the import, with B's own sample", procHref === `/api/samples/applications?student=${B.id}`, procHref);
  const tabSheet = await sheet(["student", ...HEADERS.slice(1)], [
    { university: UNI, programme: PROG_A, round: ROUND, stage: "Not eligible" },
    { student: A.choice, university: UNI, programme: PROG_B },
    { country: "Italy (Public)", university: BRAND_NEW, city: "zztmp Town", programme: NEW_PROG, level: "masters" },
  ]);
  const shownTab = await preview(procPage, tab, tabSheet);
  ok("it will add 1 application, and nothing to the catalogue", /Will add 1 application\./.test(shownTab.text), shownTab.text.slice(0, 300));
  ok("a row naming another student is refused", shownTab.text.includes(`this is ${B.name}'s Applications tab, but the row names "${A.choice}"`));
  ok("a university the catalogue lacks is refused for Processing", shownTab.text.includes(`${BRAND_NEW} is not in the catalogue. Only a Super Admin's upload adds universities`));
  const appliedTab = await apply(shownTab.panel);
  ok("applied", appliedTab.mode === "applied" && /Added 1 application\./.test(appliedTab.text), appliedTab.text.slice(0, 300));
  const bApps2 = await appsOf(B.id);
  const declined = bApps2.find((x) => x.program?.name === PROG_A);
  ok("B now has the Programme A application, Not eligible", bApps2.length === 3 && declined?.current_stage === "declined" && declined?.round_id === round.id, JSON.stringify(bApps2.map((x) => [x.program?.name, x.current_stage])));
  ok("A got nothing from B's tab", ((await appsOf(A.id)).length) === 1);
  ok("the refused university was not added", (await universityNamed(BRAND_NEW)).length === 0);

  // ------------------------------------------------------------ a counsellor
  console.log("\n--- a counsellor ---");
  // A counsellor opens the Applications page (page.applications) but may not add applications.
  const counPage = await signIn(browser, coun.email);
  await counPage.goto(`${BASE}/applications`, { waitUntil: "domcontentloaded" });
  await counPage.locator("[data-applications-table]").first().waitFor({ timeout: 60000 });
  ok("a counsellor sees the Applications page, and no import on it", (await panelOf(counPage).count()) === 0);
  const counSample = await counPage.request.get(`${BASE}/api/samples/applications?student=${A.id}`);
  ok("and the sample is refused them, even for their own student", counSample.status() === 403, String(counSample.status()));
} catch (error) {
  ok("the run completed", false, error?.stack ?? String(error));
} finally {
  if (browser) await browser.close().catch(() => {});
  for (const id of studentIds) await admin.from("applications").delete().eq("student_id", id);
  for (const name of [NEW_UNI, BRAND_NEW, UNI]) {
    const { data: us } = await admin.from("universities").select("id").eq("name", name);
    for (const u of us ?? []) {
      const { data: ps } = await admin.from("programs").select("id").eq("university_id", u.id);
      for (const p of ps ?? []) await admin.from("program_intake_rounds").delete().eq("program_id", p.id);
      await admin.from("programs").delete().eq("university_id", u.id);
      await admin.from("universities").delete().eq("id", u.id);
    }
  }
  for (const id of studentIds) await admin.from("student_cycles").delete().eq("student_id", id);
  const removed = await fx.cleanup();
  process.exitCode = finish(removed) > 0 ? 1 : 0;
}
