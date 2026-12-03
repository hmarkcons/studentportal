import { loadDocumentHistory } from "@/lib/documentHistory";
import { loadDocumentGuides } from "@/lib/documentGuides";
import Link from "next/link";
import { notFound } from "next/navigation";
import { createClient } from "@/lib/supabase/server";
import { Card } from "@/components/ui/Card";
import { Badge } from "@/components/ui/Badge";
import { CredentialField } from "@/components/CredentialField";
import { StageForm } from "./StageForm";
import { applicationStageLabel } from "@/lib/finalizedStage";
import { TaskList } from "./TaskList";
import { UniversityDocumentUpload } from "./UniversityDocumentUpload";
import { FeeReceiptsCard } from "./FeeReceiptsCard";
import { FEE_RECEIPT_CATEGORY } from "@/lib/applicationFeeReceipts";
import { ApplicationDetailsForm } from "./ApplicationDetailsForm";
import { AddBackupPrograms } from "./AddBackupPrograms";
import { LinksContactForm } from "./LinksContactForm";
import { listTrackerDefinitions } from "@/lib/actions/countryTracker";
import { loadLoginLinks } from "@/lib/credentialLinks";
import { loadLoginFiles } from "@/lib/loginFilesLoad";
import { filesForLogin } from "@/lib/loginFiles";
import { suggestedPortalLink } from "@/lib/portalLink";
import { DocumentChecklist, type DocRow } from "@/components/DocumentChecklist";
import { ensureStudentDocumentRequirements } from "@/lib/actions/documents";
import { loadStudentChecklistSections } from "@/lib/studentChecklistSections";
import { hasPermission } from "@/lib/auth/permissions";
import { InterviewSection, type InterviewRow } from "@/components/InterviewSection";
import { isIntakeMode, type IntakeMode } from "@/lib/intake";
import { karachiToday } from "@/lib/calendarDates";
import { ProgramDates } from "@/components/ProgramDates";
import { loadDocumentFiles } from "@/lib/documentFilesLoad";
import type { ProgramRound } from "@/lib/programRounds";

function one<T>(v: T | T[] | null) {
  return Array.isArray(v) ? v[0] ?? null : v;
}

