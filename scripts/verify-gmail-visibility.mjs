// A student's Gmail login is hidden from them until a Super Admin shows it
// (0368), end to end against a portal:
//
//   VERIFY_AGAINST_PRODUCTION=yes npm run check:gmailvisibility
//
//   * a Gmail login saved for a student starts hidden: it is on neither their
//     Dashboard nor their Logins page, my_logins leaves it out and
//     read_credential answers them as if none were saved — while their other
//     logins are there as before, and staff read the Gmail as before;
//   * a processing officer sees "Hidden from the student" under it with no
//     switch, cannot send it (Send to student greys it out, and the server
//     refuses it), and the database refuses them setting it; so does it the
//     student;
//   * a Super Admin ticks Show to the student: the student then sees it, it can
//     be sent, a note on the timeline says who did it, and saving over the
//     login keeps it shown;
//   * unticked, it is gone from the student's pages again;
//   * deleted and saved again, it starts hidden again.
//
// Everything is named zztmp and removed in a finally.
import { BASE, FIXTURE_PASSWORD, apiAs, clients, fixtures, openBrowser, reporter, requireConfirmation, signIn } from "./verify-portal-lib.mjs";

requireConfirmation("check:gmailvisibility");

const { admin, url, anonKey } = clients();
const fx = fixtures(admin);
const { ok, finish } = reporter();

const RUN = Date.now().toString(36);
const STUDENT = `zztmp Gmail Shown ${RUN}`;
const STUDENT_EMAIL = `zztmp-gmailshown-${RUN}@hmark-test.local`;
const GMAIL = { username: `zztmp.shown.${RUN}@gmail.com`, password: `Gm-${RUN}-hidden`, link: "https://mail.google.com/" };
const GMAIL_AGAIN = { ...GMAIL, password: `Gm-${RUN}-changed` };
const VISA = { username: `visa-${RUN}`, password: `Vi-${RUN}-pass`, link: null };

async function poll(fn, seconds = 30, every = 500) {
  const until = Date.now() + seconds * 1000;
  for (;;) {
    const v = await fn().catch(() => null);
    if (v || Date.now() > until) return v;
    await new Promise((r) => setTimeout(r, every));
  }
}

async function press(page, locator) {
  await locator.waitFor({ timeout: 60000 });
  await page.waitForFunction((el) => Object.keys(el).some((k) => k.startsWith("__reactProps")), await locator.elementHandle(), { timeout: 60000 });
  await locator.click();
}

const shownInDb = async () =>
  (await admin.from("encrypted_credentials").select("shown_to_student").eq("owner_type", "student").eq("owner_id", studentId).eq("credential_type", "gmail").maybeSingle())
    .data?.shown_to_student ?? null;

/** What the student's two pages say of their Gmail: its panel on each, and whether the password is anywhere in the HTML. */
async function studentSees(sp) {
  const out = {};
  for (const path of ["/portal", "/portal/logins"]) {
    await sp.goto(`${BASE}${path}`, { waitUntil: "domcontentloaded" });
    await sp.waitForLoadState("networkidle").catch(() => {});
    await sp.locator(path === "/portal" ? "[data-portal-page], main" : "[data-logins-page]").first().waitFor({ timeout: 60000 });
    const html = await sp.content();
    out[path] = {
      panel: await sp.locator('[data-login-details="gmail"]').count(),
      password: html.includes(GMAIL.password) || html.includes(GMAIL_AGAIN.password),
      visa: html.includes(VISA.password),
    };
  }
  return out;
}

/** The Send to student chooser's Gmail line: whether it can be ticked, and what it says. */
async function chooserGmail(page) {
  const bar = page.locator('[data-send-credentials="section"]');
  await press(page, bar.getByRole("button", { name: "Copy as message" }));
  const choice = bar.locator('[data-credentials-chooser] [data-credential-choice="gmail"]');
  await choice.waitFor({ timeout: 60000 });
  // Read afresh at each opening: wait for the list to settle.
  await page.waitForLoadState("networkidle").catch(() => {});
  const line = { disabled: await choice.isDisabled(), hidden: (await choice.getAttribute("data-credential-hidden")) !== null, text: await choice.locator("xpath=..").innerText() };
  await bar.getByRole("button", { name: "Cancel" }).click();
  return line;
}

