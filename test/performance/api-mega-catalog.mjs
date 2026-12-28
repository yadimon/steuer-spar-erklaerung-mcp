/**
 * Durable scope declaration for the live direct-API mega journey.
 *
 * `covered` means the canonical journey calls the public HTTP operation and
 * asserts a useful happy-path result. The other classes are explicit design
 * exclusions with a stated reason: an operation stays out only where the
 * journey cannot bring about its precondition itself.
 */

const groups = [
  {
    classification: "covered",
    subclassification: "canonical-direct-api-happy-path",
    reason: "Called through the loopback HTTP API with a journey-specific assertion.",
    operations: [
      "accessibility_probe", "archive_cases", "backup_cases", "capabilities", "case_changes", "case_checker", "case_create",
      "case_hash", "case_note_set", "case_outline", "case_read", "case_page_notes", "case_navigation_settings", "case_file_version", "case_filter_details", "case_page_activation", "case_page_topics", "case_content_versions", "case_file_status", "case_explanations", "case_page_status", "check", "checker_close", "checker_detail", "checker_open",
      "checker_reset", "checker_results", "checker_run", "click", "close", "collect",
      "combo_options", "combo_select", "desktop_start", "desktop_status", "desktop_stop", "dialog_answer", "dialog_list",
      "dismiss", "export_csv", "file_dialog_select",
      "fill_fields", "find", "get_value", "goto", "health", "help", "instances",
      "known_page_state", "launch", "list_cases", "make_working_copy", "menu", "menu_click",
      "menu_close", "page", "page_objects", "position_create", "positions", "product_info", "read_full", "read_page",
      "read_table", "receipt_manager_action", "receipt_manager_bulk_upsert",
      "receipt_manager_classification_options", "receipt_manager_classify", "receipt_manager_delete",
      "receipt_manager_import", "receipt_manager_link", "receipt_manager_list", "receipt_manager_read",
      "receipt_manager_update", "result_details", "save", "save_as", "scenario_run", "screenshot", "scroll", "set_value",
      "snapshot", "snapshot_compare",
      "subpages", "table_add", "table_add_rows", "table_delete", "table_read", "table_update", "toggle",
      "tracked_set_value", "tree_scroll", "tree_top", "ui_state",
      "ustva_change_value", "ustva_open_section", "ustva_read", "ustva_select_period", "ustva_set_flag",
      "scroll_page", "verify", "warning_popup_read", "window_close", "windows", "workspace_file_list",
      "workspace_file_read_text", "workspace_file_write_text", "workspace_status",
    ],
  },
  {
    classification: "requires-external-state",
    subclassification: "account-certificate-or-service",
    reason: "Needs a separate application, account, certificate, or service state that the disposable offline journey must not assume.",
    operations: [
      "center_cases", "center_refresh", "tax_knowledge_search", "vast_apply", "vast_dialog_read",
      "vast_mapping_options", "vast_mapping_select", "vast_row_details", "vast_row_set_expanded",
    ],
  },
  {
    classification: "destructive-non-happy-path",
    subclassification: "generic-physical-input",
    reason: "A click at free coordinates is real pointer input; the journey reaches every control through typed, state-bound operations.",
    operations: ["click_point"],
  },
  {
    classification: "destructive-non-happy-path",
    subclassification: "needs-minimized-window",
    reason: "Restoring a window presupposes a minimized main window, and no operation of this API minimizes one.",
    operations: ["window_restore"],
  },
];

export const MEGA_OPERATION_CATALOG = Object.freeze(groups.flatMap((group) =>
  group.operations.map((operation) => Object.freeze({
    operation,
    classification: group.classification,
    subclassification: group.subclassification,
    reason: group.reason,
  })),
));

export const MEGA_EXCLUDED_DOMAINS = Object.freeze([
  {
    domain: "VaSt/ELSTER account and certificate",
    reason: "Requires user-owned ELSTER account/certificate state; the benchmark never logs in or supplies a PIN.",
  },
  {
    domain: "Steuertipps Center and external services",
    reason: "Separate process/service state is not part of the single visible SSE controller journey.",
  },
  {
    domain: "Transmission and submission",
    reason: "Sending, submitting, or transmitting tax data is categorically outside the offline happy path.",
  },
  {
    domain: "Activation and licensing",
    reason: "The benchmark neither bypasses nor automates product activation or licensing.",
  },
  {
    domain: "Arbitrary physical input",
    reason: "Free selectors, coordinates, keyboard input, and generic click_point paths remain excluded; only typed operations may own input.",
  },
]);

const mutation = (id, phase, operation, readbackOperation, assertion) => Object.freeze({
  id, phase, operation, readbackOperation, assertion,
});

