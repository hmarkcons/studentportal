"use client";

import { PreviewedImport } from "@/components/PreviewedImport";
import type { ImportResult } from "@/lib/importMerge";

/**
 * Import applications from Excel — on the Applications page (each row names
 * its student) and on a student's Applications tab (every row is theirs).
 *
 * The catalogue's flow (PreviewedImport): upload, a preview naming every
 * application to be added or changed and every row left out with why, then
 * apply exactly that. The sample sheet is built on the server with live
 * dropdowns (/api/samples/applications).
 */
export function ImportApplications({
  action,
  templateHref,
  scope,
  canAddCatalogue,
}: {
  action: (prev: ImportResult | undefined, formData: FormData) => Promise<ImportResult>;
  templateHref: string;
  scope: "all" | "student";
  /** A Super Admin's upload adds universities and programmes the catalogue does not have. */
  canAddCatalogue: boolean;
}) {
  return (
    <details data-import-applications className="mb-4 rounded-lg border border-border bg-card p-3">
      <summary className="cursor-pointer text-sm font-medium text-ink">Import applications from Excel</summary>

      <div className="mt-2 flex flex-col gap-1 text-xs text-muted">
        <p>
          Download the Excel sample, fill in one row per application
          {scope === "all" ? " — each row names its student —" : ""} and upload it. Preview shows exactly what will be added or
          changed, and which rows are left out and why; nothing is saved until you apply it.
        </p>
        <p>
          A row matching an application the student already has in their current intake — the same university, programme and round —
          updates it: a filled cell replaces what is on file, and a blank cell changes nothing. Every other row is added as a new
          application to the student&rsquo;s current intake.
        </p>
        <p>
          {canAddCatalogue
            ? "A university or programme not in the catalogue is added to it by your upload (a new university needs its country and city, a new programme its level)."
            : "Every university and programme must already be in the catalogue — the sample lists them. Only a Super Admin's upload adds new ones."}
        </p>
      </div>

      <PreviewedImport
        action={action}
        extras={
          <a
            href={templateHref}
            data-applications-template
            className="rounded-md border border-border px-3 py-1.5 text-sm font-medium text-primary hover:bg-bg"
          >
            Download Excel sample
          </a>
        }
      />
    </details>
  );
}