let browser = null;
let studentUserId = null;
let studentId = null;

try {
  const sup = await fx.staff(`gmailshowsup${RUN}`, ["super_admin"]);
  const officer = await fx.staff(`gmailshowproc${RUN}`, ["processing"]);
  const { data: italy } = await admin.from("destinations").select("id, display_name").eq("display_name", "Italy (Public)").single();

  // An intake, so the student has a Student ID and a portal.
  studentId = await fx.lead({
    full_name: STUDENT,
    email: STUDENT_EMAIL,
    contact_number: "0300-9999993",
    status: "registered",
    registration_status: "registered",
    registered_at: new Date().toISOString(),
    date_of_inquiry: new Date().toISOString().slice(0, 10),
    processing_officer_id: officer.id,
    assigned_counselor_id: officer.id,
    intake: "Fall 2099",
    level_applying_for: "masters",
    country_of_interest: italy.display_name,
  });
  await admin.from("lead_destinations").insert({ lead_id: studentId, destination_id: italy.id, is_backup: false });
  await poll(async () => (await admin.from("leads").select("student_code").eq("id", studentId).single()).data?.student_code, 20);
  const { data: madeStudent, error: authError } = await admin.auth.admin.createUser({ email: STUDENT_EMAIL, password: FIXTURE_PASSWORD, email_confirm: true });
  if (authError) throw new Error(`student login: ${authError.message}`);
  studentUserId = madeStudent.user.id;
  await admin.from("leads").update({ auth_user_id: studentUserId, portal_active: true }).eq("id", studentId);

  const asOfficer = await apiAs(url, anonKey, officer.email);
  const asSup = await apiAs(url, anonKey, sup.email);
  const asStudent = await apiAs(url, anonKey, STUDENT_EMAIL);
  const store = (type, login) => asOfficer.rpc("store_credential", { p_owner_type: "student", p_owner_id: studentId, p_credential_type: type, p_plaintext: JSON.stringify(login) });
  const stored = await Promise.all([store("gmail", GMAIL), store("visa_appointment_portal", VISA)]);
  ok("(the record is set up)", stored.every((r) => !r.error), stored.map((r) => r.error?.message).filter(Boolean).join("; "));

  // ------------------------------------------------------------ hidden to begin with
  ok("a Gmail login saved for a student starts hidden", (await shownInDb()) === false);
  const officerReads = await asOfficer.rpc("gmail_shown_to_student", { p_student: studentId });
  ok("...and staff who can see the student read it as hidden", officerReads.data === false && !officerReads.error, JSON.stringify(officerReads));
  const theirs = await asStudent.rpc("my_logins");
  ok(
    "my_logins gives the student their other logins, but not the Gmail",
    !theirs.error && (theirs.data ?? []).some((r) => r.credential_type === "visa_appointment_portal") && !(theirs.data ?? []).some((r) => r.credential_type === "gmail"),
    JSON.stringify((theirs.data ?? []).map((r) => r.credential_type)),
  );
  const direct = await asStudent.rpc("read_credential", { p_owner_type: "student", p_owner_id: studentId, p_credential_type: "gmail" });
  ok("read_credential answers the student as if none were saved", direct.data === null && !direct.error, JSON.stringify(direct));
  const directVisa = await asStudent.rpc("read_credential", { p_owner_type: "student", p_owner_id: studentId, p_credential_type: "visa_appointment_portal" });
  ok("...while they still read their other logins", JSON.parse(directVisa.data ?? "{}").password === VISA.password, JSON.stringify(directVisa.error));
  const staffRead = await asOfficer.rpc("read_credential", { p_owner_type: "student", p_owner_id: studentId, p_credential_type: "gmail" });
  ok("...and staff read the Gmail as before", JSON.parse(staffRead.data ?? "{}").password === GMAIL.password, JSON.stringify(staffRead.error));
  const officerSets = await asOfficer.rpc("set_gmail_shown_to_student", { p_student: studentId, p_shown: true });
  ok("the database refuses a processing officer showing it", /Only a Super Admin/.test(officerSets.error?.message ?? ""), JSON.stringify(officerSets));
  const studentSets = await asStudent.rpc("set_gmail_shown_to_student", { p_student: studentId, p_shown: true });
  ok("...and the student", Boolean(studentSets.error) && (await shownInDb()) === false, JSON.stringify(studentSets));
  const studentAsks = await asStudent.rpc("gmail_shown_to_student", { p_student: studentId });
  ok("...who cannot read the switch either", Boolean(studentAsks.error), JSON.stringify(studentAsks));

  browser = await openBrowser();
  const sp = await signIn(browser, STUDENT_EMAIL);
  const hidden = await studentSees(sp);
  ok(
    "the student's Dashboard and Logins page leave the Gmail out, and show the rest",
    hidden["/portal"].panel === 0 && hidden["/portal/logins"].panel === 0 && !hidden["/portal"].password && !hidden["/portal/logins"].password && hidden["/portal/logins"].visa,
    JSON.stringify(hidden),
  );

  // ------------------------------------------------------------ the officer
  const op = await signIn(browser, officer.email);
  await op.goto(`${BASE}/students/${studentId}?open=portal-credentials`, { waitUntil: "domcontentloaded" });
  const officerBox = op.locator("[data-gmail-visibility]");
  await officerBox.waitFor({ timeout: 60000 });
  await op.waitForLoadState("networkidle").catch(() => {});
  const officerText = await officerBox.innerText();
  ok(
    "a processing officer sees Hidden from the student under the Gmail, with no switch",
    (await officerBox.getAttribute("data-gmail-visibility")) === "hidden" &&
      /Hidden from the student/.test(officerText) &&
      /Only a Super Admin can change this/.test(officerText) &&
      (await officerBox.locator("[data-gmail-show]").count()) === 0,
    officerText,
  );
  ok(
    "...placed under the Gmail login",
    await op.evaluate(() => {
      const login = document.querySelector('[data-credential="gmail"]');
      const box = document.querySelector("[data-gmail-visibility]");
      return Boolean(login && box && login.compareDocumentPosition(box) & Node.DOCUMENT_POSITION_FOLLOWING);
    }),
  );
  const officerChoice = await chooserGmail(op);
  ok(
    "...and cannot tick it to send: it says it is hidden from the student",
    officerChoice.disabled && officerChoice.hidden && /hidden from the student/.test(officerChoice.text),
    JSON.stringify(officerChoice),
  );

  // ------------------------------------------------------------ a Super Admin shows it
  const ap = await signIn(browser, sup.email);
  await ap.goto(`${BASE}/students/${studentId}?open=portal-credentials`, { waitUntil: "domcontentloaded" });
  const show = ap.locator("[data-gmail-show]");
  await show.waitFor({ timeout: 60000 });
  await ap.waitForLoadState("networkidle").catch(() => {});
  ok("a Super Admin has Show to the student, unticked", !(await show.isChecked()) && /Show to the student/.test(await ap.locator("[data-gmail-visibility]").innerText()));
  await press(ap, show);
  ok("ticking it shows it to the student", (await poll(async () => ((await shownInDb()) === true ? true : null), 30)) === true);
  ok(
    "...and the box says so",
    Boolean(await poll(async () => ((await ap.locator('[data-gmail-visibility="shown"]').count()) && /Shown to the student\./.test(await ap.locator("[data-gmail-visibility]").innerText()) ? true : null), 30)),
  );
  const note = await poll(async () => {
    const { data } = await admin.from("messages").select("body, sent_by").eq("entity_id", studentId).eq("channel", "internal_note").ilike("body", "Showed the student their Gmail%");
    return data?.length ? data[0] : null;
  }, 30);
  ok("a note on the timeline says who showed it", note?.sent_by === sup.id, JSON.stringify(note));
  const supChoice = await chooserGmail(ap);
  ok("Send to student can now send it", !supChoice.disabled && !supChoice.hidden, JSON.stringify(supChoice));

  const shown = await studentSees(sp);
  ok(
    "the student now has it on their Dashboard and Logins page",
    shown["/portal"].panel === 1 && shown["/portal/logins"].panel === 1 && shown["/portal/logins"].password,
    JSON.stringify(shown),
  );
  const theirsNow = await asStudent.rpc("my_logins");
  ok("...and my_logins gives it", (theirsNow.data ?? []).some((r) => r.credential_type === "gmail" && JSON.parse(r.plaintext).password === GMAIL.password));

  const resaved = await store("gmail", GMAIL_AGAIN);
  ok("saving over the login keeps it shown", !resaved.error && (await shownInDb()) === true, JSON.stringify(resaved.error));
  const directNow = await asStudent.rpc("read_credential", { p_owner_type: "student", p_owner_id: studentId, p_credential_type: "gmail" });
  ok("...and the student reads the new one", JSON.parse(directNow.data ?? "{}").password === GMAIL_AGAIN.password, JSON.stringify(directNow));

  // ------------------------------------------------------------ hidden again
  await ap.reload({ waitUntil: "domcontentloaded" });
  await ap.locator("[data-gmail-show]").waitFor({ timeout: 60000 });
  await ap.waitForLoadState("networkidle").catch(() => {});
  ok("after a reload the switch is still ticked", await ap.locator("[data-gmail-show]").isChecked());
  await press(ap, ap.locator("[data-gmail-show]"));
  ok("unticking it hides it again", (await poll(async () => ((await shownInDb()) === false ? true : null), 30)) === true);
  const hidNote = await poll(async () => {
    const { data } = await admin.from("messages").select("sent_by").eq("entity_id", studentId).eq("channel", "internal_note").ilike("body", "Hid the student's Gmail%");
    return data?.length ? data[0] : null;
  }, 30);
  ok("...with a note on the timeline", hidNote?.sent_by === sup.id, JSON.stringify(hidNote));
  const hiddenAgain = await studentSees(sp);
  ok(
    "...and it is gone from the student's pages",
    hiddenAgain["/portal"].panel === 0 && hiddenAgain["/portal/logins"].panel === 0 && !hiddenAgain["/portal/logins"].password,
    JSON.stringify(hiddenAgain),
  );

  // ------------------------------------------------------------ deleted, and saved again
  const removed = await asOfficer.rpc("delete_credential", { p_owner_type: "student", p_owner_id: studentId, p_credential_type: "gmail" });
  const nothing = await asOfficer.rpc("gmail_shown_to_student", { p_student: studentId });
  ok("with no Gmail saved, the switch reads as nothing", !removed.error && nothing.data === null && !nothing.error, JSON.stringify({ removed, nothing }));
  await ap.reload({ waitUntil: "domcontentloaded" });
  await ap.locator("[data-gmail-visibility]").waitFor({ timeout: 60000 });
  await ap.waitForLoadState("networkidle").catch(() => {});
  ok(
    "...and the Super Admin is told it will be hidden once saved, with nothing to tick",
    (await ap.locator("[data-gmail-show]").count()) === 0 && /won.t see it once it is saved/.test(await ap.locator("[data-gmail-visibility]").innerText()),
    await ap.locator("[data-gmail-visibility]").innerText(),
  );
  const setNothing = await asSup.rpc("set_gmail_shown_to_student", { p_student: studentId, p_shown: true });
  ok("...nor can it be shown through the API", /No Gmail login is saved/.test(setNothing.error?.message ?? ""), JSON.stringify(setNothing));
  await store("gmail", GMAIL);
  ok("saved again, it starts hidden again", (await shownInDb()) === false);
} catch (e) {
  ok("the run finished", false, e?.stack ?? String(e));
} finally {
  await browser?.close().catch(() => {});
  // Saved logins have no foreign key to go with the student: removed by owner.
  if (studentId) await admin.from("encrypted_credentials").delete().eq("owner_id", studentId);
  const removed = await fx.cleanup();
  if (studentUserId) await admin.auth.admin.deleteUser(studentUserId).catch(() => {});
  process.exitCode = finish(removed) === 0 ? 0 : 1;
}
