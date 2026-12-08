import type { StaffRole } from "./constants";

export type ReportCatalogueEntry = {
  href: string;
  label: string;
  description: string;
  roles: StaffRole[];
};

// Role-based visibility per the doc's "each role sees only the KPIs
// relevant to them" — Super Admin always sees everything.
export const REPORT_CATALOGUE: ReportCatalogueEntry[] = [
  {
    href: "/reports/counselor-performance",
    label: "Counselor-wise performance",
    description: "Leads assigned, registrations, and conversion rate per counselor.",
    roles: ["super_admin", "management", "counselor"],
  },
  {
    href: "/reports/monthly-registrations",
    label: "Monthly registrations",
    description: "Registrations per counselor, by month.",
    roles: ["super_admin", "management", "counselor", "finance"],
  },
  {
    href: "/reports/university-success",
    label: "University-wise application/success rate",
    description: "Applications, enrollments, and rejections per university.",
    roles: ["super_admin", "management", "processing"],
  },
  {
    href: "/reports/visa-approval",
    label: "Visa approval rate by country",
    description: "Approved / rejected / RFE breakdown per destination.",
    roles: ["super_admin", "management", "processing"],
  },
  {
    href: "/reports/document-turnaround",
    label: "Document turnaround time",
    description: "Average time from submission to verification, by category.",
    roles: ["super_admin", "management", "processing"],
  },
  {
    href: "/reports/documents-checklist",
    label: "Documents checklist",
    description: "Every registered student's documents — approved, awaiting review and still to do. Download as PDF or Excel.",
    // Processing and Super Admin only, as the office asked (2026-11-02); not Management.
    roles: ["super_admin", "processing"],
  },
  {
    href: "/reports/applications-logins",
    label: "Applications & portal logins",
    description: "Every registered student's applications, where each one stands, and the university-portal login saved against it. Download as PDF or Excel — it contains passwords.",
    // Processing and Super Admin, as the office asked (2026-11-03): the same
    // people who can Reveal these logins on a student's record.
    roles: ["super_admin", "processing"],
  },
  {
    href: "/reports/consultancy-fee",
    label: "Consultancy fee report",
    description: "Every registered student's consultancy fee by how it stands — paid in full, pending, overdue or withdrawn. Download as PDF or Excel.",
    // As the Consultancy Fee section: Super Admin and Finance.
    roles: ["super_admin", "finance"],
  },
  {
    href: "/reports/applications-status",
    label: "Applications report",
    description: "Registered students' applications — one student or all — submitted, pending, rejected or not eligible. Download as PDF or Excel.",
    // Super Admin and Processing, as the office asked (2026-11-18).
    roles: ["super_admin", "processing"],
  },
  {
    href: "/reports/university-deadlines",
    label: "Universities & deadlines",
    description: "A country's universities and their programmes' deadlines, by level and field — every university or one. Download as PDF or Excel.",
    // Super Admin and Processing, as the office asked (2026-11-18).
    roles: ["super_admin", "processing"],
  },
  {
    href: "/reports/universities-open",
    label: "Universities open for applications",
    description: "A country's universities — all, one or several — open now or in a month you choose, round by round, from the dates applications open and close. Download as PDF or Excel.",
    // Super Admin and Processing, as the office asked (2026-12-04).
    roles: ["super_admin", "processing"],
  },
  {
    href: "/reports/university-applications",
    label: "Universities & students' applications",
    description: "The same universities, and under each the registered students who have applied there or are about to, from their Applications tabs. Download as PDF or Excel.",
    // Super Admin and Processing, as the office asked (2026-12-04).
    roles: ["super_admin", "processing"],
  },
  {
    href: "/reports/revenue-commission",
    label: "Revenue & commission",
    description: "Invoiced revenue, collections, and commission totals.",
    roles: ["super_admin", "management", "finance"],
  },
  {
    href: "/reports/staff-commission",
    label: "Staff commission report",
    description: "Paid vs. unpaid commission totals per staff member.",
    roles: ["super_admin", "finance"],
  },
  {
    href: "/reports/refunds",
    label: "Refund report",
    description: "Refund requests by status and total amounts.",
    roles: ["super_admin", "management", "finance"],
  },
  {
    href: "/reports/marketing-roi",
    label: "Marketing channel ROI",
    description: "Cost-per-lead and lead-source performance per campaign.",
    roles: ["super_admin", "management", "marketing", "digital_marketing"],
  },
];

/**
 * Every report any of these roles may open. Takes all of a person's roles
 * (staffRoles), not the primary one: somebody who is a counsellor first and
 * Management as well is an audience for Management's reports too.
 */
export function visibleReports(roles: StaffRole | readonly StaffRole[] | undefined) {
  const held = (Array.isArray(roles) ? roles : roles ? [roles] : []) as StaffRole[];
  if (held.length === 0) return [];
  if (held.includes("super_admin")) return REPORT_CATALOGUE;
  return REPORT_CATALOGUE.filter((r) => r.roles.some((role) => held.includes(role)));
}
