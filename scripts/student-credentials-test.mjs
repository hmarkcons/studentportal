// A student's logins, copied as a WhatsApp message: what each is called, the
// order, and the note left behind. The emails that carry them are the
// student's own (studentEmailTemplates, portalWelcomeEmail), tested in
// student-email-test and portal-welcome-email-test.
import { test } from "node:test";
import assert from "node:assert/strict";
import {
  credentialLabel,
  credentialsNote,
  credentialsWhatsapp,
  loginLabels,
  orderLogins,
} from "../src/lib/studentCredentials.ts";

const login = (credentialType, username, password, university = null) => ({ credentialType, username, password, university });

const INPUT = {
  studentName: "Ali Raza",
  signInUrl: "https://portal.example/login",
  studentCode: "HMC-F26-IT-012",
  logins: [
    login("gmail", "ali.raza@gmail.com", "G-pass-1"),
    login("university_portal", "AR2026", "Uni-pass-2", "Università di Pavia"),
    login("portal_login", "ali@example.com", "Hmark-pass-3"),
    login("visa_appointment_portal", "", ""),
    login("scholarship_portal:EDiSU Piemonte", "edisu-ali", "Sch-pass-4"),
  ],
};

test("each login is called what the student knows it as", () => {
  assert.equal(credentialLabel("portal_login"), "HMARK Student Portal");
  assert.equal(credentialLabel("gmail"), "Gmail");
  assert.equal(credentialLabel("university_portal", "Università di Pavia"), "University portal — Università di Pavia");
  assert.equal(credentialLabel("scholarship_portal:EDiSU Piemonte"), "EDiSU Piemonte (scholarship portal)");
  assert.equal(credentialLabel("dsu_portal"), "Dsu portal");
});

test("this portal's own login comes first, an empty login is left out", () => {
  assert.deepEqual(loginLabels(INPUT.logins), [
    "HMARK Student Portal",
    "Gmail",
    "University portal — Università di Pavia",
    "EDiSU Piemonte (scholarship portal)",
  ]);
  // A student-level login before the same kind kept against one application.
  const ordered = orderLogins([login("university_portal", "a", "b", "Pavia"), login("university_portal", "c", "d")]);
  assert.equal(ordered[0].university, null);
});

test("the WhatsApp message carries every login, each under its name in bold", () => {
  const text = credentialsWhatsapp(INPUT);
  assert.match(text, /^Dear Ali,/);
  assert.match(text, /\*HMARK Student Portal\*\nSign in at: https:\/\/portal\.example\/login\nStudent ID: HMC-F26-IT-012\nor email: ali@example\.com\nPassword: Hmark-pass-3/);
  assert.match(text, /\*Gmail\*\nUsername: ali\.raza@gmail\.com\nPassword: G-pass-1/);
  assert.match(text, /\*University portal — Università di Pavia\*\nUsername: AR2026\nPassword: Uni-pass-2/);
  assert.ok(!/Visa appointment portal/.test(text), "a login with nothing saved is not sent");
  assert.ok(text.indexOf("HMARK Student Portal") < text.indexOf("Gmail"));
});

test("the note on the timeline names what went — never a password", () => {
  const labels = loginLabels(INPUT.logins);
  const emailed = credentialsNote("email", labels, "ali@example.com");
  assert.equal(emailed, "Emailed the student their login details at ali@example.com: HMARK Student Portal, Gmail, University portal — Università di Pavia, EDiSU Piemonte (scholarship portal).");
  const copied = credentialsNote("copy", labels);
  assert.match(copied, /^Copied the student's login details as a message: HMARK Student Portal/);
  for (const secret of ["Hmark-pass-3", "G-pass-1", "Uni-pass-2", "Sch-pass-4"]) {
    assert.ok(!emailed.includes(secret) && !copied.includes(secret));
  }
});

test("Portal credentials holds every login but this portal's own, which is sent from Registration & Portal Access", async () => {
  const { SECTION_PRESETS, inCredentialsSection } = await import("../src/lib/studentCredentials.ts");
  assert.deepEqual([...SECTION_PRESETS], ["gmail", "university_portal", "visa_appointment_portal"]);
  assert.equal(inCredentialsSection("portal_login"), false);
  assert.equal(inCredentialsSection("gmail"), true);
  assert.equal(inCredentialsSection("scholarship_portal:EDiSU"), true);
});

test("each login goes with the page it signs in to, as Sign in here", () => {
  const input = {
    ...INPUT,
    logins: [
      { credentialType: "gmail", username: "ali.raza@gmail.com", password: "G-pass-1", link: "https://mail.google.com/" },
      { credentialType: "visa_appointment_portal", username: "ali", password: "V-1", link: null },
      { credentialType: "portal_login", username: "ali@example.com", password: "Hmark-pass-3", link: "https://ignored.example" },
    ],
  };
  const text = credentialsWhatsapp(input);
  assert.match(text, /\*Gmail\*\nUsername: ali\.raza@gmail\.com\nPassword: G-pass-1\nSign in here: https:\/\/mail\.google\.com\//);
  assert.ok(!/Visa appointment portal\*\n[^*]*Sign in here/.test(text), "no line for a login with no page");
  assert.ok(!text.includes("ignored.example"), "this portal's own page is its sign-in page, never a stored one");
});

test("a student sees every login but their Gmail, which only once it is shown (0368)", async () => {
  const { GMAIL, studentSeesCredential } = await import("../src/lib/studentCredentials.ts");
  assert.equal(GMAIL, "gmail");
  assert.equal(studentSeesCredential("gmail", false), false);
  assert.equal(studentSeesCredential("gmail", null), false, "a Gmail with no switch set is hidden");
  assert.equal(studentSeesCredential("gmail", undefined), false);
  assert.equal(studentSeesCredential("gmail", true), true);
  for (const other of ["university_portal", "visa_appointment_portal", "scholarship_portal:EDiSU", "cisia"]) {
    assert.equal(studentSeesCredential(other, false), true, `${other} is shown whatever the switch`);
  }
});

test("the database hides the same login the app does (0368)", async () => {
  const { readFileSync } = await import("node:fs");
  const { GMAIL } = await import("../src/lib/studentCredentials.ts");
  const sql = readFileSync(new URL("../supabase/migrations/0368_gmail_hidden_from_student.sql", import.meta.url), "utf8");
  assert.ok(sql.includes(`select p_credential_type <> '${GMAIL}' or coalesce(p_shown, false);`), "student_sees_credential names the same login");
  assert.equal((sql.match(/public\.student_sees_credential\(c\.credential_type, c\.shown_to_student\)/g) ?? []).length, 2, "my_logins applies it to both halves");
  assert.match(sql, /if not v_staff and not student_sees_credential\(p_credential_type, v_shown\) then\s+return null;/, "read_credential answers the student as if none were saved");
  assert.match(sql, /if not public\.is_super_admin\(\) then/, "only a Super Admin sets it");
});
