"use client";

import { useRef, useState } from "react";
import { Paperclip } from "lucide-react";
import { removeLoginFile, setLoginFileShown, uploadLoginFiles } from "@/lib/actions/loginFiles";
import { useButtonAction } from "@/components/useButtonAction";
import { Button } from "@/components/ui/Button";
import { ActionStatus } from "@/components/ActionStatus";
import { StoredFileLink } from "@/components/StoredFileLink";
import { uploadedLine } from "@/lib/activityStamp";
import { stageFile } from "@/lib/stageFile";
import { MAX_UPLOAD_BYTES, formatFileSize } from "@/lib/fileSize";
import { MAX_LOGIN_FILES_AT_ONCE, type LoginFile, type LoginOwnerType } from "@/lib/loginFiles";

type Chosen = { key: string; name: string; size: number; ref: string | null; error: string | null; staging: boolean };

/**
 * The files kept with one login (0369): the registration confirmation, a
 * screenshot of the account. Several, each its own file, each hidden from the
 * student until "Show to the student" is ticked on it — and the student told
 * when it is. Whoever may save the login may attach, show and remove them.
 */
export function LoginFiles({
  label,
  ownerType,
  ownerId,
  credentialType,
  revalidateTo,
  files,
  note = null,
}: {
  label: string;
  ownerType: LoginOwnerType;
  ownerId: string;
  credentialType: string;
  revalidateTo: string;
  files: readonly LoginFile[];
  /** Said under the files: why a ticked file is still out of the student's sight (a hidden Gmail). */
  note?: string | null;
}) {
  const input = useRef<HTMLInputElement>(null);
  const [chosen, setChosen] = useState<Chosen[]>([]);
  const upload = useButtonAction();
  const remove = useButtonAction();
  const toggle = useButtonAction();
  const [busyId, setBusyId] = useState<string | null>(null);
  // Ticks as just changed here, until the page's own answer arrives.
  const [ticked, setTicked] = useState<Record<string, boolean>>({});
  // What the last tick did, in the server's words: shown and told, or held back with a hidden login.
  const [tickNote, setTickNote] = useState("Saved.");
  const [uploadNote, setUploadNote] = useState("Attached.");

  async function pick(list: FileList | null) {
    if (!list?.length) return;
    const picked = [...list].slice(0, Math.max(0, MAX_LOGIN_FILES_AT_ONCE - chosen.length));
    const added: Chosen[] = picked.map((f) => ({
      key: `${f.name}-${f.size}-${Math.random().toString(36).slice(2, 8)}`,
      name: f.name,
      size: f.size,
      ref: null,
      error: f.size > MAX_UPLOAD_BYTES ? `Over the ${formatFileSize(MAX_UPLOAD_BYTES)} limit.` : null,
      staging: f.size <= MAX_UPLOAD_BYTES,
    }));
    setChosen((all) => [...all, ...added]);
    if (input.current) input.current.value = "";
    // Each staged on its own, so each stays a file of its own.
    await Promise.all(
      picked.map(async (f, i) => {
        if (f.size > MAX_UPLOAD_BYTES) return;
        const r = await stageFile(f);
        setChosen((all) => all.map((c) => (c.key === added[i].key ? { ...c, staging: false, ref: r.ok ? r.ref : null, error: r.ok ? null : r.error } : c)));
      })
    );
  }

  const ready = chosen.filter((c) => c.ref && !c.error);
  const staging = chosen.some((c) => c.staging);

  async function send() {
    const fd = new FormData();
    for (const c of ready) fd.append("files", c.ref!);
    const r = await upload.run(() => uploadLoginFiles(ownerType, ownerId, credentialType, revalidateTo, undefined, fd));
    if (r && "message" in r) {
      setUploadNote(r.message);
      setChosen([]);
    }
  }

  return (
    <div className="mt-3 flex flex-col gap-2 border-t border-border pt-2" data-login-files={credentialType}>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="text-[11px] font-semibold uppercase tracking-wide text-muted">
          Files{files.length ? ` · ${files.length}` : ""}
        </p>
        <Button
          type="button"
          size="sm"
          variant="ghost"
          onClick={() => input.current?.click()}
          disabled={chosen.length >= MAX_LOGIN_FILES_AT_ONCE || upload.pending}
          data-login-files-attach
        >
          <Paperclip aria-hidden className="h-3.5 w-3.5" />
          Attach files
        </Button>
        <input
          ref={input}
          type="file"
          multiple
          className="sr-only"
          tabIndex={-1}
          aria-label={`Choose files to keep with the ${label} login`}
          onChange={(e) => void pick(e.target.files)}
        />
      </div>

      {files.length > 0 && (
        <ul className="flex flex-col gap-1.5" data-login-file-list>
          {files.map((f) => {
            const shown = ticked[f.id] ?? f.shown;
            const stamp = uploadedLine({ at: f.uploadedAt, byRole: "staff", audience: "staff", staffName: f.uploadedBy });
            return (
              <li key={f.id} className="flex flex-wrap items-center justify-between gap-2 rounded-md border border-border px-2 py-1.5" data-login-file={f.id}>
                <span className="min-w-0">
                  {f.url ? (
                    <StoredFileLink href={f.url} name={f.name} original className="break-all text-xs font-medium text-primary hover:underline">
                      {f.name}
                    </StoredFileLink>
                  ) : (
                    <span className="break-all text-xs text-ink">{f.name}</span>
                  )}
                  {stamp && <span className="block text-[11px] text-muted">{stamp}</span>}
                </span>
                <span className="flex flex-wrap items-center gap-3">
                  <label className="flex items-center gap-1.5 text-xs text-ink" data-login-file-shown={shown ? "shown" : "hidden"}>
                    <input
                      type="checkbox"
                      checked={shown}
                      disabled={toggle.pending}
                      onChange={async (e) => {
                        const next = e.target.checked;
                        setTicked((t) => ({ ...t, [f.id]: next }));
                        setBusyId(f.id);
                        const r = await toggle.run(() => setLoginFileShown(f.id, next, revalidateTo));
                        if (r && "message" in r) setTickNote(r.message);
                        else setTicked((t) => ({ ...t, [f.id]: !next }));
                      }}
                    />
                    Show to the student
                  </label>
                  <Button
                    type="button"
                    size="sm"
                    variant="ghost"
                    pending={remove.pending && busyId === f.id}
                    disabled={remove.pending}
                    onClick={async () => {
                      if (!confirm(`Remove "${f.name}"?`)) return;
                      setBusyId(f.id);
                      await remove.run(() => removeLoginFile(f.id, revalidateTo));
                    }}
                    aria-label={`Remove ${f.name}`}
                  >
                    Remove
                  </Button>
                </span>
              </li>
            );
          })}
        </ul>
      )}
      <ActionStatus state={toggle.state} pending={toggle.pending} label={tickNote} showError />
      <ActionStatus state={remove.state} pending={remove.pending} label="Removed." showError />

      {chosen.length > 0 && (
        <div className="flex flex-col gap-2 rounded-md border border-dashed border-border p-2" data-login-files-chosen>
          <ul className="flex flex-col gap-1">
            {chosen.map((c) => (
              <li key={c.key} className="flex items-center justify-between gap-2 text-xs">
                <span className="min-w-0 break-all text-ink">
                  {c.name} <span className="text-muted">({formatFileSize(c.size)})</span>
                  {c.staging && <span className="ml-1 text-muted">— getting it ready…</span>}
                  {c.error && <span className="ml-1 text-danger">— {c.error}</span>}
                </span>
                <button type="button" className="text-muted hover:text-danger" onClick={() => setChosen((all) => all.filter((x) => x.key !== c.key))} aria-label={`Leave out ${c.name}`}>
                  ×
                </button>
              </li>
            ))}
          </ul>
          <div className="flex flex-wrap items-center gap-2">
            <Button
              type="button"
              size="sm"
              variant="primary"
              pending={upload.pending}
              disabled={!ready.length || staging}
              onClick={send}
              data-login-files-submit
            >
              {ready.length > 1 ? `Upload ${ready.length} files` : "Upload file"}
            </Button>
            <Button type="button" size="sm" variant="ghost" disabled={upload.pending} onClick={() => setChosen([])}>
              Cancel
            </Button>
          </div>
          <p className="text-[11px] text-muted">
            Any file type, up to {formatFileSize(MAX_UPLOAD_BYTES)} each, {MAX_LOGIN_FILES_AT_ONCE} at a time.
          </p>
        </div>
      )}
      <ActionStatus state={upload.state} pending={upload.pending} label={uploadNote} showError />

      {(files.length > 0 || chosen.length > 0) && (
        <p className="text-[11px] text-muted">
          Each file is hidden from the student until &ldquo;Show to the student&rdquo; is ticked on it; they are told when it is.
          {note ? ` ${note}` : ""}
        </p>
      )}
    </div>
  );
}