// Only absence of a known optional dialog can replace a mutation and readback.
export function isMegaDialogSkip(id, reason) {
  if (typeof id !== "string") return false;
  if (id.endsWith("-recovery-discard")) return reason === "no-recovery-prompt-present";
  if (id.endsWith("-startup-dialog")) return reason === "no-passive-startup-dialog-present";
  if (id === "export-dialog-cleanup") return reason === "no-post-export-dialog-present";
  return id === "export-success-dialog" &&
    (reason === "no-post-export-dialog-present" || reason === "no-exact-export-success-dialog-present");
}

/**
 * Every state-changing step the implementation may execute. Runtime records
 * copy these declarations and add mutation/readback timings plus pass/fail.
 */
export const MEGA_MUTATION_READBACKS = Object.freeze([
  mutation("backup-cases", "safety", "backup_cases", "workspace_file_list", "backup manifest and both staged official fixtures are listed"),
  mutation("copy-gew", "safety", "make_working_copy", "case_hash", "Gew working-copy hash equals its staged official source hash"),
  mutation("copy-est", "safety", "make_working_copy", "case_hash", "ESt working-copy hash equals its staged official source hash"),
  mutation("workspace-marker", "safety", "workspace_file_write_text", "workspace_file_read_text", "create-only marker text round-trips exactly"),
  mutation("launch-gew", "launch-and-reads", "launch", "dialog_list", "launched Gew PID is ready with a bound main HWND and has no unknown startup dialog"),
  mutation("launch-gew-recovery-discard", "launch-and-reads", "dialog_answer", "instances", "the exact recovery prompt is discarded only for the hash-bound regular Gew case"),
  mutation("launch-gew-startup-dialog", "launch-and-reads", "dialog_answer", "dialog_list", "the exact passive startup dialog is gone"),
  mutation("case-goto-path", "case-model", "goto", "case_outline", "the page named by its model path is the open page of the case model"),
  mutation("case-note-set", "case-model", "case_note_set", "case_read", "the note text is read back from the case model"),
  mutation("goto-table", "table-and-persistence", "goto", "table_read", "profiled table heading and original sum are bound"),
  mutation("table-add", "table-and-persistence", "table_add", "table_read", "added marker and expected sum are visible"),
  mutation("table-update", "table-and-persistence", "table_update", "table_read", "corrected marker and expected sum are visible"),
  mutation("save-table", "table-and-persistence", "save", "case_hash", "working-copy file hash changed after save"),
  mutation("close-after-save", "table-and-persistence", "close", "health", "owned SSE process is no longer running"),
  mutation("reopen-gew", "table-and-persistence", "launch", "dialog_list", "reopened Gew PID is ready with a bound main HWND and has no unknown startup dialog"),
  mutation("reopen-gew-recovery-discard", "table-and-persistence", "dialog_answer", "instances", "the exact recovery prompt is discarded only for the saved hash-bound Gew case"),
  mutation("reopen-gew-startup-dialog", "table-and-persistence", "dialog_answer", "dialog_list", "the exact passive reopen dialog is gone"),
  mutation("goto-persisted-table", "table-and-persistence", "goto", "table_read", "saved corrected marker persisted across reopen"),
  mutation("table-delete", "table-and-persistence", "table_delete", "table_read", "marker is absent and original sum restored"),
  mutation("save-table-clean", "table-and-persistence", "save", "case_hash", "delete produced a second persisted file hash"),
  mutation("case-note-goto", "case-note-persisted", "goto", "case_outline", "the page carrying the persisted note is the open page"),
  mutation("case-note-clear", "case-note-persisted", "case_note_set", "case_outline", "no page of the case carries a note any more"),
  mutation("save-note-clean", "case-note-persisted", "save", "case_hash", "removing the note produced a further persisted file hash"),
  mutation("goto-ustva", "ustva", "goto", "ustva_read", "UStVA overview and original period are bound"),
  mutation("ustva-period-change", "ustva", "ustva_select_period", "ustva_read", "alternate period is selected"),
  mutation("ustva-period-restore", "ustva", "ustva_select_period", "ustva_read", "original period and settlement are restored"),
  mutation("ustva-flag-change", "ustva", "ustva_set_flag", "ustva_read", "documents flag is toggled"),
  mutation("ustva-flag-restore", "ustva", "ustva_set_flag", "ustva_read", "documents flag equals its original value"),
  mutation("ustva-viewport-prepare", "ustva", "scroll_page", "snapshot", "the exact special-advance-payment field is fully inside its own viewport before input"),
  mutation("ustva-value-change", "ustva", "ustva_change_value", "ustva_read", "special advance payment and settlement changed exactly"),
  mutation("ustva-value-restore", "ustva", "ustva_change_value", "ustva_read", "special advance payment and settlement are restored"),
  mutation("ustva-viewport-restore", "ustva", "scroll_page", "scroll_page", "the original content position is independently read back before further navigation"),
  mutation("ustva-section-open", "ustva", "ustva_open_section", "ustva_read", "requested section page is reported"),
  mutation("ustva-section-restore", "ustva", "click", "ustva_read", "overview is restored with original values"),
  mutation("screenshot-result", "artifacts", "screenshot", "workspace_file_list", "new PNG result is listed with a hash"),
  mutation("export-open", "artifacts", "export_csv", "dialog_list", "the profiled export dialog is explicitly listed"),
  mutation("export-trigger", "artifacts", "dialog_answer", "dialog_list", "the profiled native folder dialog is explicitly listed"),
  mutation("export-folder", "artifacts", "file_dialog_select", "dialog_list", "the native folder dialog is closed after the bound selection"),
  mutation("export-success-dialog", "artifacts", "dialog_answer", "dialog_list", "the exact export-success dialog is closed before its parent export window"),
  mutation("export-dialog-cleanup", "artifacts", "dialog_answer", "dialog_list", "the exact unchanged export window is closed, or its absence is recorded as a skip"),
  mutation("result-details-open", "artifacts", "result_details", "windows", "Werte-Info tool window is explicitly listed"),
  mutation("result-details-close", "artifacts", "window_close", "windows", "the bound Werte-Info tool window is absent"),
  mutation("artifact-menu-open", "artifacts", "menu", "windows", "open File menu popup is explicitly present and contains the profiled CSV export entry"),
  mutation("artifact-menu-close", "artifacts", "menu_close", "windows", "the exact popup HWND from the menu readback is absent"),
  mutation("extras-goto-table", "checker-and-extras", "goto", "table_read", "the profiled table page is open again by its model path"),
  mutation("checker-run", "checker-and-extras", "checker_run", "checker_results", "the started checker lists the same number of messages with no open card"),
  mutation("checker-open", "checker-and-extras", "checker_open", "checker_results", "exactly the requested message card is open"),
  mutation("checker-reset", "checker-and-extras", "checker_reset", "checker_results", "the checker stays active with no open card"),
  mutation("checker-close", "checker-and-extras", "checker_close", "check", "the page check reports the checker as closed on the unchanged page"),
  mutation("table-add-rows", "checker-and-extras", "table_add_rows", "table_read", "both appended markers and the expected sum are visible"),
  mutation("scenario-file", "checker-and-extras", "workspace_file_write_text", "workspace_file_read_text", "the scenario text round-trips exactly"),
  mutation("scenario-run", "checker-and-extras", "scenario_run", "workspace_file_read_text", "the stored scenario result reports both read steps as passed"),
  mutation("result-details-reopen", "checker-and-extras", "result_details", "windows", "Werte-Info tool window is listed again"),
  mutation("dismiss-tool-windows", "checker-and-extras", "dismiss", "windows", "no Werte-Info tool window of the owned process remains"),
  mutation("save-as-gew", "checker-and-extras", "save_as", "case_hash", "the second file exists with the reported hash, which differs from the source"),
  mutation("close-gew", "checker-and-extras", "close", "health", "owned Gew process is no longer running before a case is created"),
  mutation("case-create", "created-case", "case_create", "case_hash", "the new case file exists with the reported hash"),
  mutation("created-backup", "created-case", "make_working_copy", "workspace_file_list", "the backup of the new case is listed with the same hash"),
  mutation("tracked-name", "created-case", "tracked_set_value", "known_page_state", "the profiled name field holds the written value"),
  mutation("combo-income-kind", "created-case", "combo_select", "case_read", "the case model itself holds the chosen kind of income"),
  mutation("created-vat-page", "created-case", "click", "known_page_state", "the tax-type page is open without a warning about the master page"),
  mutation("toggle-wage-tax", "created-case", "toggle", "known_page_state", "the profiled checkbox holds the opposite value"),
  mutation("created-goto-income", "created-case", "goto", "subpages", "the income overview offers the button of the own positions"),
  mutation("created-open-positions", "created-case", "click", "positions", "the complete position overview is empty"),
  mutation("position-create", "created-case", "position_create", "table_read", "the new position page shows an empty table with a zero sum"),
  mutation("position-back", "created-case", "click", "positions", "the overview lists exactly the new position"),
  mutation("search-box-set", "created-case", "set_value", "get_value", "the search box holds the written text"),
  mutation("search-box-clear", "created-case", "set_value", "get_value", "a second Qt edit clears the search box without selecting a suggestion"),
  mutation("close-created", "created-case", "close", "health", "owned process of the created case is no longer running"),
  mutation("desktop-start", "hidden-desktop", "desktop_start", "desktop_status", "the hidden desktop is active with the started process"),
  mutation("desktop-stop", "hidden-desktop", "desktop_stop", "desktop_status", "no hidden desktop and no process remain"),
  mutation("archive-cases", "archive", "archive_cases", "workspace_file_list", "only the named remaining files are left in the case folder"),
  mutation("launch-est", "est-and-collect", "launch", "dialog_list", "launched ESt PID is ready with a bound main HWND and has no unknown startup dialog"),
  mutation("launch-est-recovery-discard", "est-and-collect", "dialog_answer", "instances", "the exact recovery prompt is discarded only for the hash-bound regular ESt case"),
  mutation("launch-est-startup-dialog", "est-and-collect", "dialog_answer", "dialog_list", "the exact passive ESt startup dialog is gone"),
  mutation("collect-result", "est-and-collect", "collect", "workspace_file_read_text", "complete terminal-page collect JSON is hash-bound, readable and structurally valid"),
  mutation("est-form-entry", "est-and-collect", "goto", "page", "profiled ESt form area is open before field navigation"),
  mutation("est-employment-entry", "est-and-collect", "goto", "page", "profiled employment area is open before dynamic pageId navigation"),
  mutation("goto-known-field", "est-and-collect", "goto", "known_page_state", "dynamic person-bound ESt pageId is current"),
  mutation("known-field-write", "est-and-collect", "fill_fields", "known_page_state", "profiled currency field equals the temporary value"),
  mutation("known-field-correction", "est-and-collect", "fill_fields", "known_page_state", "corrected profiled currency value is visible"),
  mutation("known-field-restore", "est-and-collect", "fill_fields", "known_page_state", "profiled currency field equals its original value"),
  mutation("menu-open", "receipts", "menu", "windows", "open Extras menu popup is explicitly present and contains the exact BelegManager entry"),
  mutation("receipt-manager-open", "receipts", "menu_click", "windows", "the profiled BelegManager tool window is listed"),
  mutation("receipt-show-list", "receipts", "receipt_manager_action", "receipt_manager_list", "complete expected baseline list is visible"),
  mutation("receipt-import", "receipts", "receipt_manager_import", "receipt_manager_list", "exactly one synthetic draft was added"),
  mutation("receipt-post-import-home", "receipts", "receipt_manager_action", "snapshot", "owned manager start state is independently bound after the import detail"),
  mutation("receipt-post-import-list", "receipts", "receipt_manager_action", "receipt_manager_list", "original visible header layout is restored before binding receipt detail"),
  mutation("receipt-update", "receipts", "receipt_manager_update", "receipt_manager_read", "typed synthetic metadata values round-trip"),
  mutation("receipt-classify", "receipts", "receipt_manager_classify", "receipt_manager_list", "classification removes draft state and preserves one unique synthetic receipt"),
  mutation("receipt-upsert-idempotence", "receipts", "receipt_manager_bulk_upsert", "receipt_manager_list", "skip-on-existing keeps the count and semantic identity unique"),
  mutation("receipt-manager-close-before-link", "receipts", "window_close", "windows", "BelegManager is closed before target-page linking"),
  mutation("goto-receipt-link-target", "receipts", "goto", "page", "known ESt link target page is current"),
  mutation("receipt-link", "receipts", "receipt_manager_link", "receipt_manager_link", "a fresh idempotent API verifier observes linked=true without applying another change"),
  mutation("receipt-menu-open-after-link", "receipts", "menu", "windows", "Extras menu popup is bound before link readback"),
  mutation("receipt-manager-open-after-link", "receipts", "menu_click", "windows", "the reopened BelegManager starts in its profiled start state after link"),
  mutation("receipt-show-list-after-link", "receipts", "receipt_manager_action", "receipt_manager_list", "synthetic receipt remains unique after link"),
  mutation("receipt-manager-close-before-unlink", "receipts", "window_close", "windows", "BelegManager is closed before unlink"),
  mutation("receipt-unlink", "receipts", "receipt_manager_link", "receipt_manager_link", "a fresh idempotent API verifier observes linked=false without applying another change"),
  mutation("receipt-menu-open-after-unlink", "receipts", "menu", "windows", "Extras menu popup is bound before unlink readback"),
  mutation("receipt-manager-open-after-unlink", "receipts", "menu_click", "windows", "the reopened BelegManager starts in its profiled start state after unlink"),
  mutation("receipt-show-list-after-unlink", "receipts", "receipt_manager_action", "receipt_manager_list", "synthetic receipt remains unique after unlink"),
  mutation("receipt-delete", "receipts", "receipt_manager_delete", "receipt_manager_list", "synthetic receipt is absent and baseline list restored"),
  mutation("receipt-manager-final-close", "receipts", "window_close", "windows", "BelegManager is absent after final empty-list proof"),
  mutation("close-est", "cleanup", "close", "health", "owned ESt process is no longer running"),
]);
