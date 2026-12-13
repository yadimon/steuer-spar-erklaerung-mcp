/**
 * Sichere, gebundene Interaktionswerkzeuge fuer Navigation und Eingaben.
 */
import { asArray } from "./api-client.js";
import type { McpRegistry } from "./mcp-registry.js";

export function registerInteractionTools(registry: McpRegistry): void {
  const { registerApiTool, registerShapedApiTool } = registry;

  /* -------------------------------------------------------------- Bedienen */

  registerShapedApiTool(
    "sse_click",
    {
      title: "[Fallback] Element ausloesen",
      description:
        "[Fallback] Spezialwerkzeuge bevorzugen; nur fuer sonst nicht abgedeckte Controls frisch gebunden verwenden. " +
        "pattern='select' bleibt die regulaere unterstuetzte RadioButton-Transaktion. " +
        "Loest ein Bedienelement ueber UI Automation aus - NICHT ueber Bildschirmkoordinaten. " +
        "Das Fenster muss dafuer NICHT im Vordergrund sein. " +
        "pattern='expand' und pattern='collapse' aendern ausschliesslich den Expandierungszustand eines Baumeintrags; " +
        "sie sind keine Seitennavigation. " +
        "Mit expectedPageAfter liest das Werkzeug bei jeder navigierenden Schaltflaeche die Seitenueberschrift " +
        "vor und nach der Aktion selbst zurueck und meldet einen wirkungslosen Klick statt Scheinerfolg. " +
        "Bekannte Navigationsschalter mit exakter aid und beiden Seiten koennen direkt ueber Qt laufen, ohne Wiederholung. " +
        "Meldet der UIA-Worker ein wirkungsloses InvokePattern, ist nur bei unveraenderter Ausgangsseite, " +
        "Dialogfreiheit, erneut vorhandenem InvokePattern und eindeutiger frischer Elementbindung ein " +
        "PID-/Root-verifizierter Mausklick-Fallback erlaubt. " +
        "Direkte Toggle-Pattern sind hier gesperrt: Checkboxen ausschliesslich mit sse_toggle; " +
        "Dropdowns mit sse_combo_select. pattern='select' ist nur fuer genau einen per AutomationId " +
        "gebundenen RadioButton auf dem sichtbaren Desktop zulaessig, aktiviert ihn PID-/Root-verifiziert physisch " +
        "und verifiziert den exklusiven Vor-/Nachzustand der ganzen Gruppe. " +
        "Lokale Loesch-/Import-/Uebernahme-/Zuruecksetzbefehle verlangen einen bewussten Readback und " +
        "acknowledgeDestructive=true; Teilstrings muessen genau einen Kandidaten ergeben. " +
        "GESPERRT sind alle Wege, die Daten ans Finanzamt schicken koennten (ELSTER, 'Anmeldungen versenden', " +
        "'Jahreserklaerungen abschliessen', 'Senden' ...). Diese Sperre ist Absicht und wird nicht umgangen.",
    },
    (r) => ({
      clicked: r.clicked,
      pattern: r.pattern,
      method: r.method,
      kandidaten: r.kandidaten,
      ueberschriftVorher: r.ueberschriftVorher,
      ueberschriftNachher: r.ueberschriftNachher,
      navigiert: r.navigiert,
      verified: r.verified,
      ungespeichertVorher: r.ungespeichertVorher,
      ungespeichertNachher: r.ungespeichertNachher,
      dialoge: asArray(r.dialoge),
    }),
  );

  registerApiTool(
    "sse_toggle",
    {
      title: "Checkbox transaktional setzen",
      description:
        "Setzt genau eine Checkbox auf einen erwarteten booleschen Zustand. AENDERT moeglicherweise " +
        "STEUERDATEN. Exakte Seite, Vorwert und Nachwert sind Pflicht; RuntimeId/AutomationId, Dialoge, Fensterlage " +
        "und fremde Benutzereingabe werden geprueft. Katalogisierte Checkboxen koennen direkt ueber Qt laufen. Bei einer eindeutig eigenen verletzten " +
        "Nachbedingung wird der alte Zustand wiederhergestellt; nach Interferenz erfolgt kein blinder Rollback. " +
        "RadioButton-Gruppen sind absichtlich nicht abgedeckt.",
    },
  );

  registerShapedApiTool(
    "sse_click_point",
    {
      title: "[Fallback] Element wirklich anklicken",
      description:
        "[Fallback] Nur bei belegter Luecke spezialisierter Navigation oder Aktivierung verwenden; sse_goto beziehungsweise sse_click bevorzugen. " +
        "Echter, PID- und Root-verifizierter Mausklick, fail-closed auf TreeItems des Navigationsbaums, eng benannte " +
        "Erfassen-/Bearbeiten-Hyperlinks sowie den intern fingerprintgebundenen read-only Prueferpfad begrenzt. " +
        "Bei TreeItems wird labelnah statt in die oft leere " +
        "Zeilenmitte geklickt. Checkboxen, Radios, Dropdowns, Tabellenzellen und Dialogknöpfe sind gesperrt und " +
        "muessen ueber ihre zustands-, summen- oder fingerprintgebundenen Spezialwerkzeuge laufen. " +
        "Die Koordinaten stammen aus dem Element selbst, nicht aus einem Bildschirmfoto; vor dem Klick " +
        "wird geprueft, dass dort wirklich ein Fenster des Programms liegt, sonst wird abgebrochen. " +
        "Der Klick braucht ausserdem den tatsaechlichen Vordergrund des gebundenen SSE-Fensters; verweigert Windows ihn, " +
        "bricht das Werkzeug vor jedem Mausinput ab. Fuer Schaltflaechen ist sse_click vorzuziehen.",
    },
    (r) => ({
      clicked: r.clicked,
      at: r.at,
      double: r.double,
      windowClosed: r.windowClosed,
      verified: r.verified,
      ueberschriftVorher: r.ueberschriftVorher,
      ueberschriftNachher: r.ueberschriftNachher,
      seiteGewechselt: r.seiteGewechselt,
      ungespeichertVorher: r.ungespeichertVorher,
      ungespeichertNachher: r.ungespeichertNachher,
      note: r.note,
    }),
  );

  registerApiTool(
    "sse_set_value",
    {
      title: "[Fallback] Globales Suchfeld setzen und pruefen",
      description:
        "[Fallback] Setzt oder leert nur das steuerneutrale globale SSE-Suchfeld. Fuer Seitennavigation sse_goto bevorzugen. " +
        "Formular- und Tabellenfelder sind gesperrt. Die frische rid muss zum einzigen Suchfeld im Suchcontainer passen. " +
        "Die API prueft Vorwert, Nachwert, Seite, Fensterlage und fremde Eingaben. Das Qt-Backend verlangt " +
        "eine eindeutige AutomationId und identische Werte fuer value und expectedAfter. Bei unklarem Ausgang neu lesen.",
    },
  );

  registerApiTool(
    "sse_change_field",
    {
      title: "Feld atomar aendern und Steuerwirkung verfolgen",
      description:
        "Bevorzugter schneller Schreibweg fuer ein einzelnes Feld. Fuehrt in EINEM isolierten UIA-Arbeitsprozess " +
        "Seiten-, Vorwert- und optionale Summenpruefung, Wertsetzung, Qt-Commit, Feld-Readback sowie Vorher/Nachher-" +
        "Diff der Werte-Info aus. Bei einer normal verletzten Nachbedingung wird der alte Feldwert automatisch " +
        "wiederhergestellt. Erkennt der Eingabe-/Fenster-Guard dagegen eine fremde Benutzeraktion oder einen neuen " +
        "Dialog, wird bewusst NICHT blind zurueckgerollt: der sichtbare Zustand wird gemeldet und muss neu gelesen werden. " +
        "Das Werkzeug speichert nicht; danach weiterhin hashgebunden sse_save verwenden. " +
        "ELSTER-/Abgabewege bleiben gesperrt.",
    },
    { timeoutMs: 90_000 },
  );

  registerApiTool(
    "sse_change_known_field",
    {
      title: "Bekanntes Page-Object-Feld atomar aendern",
      description:
        "Schneller, stabiler Schreibweg fuer ein im Page-Object-Katalog definiertes Feld. Der Aufrufer " +
        "nennt nur stabile pageId/fieldId statt sichtbare Texte oder RuntimeIds. MCP loest die " +
        "AutomationId auf und prueft Seite und Vorwert. Fuer bestimmte Textfelder kann Qt bei gebundener " +
        "Falldatei ohne Ergebnisvergleich direkt schreiben. Die Ruecklesung umfasst Feld, optionale Abhaengigkeiten sowie " +
        "Steuerergebnis-Diffs zurueck. Bei normal verletzter Nachbedingung erfolgt Rollback. Fremde Eingabe oder " +
        "eine veraenderte Fensterlage stoppt dagegen ohne blinden Rollback und verlangt einen neuen Zustandsabruf; " +
        "gespeichert wird nicht.",
    },
    { timeoutMs: 90_000 },
  );

  registerShapedApiTool(
    "sse_fill_fields",
    {
      title: "Mehrere bekannte Felder gemeinsam befuellen",
      description:
        "Befuellt ein bis 20 katalogisierte pageId/fieldId-Felder derselben bereits geoeffneten Seite gemeinsam " +
        "ueber Qt oder in einem Worker. Der komplette Plan wird vor dem ersten UI-Zugriff validiert. Freie " +
        "AutomationIds, Selektoren, Schaltertexte und Koordinaten sind nicht zulaessig. Jeder Schritt prueft " +
        "seinen Vorwert und unmittelbaren Nachwert. Beim ersten Fehler endet die Vorwaertsausfuehrung. " +
        "Bereits abgeschlossene Felder werden bei erhaltenem Kontext best-effort rueckwaerts wiederhergestellt; " +
        "erkannte Interferenz oder eine unbewiesene Ruecknahme stoppt weitere Eingaben. Die ganze katalogisierte " +
        "Seite wird abschliessend gelesen. resultingState=unknown verbietet einen blinden Retry.",
    },
    (r) => ({
      schemaVersion: r.schemaVersion,
      planKind: r.planKind,
      completed: asArray(r.completed),
      failedAction: r.failedAction,
      failedIndex: r.failedIndex,
      skipped: asArray(r.skipped),
      rollback: r.rollback,
      cleanupRequired: r.cleanupRequired,
      finalReadback: r.finalReadback,
      finalReadbackVerified: r.finalReadbackVerified,
      resultingState: r.resultingState,
      performance: r.performance,
      verified: r.verified,
      resourceRefs: r.resourceRefs,
    }),
    { timeoutMs: 300_000 },
  );

  registerShapedApiTool(
    "sse_combo_options",
    {
      title: "Dropdown-Optionen sicher lesen",
      description:
        "Liest den aktuellen Wert und die Optionen genau eines Dropdowns ohne Auswahl. Das Qt-Backend liest " +
        "das vollstaendig geladene, flache Listenmodell bei geschlossenem Dropdown. Jede Zeile hat index, name " +
        "und enabled. Die rid und aid des Dropdowns stehen unter combo. Der UIA-Worker oeffnet die Liste kurz " +
        "und liefert nur die dort lesbaren Eintraege. Fuer sse_combo_select die exakte Beschriftung verwenden.",
    },
    (r) => ({ ...r, options: asArray(r.options) }),
  );

  registerApiTool(
    "sse_combo_select",
    {
      title: "Dropdown-Option verifiziert waehlen",
      description:
        "AENDERT STEUERDATEN. Waehlt eine eindeutige, aktive Option nach exakter Beschriftung. Die API prueft " +
        "Seite, Vorwert, Nachwert, Fensterlage, Dialoge und fremde Eingaben. Das Qt-Backend waehlt ohne Popup " +
        "direkt im Listenmodell und liest Modellposition und Anzeigetext zurueck. value und expectedAfter " +
        "muessen dort identisch sein. Bei unklarem Ausgang kein blinder Rollback oder erneuter Versuch. " +
        "Zuerst mit sse_combo_options neu lesen.",
    },
  );

  registerApiTool(
    "sse_ustva_read",
    {
      title: "Umsatzsteuer-Voranmeldung strukturiert lesen",
      description:
        "Liest die UStVA-Uebersicht sowie die gebundenen §13b- und Vorsteuer-Detailseiten 2025/2026 " +
        "als stabile Fachstruktur: Zeitraum, Kennzeichen, Bemessungsgrundlagen, Steuerbetraege, " +
        "Vorsteuer, Zahllast/Erstattung und Herkunft der Uebersichtswerte. " +
        "Die Operation ist read-only, speichert nicht und uebermittelt niemals per ELSTER.",
    },
  );

  registerApiTool(
    "sse_ustva_select_period",
    {
      title: "UStVA-Zeitraum sicher auswaehlen",
      description:
        "AENDERT STEUERDATEN. Waehlt im zuvor gesicherten, hashgebundenen Fall genau eine Zeitraumangabe " +
        "(frequency, month oder quarter). Das Qt-Backend prueft die Auswahl direkt im Dropdown-Modell. " +
        "Nach einem Frequenzwechsel mit sse_ustva_read den neuen Vorwert fuer Monat oder Quartal lesen. " +
        "Speichert und sendet nicht.",
    },
  );

  registerApiTool(
    "sse_ustva_set_flag",
    {
      title: "UStVA-Kennzeichen sicher setzen",
      description:
        "AENDERT STEUERDATEN. Setzt im zuvor gesicherten, hashgebundenen Fall genau ein Kennzeichen auf der " +
        "UStVA-Uebersicht. Das Qt-Backend prueft den Vorwert, schaltet das Kontrollkaestchen nur bei Bedarf " +
        "um und prueft danach Status, Zeitraum und Speicherzustand. Speichert und sendet nicht.",
    },
  );

  registerApiTool(
    "sse_ustva_change_value",
    {
      title: "UStVA-Wert aendern und pruefen",
      description:
        "AENDERT STEUERDATEN. Aendert im zuvor gesicherten, hashgebundenen Fall ein katalogisiertes Betragsfeld. " +
        "Das Qt-Backend prueft Vor- und Nachwert im Anzeigeformat, Zeitraum und Speicherzustand. Manuelle Betraege " +
        "erfordern manualInputConfirmed=true und acknowledgeSharedManualAmounts=true. Auf der Uebersicht muss " +
        "dafuer die manuelle Erfassung nachweislich aktiv sein. Speichert und sendet nicht.",
    },
    { timeoutMs: 90_000 },
  );

  registerApiTool(
    "sse_ustva_open_section",
    {
      title: "Eindeutigen UStVA-Unterbereich oeffnen",
      description:
        "Navigiert von der UStVA-Uebersicht zu §13b, Vorsteuer, Kleinunternehmer-Angaben, steuerfreien " +
        "oder nicht steuerbaren Umsaetzen. Das Qt-Backend betaetigt die ueber ihre AutomationId gebundene " +
        "Schaltflaeche ohne Mausklick und prueft die Ueberschrift der Zielseite.",
    },
  );

  registerApiTool(
    "sse_scroll",
    {
      title: "[Fallback] Scrollen",
      description:
        "[Fallback] Scrollt zu einem Element oder zeigt mit Qt einen Navigationspfad ohne Seitenwechsel an. " +
        "Für Navigationsknoten navigationPath aus sse_find(scope=navigation) verwenden. " +
        "Dabei können übergeordnete Zweige aufklappen. " +
        "Rollt den Inhalt. mode='intoview' holt ein benanntes Element in den sichtbaren Bereich " +
        "(bevorzugt, braucht keinen Fokus). mode='percent' setzt die Position eines scrollbaren " +
        "Containers. mode='list' zeigt nur, was ueberhaupt scrollbar ist.",
    },
  );

  // Roh-Tastatureingabe bleibt absichtlich ausserhalb der MCP-Oberflaeche.
}
