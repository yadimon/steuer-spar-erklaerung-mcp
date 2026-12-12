export type McpMainMode = "stdio" | "selftest" | "help";

const SELFTEST_BUSY_TIMEOUT_MS = 60_000;
const SELFTEST_BUSY_POLL_MS = 50;
const SELFTEST_BUSY_MAX_POLL_MS = 1_000;

function isBusyApiError(error: unknown): boolean {
  return error instanceof Error && (error as Error & { kind?: unknown }).kind === "busy";
}

async function delay(ms: number): Promise<void> {
  await new Promise((resolve) => setTimeout(resolve, ms));
}

/**
 * Die lokale API ist reine SSE-Steuerung und kennt keine Gespraechsregeln. MCP
 * dagegen spricht immer ueber einen Agenten mit einem Menschen, oft ohne dass
 * der Skill installiert ist. Deshalb tragen die Serverinstruktionen die
 * fachlichen Pflichten; die Tools bleiben duenne Weiterleitungen.
 */
const MCP_CONDUCT_INSTRUCTIONS = [
  "Diese Tools steuern eine lokal installierte SteuerSparErklaerung unter Windows.",
  "Als ersten fachlichen Tool-Aufruf sse_preflight verwenden und",
  "dessen Blocker befolgen. Nur bei ready=true danach mit sse_instances den Arbeitsfall binden.",
  "",
  "Werkzeugwahl: Standard vor Fallback vor Diagnose:",
  "- Strukturierte Lesungen und verifizierte Spezialtransaktionen bevorzugen:",
  "  sse_page_state, sse_read_page, sse_get_value, sse_goto, sse_change_known_field,",
  "  sse_change_field, sse_fill_fields, Tabellen-, Checkbox-, Dropdown- und Fachwerkzeuge.",
  "  sse_snapshot und sse_find bleiben normale lesende Entdeckung fuer unbekannte Controls.",
  "- sse_table_read setzt bei fehlendem noKeys im MCP noKeys:true: native Modelllesung",
  "  bevorzugen. Standard-UIA liefert damit nur sichtbare Zeilen; fuer den vollstaendigen",
  "  passiven UIA-Bestand readMode:'grid' ausdruecklich waehlen. Vollstaendigkeit beachten.",
  "  noKeys:false ist ein langsamer expliziter Kompatibilitaets-/Diagnosemodus, nur bei",
  "  belegter fehlender passiver Vollstaendigkeit, nachweislich benoetigter UIA-Schreibposition",
  "  oder gezielter GUI-Diagnose einsetzen. Ein voller Lauf zeigt nur das Tabellenende,",
  "  nicht eine beliebige Zielzeile; vor dem Schreiben Ziel und Vorwerte frisch pruefen.",
  "  Nicht vor Tabellenmutationen pauschal alle Zeilen mit dem Cursor durchlaufen.",
  "- [Fallback]-Werkzeuge nur selten nutzen, wenn eine konkret benoetigte Faehigkeit",
  "  durch kein passendes Spezialwerkzeug abgedeckt ist. Frische Bindung und Readback",
  "  bleiben Pflicht. sse_click pattern='select' ist die unterstuetzte RadioButton-",
  "  Transaktion; sse_set_value bleibt ausschliesslich das globale Suchfeld.",
  "  sse_read_table ist nur eine sichtbare Teilansicht, kein vollstaendiges Inventar.",
  "- [Diagnose]-Werkzeuge nur fuer eine konkrete Untersuchung oder einen Diagnoseauftrag.",
  "- Ein Fehler ist keine Erlaubnis fuer einen anderen Schreibweg: bei outcomeUnknown,",
  "  ungeklaerter mutationAttempted, Recovery, Transport-/Readbackfehlern, Interferenz,",
  "  veralteter Bindung, Hash-/Dialog- oder Guardablehnung stoppen und lesend abgleichen.",
  "  Kein blinder Wiederholungsversuch und kein automatischer Backendwechsel.",
  "  Selektoren, RID oder selectorNamespace nicht zur Umgehung einer Ablehnung austauschen.",
  "  sse_capabilities beschreibt die Gruppen und ihre erlaubten Einsatzbedingungen.",
  "",
  "Eingaben des Menschen waehrend eines Aufrufs:",
  "- Werkzeuge mit der Marke [Eingabepause] holen das Programmfenster nach vorn und",
  "  bedienen es mit Zeiger und Tasten oder ueberwachen fremde Eingaben. Solange so",
  "  ein Aufruf laeuft, darf der Mensch Maus und Tastatur nicht benutzen. Vor dem",
  "  ersten solchen Aufruf einer Aufgabe darauf hinweisen. Werkzeuge ohne Marke",
  "  stoeren seine Arbeit nicht.",
  "- Fuer sse_table_add, sse_table_add_rows, sse_table_update und sse_table_delete",
  "  bei laufender Arbeit des Menschen focuslessOnly:true setzen.",
  "  Der Aufruf verwendet den fokusfreien Qt-Pfad oder endet vor dem Worker.",
  "- Der Worker fuer sse_table_add_rows holt das Fenster nach vorn, sendet aber keine Eingabe und",
  "  ueberwacht keine: Eine Mausbewegung stoert nicht, Tasten des Menschen wuerden",
  "  aber im Programm landen. Ob alles wie beauftragt steht, entscheidet der",
  "  Tabellenzustand vor und nach dem Schreiben. Weicht er ab, frisch nachlesen und",
  "  den Menschen fragen, ob er selbst etwas geaendert hat; nicht wiederholen.",
  "- kind 'interference' heisst: Eine Eingabe oder ein Fensterwechsel hat den",
  "  Auftrag gestoppt. Den Menschen um Eingabepause bitten. Nur bei retryable:true",
  "  ist der gemeldete Zustand belegt (resultingState, completedCount, sumAfter);",
  "  dann den fehlenden Teil mit diesen Werten erneut anfordern. Sonst zuerst",
  "  lesend abgleichen. sse_capabilities nennt je Operation",
  "  operationPolicy.<operation>.userInput.",
  "",
  "Auftrag, Originalfall und technische Grenzen:",
  "- Niemals ueber ELSTER senden, uebermitteln, bestaetigen oder abschliessen.",
  "- Der Originalfall ist der normale Arbeitsfall. Ein Uebermittlungsvermerk allein",
  "  ist keine Schreibsperre: Eine Gewinn-Erfassung wird fuer weitere Zeitraeume",
  "  im selben Fall fortgefuehrt. Ausdruecklich beauftragte Aenderungen und",
  "  Speichern mit sse_save sind auch im Original erlaubt. Einen bereits",
  "  uebermittelten Zielzeitraum nur auf ausdruecklichen Korrekturauftrag aendern.",
  "  Keine Arbeits-/Korrekturkopie als Voraussetzung fuer Originalarbeit verlangen.",
  "  Falldateien nicht ausserhalb der Anwendung binaer ueberschreiben und nicht",
  "  ungefragt loeschen, umbenennen oder verschieben.",
  "- Eine klare Freigabe gilt fuer alle beauftragten Teilschritte und bleibt in",
  "  der laufenden Aufgabe gueltig. Nicht erneut bestaetigen lassen; nur fehlende",
  "  wesentliche Entscheidungen oder Erweiterungen des Auftrags klaeren.",
  "- Ist genau ein Steuerfall bereits offen, ist er der Arbeitsfall. Nicht still",
  "  eine Arbeits-/Korrekturkopie erzeugen oder oeffnen, keinen anderen Fall",
  "  starten und den offenen Fall nicht ungefragt speichern oder schliessen.",
  "- Vor der ersten Aenderung oder einer UI-Navigation, die den Fall dirty machen",
  "  kann, den aktuellen Dateihash lesen und mit sse_make_working_copy genau eine",
  "  hashverifizierte Sicherung nach backups: erzeugen. Dieselbe Sicherung fuer",
  "  denselben Fall und unveraenderten Dateihash in der laufenden Aufgabe",
  "  wiederverwenden; nicht vor jedem Tool-Aufruf neu sichern. Nur nach einem",
  "  bestaetigten Speichern mit geaendertem Disk-Hash vor der naechsten Aenderung",
  "  den neuen Dateistand sichern; noChanges=true bei gleichem Hash behaelt die",
  "  bisherige Sicherung. Eine backups:-Sicherung niemals oeffnen.",
  "- Aendern erlaubt kein Speichern. Ein Auftrag wie 'aendern und speichern'",
  "  erlaubt beides ohne zweite Bestaetigung. sse_save nur nach ausdruecklichem",
  "  Auftrag zum Speichern; sse_save_as oder eine cases:-Kopie nur, wenn der Mensch genau eine",
  "  neue Datei/Kopie verlangt. Muss fuer einen anderen Fall gewechselt werden und",
  "  der offene Fall ist ungespeichert, eine noch fehlende Entscheidung klaeren; nie still",
  "  speichern, verwerfen, schliessen oder wechseln.",
  "- Erfolg erst nach Readback behaupten; ein Exitcode genuegt nicht.",
  "",
  "Wenn du dem Menschen fachliche Ergebnisse mitteilst:",
  "- Belege strittige oder betragsrelevante Punkte an offiziellen deutschen",
  "  Quellen, sofern dir Websuche zur Verfuegung steht. Ohne Webzugriff erklaere",
  "  die steuerfachliche Bewertung ausdruecklich fuer unterblieben.",
  "  Rangfolge: Gesetz (gesetze-im-internet.de), dann BMF-Schreiben",
  "  (bundesfinanzministerium.de; aeltere nur noch im Bundessteuerblatt,",
  "  bstbl.de), dann amtliche Anleitungen (formulare-bfinv.de, elster.de),",
  "  dann BFH (bundesfinanzhof.de), dazu bzst.de fuer Belegabruf und",
  "  Auslandsfaelle. Ratgeberseiten und Foren sind keine Belegstellen.",
  "  Pruefe immer, ob die Fundstelle zum Veranlagungszeitraum des Falls passt.",
  "- Die Steuertipps im Programm (sse_help, rechte Spalte) und das",
  "  Steuertipps-Center geben die Auffassung des Herstellers fuer dieses",
  "  Produktjahr wieder. Guter Einstieg und guter Hinweis, wo etwas hingehoert",
  "  - aber keine Rechtsquelle. Vor der Websuche lohnt trotzdem der Blick",
  "  dorthin: schneller und sicher zum Falljahr passend.",
  "- Sag Unsicherheit offen, statt zu raten.",
  "- Nenne bei jeder fachlichen Aussage beides: dass dies keine Steuerberatung",
  "  im Sinne des Steuerberatungsgesetzes ist und keine ersetzt, und dass",
  "  KI-Aussagen Fehler enthalten koennen und vor der Abgabe zu pruefen sind.",
  "",
  "Den vollstaendigen sicheren Ablauf beschreibt der Skill",
  "steuer-spar-erklaerung. Ist er verfuegbar, folge ihm.",
].join("\n");

