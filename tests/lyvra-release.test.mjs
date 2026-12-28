import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";

const read = (path) => readFile(new URL(`../${path}`, import.meta.url), "utf8");

test("keeps the visible product name as LYVRA", async () => {
  const paths = [
    "components/lyvra-app.tsx",
    "supabase/templates/invite.html",
    "supabase/templates/recovery.html",
  ];
  const content = (await Promise.all(paths.map(read))).join("\n");

  assert.doesNotMatch(content.replaceAll("sistema=lyrva", ""), /LYRVA|lyrva/);
  assert.match(content, /LYVRA/);
});

test("keeps dashboard density and header controls inside their bounds", async () => {
  const app = await read("components/lyvra-app.tsx");

  assert.match(app, /SidebarProvider className="app-density"/);
  assert.match(app, /SidebarContent className="sidebar-scroll-clean px-2"/);
  assert.match(app, /sm:w-\[190px\]/);
  assert.match(app, /overflow-hidden text-ellipsis whitespace-nowrap/);
  assert.match(app, /placeholder="usuario@lyvrafinanceiro"/);
});

test("keeps profile details in the Hub and limits footer shortcuts to standalone sessions", async () => {
  const app = await read("components/lyvra-app.tsx");
  const footer = app.match(/<SidebarFooter\b[^>]*>([\s\S]*?)<\/SidebarFooter>/)?.[1];
  assert.ok(footer);
  assert.match(footer, /!hubManaged && \(\s*<a href=\{hubSupportUrl\("newTicket"\)\}/);
  assert.match(footer, /!hubManaged && \(\s*<Button onClick=\{logoutStandalone\}/);
  assert.match(footer, /aria-label="Sair do LYVRA"/);
  assert.doesNotMatch(footer, /Voltar ao CEO Club Hub/);
  assert.match(footer, /\{userInitials\}/);
  assert.match(footer, /\{currentUser\.name\}/);
  assert.match(footer, /\{areaLabels\[currentUser\.operationalArea\]\}/);
});

test("passes subscriber_id before asking Clinicorp for businesses", async () => {
  const integration = await read("supabase/functions/clinicorp-sync/operation.ts");

  assert.doesNotMatch(integration, /clinicorpGet\("\/business\/list", \{\}, credentials\)/);
  assert.match(integration, /"\/business\/list",\s*\{ subscriber_id: subscriber\.id \}/);
  assert.match(integration, /\{ subscriber_id: credentials\.username \}/);
  assert.match(integration, /usedCredentialAsSubscriber/);
});

test("postpones due alerts while collection dictation is active", async () => {
  const [alerts, collections, activity] = await Promise.all([
    read("components/due-task-alert.tsx"),
    read("components/collections-journey-real.tsx"),
    read("lib/dictation-activity.ts"),
  ]);

  assert.match(alerts, /isDictationActive\(\)/);
  assert.match(alerts, /deferredByDictation/);
  assert.match(collections, /setDictationActive\(true\)/);
  assert.match(collections, /setDictationActive\(false\)/);
  assert.match(activity, /lyvra:dictation-state/);
});

test("lets the team close persistent collection notifications", async () => {
  const [app, alerts] = await Promise.all([
    read("components/lyvra-app.tsx"),
    read("components/due-task-alert.tsx"),
  ]);

  assert.match(app, /<Toaster[\s\S]*closeButton/);
  assert.match(app, /closeButtonAriaLabel: "Fechar notificação"/);
  assert.match(alerts, /duration: Infinity/);
});

test("keeps reminder exceptions manual and separate from settlement", async () => {
  const [review, migration] = await Promise.all([
    read("components/payment-reminder-review.tsx"),
    read("supabase/migrations/20260921143000_separate_settlement_from_reminder_exceptions.sql"),
  ]);

  assert.match(review, /MANUAL_REMINDER_EXCEPTION_REASON/);
  assert.match(review, /\.eq\("reminder_opt_out_reason", MANUAL_REMINDER_EXCEPTION_REASON\)/);
  assert.match(migration, /where reminder_opt_out_reason = 'Paciente quitado'/);
  assert.match(migration, /pu\.settled_at is not null/);
  assert.doesNotMatch(migration, /reminder_opt_out = true/);
});

test("keeps renegotiated patients easy to find", async () => {
  const collections = await read("components/collections-journey-real.tsx");

  assert.match(collections, /placeholder="Buscar paciente"/);
  assert.match(collections, /new Date\(right\.updatedAt\)\.getTime\(\) - new Date\(left\.updatedAt\)\.getTime\(\)/);
  assert.match(collections, /<CollectionReturnsButton key=\{unit\} unit=\{unit\}/);
});

test("paginates each overdue portfolio and renders complete patients in batches", async () => {
  const collections = await read("components/collections-journey-real.tsx");

  assert.match(collections, /COLLECTION_PAGE_SIZE = 300/);
  assert.match(collections, /rpc\("get_collection_portfolio_page"/);
  assert.match(collections, /p_limit: COLLECTION_PAGE_SIZE/);
  assert.match(collections, /COLLECTION_RENDER_BATCH = 200/);
  assert.match(collections, /groups\.slice\(0, visibleCount\)/);
});

test("separates Duda and Daiane by total overdue boletos, not only the selected period", async () => {
  const [app, collections, renegotiations, migration] = await Promise.all([
    read("components/lyvra-app.tsx"),
    read("components/collections-journey-real.tsx"),
    read("components/renegotiations.tsx"),
    read("supabase/migrations/20261223124703_collection_portfolio_page.sql"),
  ]);

  assert.match(app, /<CollectionsJourney .*portfolio="one"/);
  assert.match(renegotiations, /<CollectionsJourney .*portfolio="multiple"/);
  assert.match(renegotiations, /Acordos e histórico/);
  assert.match(collections, /p_portfolio: portfolio/);
  assert.match(collections, /owner: row\.responsible_user_id \? row\.responsible_name \|\| "Equipe" : overdueCount === 1 \? "Duda" : "Daiane"/);
  assert.match(collections, /overdueFilter === "two" && patient\.overdueCount !== 2/);
  assert.match(collections, /queueRows\.filter\(row => row\.is_eligible\)/);
  assert.match(collections, /get_collection_notices/);
  assert.match(migration, /pp\.payment_method = 'boleto'/);
  assert.match(migration, /i\.due_date < v_today/);
  assert.match(migration, /partition by cc\.unit_id, pu\.patient_id/);
  assert.match(migration, /p_portfolio = 'one' and c\.overdue_count = 1/);
  assert.match(migration, /p_portfolio = 'multiple' and c\.overdue_count >= 2/);
});

test("opens promises from the metric and removes completed or renegotiated cases", async () => {
  const [collections, migration] = await Promise.all([
    read("components/collections-journey-real.tsx"),
    read("supabase/migrations/20261005173500_collection_promises_and_renegotiation.sql"),
  ]);

  assert.match(collections, /const \[collectionTab, setCollectionTab\] = useState\("portfolio"\)/);
  assert.match(collections, /const promisesToCheck = promises\.filter/);
  assert.match(collections, /onClick=\{\(\) => setCollectionTab\("promises"\)\}/);
  assert.match(collections, /TabsTrigger value="promises"/);
  assert.match(collections, /promises: \{ title: "Promessas", rows: promises \}/);
  assert.match(collections, /TabsContent value=\{collectionTab\}/);
  assert.match(collections, /value="payment">Pagamento informado/);
  assert.match(collections, /value="renegotiated">Renegociação concluída/);
  assert.match(migration, /p_outcome = 'renegotiated' then 'closed'/);
  assert.match(migration, /p_outcome in \('payment','renegotiated'\)/);
  assert.match(migration, /status = 'closed'[\s\S]*outcome = 'agreement'/);
  assert.match(migration, /not exists \([\s\S]*cc\.status = 'closed'[\s\S]*cc\.outcome = 'agreement'/);
});

test("reconciles paid and cancelled Clinicorp rows before leaving cases in collections", async () => {
  const [directorySync, autoSync, migration] = await Promise.all([
    read("supabase/functions/clinicorp-directory-sync/index.ts"),
    read("supabase/functions/clinicorp-auto-sync/index.ts"),
    read("supabase/migrations/20261006155500_reconcile_clinicorp_cancelled_rows.sql"),
  ]);

  assert.match(directorySync, /reconcile_clinicorp_terminal_rows/);
  assert.match(directorySync, /reconcileTerminalRows\(admin,Number\(unit\.id\),combined\)/);
  assert.match(directorySync, /CancelInstallment/);
  assert.match(autoSync, /reconcile_clinicorp_terminal_rows/);
  assert.match(autoSync, /terminalReconciliation/);
  assert.match(migration, /v_cancelled/);
  assert.match(migration, /status = 'cancelled'/);
  assert.match(migration, /clinicorp_source_state = 'cancelled'/);
  assert.match(migration, /status = 'paid'/);
  assert.match(migration, /clinicorp_source_state = 'paid'/);
});

test("uses the same filtered collection rows for the pending total card", async () => {
  const collections = await read("components/collections-journey-real.tsx");

  assert.match(collections, /summarizePortfolio\(selectedUnit\)/);
  assert.match(collections, /summarizePortfolio\(searched\)/);
  assert.match(collections, /balanceLabel\(portfolioSummary\)/);
  assert.match(collections, /balanceLabel\(pendingSummary\)/);
  assert.match(collections, /summarizePortfolio\(activeQueue.rows\)/);
  assert.doesNotMatch(collections, /get_clinicorp_pending_total/);
  assert.doesNotMatch(collections, /todas as formas de pagamento/);
});

test("refreshes the Clinicorp snapshot in the 15 minute automatic sync", async () => {
  const [autoSync, migration] = await Promise.all([
    read("supabase/functions/clinicorp-auto-sync/index.ts"),
    read("supabase/migrations/20261007115500_refresh_clinicorp_snapshot_in_auto_sync.sql"),
  ]);

  assert.match(autoSync, /refresh_clinicorp_payment_snapshot_rows/);
  assert.match(autoSync, /const snapshotRefresh/);
  assert.match(migration, /clinicorp_payment_snapshot/);
  assert.match(migration, /payment_received/);
  assert.match(migration, /payment_confirmed/);
  assert.match(migration, /cancelled/);
});

test("does not recycle stale snapshots and reconciles source presence with exact PostDate", async () => {
  const [directorySync, reconciler, migration] = await Promise.all([
    read("supabase/functions/clinicorp-directory-sync/index.ts"),
    read("supabase/functions/clinicorp-collection-reconcile/index.ts"),
    read("supabase/migrations/20261007161500_compact_postdate_presence_reconciliation.sql"),
  ]);

  assert.doesNotMatch(directorySync, /openOverdueSnapshotRows/);
  assert.doesNotMatch(directorySync, /overdueSnapshot/);
  assert.match(directorySync, /reason:"already_running"/);
  assert.match(reconciler, /date_type","postDate"/);
  assert.match(reconciler, /get_collection_postdate_active_ids/);
  assert.match(reconciler, /presenceRows/);
  assert.match(reconciler, /present:false/);
  assert.match(migration, /clinicorp_absence_count/);
  assert.match(migration, /absent_from_exact_postdate_recheck/);
  assert.match(migration, /clinicorp_source_state='missing'/);
  assert.match(migration, /payment_form_changed/);
});

test("shows a common finance workspace without granting approvals, DRE or Diárias", async () => {
  const app = await read("components/lyvra-app.tsx");

  assert.match(app, /role === "membro" && financeArea\(area\) \? "financeiro" : "none"/);
  assert.match(app, /financeiro: "Financeiro"/);
  assert.match(app, /user\.operationalArea === "none" \? "patients" : "dashboard"/);
  assert.match(app, /financialViews: View\[\] = \[.*"reminders".*"invoices".*"collections"/);
  assert.doesNotMatch(app, /salesEntries|SalesEntries|sales-entries|Entrada de Vendas|Controle de Vendas/);
  assert.match(app, /canRegister=\{isExecutive \|\| currentUser\.role === "gestora" \|\| currentUser\.operationalArea === "financeiro"\}/);
  assert.match(app, /if \(user\.role === "ceo" \|\| user\.role === "gestora"\) financialViews\.push\("approvals", "dre", "annual"\)/);
  assert.doesNotMatch(app, /financialViews: View\[\] = \[.*"(?:dre|approvals|annual|payables)"/);
  assert.match(app, /view === "dre" && allowedViews\.has\("dre"\) && <MonthlyDre/);
  assert.match(app, /openDre=\{allowedViews\.has\("dre"\)/);
  assert.match(app, /isSupportUser\(user\) \? \[\] : financialViews/);
  assert.match(app, /if \(professionalPayUnits\.length\) allowedViews\.add\("professionalPay"\)/);
});

test("selects a single permitted unit and offers all units only for multiple memberships", async () => {
  const app = await read("components/lyvra-app.tsx");
  assert.match(app, /from\("units"\)\.select\("code"\)\.eq\("is_active", true\)/);
  assert.match(app, /visibleUnits\.data\.some\(row => row\.code === unit\.code\)/);
  assert.match(app, /currentUser\.units\.length === 1 \? currentUser\.units\[0\]\.value : selectedUnit/);
  assert.match(app, /units\.length > 1 && <SelectItem value="todas"/);
  assert.doesNotMatch(app, /collection_assignee_user_id/);
});

test("keeps manual patient registration connected to the patients screen", async () => {
  const [app, directory, dialog] = await Promise.all([
    read("components/lyvra-app.tsx"),
    read("components/patient-directory.tsx"),
    read("components/manual-patient-dialog.tsx"),
  ]);

  assert.match(app, /<PatientsView key=\{currentUser.id \+ unit\} unit=\{unit\}/);
  assert.match(directory, /<ManualPatientDialog onSaved=\{refresh\} units=\{units\} \/>/);
  assert.match(directory, /refresh = \(\) => setRevision/);
  assert.match(directory, /rpc\("get_patient_directory_page"/);
  assert.match(dialog, /units\.find\(option => option\.code === unitCode\)/);
  assert.match(dialog, /units\.map\(option => <SelectItem/);
  assert.match(dialog, /rpc\("import_patients"/);
  assert.match(dialog, /p_file_name: "cadastro manual"/);
  assert.match(dialog, /source: "manual"/);
});

test("shows the date of the latest collection contact in the queue", async () => {
  const collections = await read("components/collections-journey-real.tsx");

  assert.match(collections, /const contactDate = /);
  assert.match(collections, /date: contactDate\(latestInteraction\.occurred_at\)/);
  assert.match(collections, /const last=contact\?\.last_collection/);
  assert.match(collections, /dateTime\(last\.occurred_at\),channelLabels\[last\.channel\]/);
  assert.match(collections, /Última cobrança · \{patient\.lastCharge\}/);
});

test("shows the latest collection conversation and who registered it", async () => {
  const collections = await read("components/collections-journey-real.tsx");

  assert.match(collections, /const outcomeLabels/);
  assert.match(collections, /const latestInteraction = contact\?\.latest_interaction/);
  assert.match(collections, /lastInteraction: latestInteraction/);
  assert.match(collections, /patient\.lastInteraction\.label} · \{patient\.lastInteraction\.author/);
  assert.match(collections, /Último registro \{patient\.lastInteraction\.date\} ·/);
});

test("scopes settlement and operational blocking to the patient unit", async () => {
  const [migration, rollupGuard, app, workbook] = await Promise.all([
    read("supabase/migrations/20260918183039_scope_patient_settlement_by_unit.sql"),
    read("supabase/migrations/20260918185100_allow_internal_unit_settlement_rollup.sql"),
    read("components/patient-directory.tsx"),
    read("components/nf-workbook-import.tsx"),
  ]);

  assert.match(migration, /add column if not exists settled_at timestamptz/);
  assert.match(migration, /pu\.patient_id = new\.patient_id\s+and pu\.unit_id = new\.unit_id/);
  assert.match(migration, /where pu\.settled_at is null/);
  assert.match(migration, /where pp\.patient_unit_id = v_plan\.patient_unit_id/);
  assert.match(rollupGuard, /pg_trigger_depth\(\) <= 1/);
  assert.match(app, /p_patient_id: row\.patient_id, p_unit_id: row\.unit_id/);
  assert.match(app, /row\.settled_at/);
  assert.match(app, /key=\{row\.patient_unit_id\}/);
  assert.doesNotMatch(app, /patientStateMap/);
  assert.match(workbook, /`\$\{unitKey\}::\$\{patientKey\(row\.name\)\}`/);
});

test("keeps collection imports in the Clinicorp unit", async () => {
  const [migration, importer] = await Promise.all([
    read("supabase/migrations/20260918184147_reassign_collection_imports_to_clinicorp_unit.sql"),
    read("components/collections-workbook-import.tsx"),
  ]);

  assert.match(migration, /pu_target\.clinicorp_patient_id is not null/);
  assert.match(migration, /unit_corrected_from/);
  assert.match(migration, /guard_collection_import_unit/);
  assert.match(migration, /where pu\.is_active/);
  assert.match(importer, /Unidade desta planilha/);
  assert.match(importer, /p_unit_code: unitCode/);
  assert.doesNotMatch(importer, /p_unit_code: "sorocaba"/);
});

test("keeps task alerts linked to the overview without duplicating the menu", async () => {
  const app = await read("components/lyvra-app.tsx");
  assert.doesNotMatch(app, /id: "journey", label:/);
  assert.match(app, /<TabsTrigger value="journey"[^>]*>Tarefas</);
  assert.match(app, /onOpenJourney=\{openFinancialJourney\}/);
  assert.match(app, /allowedViewsFor\(currentUser\)\.has\("journey"\)\) setView\("journey"\)/);
  assert.match(app, /allowedViews.has\("journey"\) && <TabsContent value="journey">/);
});
