// Files kept with a student's login (0369) — end to end against a portal:
//
//   VERIFY_AGAINST_PRODUCTION=yes npm run check:loginfiles
//
//   * Processing attaches two files chosen together to the visa appointment
//     login on the student's Portal credentials — a login with nothing saved
//     yet — and one to their Gmail login, and one to an application's
//     university portal login on the application: each kept as its own file,
//     in the login-files bucket under the student, unticked;
//   * hidden from the student until shown — not through the API, not in
//     storage, not on their pages, no alert — and from a counsellor who may
//     not see the student, who also cannot attach one;
//   * "Show to the student" ticked on one visa file: the student is alerted,
//     the API and storage give them that one file only, and their Logins and
//     Visa pages show it — the login listed though nothing is saved in it;
//   * a Gmail file ticked while their Gmail login is hidden stays hidden, and
//     staff are told so; shown once the Gmail login is;
//   * the application's file, ticked, is on the student's application page;
//   * the student can neither change, remove nor add one;
//   * unticked, it is hidden again; removed, it is gone, kept 90 days in the
//     trash.
//
// Everything is named zztmp and removed in a finally, with its files.
import { BASE, FIXTURE_PASSWORD, apiAs, clients, fixtures, openBrowser, removeStagedFiles, reporter, requireConfirmation, signIn } from "./verify-portal-lib.mjs";

requireConfirmation("check:loginfiles");

const { admin, url, anonKey } = clients();
const fx = fixtures(admin);
const { ok, finish } = reporter();

const RUN = Date.now().toString(36);
const BUCKET = "login-files";
const STUDENT = `zztmp Loginfiles Student ${RUN}`;
const STUDENT_EMAIL = `zztmp-loginfiles-${RUN}@hmark-test.local`;
const UNI = `zztmp Loginfiles University ${RUN}`;

async function poll(fn, seconds = 45, every = 500) {
  const until = Date.now() + seconds * 1000;
  for (;;) {
    const v = await fn().catch(() => null);
    if (v || Date.now() > until) return v;
    await new Promise((r) => setTimeout(r, every));
  }
}

const shot = async (page, name) => {
  if (process.env.SHOTS_DIR) await page.screenshot({ path: `${process.env.SHOTS_DIR}/${name}.png`, fullPage: true });
};

const { PDFDocument } = await import("pdf-lib");
async function pdf(label) {
  const doc = await PDFDocument.create();
  doc.addPage([595, 842]).drawText(`zztmp ${label}`, { x: 50, y: 760, size: 24 });
  return Buffer.from(await doc.save());
}
const file = async (name) => ({ name, mimeType: "application/pdf", buffer: await pdf(name) });

let browser = null;
let studentId = null;
let studentUserId = null;
let universityId = null;
let applicationId = null;

