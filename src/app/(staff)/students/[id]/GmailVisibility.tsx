"use client";

import { useState } from "react";
import { Eye, EyeOff } from "lucide-react";
import { ActionStatus } from "@/components/ActionStatus";
import { useButtonAction } from "@/components/useButtonAction";
import { setGmailShown } from "@/lib/actions/gmailVisibility";

/**
 * Whether the student sees their Gmail login (0368), under it in Portal
 * credentials. Hidden until a Super Admin ticks "Show to the student";
 * anyone else is told which it is. Hidden, it is on none of the student's
 * pages and Send to student cannot send it.
 *
 * `shown` is null while no Gmail login is saved.
 */
export function GmailVisibility({ studentId, shown: saved, canChange }: { studentId: string; shown: boolean | null; canChange: boolean }) {
  const toggle = useButtonAction();
  const [shown, setShown] = useState(saved === true);
  const [shownFor, setShownFor] = useState(saved);
  // The server's answer wins once it changes: a save or delete above reloads it.
  if (saved !== shownFor) {
    setShownFor(saved);
    setShown(saved === true);
  }

  const onFile = saved !== null;
  const Icon = shown ? Eye : EyeOff;
  const note = !onFile
    ? "The student won't see it once it is saved, until a Super Admin shows it to them."
    : shown
      ? "On their Dashboard and Logins page, and it can be sent to them."
      : "On none of their pages, and it can't be sent to them until it is shown.";

  return (
    <div className="rounded-md border border-border bg-bg/50 px-3 py-2 text-xs" data-gmail-visibility={shown ? "shown" : "hidden"}>
      {canChange && onFile ? (
        <label className="flex items-start gap-2 text-ink">
          <input
            type="checkbox"
            checked={shown}
            disabled={toggle.pending}
            onChange={async (e) => {
              const next = e.target.checked;
              setShown(next);
              const r = await toggle.run(() => setGmailShown(studentId, next));
              if (!r || "error" in r) setShown(!next);
              else setShown(r.shown);
            }}
            className="mt-0.5 h-4 w-4"
            data-gmail-show
          />
          <span>
            <span className="font-medium">Show to the student</span>
            <span className="block text-[11px] text-muted">{note}</span>
          </span>
        </label>
      ) : (
        <p className="flex items-start gap-2 text-muted">
          <Icon aria-hidden className="mt-0.5 h-3.5 w-3.5 shrink-0" />
          <span>
            <span className="font-medium text-ink">{shown ? "Shown to the student" : "Hidden from the student"}</span>
            <span className="block text-[11px]">
              {note}
              {onFile && !canChange && " Only a Super Admin can change this."}
            </span>
          </span>
        </p>
      )}
      <ActionStatus state={toggle.state} pending={toggle.pending} label={shown ? "Shown to the student." : "Hidden from the student."} showError />
    </div>
  );
}
