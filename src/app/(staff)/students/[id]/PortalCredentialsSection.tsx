"use client";

import { Fragment, useState } from "react";
import { CredentialField } from "@/components/CredentialField";
import { Input } from "@/components/ui/Input";
import { Button } from "@/components/ui/Button";
import { SendCredentialsBar } from "./SendCredentialsBar";
import { GMAIL, SECTION_PRESETS, credentialLabel, inCredentialsSection } from "@/lib/studentCredentials";
import { suggestedPortalLink } from "@/lib/portalLink";
import type { GmailRecoveryStatus } from "@/lib/gmailRecovery";
import { GmailRecoveryBlock } from "./GmailRecoveryBlock";
import { GmailVisibility } from "./GmailVisibility";
import { filesForLogin, loginTypesWithFiles, type LoginFile } from "@/lib/loginFiles";

// visa_appointment_portal is shown to the student on their own Visa tab, so
// its name has to be the one that page looks for.
const PRESETS = SECTION_PRESETS.map((credentialType) => ({ label: credentialLabel(credentialType), credentialType }));

function slugify(label: string) {
  return label
    .toLowerCase()
    .trim()
    .replace(/[^a-z0-9]+/g, "_")
    .replace(/^_|_$/g, "");
}

export function PortalCredentialsSection({
  studentId,
  existingTypes,
  links = {},
  email,
  gmailRecovery = null,
  gmailShown = null,
  canShowGmail = false,
  files,
}: {
  studentId: string;
  existingTypes: string[];
  /** Each saved login's page, by credential type. */
  links?: Record<string, string>;
  /** Where "Send to student" emails the logins ticked: the address on their record. */
  email: string | null;
  /** What of the Gmail account's recovery details is on file, and whether this viewer may open them (0332). */
  gmailRecovery?: GmailRecoveryStatus | null;
  /** Whether the student sees their Gmail login (0368); null while none is saved. */
  gmailShown?: boolean | null;
  /** A Super Admin: the only one who may show or hide it. */
  canShowGmail?: boolean;
  /** The files kept with the student's logins (0369), theirs and their applications'. */
  files: readonly LoginFile[];
}) {
  const [extra, setExtra] = useState<{ label: string; credentialType: string }[]>([]);
  const [newLabel, setNewLabel] = useState("");

  const shown = new Map<string, string>();
  PRESETS.forEach((p) => shown.set(p.credentialType, p.label));
  // Every login saved but this portal's own, which Registration & Portal
  // Access manages and sends — saving over its copy here changed the copy and
  // not the password.
  existingTypes.filter(inCredentialsSection).forEach((t) => {
    // Named as the email and the message name it, so staff see what the student will.
    if (!shown.has(t)) shown.set(t, credentialLabel(t));
  });
  // A login with files but nothing saved yet keeps its box, or its files could not be reached.
  loginTypesWithFiles(files, "student", studentId)
    .filter(inCredentialsSection)
    .forEach((t) => {
      if (!shown.has(t)) shown.set(t, credentialLabel(t));
    });
  extra.forEach((e) => shown.set(e.credentialType, e.label));

  return (
    <div className="flex flex-col gap-3">
      {/* Sends the logins below that are ticked — none to begin with. */}
      <SendCredentialsBar studentId={studentId} email={email} scope="section" />
      {Array.from(shown.entries()).map(([credentialType, label]) => (
        <Fragment key={credentialType}>
          <CredentialField
            label={label}
            ownerType="student"
            ownerId={studentId}
            credentialType={credentialType}
            revalidateTo={`/students/${studentId}`}
            link={links[credentialType] ?? null}
            suggestedLink={suggestedPortalLink(credentialType)}
            files={filesForLogin(files, "student", studentId, credentialType)}
            filesNote={
              credentialType === GMAIL && gmailShown !== true
                ? "Their Gmail login is hidden from them, so its files stay hidden too, ticked or not, until it is shown."
                : null
            }
          />
          {credentialType === GMAIL && <GmailVisibility studentId={studentId} shown={gmailShown} canChange={canShowGmail} />}
          {/* Not a login, so never in what Send to student emails. */}
          {credentialType === GMAIL && <GmailRecoveryBlock studentId={studentId} initial={gmailRecovery} />}
        </Fragment>
      ))}

      <div className="flex items-end gap-2 border-t border-border pt-3">
        <Input
          value={newLabel}
          onChange={(e) => setNewLabel(e.target.value)}
          placeholder="Portal name (e.g. Visa appointment portal)"
          autoComplete="off"
          className="flex-1"
        />
        <Button
          type="button"
          variant="outline-primary"
          size="sm"
          onClick={() => {
            const label = newLabel.trim();
            if (!label) return;
            const credentialType = slugify(label);
            if (!shown.has(credentialType)) setExtra((prev) => [...prev, { label, credentialType }]);
            setNewLabel("");
          }}
        >
          + Add credential
        </Button>
      </div>
    </div>
  );
}