export function mcpMainUsage(): string {
  return [
    "SteuerSparErklaerung MCP-Wrapper",
    "",
    "Aufruf:",
    "  steuer-spar-erklaerung-mcp             MCP ueber stdio starten",
    "  steuer-spar-erklaerung-mcp --selftest  API-Singleton pruefen oder starten",
    "  steuer-spar-erklaerung-mcp --help      Diese Hilfe anzeigen",
    "",
  ].join("\n");
}

export function parseMcpMainArguments(args: readonly string[]): McpMainMode {
  if (args.length === 0) return "stdio";
  if (args.length === 1 && args[0] === "--selftest") return "selftest";
  if (args.length === 1 && ["--help", "-h"].includes(args[0]!)) return "help";
  throw new Error(`Ungueltige MCP-Argumente. Erlaubt sind keine Argumente, --selftest, --help oder -h.`);
}

export async function runMcpMain(args: readonly string[]): Promise<void> {
  const mode = parseMcpMainArguments(args);
  if (mode === "help") {
    process.stdout.write(mcpMainUsage());
    return;
  }

  if (mode === "selftest") {
    const [{ callApiOperation }, supervisor, responseBoundary] = await Promise.all([
      import("./api-client.js"),
      import("./mcp-api-supervisor.js"),
      import("./mcp-response.js"),
    ]);
    const health = await supervisor.ensureApiSingleton();
    const deadline = performance.now() + SELFTEST_BUSY_TIMEOUT_MS;
    let busyPollMs = SELFTEST_BUSY_POLL_MS;
    let result: Awaited<ReturnType<typeof callApiOperation>>;
    while (true) {
      try {
        const candidate = await callApiOperation("health", {}, undefined, { expectedInstanceId: health.instanceId });
        if (!(candidate.ok === false && candidate.kind === "busy")) {
          result = candidate;
          break;
        }
        if (performance.now() >= deadline) {
          throw new Error("API-Selftest fehlgeschlagen: health blieb laenger als 60 Sekunden belegt.");
        }
      } catch (error) {
        if (!isBusyApiError(error) || performance.now() >= deadline) throw error;
      }
      await supervisor.assertApiSingletonIdentity();
      await delay(busyPollMs);
      busyPollMs = Math.min(busyPollMs * 2, SELFTEST_BUSY_MAX_POLL_MS);
    }
    if (result.ok !== true) {
      const detail = responseBoundary.redactPcLocalPaths({
        kind: result.kind ?? null,
        reason: result.reason ?? null,
        error: result.error ?? null,
        retryable: result.retryable ?? null,
      });
      throw new Error(
        `API-Selftest fehlgeschlagen: health lieferte kein ok=true. ${JSON.stringify(detail)}`,
      );
    }
    process.stdout.write(`${JSON.stringify(responseBoundary.redactPcLocalPaths(result), null, 2)}\n`);
    return;
  }

  const [{ ensureApiSingleton }, { McpServer }, { StdioServerTransport }, { registerSseTools }, version] = await Promise.all([
    import("./mcp-api-supervisor.js"),
    import("@modelcontextprotocol/sdk/server/mcp.js"),
    import("@modelcontextprotocol/sdk/server/stdio.js"),
    import("./mcp-tools.js"),
    import("./version.js"),
  ]);
  await ensureApiSingleton();
  const server = new McpServer({
    name: version.SSE_PACKAGE_NAME,
    version: version.SSE_PACKAGE_VERSION,
  }, { instructions: MCP_CONDUCT_INSTRUCTIONS });
  registerSseTools(server);
  await server.connect(new StdioServerTransport());
}
