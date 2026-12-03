// Files kept with a student's login (0369): src/lib/loginFiles.ts, and how the
// student's pages put them with their logins (withLoginFiles, src/lib/studentLogins.ts).
import { test } from "node:test";
import assert from "node:assert/strict";
import {
  LOGIN_FILES_BUCKET,
  MAX_LOGIN_FILES_AT_ONCE,
  loginFilePath,
  loginFilesFromRows,
  filesForLogin,
  loginTypesWithFiles,
  loginFileAlert,
} from "../src/lib/loginFiles.ts";
import { loginsFromRows, withLoginFiles } from "../src/lib/studentLogins.ts";

const S = "11111111-1111-1111-1111-111111111111";
const A = "22222222-2222-2222-2222-222222222222";

test("a file is stored under its student, in a folder of its own", () => {
  assert.equal(LOGIN_FILES_BUCKET, "login-files");
  assert.equal(MAX_LOGIN_FILES_AT_ONCE, 10);
  assert.equal(loginFilePath(S, "tag1", "Confirmation.pdf"), `${S}/tag1/Confirmation.pdf`);
  // The student's id is the first folder: the bucket's policies decide by it.
  assert.equal(loginFilePath(S, "t", "a.png").split("/")[0], S);
});

test("rows read as files, oldest first, each with its signed link and who added it", () => {
  const rows = [
    { id: "f2", owner_type: "student", owner_id: S, credential_type: "gmail", file_name: "b.png", file_path: "p2", shown_to_student: true, created_at: "2026-12-02T10:00:00Z", uploader: [{ full_name: " Sara " }] },
    { id: "f1", owner_type: "application", owner_id: A, credential_type: "university_portal", file_name: "a.pdf", file_path: "p1", shown_to_student: null, created_at: "2026-12-01T10:00:00Z", uploader: { full_name: "Ali" } },
    { id: "bad", owner_type: "partner", owner_id: S, credential_type: "x", file_name: "x", file_path: "px" },
  ];
  const files = loginFilesFromRows(rows, new Map([["p2", "https://signed/p2"]]));
  assert.deepEqual(
    files.map((f) => [f.id, f.ownerType, f.url, f.shown, f.uploadedBy]),
    [
      ["f1", "application", null, false, "Ali"],
      ["f2", "student", "https://signed/p2", true, "Sara"],
    ],
    "a row of any other owner is left out; a file that could not be signed has no link"
  );
  assert.deepEqual(loginFilesFromRows(null, new Map()), []);
});

test("each login has only its own files, and a login with files keeps its box", () => {
  const files = [
    { ownerType: "student", ownerId: S, credentialType: "gmail", id: "1" },
    { ownerType: "student", ownerId: S, credentialType: "scholarship_portal:DSU Toscana", id: "2" },
    { ownerType: "application", ownerId: A, credentialType: "university_portal", id: "3" },
    { ownerType: "student", ownerId: S, credentialType: "gmail", id: "4" },
  ];
  assert.deepEqual(filesForLogin(files, "student", S, "gmail").map((f) => f.id), ["1", "4"]);
  assert.deepEqual(filesForLogin(files, "student", S, "university_portal"), [], "the same name kept against an application is another login");
  assert.deepEqual(filesForLogin(files, "application", A, "university_portal").map((f) => f.id), ["3"]);
  assert.deepEqual(loginTypesWithFiles(files, "student", S), ["gmail", "scholarship_portal:DSU Toscana"]);
  assert.deepEqual(loginTypesWithFiles(files, "application", A), ["university_portal"]);
});

test("the student's alert names the login the file is kept with", () => {
  assert.deepEqual(loginFileAlert("Gmail"), { title: "A file was added to your Gmail login", titleMany: "{n} files were added to your Gmail login" });
  assert.equal(loginFileAlert("  ").title, "A file was added to one of your logins");
  assert.match(loginFileAlert("Roma Tre University portal").titleMany, /^\{n\} files/, "grouped alerts count with {n}");
});

const row = (credential_type, plaintext, extra = {}) => ({ owner_type: "student", owner_id: S, credential_type, university: null, plaintext, ...extra });
const login = (username, password, link = null) => JSON.stringify({ username, password, link });
const file = (id, ownerType, ownerId, credentialType, addedAt = "2026-12-01T00:00:00Z") => ({ id, ownerType, ownerId, credentialType, name: `${id}.pdf`, url: `https://signed/${id}`, addedAt });

test("the student's files sit with their logins, oldest first", () => {
  const logins = loginsFromRows([
    row("gmail", login("ali@gmail.com", "p")),
    { owner_type: "application", owner_id: A, credential_type: "university_portal", university: "Pisa", plaintext: login("u", "p") },
  ]);
  assert.deepEqual(logins.map((l) => l.files), [[], []], "no files read yet: none on any login");
  const out = withLoginFiles(logins, [
    file("late", "student", S, "gmail", "2026-12-03T00:00:00Z"),
    file("early", "student", S, "gmail", "2026-12-01T00:00:00Z"),
    file("uni", "application", A, "university_portal"),
  ]);
  assert.equal(out.length, 2, "no login is invented for files whose login is listed");
  assert.deepEqual(out.find((l) => l.credentialType === "gmail").files.map((f) => f.id), ["early", "late"]);
  assert.deepEqual(out.find((l) => l.ownerType === "application").files.map((f) => f.id), ["uni"]);
});

test("a login with files shown but nothing saved yet is listed, named as Portal credentials names it", () => {
  const logins = loginsFromRows([row("gmail", login("ali@gmail.com", "p"))]);
  const out = withLoginFiles(
    logins,
    [file("v", "student", S, "visa_appointment_portal"), file("u", "application", A, "university_portal"), file("p", "student", S, "portal_login")],
    new Map([[A, "Roma Tre University"]])
  );
  const visa = out.find((l) => l.credentialType === "visa_appointment_portal");
  assert.ok(visa, "listed");
  assert.equal(visa.username, "");
  assert.equal(visa.password, "");
  assert.equal(visa.link, null);
  assert.equal(visa.kind, "visa");
  assert.deepEqual(visa.files.map((f) => f.id), ["v"]);
  const uni = out.find((l) => l.ownerType === "application");
  assert.equal(uni.university, "Roma Tre University");
  assert.equal(uni.kind, "university");
  assert.ok(!out.some((l) => l.credentialType === "portal_login"), "this portal's own login never reaches the student's pages");
  assert.equal(out[0].credentialType, "gmail", "still in Portal credentials' order");
});

test("an application's file-only login borrows the university from another of its logins, else says 'your university'", () => {
  const logins = loginsFromRows([{ owner_type: "application", owner_id: A, credential_type: "university_portal", university: "Pisa", plaintext: login("u", "p") }]);
  const out = withLoginFiles(logins, [file("x", "application", A, "other_portal")]);
  assert.equal(out.find((l) => l.credentialType === "other_portal").university, "Pisa");
  const alone = withLoginFiles([], [file("y", "application", "33333333-3333-3333-3333-333333333333", "university_portal")]);
  assert.equal(alone[0].university, "your university");
});
