import { requireReportAccess } from "@/lib/auth/reportAccess";
import { karachiToday } from "@/lib/calendarDates";
import { day } from "@/lib/studentReport";
import { loadDeadlineCountries } from "@/lib/reports/universityDeadlinesLoad";
import { loadApplicationsAt, loadOpeningsInput, loadOpeningsUniversityOptions } from "@/lib/reports/universityOpeningsLoad";
import { buildUniversityApplicationsReport, monthOptions, parseOpeningsFilters } from "@/lib/reports/universityOpeningsReport";
import { UniversityOpeningsPanel } from "@/components/reports/UniversityOpeningsPanel";
import { TableReportView } from "@/components/reports/TableReportView";
import { Card } from "@/components/ui/Card";

/**
 * A country's universities, chosen as in the open report, and under each the
 * registered students who have applied there or are about to. Super Admin and Processing.
 */
export default async function UniversityApplicationsReportPage(props: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const { supabase, staff } = await requireReportAccess("/reports/university-applications");
  const today = karachiToday();
  const filters = parseOpeningsFilters(await props.searchParams, { today, defaultWhen: "any" });
  const [countries, universities, input] = await Promise.all([
    loadDeadlineCountries(supabase),
    filters.country ? loadOpeningsUniversityOptions(supabase, filters.country) : Promise.resolve([]),
    loadOpeningsInput(supabase, filters),
  ]);
  const applications = await loadApplicationsAt(
    supabase,
    input.universities.map((u) => u.id),
    input.pipeline
  );
  const report = buildUniversityApplicationsReport(input, applications, filters, { preparedOn: day(today) ?? today, preparedBy: staff?.full_name ?? null, today });

  return (
    <div className="flex w-full flex-col gap-5">
      <div>
        <h2 className="text-lg font-semibold text-ink">Universities and students&rsquo; applications</h2>
        <p className="text-sm text-muted">
          A country&rsquo;s universities, how each stands for applications, and the registered students who have applied there or are about to — each one&rsquo;s
          current intake, from their Applications tab. Download it as PDF or Excel.
        </p>
      </div>
      <Card>
        <UniversityOpeningsPanel kind="applications" countries={countries} initial={filters} universities={universities} months={monthOptions(today)} onReportPage />
      </Card>
      <TableReportView report={report} />
    </div>
  );
}
