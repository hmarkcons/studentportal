import { requireReportAccess } from "@/lib/auth/reportAccess";
import { karachiToday } from "@/lib/calendarDates";
import { day } from "@/lib/studentReport";
import { loadDeadlineCountries } from "@/lib/reports/universityDeadlinesLoad";
import { loadOpeningsInput, loadOpeningsUniversityOptions } from "@/lib/reports/universityOpeningsLoad";
import { buildOpeningsReport, monthOptions, parseOpeningsFilters } from "@/lib/reports/universityOpeningsReport";
import { UniversityOpeningsPanel } from "@/components/reports/UniversityOpeningsPanel";
import { TableReportView } from "@/components/reports/TableReportView";
import { Card } from "@/components/ui/Card";

/** A country's universities open for applications — now, in a month, or any time. Super Admin and Processing. */
export default async function UniversitiesOpenReportPage(props: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const { supabase, staff } = await requireReportAccess("/reports/universities-open");
  const today = karachiToday();
  const filters = parseOpeningsFilters(await props.searchParams, { today });
  const [countries, universities, input] = await Promise.all([
    loadDeadlineCountries(supabase),
    filters.country ? loadOpeningsUniversityOptions(supabase, filters.country) : Promise.resolve([]),
    loadOpeningsInput(supabase, filters),
  ]);
  const report = buildOpeningsReport(input, filters, { preparedOn: day(today) ?? today, preparedBy: staff?.full_name ?? null, today });

  return (
    <div className="flex w-full flex-col gap-5">
      <div>
        <h2 className="text-lg font-semibold text-ink">Universities open for applications</h2>
        <p className="text-sm text-muted">
          A country&rsquo;s universities — every one, or the ones you tick — and the rounds open now, in a month you choose, or at any time: open from the day applications open until the deadline,
          as the catalogue has them. Rounds whose dates are missing or in words are listed under To check.
          Download it as PDF or Excel.
        </p>
      </div>
      <Card>
        <UniversityOpeningsPanel kind="open" countries={countries} initial={filters} universities={universities} months={monthOptions(today)} onReportPage />
      </Card>
      <TableReportView report={report} />
    </div>
  );
}
