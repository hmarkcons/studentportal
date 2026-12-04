"use client";

import { useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { Input, Select } from "@/components/ui/Input";
import { Button } from "@/components/ui/Button";
import { ReportDownloadButton } from "@/components/reports/ReportDownloadButton";
import { openingsUniversityOptions } from "@/lib/actions/reportOptions";
import { LEVEL_LABELS, type ReportLevel } from "@/lib/reports/universityDeadlinesReport";
import { WHEN_LABELS, openingsQuery, type OpeningsFilters, type OpeningsWhen } from "@/lib/reports/universityOpeningsReport";

type Option = { value: string; label: string };
export type OpeningsKind = "open" | "applications";

const REPORTS: Record<OpeningsKind, { href: string; name: string }> = {
  open: { href: "/reports/universities-open", name: "Universities open for applications" },
  applications: { href: "/reports/university-applications", name: "Universities and students' applications" },
};

/**
 * The two universities-open reports' choices: Country; Universities — every
 * one, or any one or several ticked; When — open now, open in a month (and
 * which), or any time; Level. Then the report on screen, as PDF or as Excel.
 *
 * Which report, where the page offers both (`chooseKind`): the universities
 * alone, or with the registered students' applications under each. On a
 * university's own page its country and university are fixed.
 */
export function UniversityOpeningsPanel({
  kind: firstKind,
  chooseKind = false,
  countries,
  initial,
  universities: firstUniversities,
  months,
  lockUniversity = null,
  onReportPage = false,
  title,
  description,
}: {
  kind: OpeningsKind;
  chooseKind?: boolean;
  countries: Option[];
  initial: OpeningsFilters;
  /** The initial country's universities. */
  universities: Option[];
  /** The Month list, worked out on the server from today. */
  months: Option[];
  /** On a university's page: its country and university are fixed. */
  lockUniversity?: { id: string; name: string } | null;
  onReportPage?: boolean;
  title?: string;
  description?: string;
}) {
  const router = useRouter();
  const [kind, setKind] = useState<OpeningsKind>(firstKind);
  const [f, setF] = useState<OpeningsFilters>(initial);
  const [universities, setUniversities] = useState<Option[]>(firstUniversities);
  const [picking, setPicking] = useState(initial.universities.length > 0);
  const [search, setSearch] = useState("");
  const [loading, setLoading] = useState(false);

  async function chooseCountry(country: string) {
    setF((x) => ({ ...x, country, universities: [] }));
    setUniversities([]);
    setSearch("");
    if (!country) return;
    setLoading(true);
    try {
      setUniversities(await openingsUniversityOptions(country));
    } finally {
      setLoading(false);
    }
  }

  function tick(id: string, on: boolean) {
    setF((x) => ({ ...x, universities: on ? [...new Set([...x.universities, id])] : x.universities.filter((u) => u !== id) }));
  }

  const { href, name } = REPORTS[kind];
  const filters: OpeningsFilters = lockUniversity ? { ...f, universities: [lockUniversity.id.toLowerCase()] } : picking ? f : { ...f, universities: [] };
  const qs = openingsQuery(filters);
  const nonePicked = !lockUniversity && picking && f.universities.length === 0;
  const ready = Boolean(f.country) && !nonePicked;
  const shownUniversities = search.trim() ? universities.filter((u) => u.label.toLowerCase().includes(search.trim().toLowerCase())) : universities;

  const field = (label: string, fieldName: string, value: string, options: Option[], onChange: (v: string) => void) => (
    <label className="flex min-w-44 flex-col gap-1 text-xs text-muted">
      {label}
      <Select name={fieldName} value={value} onChange={(e) => onChange(e.target.value)} disabled={loading} data-report-select={fieldName}>
        {options.map((o) => (
          <option key={o.value} value={o.value}>
            {o.label}
          </option>
        ))}
      </Select>
    </label>
  );

  return (
    <div className="flex flex-col gap-3" data-report-panel={kind === "open" ? "universities-open" : "university-applications"}>
      {(title || description) && (
        <div>
          {title && <h3 className="text-sm font-medium text-ink">{title}</h3>}
          {description && <p className="text-xs text-muted">{description}</p>}
        </div>
      )}
      <div className="flex flex-wrap items-end gap-3">
        {chooseKind &&
          field(
            "Report",
            "kind",
            kind,
            [
              { value: "open", label: "Universities open for applications" },
              { value: "applications", label: "With students' applications" },
            ],
            (v) => setKind(v as OpeningsKind)
          )}
        {!lockUniversity && field("Country", "country", f.country, [{ value: "", label: "Choose a country…" }, ...countries], (v) => void chooseCountry(v))}
        {!lockUniversity &&
          field(
            "Universities",
            "universities-mode",
            picking ? "pick" : "all",
            [
              { value: "all", label: f.country ? "All universities" : "Choose a country first" },
              { value: "pick", label: "Choose universities…" },
            ],
            (v) => setPicking(v === "pick")
          )}
        {field(
          "When",
          "when",
          f.when,
          (Object.keys(WHEN_LABELS) as OpeningsWhen[]).map((k) => ({ value: k, label: WHEN_LABELS[k] })),
          (v) => setF((x) => ({ ...x, when: v as OpeningsWhen }))
        )}
        {f.when === "month" && field("Month", "month", f.month, months, (v) => setF((x) => ({ ...x, month: v })))}
        {field(
          "Level",
          "level",
          f.level,
          (Object.keys(LEVEL_LABELS) as ReportLevel[]).map((k) => ({ value: k, label: LEVEL_LABELS[k] })),
          (v) => setF((x) => ({ ...x, level: v as ReportLevel }))
        )}
      </div>

      {!lockUniversity && picking && (
        <div className="flex flex-col gap-2 rounded-md border border-border p-2" data-openings-picker>
          {f.country ? (
            <>
              <div className="flex flex-wrap items-center gap-2">
                <Input
                  value={search}
                  onChange={(e) => setSearch(e.target.value)}
                  placeholder="Search universities…"
                  aria-label="Search universities"
                  className="max-w-72"
                />
                <span className="text-xs text-muted" data-openings-picked={f.universities.length}>
                  {f.universities.length} of {universities.length} chosen
                </span>
                {f.universities.length > 0 && (
                  <button type="button" className="text-xs text-primary hover:underline" onClick={() => setF((x) => ({ ...x, universities: [] }))}>
                    Clear
                  </button>
                )}
              </div>
              <div className="grid max-h-56 grid-cols-1 gap-x-4 gap-y-1 overflow-y-auto sm:grid-cols-2 lg:grid-cols-3">
                {shownUniversities.map((u) => (
                  <label key={u.value} className="flex items-start gap-2 text-xs text-ink">
                    <input
                      type="checkbox"
                      className="mt-0.5"
                      checked={f.universities.includes(u.value.toLowerCase())}
                      onChange={(e) => tick(u.value.toLowerCase(), e.target.checked)}
                      data-openings-university={u.value}
                    />
                    <span>{u.label}</span>
                  </label>
                ))}
                {loading && <span className="text-xs text-muted">Loading the universities…</span>}
                {!loading && shownUniversities.length === 0 && <span className="text-xs text-muted">No university matches.</span>}
              </div>
            </>
          ) : (
            <span className="text-xs text-muted">Choose a country, then tick the universities.</span>
          )}
        </div>
      )}

      <div className="flex flex-wrap items-end gap-3">
        {onReportPage ? (
          <Button type="button" variant="primary" disabled={!ready || loading} onClick={() => router.push(`${href}?${qs}`)} data-report-show>
            Show
          </Button>
        ) : (
          ready && (
            <Link
              prefetch={false}
              href={`${href}?${qs}`}
              className="inline-flex items-center rounded-md border border-primary px-3 py-2 text-sm font-medium text-primary hover:bg-primary/10"
              data-report-open
            >
              Open the report
            </Link>
          )
        )}
        {ready ? (
          <>
            <ReportDownloadButton href={`${href}/download?${qs}&format=pdf`} format="pdf" fallbackName={name} />
            <ReportDownloadButton href={`${href}/download?${qs}&format=xlsx`} format="xlsx" fallbackName={name} />
          </>
        ) : (
          <span className="text-xs text-muted">{nonePicked ? "Tick at least one university." : "Choose a country to make the report."}</span>
        )}
      </div>
    </div>
  );
}