try {
  const proc = await fx.staff(`lfproc${RUN}`, ["processing"]);
  const stranger = await fx.staff(`lfcoun${RUN}`, ["counselor"]);
  const { data: italy } = await admin.from("destinations").select("id, display_name").eq("display_name", "Italy (Public)").single();
  studentId = await fx.lead({
    full_name: STUDENT, email: STUDENT_EMAIL, contact_number: "0300-9999931",
    status: "registered", registration_status: "registered", registered_at: new Date().toISOString(),
    date_of_inquiry: new Date().toISOString().slice(0, 10), processing_officer_id: proc.id, assigned_counselor_id: proc.id,
    date_of_birth: "2002-04-17", address: "12 Test Street, Karachi", intake: "Fall 2099", level_applying_for: "masters",
    country_of_interest: italy.display_name,
  });
  await admin.from("lead_destinations").insert({ lead_id: studentId, destination_id: italy.id, is_backup: false });
  await poll(async () => (await admin.from("leads").select("student_code").eq("id", studentId).single()).data?.student_code, 20);
  const { data: made, error: authError } = await admin.auth.admin.createUser({ email: STUDENT_EMAIL, password: FIXTURE_PASSWORD, email_confirm: true });
  if (authError) throw new Error(`student login: ${authError.message}`);
  studentUserId = made.user.id;
  await admin.from("leads").update({ auth_user_id: studentUserId, portal_active: true }).eq("id", studentId);

  const { data: uni, error: uniError } = await admin.from("universities").insert({ destination_id: italy.id, name: UNI, city: "zztmp City", type: "public" }).select("id").single();
  if (uniError) throw new Error(`university: ${uniError.message}`);
  universityId = uni.id;
  const { data: programme } = await admin.from("programs").insert({ university_id: uni.id, level: "masters", name: `zztmp Loginfiles Programme ${RUN}` }).select("id").single();
  const { data: app, error: appError } = await admin.from("applications").insert({ student_id: studentId, university_id: uni.id, program_id: programme.id, intake: "Fall 2099", current_stage: "documents_pending" }).select("id").single();
  if (appError) throw new Error(`application: ${appError.message}`);
  applicationId = app.id;

  // A Gmail login saved (hidden from the student, as every Gmail starts) and
  // the application's university portal login; the visa login is left unsaved.
  const asProc = await apiAs(url, anonKey, proc.email);
  const store = (ownerType, ownerId, type, login) =>
    asProc.rpc("store_credential", { p_owner_type: ownerType, p_owner_id: ownerId, p_credential_type: type, p_plaintext: JSON.stringify(login) });
  for (const r of await Promise.all([
    store("student", studentId, "gmail", { username: `zztmp${RUN}@gmail.com`, password: "zztmpGmail1!", link: null }),
    store("application", applicationId, "university_portal", { username: `zztmp-uni-${RUN}`, password: "zztmpUni1!", link: null }),
  ])) {
    if (r.error) throw new Error(`store_credential: ${r.error.message}`);
  }

  const rowsOf = async (filter = {}) => {
    let q = admin.from("login_files").select("id, owner_type, owner_id, credential_type, student_id, application_id, file_name, file_path, shown_to_student, uploaded_by").eq("student_id", studentId);
    for (const [k, v] of Object.entries(filter)) q = q.eq(k, v);
    return (await q.order("created_at")).data ?? [];
  };
  const alerts = async () => (await admin.from("notifications").select("kind, title, link, count").eq("user_id", studentUserId).eq("kind", "login_file")).data ?? [];

  // ------------------------------------------------------------ Processing attaches them
  browser = await openBrowser();
  const page = await signIn(browser, proc.email);
  page.on("dialog", (d) => void d.accept());
  const studentUrl = `${BASE}/students/${studentId}?open=portal-credentials`;
  const box = (type) => page.locator(`[data-credential="${type}"]`).first();
  const attach = async (pageUrl, type, chosen, total) => {
    await page.goto(pageUrl, { waitUntil: "domcontentloaded" });
    const b = box(type);
    await b.waitFor({ timeout: 120000 });
    await page.waitForFunction((t) => {
      const input = document.querySelector(`[data-credential="${t}"] [data-login-files] input[type=file]`);
      return Boolean(input && Object.keys(input).some((k) => k.startsWith("__reactProps")));
    }, type, { timeout: 60000 });
    await b.locator("[data-login-files] input[type=file]").setInputFiles(chosen);
    const button = b.locator("[data-login-files-submit]");
    await poll(async () => (await button.isEnabled()) || null, 60);
    await button.click();
    // The action's own answer: the page re-rendered with the new files in this login's list.
    return poll(async () => ((await b.locator("[data-login-file]").count()) === total ? true : null), 90);
  };

  const listed2 = await attach(studentUrl, "visa_appointment_portal", [await file("visa-confirmation.pdf"), await file("visa-screenshot.pdf")], 2);
  ok("two files chosen together are attached to the visa login, which has nothing saved yet", Boolean(listed2));
  const visaRows = await rowsOf({ credential_type: "visa_appointment_portal" });
  ok(
    "...each kept as its own row, the student's, unticked, uploaded by Processing",
    visaRows.length === 2 &&
      visaRows.every((r) => r.owner_type === "student" && r.owner_id === studentId && r.application_id === null && !r.shown_to_student && r.uploaded_by === proc.id),
    JSON.stringify(visaRows)
  );
  ok("...stored in the login-files bucket, under the student", visaRows.every((r) => r.file_path.startsWith(`${studentId}/`)));
  const stored = await Promise.all(visaRows.map(async (r) => Boolean((await admin.storage.from(BUCKET).download(r.file_path)).data)));
  ok("...and the files are there", stored.length === 2 && stored.every(Boolean));
  ok("...listed unticked under the login", (await box("visa_appointment_portal").locator("[data-login-file-shown=hidden]").count()) === 2);
  await shot(page, "loginfiles-staff-student");

  ok("one is attached to the Gmail login", Boolean(await attach(studentUrl, "gmail", [await file("gmail-recovery-codes.pdf")], 1)));
  ok("...whose box says its files stay hidden while the Gmail login is", ((await box("gmail").locator("[data-login-files]").innerText()) ?? "").includes("Gmail login is hidden"));
  const appUrl = `${BASE}/students/${studentId}/applications/${applicationId}`;
  ok("one is attached to the application's university portal login", Boolean(await attach(appUrl, "university_portal", [await file("uni-registration.pdf")], 1)));
  const [appRow] = await rowsOf({ owner_type: "application" });
  ok("...kept against the application", appRow?.owner_id === applicationId && appRow.application_id === applicationId && appRow.student_id === studentId, JSON.stringify(appRow));
  const [gmailRow] = await rowsOf({ credential_type: "gmail" });
  const [visaA, visaB] = visaRows;

  // ------------------------------------------------------------ hidden from the student, and from staff who may not see them
  const student = await apiAs(url, anonKey, STUDENT_EMAIL);
  const studentRows = async () => (await student.from("login_files").select("id, credential_type")).data ?? [];
  ok("hidden: the student's API returns none of them", (await studentRows()).length === 0, JSON.stringify(await studentRows()));
  const { data: dl0 } = await student.storage.from(BUCKET).download(visaA.file_path);
  const { error: sign0 } = await student.storage.from(BUCKET).createSignedUrl(visaA.file_path, 60);
  ok("...nor the file, from storage, nor a link to it", !dl0 && Boolean(sign0));
  ok("...and no alert", (await alerts()).length === 0);

  const asStranger = await apiAs(url, anonKey, stranger.email);
  const { data: seen } = await asStranger.from("login_files").select("id").eq("student_id", studentId);
  const { data: dlStranger } = await asStranger.storage.from(BUCKET).download(visaA.file_path);
  ok("a counsellor who may not see the student reads none of them, in rows or storage", (seen?.length ?? 0) === 0 && !dlStranger);
  const { error: strangerInsert } = await asStranger
    .from("login_files")
    .insert({ owner_type: "student", owner_id: studentId, credential_type: "gmail", file_path: `${studentId}/zztmp-${RUN}/x.pdf`, file_name: "x.pdf" });
  const { error: strangerUpload } = await asStranger.storage.from(BUCKET).upload(`${studentId}/zztmp-${RUN}/x.pdf`, await pdf("x"), { contentType: "application/pdf" });
  ok("...and can attach none, neither the row nor the file", Boolean(strangerInsert) && Boolean(strangerUpload), JSON.stringify({ strangerInsert, strangerUpload }));

  const sp = await browser.newPage({ viewport: { width: 1400, height: 1100 } });
  await sp.goto(`${BASE}/login`, { waitUntil: "domcontentloaded" });
  await sp.fill('input[name="email"]', STUDENT_EMAIL);
  await sp.fill('input[type="password"]', FIXTURE_PASSWORD);
  await sp.click('button[type="submit"]');
  await sp.waitForURL((u) => !u.pathname.includes("/login"), { timeout: 40000 });
  const studentLogins = async () => {
    await sp.goto(`${BASE}/portal/logins`, { waitUntil: "domcontentloaded" });
    await sp.locator("[data-logins-page]").waitFor({ timeout: 90000 });
  };
  await studentLogins();
  ok("...and their Logins page shows no file", (await sp.locator("[data-login-details-file]").count()) === 0);

  // ------------------------------------------------------------ shown, one file
  const tick = async (pageUrl, type, fileId, on) => {
    await page.goto(pageUrl, { waitUntil: "domcontentloaded" });
    const item = box(type).locator(`[data-login-file="${fileId}"]`);
    await item.waitFor({ timeout: 120000 });
    const check = item.locator("input[type=checkbox]");
    await page.waitForFunction((el) => Object.keys(el).some((k) => k.startsWith("__reactProps")), await check.elementHandle(), { timeout: 60000 });
    if ((await check.isChecked()) !== on) await check.click();
    return poll(async () => ((await admin.from("login_files").select("shown_to_student").eq("id", fileId).single()).data?.shown_to_student === on ? true : null), 45);
  };
  ok("Processing ticks \"Show to the student\" on one visa file", Boolean(await tick(studentUrl, "visa_appointment_portal", visaA.id, true)));
  const told = await poll(async () => ((await alerts()).length ? await alerts() : null), 30);
  ok("...the student is alerted, about that login, linked to it", told?.length === 1 && /visa appointment portal login/i.test(told[0].title) && told[0].link.startsWith("/portal/logins#login-"), JSON.stringify(told));
  ok("...their API returns that one file and no other", JSON.stringify((await studentRows()).map((r) => r.id)) === JSON.stringify([visaA.id]));
  const { data: dl1 } = await student.storage.from(BUCKET).download(visaA.file_path);
  const { data: dlOther } = await student.storage.from(BUCKET).download(visaB.file_path);
  ok("...storage gives them that file, and still not its unticked neighbour", Boolean(dl1) && !dlOther);
  await studentLogins();
  const visaCard = sp.locator('[data-login-details="visa_appointment_portal"]').first();
  ok("...their Logins page lists the visa login, nothing saved in it, with the one file", (await visaCard.count()) === 1 && (await visaCard.locator(`[data-login-details-file="${visaA.id}"]`).count()) === 1 && (await visaCard.locator("[data-login-details-file]").count()) === 1);
  ok("...without an empty username and password to puzzle over", (await visaCard.locator("[data-login-value]").count()) === 0 && !((await visaCard.innerText()) ?? "").includes("Not saved"));
  await shot(sp, "loginfiles-student-logins");
  await sp.goto(`${BASE}/portal/visa`, { waitUntil: "domcontentloaded" });
  ok("...and their Visa page shows it with the appointment login", Boolean(await poll(async () => ((await sp.locator(`[data-login-details-file="${visaA.id}"]`).count()) === 1 ? true : null), 60)));

  // ------------------------------------------------------------ a hidden Gmail hides its files
  ok("Processing ticks the Gmail file", Boolean(await tick(studentUrl, "gmail", gmailRow.id, true)));
  ok("...told it waits on the Gmail login being shown", Boolean(await poll(async () => (/once this login is shown/.test(await box("gmail").innerText()) ? true : null), 20)));
  ok("...the student still cannot see it, and is not alerted", !(await studentRows()).some((r) => r.id === gmailRow.id) && (await alerts()).length === 1);
  await admin.from("encrypted_credentials").update({ shown_to_student: true }).eq("owner_type", "student").eq("owner_id", studentId).eq("credential_type", "gmail");
  ok("once the Gmail login is shown to them, its ticked file is too", (await studentRows()).some((r) => r.id === gmailRow.id));
  const { data: dlGmail } = await student.storage.from(BUCKET).download(gmailRow.file_path);
  ok("...in storage as well", Boolean(dlGmail));

  // ------------------------------------------------------------ the application's
  ok("Processing ticks the application's file", Boolean(await tick(appUrl, "university_portal", appRow.id, true)));
  await sp.goto(`${BASE}/portal/applications/${applicationId}`, { waitUntil: "domcontentloaded" });
  ok("...the student sees it on that application, with its login", Boolean(await poll(async () => ((await sp.locator(`[data-login-details-file="${appRow.id}"]`).count()) === 1 ? true : null), 60)));

  // ------------------------------------------------------------ the student only reads
  const { data: changed } = await student.from("login_files").update({ shown_to_student: false }).eq("id", visaA.id).select("id");
  const { data: removedByStudent } = await student.from("login_files").delete().eq("id", visaA.id).select("id");
  const { error: studentUpload } = await student.storage.from(BUCKET).upload(`${studentId}/zztmp-${RUN}/mine.pdf`, await pdf("mine"), { contentType: "application/pdf" });
  const { data: studentRemove } = await student.storage.from(BUCKET).remove([visaA.file_path]);
  const stillThere = Boolean((await admin.storage.from(BUCKET).download(visaA.file_path)).data);
  ok(
    "the student can neither untick, remove nor add a file",
    !changed?.length && !removedByStudent?.length && Boolean(studentUpload) && !studentRemove?.length && stillThere && (await rowsOf({ id: visaA.id })).length === 1,
    JSON.stringify({ changed, removedByStudent, studentUpload: Boolean(studentUpload), studentRemove, stillThere })
  );

  // ------------------------------------------------------------ hidden again, removed
  ok("Processing unticks it", Boolean(await tick(studentUrl, "visa_appointment_portal", visaA.id, false)));
  // Not the same session's download: storage may answer a file that session
  // already downloaded from its cache for a while, which takes nothing back
  // they had not got already. Nobody else is ever served it (a second student,
  // no one signed in — probed 2026-12-03); what hiding must stop is the row,
  // a new link, and a session that never had it.
  const { error: relink } = await student.storage.from(BUCKET).createSignedUrl(visaA.file_path, 60);
  const { data: dlFresh } = await (await apiAs(url, anonKey, STUDENT_EMAIL)).storage.from(BUCKET).download(visaA.file_path);
  ok(
    "...hidden from the student again: no row, no new link, and a fresh sign-in cannot download it",
    !(await studentRows()).some((r) => r.id === visaA.id) && Boolean(relink) && !dlFresh,
    JSON.stringify({ relink: relink?.message ?? null, freshDownload: Boolean(dlFresh) })
  );
  await studentLogins();
  ok("...and their Logins page no longer shows it", (await sp.locator(`[data-login-details-file="${visaA.id}"]`).count()) === 0);

  await page.goto(studentUrl, { waitUntil: "domcontentloaded" });
  const item = box("visa_appointment_portal").locator(`[data-login-file="${visaB.id}"]`);
  await item.waitFor({ timeout: 120000 });
  const remove = item.getByRole("button", { name: /^Remove/ });
  await page.waitForFunction((el) => Object.keys(el).some((k) => k.startsWith("__reactProps")), await remove.elementHandle(), { timeout: 60000 });
  await remove.click();
  ok("Processing removes the other visa file", Boolean(await poll(async () => ((await rowsOf({ id: visaB.id })).length === 0 ? true : null), 45)));
  ok("...it leaves the login's list", Boolean(await poll(async () => ((await box("visa_appointment_portal").locator("[data-login-file]").count()) === 1 ? true : null), 45)));
  const { data: trash } = await admin.from("trashed_files").select("bucket, trash_path").eq("path", visaB.file_path);
  const gone = !(await admin.storage.from(BUCKET).download(visaB.file_path)).data;
  ok("...the file is gone from its place and kept in the trash for 90 days", gone && trash?.length === 1 && trash[0].bucket === BUCKET, JSON.stringify(trash));
} catch (e) {
  ok("the run finished", false, e?.stack ?? String(e));
} finally {
  await browser?.close().catch(() => {});
  if (studentId) {
    await admin.from("login_files").delete().eq("student_id", studentId);
    const { data: folders } = await admin.storage.from(BUCKET).list(studentId, { limit: 1000 });
    for (const folder of folders ?? []) {
      const { data: inside } = await admin.storage.from(BUCKET).list(`${studentId}/${folder.name}`, { limit: 1000 });
      if (inside?.length) await admin.storage.from(BUCKET).remove(inside.map((o) => `${studentId}/${folder.name}/${o.name}`));
    }
    const { data: trashed } = await admin.from("trashed_files").select("id, bucket, trash_path").like("path", `${studentId}/%`);
    for (const t of trashed ?? []) await admin.storage.from(t.bucket).remove([t.trash_path]);
    if (trashed?.length) await admin.from("trashed_files").delete().in("id", trashed.map((t) => t.id));
    await admin.from("encrypted_credentials").delete().eq("owner_type", "student").eq("owner_id", studentId);
  }
  if (applicationId) await admin.from("encrypted_credentials").delete().eq("owner_type", "application").eq("owner_id", applicationId);
  if (studentUserId) await admin.from("notifications").delete().eq("user_id", studentUserId);
  if (universityId) {
    await admin.from("applications").delete().eq("university_id", universityId);
    await admin.from("programs").delete().eq("university_id", universityId);
    await admin.from("universities").delete().eq("id", universityId);
  }
  if (studentUserId) {
    await removeStagedFiles(admin, studentUserId);
    await admin.auth.admin.deleteUser(studentUserId).catch(() => {});
  }
  const removed = await fx.cleanup();
  process.exitCode = finish(removed) === 0 ? 0 : 1;
}
