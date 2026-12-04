import { getStaffSession } from "@/lib/auth/session";
import { hasRole } from "@/lib/auth/roles";
import { loadApplicationRows } from "@/lib/applicationRows";
import { orderedApplicationColumns } from "@/lib/applicationTable";
import { karachiToday } from "@/lib/calendarDates";
import { RefreshIfStale } from "@/components/RefreshIfStale";
import { ArrangeLeadColumns } from "../leads/ArrangeLeadColumns";
import { NewApplicationForStudent } from "./NewApplicationForStudent";
import { ApplicationsTable } from "./ApplicationsTable";
import { Card } from "@/components/ui/Card";
import { ReportFilterPanel } from "@/components/reports/ReportFilterPanel";
import { appCategoryOptions, studentOption } from "@/lib/reports/applicationsStatusReport";
import { loadRegisteredStudents } from "@/lib/reports/applicationsStatusLoad";
import { studentSectionAccess } from "@/lib/auth/studentSectionAccess";
import { importApplications } from "@/lib/actions/applicationImport";
import { ImportApplications } from "./ImportApplications";
import { UniversityOpeningsPanel } from "@/components/reports/UniversityOpeningsPanel";
import { loadDeadlineCountries } from "@/lib/reports/universityDeadlinesLoad";
import { blankOpeningsFilters, monthOptions } from "@/lib/reports/universityOpeningsReport";

/**
 * Every application the viewer can see, as one table (ApplicationsTable):
 * edited where it stands, offers at the top and rejections at the bottom.
 * RLS decides whose applications are in it.
 */
export default async function ApplicationsPage() {
  const { supabase, staff } = await getStaffSession();

  const [{ rows, programsByUniversity }, { data: students }, { data: savedOrder }, access] = await Promise.all([
    loadApplicationRows(supabase),
    supabase.from("students").select("id, full_name").order("full_name"),
    supabase.from("list_column_orders").select("column_keys").eq("list_key", "applications").maybeSingle(),
    studentSectionAccess(),
  ]);

  const isSuperAdmin = hasRole(staff, "super_admin");
  // The applications report's panel: Super Admin and Processing, as the office asked (2026-11-18).
  const canReport = hasRole(staff, "super_admin", "processing");
  const [reportStudents, reportCountries] = canReport ? await Promise.all([loadRegisteredStudents(supabase), loadDeadlineCountries(supabase)]) : [[], []];
  const today = karachiToday();
  const columns = orderedApplicationColumns(savedOrder?.column_keys, "all").map((c) => ({ key: c.key, header: c.header }));
  const studentCount = new Set(rows.map((r) => r.studentId)).size;

  return (
    <div className="w-full">
      <RefreshIfStale renderKey={crypto.randomUUID()} />
      <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="text-lg font-semibold text-ink">Applications</h2>
          <p className="text-xs text-muted">
            {rows.length} applications · {studentCount} students. Click a cell to change it; offers rise to the top and rejections sink to the bottom on their own.
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          {isSuperAdmin && (
            <ArrangeLeadColumns list="applications" columns={orderedApplicationColumns(savedOrder?.column_keys).map((c) => ({ key: c.key, header: c.header }))} />
          )}
          <NewApplicationForStudent students={students ?? []} />
        </div>
      </div>
      {/* Whoever may add applications (Role Permissions) — the import adds them, many students at once. */}
      {access.applications.add && (
        <ImportApplications action={importApplications} templateHref="/api/samples/applications" scope="all" canAddCatalogue={isSuperAdmin} />
      )}
      {canReport && (
        <Card className="mb-4">
          <ReportFilterPanel
            id="applications-status"
            title="Applications report"
            description="Registered students' applications — one student or all — as PDF or Excel."
            reportHref="/reports/applications-status"
            downloadHref="/reports/applications-status/download"
            selects={[
              { name: "student", label: "Student", options: [{ value: "", label: "All registered students" }, ...reportStudents.map(studentOption)] },
              { name: "category", label: "Applications", options: appCategoryOptions() },
            ]}
          />
        </Card>
      )}
      {canReport && (
        <Card className="mb-4">
          <UniversityOpeningsPanel
            title="Universities and students' applications"
            description="A country's universities — all, one or several — how each stands for applications now or in a month, and the registered students who have applied there or are about to. As PDF or Excel."
            kind="applications"
            countries={reportCountries}
            initial={blankOpeningsFilters(today, "any")}
            universities={[]}
            months={monthOptions(today)}
          />
        </Card>
      )}
      <ApplicationsTable
        rows={rows}
        programsByUniversity={programsByUniversity}
        columns={columns}
        scope="all"
        today={today}
        canEditCatalogue={isSuperAdmin}
        canDelete={isSuperAdmin || hasRole(staff, "management")}
        exportHref="/api/export/applications"
        label="Applications"
        heading={{ title: "All applications", detail: `${rows.length} applications · ${studentCount} students` }}
      />
    </div>
  );
}
