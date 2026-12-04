import { reportDownloadAccess } from "@/lib/auth/reportAccess";
import { karachiToday } from "@/lib/calendarDates";
import { day } from "@/lib/studentReport";
import { loadOpeningsInput } from "@/lib/reports/universityOpeningsLoad";
import { buildOpeningsReport, parseOpeningsFilters } from "@/lib/reports/universityOpeningsReport";
import { refuse, tableReportResponse } from "@/lib/reports/tableReportResponse";

export const maxDuration = 60;

/** The universities open report as a file, gated as its page is (Super Admin and Processing). */
export async function GET(request: Request) {
  const { supabase, staff, refusal } = await reportDownloadAccess("/reports/universities-open");
  if (refusal) return refuse(refusal.status, refusal.message);
  const params = new URL(request.url).searchParams;
  const format = params.get("format") === "xlsx" ? "xlsx" : params.get("format") === "pdf" ? "pdf" : null;
  if (!format) return refuse(400, "Ask for format=pdf or format=xlsx.");
  const today = karachiToday();
  const filters = parseOpeningsFilters(params, { today, defaultWhen: "now" });
  if (!filters.country) return refuse(400, "Choose a country first.");
  const input = await loadOpeningsInput(supabase, filters);
  const report = buildOpeningsReport(input, filters, { preparedOn: day(today) ?? today, preparedBy: staff?.full_name ?? null, today });
  const detail = filters.universities.length === 1 && input.universities.length === 1 ? input.universities[0].name : input.countryName;
  return tableReportResponse(report, format, today, detail);
}
