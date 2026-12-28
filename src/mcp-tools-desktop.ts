/**
 * Werkzeuge fuer den isolierten Desktop sowie Sammeln und Verifizieren.
 */
import { asArray } from "./api-client.js";
import type { McpRegistry } from "./mcp-registry.js";

export function registerDesktopTools(registry: McpRegistry): void {
  const { registerApiTool, registerShapedApiTool } = registry;

  registerShapedApiTool(
    "sse_desktop_start",
    {
      title: "Programm unsichtbar starten",
      description:
        "Startet die SteuerSparErklaerung auf einem EIGENEN, unsichtbaren Windows-Desktop. " +
        "Ausschliesslich das aktive, von der API freigegebene Produktprofil und dazu passende Falldateien werden akzeptiert. " +
        "Das Fenster kann dort auf dem sichtbaren Desktop nicht erscheinen - der Nutzer wird nicht " +
        "mehr unterbrochen, auch nicht beim Blaettern. (Ohne das holt sich das Programm bei JEDEM " +
        "Seitenwechsel selbst den Vordergrund; das ist Verhalten der Anwendung und laesst sich sonst " +
        "nicht abstellen.) " +
        "Danach arbeiten ALLE Werkzeuge automatisch gegen diese Instanz - nichts weiter zu beachten. " +
        "Bei eindeutig geladenem Fall liefert instance zusätzlich das feste PID/HWND für Folgeaktionen; " +
        "ready=false/blockedByDialog=true verlangt zuerst Dialog-Readback. " +
        "ACHTUNG: Der Nutzer kann dann nicht mehr hineinsehen. Bei Unklarheiten sse_screenshot und " +
        "sse_ui_state benutzen und nachfragen, statt blind weiterzuklicken. " +
        "Zum Testen eine KOPIE der Falldatei verwenden, nicht das Original.",
    },
    (r) => ({
      desktop: r.desktop, pid: r.pid, fenster: asArray(r.fenster), instance: r.instance,
      ready: r.ready, blockedByDialog: r.blockedByDialog, dialogWindows: asArray(r.dialogWindows),
      product: r.product, case: r.case, note: r.note,
    }),
    { timeoutMs: 180_000 },
  );

  registerApiTool(
    "sse_desktop_stop",
    {
      title: "Unsichtbare Instanz beenden",
      description:
        "Beendet die Instanz auf dem versteckten Desktop und raeumt ihn auf. " +
        "Speichern gehoert vorher in den hashgebundenen Schritt sse_save; save=true ist hier gesperrt. " +
        "Ohne discardChanges=true wird kein Speicherdialog mit Nein/Verwerfen beantwortet. Der Stop verlangt Markername, " +
        "eigene SSE-PID und deren Fenster auf genau diesem Desktop. Bei unsicherem Dirty-/Dialogzustand " +
        "bleiben Prozess und Marker zur bewussten Klaerung erhalten. Hat die markierte PID kein breites " +
        "Hauptfenster mehr (nur Dialog oder Startbild, etwa nach einem nie gespeicherten Fall), beendet " +
        "discardChanges=true genau diese PID hart und raeumt den Marker ab; ohne discardChanges bleibt sie " +
        "mit confirmation-required erhalten. Weitere Instanzen auf dem Desktop muessen zuerst explizit mit PID/HWND " +
        "geschlossen werden; desktop-other-instances erhaelt den Marker und meldet weitereInstanzen. " +
        "Das Ergebnis meldet hauptfensterVorher.",
    },
    { timeoutMs: 120_000 },
  );

  registerShapedApiTool(
    "sse_desktop_status",
    {
      title: "Laeuft die Instanz versteckt?",
      description: "Prueft die markierte eigene PID und meldet auch eine veraltete oder unvollstaendige Desktop-Marke. " +
        "Weitere sichtbare Fenster anderer Prozesse auf diesem Desktop stehen mit PID/HWND in weitereInstanzen.",
    },
    (r) => ({
      aktiv: r.aktiv,
      desktop: r.desktop,
      pid: r.pid,
      sseLaeuft: r.sseLaeuft,
      desktopErreichbar: r.desktopErreichbar,
      markeVeraltet: r.markeVeraltet,
      fenster: asArray(r.fenster),
      weitereInstanzen: asArray(r.weitereInstanzen),
      note: r.note,
    }),
  );

  registerShapedApiTool(
    "sse_page",
    {
      title: "Seite vollstaendig erfassen",
      description:
        "DAS HAUPTWERKZEUG. Eine Abfrage liefert alles ueber die aktuell offene Seite: Ueberschrift, " +
        "alle beschreibbaren Felder mit Beschriftung, Wert, Typ und Schreibschutz, die Tabelle mit " +
        "Kopfzeile und sichtbaren Zeilen samt der ersten freien Zeile zum Eintragen, alle ausloesbaren " +
        "Aktionen (mit Angabe, ob sse_click oder sse_click_point noetig ist und ob sie gesperrt sind), " +
        "sowie den Sperrzustand mit Pruefermeldungen. " +
        "Damit braucht man im Regelfall weder Bildschirmfoto noch sse_snapshot. " +
        "Jedes Feld nennt seine 'rid' - fachliche Aenderungen laufen damit ueber die gebundenen Feld- oder Tabellenwerkzeuge.",
    },
    (r) => ({
      ueberschrift: r.ueberschrift,
      ueberschriftQuelle: r.ueberschriftQuelle,
      blockiert: r.blockiert,
      prueferMeldungen: asArray(r.prueferMeldungen),
      leerePflichtfelder: asArray(r.leerePflichtfelder),
      felder: asArray(r.felder),
      tabelle: r.tabelle,
      aktionen: asArray(r.aktionen),
      offeneFenster: r.offeneFenster,
    }),
  );

  registerApiTool(
    "sse_positions",
    {
      title: "Positionen auflisten",
      description:
        "Listet Positionen auf der vollstaendig gelesenen Uebersicht 'Erloese Lieferungen/Leistungen' " +
        "oder 'Betriebsausgaben: Eigene Positionen'. " +
        "Unvollstaendige, unbenannte oder mehrdeutige Zeilen sowie ein noch fehlender Seiteninhalt liefern " +
        "position-inventory-incomplete statt eines scheinbar leeren Bestands. Dann den Zustand frisch lesen " +
        "und die betroffene Position gezielt in SSE pruefen. " +
        "Eine neue Einnahmenposition mit 19 % wird separat ueber sse_position_create angelegt. " +
        "Das Loeschen ganzer Positionen bleibt gesperrt.",
    },
  );

  registerApiTool("sse_case_outline", {
    title: "Gliederung des Falls lesen",
    description: "Liest die vollstaendige Gliederung des geoeffneten Falls aus dem Datenmodell des Programms: jede verfuegbare Seite mit " +
      "Pfad (fuer sse_case_read und als casePath fuer sse_goto), Titel, navigationPath, Art (page, list, entry, summary), " +
      "Inhaltstyp, ob sie Daten enthaelt und ob sie eine Notiz traegt (note, Filter withNote). " +
      "Es wird nichts angeklickt oder aufgeklappt; die sichtbare Seite bleibt stehen. current nennt die gerade offene Seite. " +
      "summary nennt die Zaehler der Fortschrittsanzeige des Programms: Abschnitte und davon besuchte, Fehler, Warnungen und " +
      "Hinweise des Pruefers, Notizen, als unfertig Markiertes und Stellen mit Altdaten. " +
      "Mit text sucht das Programm selbst im ganzen Fall und liefert nur die Seiten, auf denen der Text als Beschriftung oder " +
      "eingetragener Wert steht, etwa ein Name oder ein Betrag in der Schreibweise des Programms (1.234,56). " +
      "gesperrt=true kennzeichnet Uebermittlungsbereiche, die gesperrt bleiben. Erfordert das Qt-Backend.",
  });

  registerApiTool("sse_case_read", {
    title: "Seiten des Falls ohne Navigation lesen",
    description: "Liest 1 bis 20 Seiten des geoeffneten Falls direkt aus dem Datenmodell des Programms, ohne sie zu oeffnen: " +
      "Eingabefelder mit Beschriftung, Wert, Auswahlliste und Schreibbarkeit, Tabellen mit allen Zeilen, Verweise auf Unterseiten " +
      "und Warnungen der Seite, dazu die Notiz der Seite (note). Die Pfade stammen aus sse_case_outline. Die sichtbare Seite und der Fall bleiben unveraendert. " +
      "Nicht verfuegbare Seiten liefern not-found, Uebermittlungsbereiche blocked. Zum Aendern die Seite mit sse_goto und " +
      "casePath oeffnen und die Schreibwerkzeuge verwenden. Erfordert das Qt-Backend.",
  });

  registerApiTool("sse_case_page_status", {
    title: "Bearbeitungsstand einzelner Seiten lesen",
    description: "Liest zu 1 bis 20 verschiedenen Pfaden aus sse_case_outline, ob der Abschnitt besucht wurde (visited) " +
      "und welche Markierungen das Programm fuehrt (markedReady, markedUnready). Beide Markierungen koennen fehlen. " +
      "Oeffnet keine Seite und liefert keine Feldwerte. Uebermittlungsbereiche bleiben gesperrt. Erfordert das Qt-Backend.",
  });

  registerApiTool("sse_case_explanations", {
    title: "Erlaeuterungen einzelner Seiten lesen",
    description: "Liest zu 1 bis 20 verschiedenen Pfaden aus sse_case_outline, ob eine Erlaeuterung moeglich ist " +
      "(explanationPossible), ob eine vorliegt (hasExplanation) und gegebenenfalls ihren Text (explanation). " +
      "Persoenliche Notizen liefert sse_case_read. Oeffnet keine Seite. Uebermittlungsbereiche bleiben gesperrt. Erfordert das Qt-Backend.",
  });

  registerApiTool("sse_case_file_status", {
    title: "Dateistatus des offenen Falls lesen",
    description: "Fragt das Datenmodell, ob die aktuelle Datei neu (newFile), importiert (importedFile) oder schreibgeschuetzt " +
      "(readOnly) ist. Eine Aenderung seit dem letzten Speichern zeigt sse_ui_state an. Diese Abfrage liefert weder Dateiname " +
      "noch Inhalt und erteilt keine Schreibfreigabe. Erfordert das Qt-Backend.",
  });

  registerApiTool("sse_case_content_versions", {
    title: "Versionsstand des Steuerinhalts lesen",
    description: "Liest die Versionsangaben fuer den Steuerinhalt (contentVersion) und die ERiC-Komponente (ericVersion) " +
      "aus der offenen Sitzung. Startet keine Uebermittlung und keine Aktualisierung. Die Programmversion liefert " +
      "sse_product_info. Erfordert das Qt-Backend.",
  });

  registerApiTool("sse_case_page_topics", {
    title: "Hilfethemen und Abschnitt einer Seite bestimmen",
    description: "Liest zu 1 bis 20 verschiedenen Pfaden aus sse_case_outline die Namen des Hilfethemas (helpTopic), des Roten Fadens " +
      "(guideTopic) und des Abschnitts (sectionName). Ein leerer Name ist im Modell nicht belegt. Oeffnet keine Hilfe und " +
      "liefert keine Hilfetexte. Uebermittlungsbereiche bleiben gesperrt. Erfordert das Qt-Backend.",
  });

  registerApiTool("sse_case_page_activation", {
    title: "Aktivierung von Seiten im Fallmodell lesen",
    description: "Liest die Aktivierungsmerkmale zu 1 bis 20 verschiedenen Pfaden aus sse_case_outline. " +
      "Die Merkmale beziehen sich auf das Modell. Die aktuelle Seite zeigt current. Oeffnet und aktiviert keine Seite. " +
      "Uebermittlungsbereiche bleiben gesperrt. Erfordert das Qt-Backend.",
  });

  registerApiTool("sse_case_filter_details", {
    title: "Texte des Themenfilters zu einzelnen Seiten lesen",
    description: "Liest zu 1 bis 20 verschiedenen Pfaden aus sse_case_outline die Beschriftung, Beschreibung und Interviewfrage " +
      "des Themenfilters. Die Texte koennen leer sein. Oeffnet und aktiviert keine Seite. " +
      "Uebermittlungsbereiche bleiben gesperrt. Erfordert das Qt-Backend.",
  });

  registerApiTool("sse_case_file_version", {
    title: "Versionsfelder der offenen Falldatei lesen",
    description: "Liest die drei Versionsfelder majorVersion, minorVersion und techVersion aus dem Dateikopf im offenen Fallmodell. " +
      "Liefert keine Pfade, Namen oder weiteren Kopfdaten. Die Programmversion liefert sse_product_info, die Angaben der " +
      "laufenden Sitzung liefert sse_case_content_versions. Erfordert das Qt-Backend.",
  });

  registerApiTool("sse_case_navigation_settings", {
    title: "Navigationseinstellungen des offenen Falls lesen",
    description: "Liest die Modelleinstellungen zur automatischen Aktivierung bei einem Seitenwechsel, zum Themenfilter " +
      "und zum Merken der Seite in der Datei. Aendert keine Einstellung, wechselt keine Seite und speichert nicht. " +
      "Erfordert das Qt-Backend.",
  });

  registerApiTool("sse_case_page_notes", {
    title: "Notizmoeglichkeit und Notizen einzelner Seiten lesen",
    description: "Liest zu 1 bis 20 verschiedenen Pfaden aus sse_case_outline, ob eine Notiz moeglich ist (notePossible), " +
      "ob eine vorliegt (hasNote) und gegebenenfalls ihren Text (note). Liefert keine Feldwerte oder Tabellen. " +
      "Zum Schreiben die Seite mit sse_goto oeffnen und sse_case_note_set verwenden. Uebermittlungsbereiche bleiben " +
      "gesperrt. Erfordert das Qt-Backend.",
  });

  registerApiTool("sse_case_checker", {
    title: "Pruefhinweise des Falls lesen",
    description: "Liest die Hinweise, die der Steuerpruefer des Programms fuer den geoeffneten Fall bereithaelt, direkt aus dem " +
      "Datenmodell: Warnungen und Tipps mit vollem Text, Art (warning, info), ob sie als gelesen gelten, und ihren Zielen. " +
      "Ein Ziel nennt eine Seite (path als casePath fuer sse_goto oder fuer sse_case_read, mit navigationPath), ein Feld oder " +
      "eine Programmfunktion (command). Das Prueferfenster wird nicht geoeffnet und keine Pruefung gestartet; die sichtbare " +
      "Seite und der Fall bleiben unveraendert. gesperrt=true kennzeichnet Ziele in Uebermittlungsbereichen. " +
      "Erfordert das Qt-Backend.",
  });

  registerApiTool("sse_case_note_set", {
    title: "Notiz der offenen Seite setzen",
    description: "Setzt, aendert oder entfernt die Notiz der gerade offenen Seite, so wie der Mensch es im Notizfenster des Programms " +
      "tut, aber ohne Tastatur und Maus: Das Programm oeffnet sein Notizfenster, uebernimmt den Text in den Fall und schliesst das " +
      "Fenster wieder. casePath muss die offene Seite nennen (sonst zuerst sse_goto mit casePath). Ein leerer Text entfernt die Notiz. " +
      "Das Ergebnis nennt die Notiz laut Datenmodell (note), die vorige (previous) und changed; bei gleichem Text geschieht nichts. " +
      "Ist das Notizfenster schon offen, wird nichts geschrieben (dialog-open), weil es ungesendeten Text enthalten kann. " +
      "Der Fall gilt danach als geaendert; gespeichert wird erst mit sse_save. Notizen zeigt sse_case_outline (note, withNote), " +
      "ihren Text sse_case_read. Seiten in Uebermittlungsbereichen bleiben gesperrt. Erfordert das Qt-Backend.",
  });

  registerApiTool("sse_case_changes", {
    title: "Rueckgaengig-Liste des Falls lesen",
    description: "Liest die Schritte, die das Programm in dieser Sitzung rueckgaengig machen kann, neueste zuerst: Beschreibung " +
      "(zum Beispiel die Eingabe), Seite (path, navigationPath) und Feld. redo nennt die wiederherstellbaren Schritte. " +
      "Damit laesst sich pruefen, was seit dem Oeffnen geaendert wurde, bevor gespeichert wird. Es wird nichts rueckgaengig " +
      "gemacht und nichts angeklickt. Die Beschreibungen koennen eingegebene Werte enthalten. Erfordert das Qt-Backend.",
  });

  registerApiTool("sse_position_create", {
    title: "Einnahmenposition anlegen",
    description: "Legt auf 'Erlöse Lieferungen/Leistungen' genau eine leere Einnahmenposition mit 19 % an. " +
      "Bindet Fenster, Falldatei, Hash, bytegleiche Sicherung sowie alle vorhandenen Namen und Nettosummen. " +
      "Ein vorhandener unvollstaendiger Teilbestand sperrt die Anlage vor dem ersten Klick. " +
      "Prueft danach Name, leere Tabelle und unveraenderte Altpositionen. Speichert nicht. " +
      "Bei einem Fehler nach Beginn bleiben Teilstand und cleanupRequired sichtbar; keine blinde Wiederholung " +
      "und kein automatisches Loeschen einer moeglicherweise bearbeiteten Position.",
  });

  registerApiTool(
    "sse_export_csv",
    {
      title: "CSV-Export ausloesen",
      description:
        "Loest 'Datei > Export fuer das Finanzamt (CSV-Dateien)' aus. Zweiter, vom Bildschirm " +
        "UNABHAENGIGER Pruefweg: die exportierten Zahlen lassen sich ohne UI-Automation gegen eine " +
        "eigene Aufstellung halten - eine echte Gegenprobe zu sse_collect, die dieselbe Quelle liest. " +
        "Das Werkzeug wartet auf den Exportdialog und gibt dessen HWND, erlaubte Schalter und Fingerprint " +
        "direkt zurueck. Diesen bewusst per sse_dialog_answer beantworten; ein danach geoeffneter " +
        "Ordnerdialog wird als eigener fingerprintgebundener Folgedialog behandelt. " +
        "Ein neuer resultRef-Unterordner wird von der API sicher angelegt und kann danach im Ordnerdialog verwendet werden. " +
        "Dies ist KEIN Versand ans Finanzamt, sondern eine lokale Datei.",
    },
    { timeoutMs: 120_000 },
  );

  registerShapedApiTool(
    "sse_collect",
    {
      title: "Erklaerung segmentweise erfassen",
      description:
        "Kontrollierter, auf hoechstens 5 Seiten begrenzter Diagnose-Snapshot ab der aktuellen Seite. Erfasst pro Seite die sichtbaren beschrifteten " +
        "Felder, berechneten Summen und Tabellenzeilen und blaettert per UIA weiter. Vor jedem weiteren Schritt " +
        "werden Dialoge, Seitenscheinerfolg, Zyklus und - im sichtbaren Modus - fremde Benutzereingabe geprueft. " +
        "Bei einer Blockade kommt collection-incomplete mit fortsetzbarem Teilstand statt eines falschen " +
        "Gesamterfolgs; einen hinter einem Pruefhinweis wartenden Klick niemals wiederholen. Fuer weitere Seiten " +
        "mit einem neuen hashgebundenen Segment fortsetzen. Speicherzuwachs und UIA-Kanarienzustand werden auf jeder Seite geprueft. " +
        "Fuer den Live-Dialog direkte Page-Object-/Tree-Spruenge verwenden. Lange Seiten und " +
        "virtualisierte Tabellen brauchen weiterhin sse_read_full/sse_table_read als gezielte Vollstaendigkeitsprobe. " +
        "Mit resultRef wird ein neues privates JSON-Artefakt im konfigurierten Ergebnisbereich geschrieben. " +
        "Bestehende Ziele werden nie ersetzt; fuer jedes weitere Segment eine neue resultRef verwenden.",
    },
    (r) => ({
      vollstaendig: r.vollstaendig,
      stopKind: r.stopKind,
      stopReason: r.stopReason,
      anzahl: r.anzahl,
      datei: r.datei,
      dateiHash: r.dateiHash,
      ueberschriften: asArray(r.ueberschriften),
      seiten: r.seiten,
      currentHeadingAfter: r.currentHeadingAfter,
      advancedAfterLastCaptured: r.advancedAfterLastCaptured,
    }),
    { timeoutMs: 90_000 },
  );

  registerShapedApiTool(
    "sse_verify",
    {
      title: "Sollwerte abgleichen",
      description:
        "Vergleicht erwartete Werte gegen einen exakt SHA256-gebundenen sse_collect-JSON-Stand und meldet " +
        "jede Abweichung mit Soll, Ist und Differenz. Zahlen werden centgenau verglichen. Exakte Seiten-/" +
        "Feldnamen haben Vorrang; ein Teilstring darf niemals still den ersten von mehreren Treffern waehlen. " +
        "Mehrdeutigkeiten werden mit Kandidaten gemeldet und koennen bewusst 1-basiert ueber seiteOccurrence/" +
        "labelOccurrence aufgeloest werden. Unvollstaendige oder alte Quellen ohne Vollstaendigkeitsnachweis " +
        "sind standardmaessig gesperrt. allowIncompleteSource prueft nur den ausdruecklich begrenzten Teilstand " +
        "und liefert keine Gesamtaussage zur Erklaerung.",
    },
    (r) => ({
      vergleichOk: r.vergleichOk,
      sourceHash: r.sourceHash,
      sourceVollstaendig: r.sourceVollstaendig,
      sourceStopKind: r.sourceStopKind,
      zusammenfassung: r.zusammenfassung,
      geprueft: r.geprueft,
      abweichungen: r.abweichungen,
      ergebnis: asArray(r.ergebnis),
    }),
    { timeoutMs: 120_000 },
  );
}
