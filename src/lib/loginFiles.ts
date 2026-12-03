// Files kept with a student's login (0369): the registration confirmation, a
// screenshot of the account, the recovery codes. Attached wherever staff save
// a login — Portal credentials, an application's university portal, the
// scholarship portals, the visa appointment portal — several to a login, each
// its own file, in the private login-files bucket under <student>/<tag>/<name>.
//
// The student sees a file only once staff tick "Show to the student" on it,
// and only while they see the login itself (a hidden Gmail hides its files);
// login_file_shown() is that rule in the database, and decides it.
//
// No portal imports, so the unit tests load it under plain Node
// (scripts/login-files-test.mjs).

export const LOGIN_FILES_BUCKET = "login-files";

/** Chosen together, uploaded together, each kept as its own file. */
export const MAX_LOGIN_FILES_AT_ONCE = 10;

export type LoginOwnerType = "student" | "application";

/** One file kept with a login, as staff see it. */
export type LoginFile = {
  id: string;
  ownerType: LoginOwnerType;
  ownerId: string;
  credentialType: string;
  name: string;
  /** Signed for the page; null when it could not be (the file is gone). */
  url: string | null;
  shown: boolean;
  uploadedAt: string | null;
  uploadedBy: string | null;
};

export type LoginFileRow = {
  id: string;
  owner_type: string;
  owner_id: string;
  credential_type: string;
  file_name: string;
  file_path: string;
  shown_to_student?: boolean | null;
  created_at?: string | null;
  uploader?: { full_name?: string | null } | { full_name?: string | null }[] | null;
};

/** Where one file is stored: under the student, in a folder of its own, so two of the same name never meet. */
export function loginFilePath(studentId: string, tag: string, safeName: string): string {
  return `${studentId}/${tag}/${safeName}`;
}

/** Rows read with their signed links, as the staff pages show them; oldest first, as they were added. */
export function loginFilesFromRows(rows: readonly LoginFileRow[] | null | undefined, urls: ReadonlyMap<string, string>): LoginFile[] {
  const files: LoginFile[] = [];
  for (const r of rows ?? []) {
    if (r.owner_type !== "student" && r.owner_type !== "application") continue;
    const uploader = Array.isArray(r.uploader) ? r.uploader[0] : r.uploader;
    files.push({
      id: r.id,
      ownerType: r.owner_type,
      ownerId: r.owner_id,
      credentialType: r.credential_type,
      name: r.file_name,
      url: urls.get(r.file_path) ?? null,
      shown: Boolean(r.shown_to_student),
      uploadedAt: r.created_at ?? null,
      uploadedBy: uploader?.full_name?.trim() || null,
    });
  }
  return files.sort((a, b) => String(a.uploadedAt ?? "").localeCompare(String(b.uploadedAt ?? "")));
}

/** The files kept with one login. */
export function filesForLogin<F extends { ownerType: string; ownerId: string; credentialType: string }>(
  files: readonly F[],
  ownerType: LoginOwnerType,
  ownerId: string,
  credentialType: string
): F[] {
  return files.filter((f) => f.ownerType === ownerType && f.ownerId === ownerId && f.credentialType === credentialType);
}

/** The logins of one owner that have files — so a login with a file but nothing saved yet still has its box. */
export function loginTypesWithFiles(files: readonly { ownerType: string; ownerId: string; credentialType: string }[], ownerType: LoginOwnerType, ownerId: string): string[] {
  return [...new Set(files.filter((f) => f.ownerType === ownerType && f.ownerId === ownerId).map((f) => f.credentialType))];
}

/** The student's alert when a file is shown to them, named by the login it is kept with. */
export function loginFileAlert(loginName: string): { title: string; titleMany: string } {
  const name = loginName.trim() || "one of your logins";
  const login = name === "one of your logins" ? name : `your ${name} login`;
  return {
    title: `A file was added to ${login}`,
    titleMany: `{n} files were added to ${login}`,
  };
}