export default async function ApplicationDetailPage(props: PageProps<"/students/[id]/applications/[appId]">) {
  const { id, appId } = await props.params;
  const supabase = await createClient();

  const { data: app, error } = await supabase
    .from("applications")
    .select(
      `id, current_stage, intake, deadline, application_fee, application_fee_currency, special_requirements, program_id, round_id, is_finalized, cycle_id, fee_receipts_visible,
       university:universities(id, name, city, contact_email, application_fee, application_fee_currency, destination:destinations(pipeline_stages, country_code, display_name, intake_mode, intake_seasons, currency)),
       program:programs(id, name, page_link, requirements_link, application_portal_link, coordinator_email),
       round:program_intake_rounds(id, label, start_date, application_deadline, start_text, deadline_text, sort_order)`
    )
    .eq("id", appId)
    .eq("student_id", id)
    .maybeSingle();

  if (error || !app) notFound();

  // Everything below needs at most this application, so it is all asked for
  // now and awaited where it is used — the page used to make seven waves of
  // reads, one after another. The catches only keep a failure from going
  // unhandled while something else is awaited; awaiting still throws it.
  //
  // The student-level checklist is brought up to date on the way, but nothing
  // waits on it: this page lists only the application's own documents, which
  // that never adds or removes.
  const setupRead = Promise.all([
    ensureStudentDocumentRequirements(id),
    loadStudentChecklistSections(supabase, id),
    hasPermission("documents.manage_requirements"),
    hasPermission("interviews.manage"),
  ]);
  setupRead.catch(() => {});
  const recordsRead = Promise.all([
    supabase
      .from("application_tasks")
      .select("id, description, due_date, status, priority")
      .eq("application_id", appId)
      .order("due_date", { ascending: true }),
    supabase
      .from("student_documents")
      .select(
        "id, category, custom_name, status, file_path, deadline, rejected_reason, application_id, uploaded_at, uploaded_by_role, verified_at, created_at, template_id, template:document_templates(name)"
      )
      .eq("student_id", id)
      // Only requirements added for THIS application. The standard checklist is
      // student-level and identical for every university, so pulling it in here
      // repeated the same documents on every university's application page.
      .eq("application_id", appId)
      .returns<(DocRow & { custom_name: string | null; application_id: string | null; template: { name: string } | { name: string }[] | null })[]>(),
    supabase
      .from("application_interviews")
      .select(
        "id, round_label, confirmed_datetime, timezone, platform, platform_other, status, interview_details, interview_link, preparation_notes, created_at, updated_at, credentials:application_interview_credentials(login_username, login_password, login_instructions, login_link, share_with_student)"
      )
      .eq("application_id", appId)
      .order("confirmed_datetime", { ascending: true, nullsFirst: false }),
  ]);
  recordsRead.catch(() => {});

  const university = one(app.university);
  const destination = university ? one(university.destination) : null;
  const pipelineStages: string[] = (destination?.pipeline_stages as string[]) ?? [];
  const countryCode = (destination as { country_code?: string } | null)?.country_code;
  const program = one(app.program);

  // Every programme at this university, and which of them this student already
  // has an application for — the two things the Details form and the backup
  // picker each need.
  const [{ data: universityPrograms }, { data: siblingApps }, trackerDefs, universityPortalLinks, loginFiles] = await Promise.all([
    university?.id
      ? supabase
          .from("programs")
          // The rounds come along so the Details form can offer them without a
          // second round-trip when the programme is changed.
          .select("id, name, application_fee, application_fee_currency, rounds:program_intake_rounds(id, label, start_date, application_deadline, start_text, deadline_text, sort_order)")
          .eq("university_id", university.id)
          .order("name")
      : Promise.resolve({
          data: [] as { id: string; name: string; application_fee: number | string | null; application_fee_currency: string | null; rounds: ProgramRound[] }[],
        }),
    university?.id
      ? supabase
          .from("applications")
          .select("id, program_id, round_id, cycle_id, program:programs(name)")
          .eq("student_id", id)
          .eq("university_id", university.id)
          .neq("id", appId)
      : Promise.resolve({
          data: [] as { id: string; program_id: string | null; round_id: string | null; cycle_id: string | null; program: unknown }[],
        }),
    countryCode ? listTrackerDefinitions([countryCode]).then((defs) => defs[countryCode]) : Promise.resolve(undefined),
    // The login page saved with this application's university portal login.
    loadLoginLinks(supabase, "application", appId, ["university_portal"]),
    // The files kept with it (0369).
    loadLoginFiles(supabase, { applicationId: appId }),
  ]);
  const hasTracker = Boolean(trackerDefs?.length);

  // Only this intake's applications block a programme. The query above is not
  // scoped by cycle — the uniqueness rule is per cycle, so a programme applied
  // for in a PREVIOUS intake was being hidden from the backup picker even
  // though a fresh attempt at it is exactly what a re-applying student wants.
  const sameCycle = (siblingApps ?? []).filter((a) => (a.cycle_id ?? null) === (app.cycle_id ?? null));

  // Keyed on (programme, round), mirroring the unique index. A programme is no
  // longer "taken" outright: since 0234 the same programme in a different round
  // is a separate application, so what is taken is the pair.
  const pairKey = (programId: string | null, roundId: string | null) => `${programId ?? ""}__${roundId ?? ""}`;
  const takenPairs = new Set<string>([
    pairKey(app.program_id, app.round_id),
    ...sameCycle.map((a) => pairKey(a.program_id, a.round_id)),
  ]);

  // Each programme with only the round slots still free — including the "no
  // specific round" slot, which the index treats as a value of its own.
  // Offering a round that is already used would guarantee a duplicate error on
  // submit, so the filtering happens here rather than being discovered there.
  const availablePrograms = (universityPrograms ?? [])
    .map((p) => ({
      id: p.id,
      name: p.name,
      rounds: ((p.rounds ?? []) as ProgramRound[]).filter((r) => r.id && !takenPairs.has(pairKey(p.id, r.id))),
      allowNoRound: !takenPairs.has(pairKey(p.id, null)),
    }))
    .filter((p) => p.rounds.length > 0 || p.allowNoRound);

  // Which rounds the student's OTHER applications already occupy, so the
  // Details form does not offer a round that would clash on save.
  const roundsTakenElsewhere: Record<string, string[]> = {};
  for (const a of sameCycle) {
    if (!a.program_id || !a.round_id) continue;
    (roundsTakenElsewhere[a.program_id] ??= []).push(a.round_id);
  }

  const siblings = (siblingApps ?? []).map((a) => ({
    id: a.id,
    name: (one(a.program as never) as { name?: string } | null)?.name ?? null,
  }));

  // This application's programme's rounds, for the header. Taken from the
  // university's programme list, which already carries them for the Details
  // form, rather than embedding them a second time on the application row.
  const programRounds = ((universityPrograms ?? []).find((p) => p.id === app.program_id)?.rounds ??
    []) as ProgramRound[];

  // Karachi's business day, read once on the server: a round is closed on the
  // office's calendar, not the viewer's, and no component may read the clock
  // during render.
  const today = karachiToday();

  const revalidateTo = `/students/${id}/applications/${appId}`;

  const [[, sections, canManage, canManageInterviews], [{ data: tasks }, { data: rawDocs }, { data: interviews }]] = await Promise.all([
    setupRead,
    recordsRead,
  ]);

  // PostgREST returns an embedded one-to-one row as an object or a
  // single-element array depending on the relationship it infers, so both are
  // flattened before the component sees them.
  const interviewRows = (interviews ?? []).map((i) => {
    const embedded = i.credentials as unknown;
    const credentials = (Array.isArray(embedded) ? embedded[0] : embedded) ?? null;
    return { ...i, credentials } as InterviewRow;
  });

  function one2<T>(v: T | T[] | null) {
    return Array.isArray(v) ? v[0] ?? null : v;
  }

  const [docHistory, guides, filesByDoc] = await Promise.all([
    loadDocumentHistory(supabase, (rawDocs ?? []).map((d) => d.id)),
    loadDocumentGuides(supabase, id, rawDocs ?? []),
    // Each requirement's files, each with its link (0328).
    loadDocumentFiles(supabase, rawDocs ?? []),
  ]);

  // The fee receipts (0365) have a card of their own; the checklist lists the rest.
  const feeReceipts = (rawDocs ?? [])
    .filter((d) => d.category === FEE_RECEIPT_CATEGORY)
    .flatMap((d) => filesByDoc.get(d.id) ?? [])
    .flatMap((f) => (f.id ? [{ id: f.id, name: f.name, url: f.url ?? null, uploadedAt: f.uploadedAt }] : []));

  const docsWithUrls = (rawDocs ?? []).filter((d) => d.category !== FEE_RECEIPT_CATEGORY).map((d) => {
      const templateName = one2(d.template as never) as { name?: string } | null;
      const baseName = d.custom_name ?? templateName?.name ?? d.category ?? "Document";
      // Student-level documents (application_id null) are shared across every
      // application — uploading/verifying one here satisfies it everywhere,
      // not just this university, so it's labeled to make that clear.
      const name = d.application_id === null ? `${baseName} (shared — all applications)` : baseName;
      const past = docHistory.get(d.id) ?? [];
      return { ...d, name, history: past, files: filesByDoc.get(d.id) ?? [] };
  });

  return (
    <div className="w-full">
      <Link prefetch={false} href={`/students/${id}/applications`} className="text-sm text-muted hover:text-ink">
        &larr; Back to applications
      </Link>

      <div className="mt-4 mb-6 flex items-start justify-between">
        <div>
          <h2 className="text-lg font-semibold text-ink">{university?.name ?? "University"}</h2>
          <p className="text-sm text-muted">
            {program?.name ?? "No program selected"} {university?.city && `· ${university.city}`}
          </p>
          {/* Which round this application is for, against the programme's
              others. Part of the page's identity: a student can hold two
              applications for the same programme in different rounds (0234),
              and without this the two pages are identical down to the heading.
              Every round is listed because staff are judging one against
              another — the closed one above an open one is the reason a second
              application exists. */}
          {programRounds.length > 0 && (
            <ProgramDates
              rounds={programRounds}
              today={today}
              showAll
              highlightRoundId={app.round_id}
              className="mt-1"
            />
          )}
          {programRounds.length > 0 && !app.round_id && (
            <p className="mt-1 text-xs text-warning">
              No intake round chosen — this application&rsquo;s dates fall back to the programme&rsquo;s first round.
            </p>
          )}
        </div>
        <Badge tone="info">{applicationStageLabel(app.current_stage)}</Badge>
      </div>

      {/* One tracker per country, on the student's dashboard — not one per
          application. This used to open a second tracker keyed to this
          application, whose answers the dashboard could not see. */}
      {hasTracker && (
        <div className="mb-6">
          <Link prefetch={false} href={`/students/${id}`} className="text-sm font-medium text-primary hover:underline">
            Open the country documentation tracker on the dashboard →
          </Link>
        </div>
      )}

      <Card className="mb-6">
        <h3 className="mb-3 text-sm font-medium text-ink">Application status</h3>
        <StageForm applicationId={appId} studentId={id} currentStage={app.current_stage} pipelineStages={pipelineStages} />
      </Card>

      <Card className="mb-6">
        <h3 className="mb-3 text-sm font-medium text-ink">Details</h3>
        <ApplicationDetailsForm
          applicationId={appId}
          studentId={id}
          deadline={app.deadline}
          application_fee={app.application_fee}
          application_fee_currency={app.application_fee_currency}
          universityFee={
            university ? { application_fee: university.application_fee, application_fee_currency: university.application_fee_currency } : null
          }
          destinationCurrency={(destination as { currency?: string } | null)?.currency ?? "EUR"}
          special_requirements={app.special_requirements}
          intake={app.intake}
          intakeConfig={
            destination
              ? {
                  destinationName: (destination as { display_name?: string }).display_name ?? null,
                  mode: isIntakeMode((destination as { intake_mode?: string }).intake_mode ?? "")
                    ? ((destination as { intake_mode: string }).intake_mode as IntakeMode)
                    : "free_text",
                  options: (destination as { intake_seasons?: string[] }).intake_seasons ?? [],
                }
              : null
          }
          programId={app.program_id}
          roundId={app.round_id}
          programs={universityPrograms ?? []}
          roundsTakenElsewhere={roundsTakenElsewhere}
          isFinalized={app.is_finalized}
          universityName={university?.name ?? "this university"}
          today={today}
        />
        {/* The office applies to two or three programmes at one university.
            Creation handles that with its "+ Add another program" slots;
            afterwards there was no way to add one without going back to New
            application and re-picking the country and university. */}
        <div className="mt-4 border-t border-border pt-3">
          <AddBackupPrograms
            applicationId={appId}
            studentId={id}
            universityName={university?.name ?? "this university"}
            available={availablePrograms}
            siblings={siblings}
            today={today}
          />
        </div>
      </Card>

      {/* The receipts (0365), kept in the student's Documents under Receipts -
          Universities by the university's name (0366), and hidden from them
          until shown. Processing files them; anyone else here sees them, read
          only. */}
      <Card className="mb-6">
        <FeeReceiptsCard
          studentId={id}
          applicationId={appId}
          universityName={university?.name ?? "the university"}
          receipts={feeReceipts}
          visible={Boolean(app.fee_receipts_visible)}
          canManage={canManage}
        />
      </Card>

      {/* The university's side of it: whatever it sends back, filed on this
          application under Acceptance Letters (0294). Processing work, like
          the rest of the checklist's management. */}
      {canManage && (
        <Card className="mb-6">
          <h3 className="mb-2 text-sm font-medium text-ink">Documents from the university</h3>
          <UniversityDocumentUpload
            studentId={id}
            applicationId={appId}
            universityName={university?.name ?? "the university"}
            revalidateTo={revalidateTo}
          />
        </Card>
      )}

      <Card className="mb-6">
        <h3 className="mb-3 text-sm font-medium text-ink">Documents</h3>
        <DocumentChecklist
          docs={docsWithUrls}
          studentId={id}
          applicationId={appId}
          revalidateTo={revalidateTo}
          sections={sections}
          canManage={canManage}
          guides={guides}
          // A university's own document ask belongs in Admission Documents,
          // which is where the brief puts it and where it then shows on the
          // student's Documents tab too. The other sections appear here only
          // once they actually hold one of this application's extras.
          emptySections={["admission"]}
        />
      </Card>

      {/* Its own card, not a section inside the documents checklist.
          It was nested in there as an "interview" pseudo-section, which meant
          it only rendered if somebody had added an Interview *document*
          section to that destination's checklist in Setup — so whether a
          university requires an interview depended on an unrelated setting,
          and for most destinations the whole feature was invisible. */}
      <Card className="mb-6">
        <h3 className="mb-1 text-sm font-medium text-ink">Interview</h3>
        <p className="mb-3 text-xs text-muted">
          Rounds this university requires for the application. The student sees each one on their Appointments page,
          in their own time.
        </p>
        <InterviewSection
          applicationId={appId}
          revalidateTo={revalidateTo}
          interviews={interviewRows}
          canManage={canManageInterviews}
        />
      </Card>

      <Card className="mb-6">
        <h3 className="mb-3 text-sm font-medium text-ink">Links & contact</h3>
        <LinksContactForm
          applicationId={appId}
          studentId={id}
          programId={program?.id ?? null}
          universityId={university?.id ?? null}
          pageLink={program?.page_link ?? null}
          requirementsLink={program?.requirements_link ?? null}
          applicationPortalLink={program?.application_portal_link ?? null}
          contactEmail={university?.contact_email ?? null}
          coordinatorEmail={program?.coordinator_email ?? null}
        />
        <div className="mt-3">
          {/* Its link offered from the programme's application portal in the catalogue. */}
          <CredentialField
            label="University portal"
            ownerType="application"
            ownerId={appId}
            credentialType="university_portal"
            revalidateTo={revalidateTo}
            link={universityPortalLinks.university_portal ?? null}
            suggestedLink={suggestedPortalLink("university_portal", program?.application_portal_link ?? null)}
            files={filesForLogin(loginFiles, "application", appId, "university_portal")}
          />
        </div>
      </Card>

      <Card>
        <h3 className="mb-3 text-sm font-medium text-ink">Tasks</h3>
        <TaskList tasks={tasks ?? []} applicationId={appId} revalidateTo={revalidateTo} />
      </Card>
    </div>
  );
}
