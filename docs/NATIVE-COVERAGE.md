# Native-Abdeckung je API-Operation

Von den **117 API-Operationen** können **74** im normalen Betrieb mindestens
eine Variante über die Qt-DLL ausführen. Vierzehn davon, `case_outline`,
`case_read`, `case_navigation_settings`, `case_file_version`, `case_filter_details`, `case_page_activation`, `case_page_topics`, `case_content_versions`, `case_file_status`, `case_explanations`, `case_page_status`, `case_checker`, `case_changes` und `case_note_set`, gibt es nur
mit Qt. Neun weitere Qt-Pfade sind internen
Belegtests vorbehalten. Für **11 weitere** Operationen gibt es externe
Windows-Helfer. Das ergibt 94 verschiedene Operationen mit einem nativen Pfad,
davon 85 im normalen Betrieb. Teilabdeckung zählt mit. Wie oft Aufrufe ohne
Worker auskommen, lässt sich daraus nicht ableiten.

| Kennzahl | Anzahl |
| --- | ---: |
| API-Operationen | 117 |
| Mit Qt-DLL-Pfad, einschließlich 9 interner Testpfade und 14 Operationen nur mit Qt | 83 |
| Davon im [Qt-Executor](../src/qt-native-executor.ts) registriert | 47 |
| Davon weitere [profilierte Operationen und Kompositionen](../src/qt-native-routing.ts) | 36 |
| Ohne Qt-DLL-Pfad | 34 |
| Davon mit eigenem Windows-Pfad, teilweise mit UIA | 11 |
| Davon ohne eigenen nativen Pfad | 23 |
| Funktional live belegt, unabhängig vom Backend | 111 |
| Live nur auf dem Fehlerpfad belegt | 6 |
| Live ungetestet | 0 |

Jede Operation im [API-Katalog](../src/api-contract.ts) zählt einmal.
Von den 36 Qt-Pfaden außerhalb des Qt-Executors sind vier UStVA-Kompositionen,
eine Beleg-Komposition und vier profilierte Zeilenschreiboperationen. Die Backend-Auswahl trifft
der [API-Executor](../src/api-executor.ts). `dialog_list` zählt bei Qt, obwohl
für eine leere Dialogliste auch Win32 ausreicht. `health` und `window_restore`
zählen beim Windows-Helfer. Die vorgelagerte Prüfung einer bestehenden
Qt-Sitzung dient hier nur der Absicherung.

Der funktionale Live-Stand stammt aus dem [Testledger](../test/operation-coverage.json).
Er fasst historische Läufe auf allen Backends zusammen. Eine funktional belegte
Operation kann ihren Nachweis über den Worker erbracht haben. Die
[Stable-Abnahme](entwicklung/stable-freigabe.md) beschreibt die zusätzlich
benötigten Nachweise pro Version, Produktbuild und Zugang.

**Qt optional** setzt `qtNativeRuntime` und ein separat gebautes kompatibles
Paket voraus. Jede API-Operation zählt höchstens einmal. Die Zuordnung setzt
einen eigenen Handler oder einen ausdrücklich für die Operation vorgesehenen
Qt-Ablauf voraus. Einzelne native Teilschritte eines Worker-Plans zählen nicht
zusätzlich. Profilgrenzen, Aufrufvarianten und die Freigabe für interaktive
Belegaktionen gelten weiter. **Nicht umgestellt** kennzeichnet Operationen
ohne eigenen nativen Pfad. Dazu gehören auch lokale Node-Dateioperationen,
die keine DLL in SSE benötigen. **Nur Qt** kennzeichnet Operationen ohne
Worker-Weg: Ohne `qtNativeRuntime` lehnt die API sie mit `bad-args` ab.

Für die profilierten Qt-Pfade gilt die Übergabe an den Worker nur bei
ausdrücklich nicht unterstützten Varianten vor der ersten Aktion. Eine
Ablehnung bleibt verbindlich. Nach einer unbestätigten Aktion muss zuerst
der aktuelle Zustand geklärt werden. Die API wiederholt die Aktion nicht.

**Win32 optional** und **Win32/UIA optional** verwenden den externen Helfer
desselben Pakets. `product_info`, `instances` und `health` prüfen Produkt,
laufende Instanzen bzw. die Erreichbarkeit. Bei laufendem Produkt braucht
der direkte Gesundheitscheck ein eindeutiges Hauptfenster und eine
UIA-Kanarienabfrage. `windows` und die einfache Variante von `dialog_list`
unterstützen den sichtbaren und den markierten SSE-Desktop. Für das
SteuertippsCenter bleibt der Worker zuständig.

`launch` kann SSE sichtbar starten und die Bereitschaft separat prüfen.
`desktop_start` bindet den isolierten Prozess an ein Job Object und prüft
die Eigentumsmarkierung. `desktop_status` prüft Markierung, Prozess und
Fenster. `window_restore` kann den Normalzustand bestätigen. Die native
Wiederherstellung eines minimierten Fensters setzt den eigenen isolierten
Desktop voraus.

`close` für die sichtbare Instanz und `desktop_stop` für den isolierten
Desktop prüfen das Prozessende. Der Helfer verwendet für den Speicherzustand
und Dialoge begrenztes COM-UIA. Speichern ist ein eigener, hashgebundener
Auftrag. Verwerfen erfordert `discardChanges: true`. Ein fremdes Fenster,
ein unklarer Dialog oder ein verlorenes Ergebnis erlaubt keinen blinden
zweiten Schließversuch.

Die C#-Hilfsbibliothek `sse-native.dll` gehört zum Worker. Der separate Leser
`sse-uia.exe` nutzt dieselbe Baumlesung ohne PowerShell. Als Qt-Pfad zählt
die C++-Brücke `sse-qt-read.dll` im SSE-Prozess. Native Fenstererkennung, Broker
und Transportquittungen sind gemeinsame Infrastruktur.

## Vollständiger Katalog

| Operation | Bereich | Direkter nativer Pfad | Funktionaler Live-Stand |
| --- | --- | --- | --- |
| `accessibility_probe` | Seite und Navigation | **Qt optional** (Schaltfläche oder Menüeintrag per Runtime-ID mit COM-UIA) | funktional belegt |
| `archive_cases` | Dateien und API | Nicht umgestellt (Node-Dateizugriff mit Win32-Prüfung laufender Instanzen) | funktional belegt |
| `backup_cases` | Dateien und API | Nicht umgestellt | funktional belegt |
| `capabilities` | Dateien und API | Nicht umgestellt | funktional belegt |
| `case_changes` | Seite und Navigation | **Nur Qt** (Rückgängig-Liste der Sitzung aus dem Datenmodell des Programms) | funktional belegt (eigene Qt-Reise) |
| `case_checker` | Seite und Navigation | **Nur Qt** (Prüfhinweise mit Zielen aus dem Datenmodell, ohne Prüferfenster) | funktional belegt (eigene Qt-Reise) |
| `case_content_versions` | Dateien und API | **Nur Qt** (Versionsangaben für Steuerinhalt und ERiC in der offenen Sitzung) | funktional belegt (eigene Qt-Reise) |
| `case_create` | Programm und Fenster | **Qt optional** (Assistentenschritte, Speicherdialog und neue Datei ohne Mausklick) | funktional belegt |
| `case_explanations` | Seite und Navigation | **Nur Qt** (Möglichkeit, Vorhandensein und Text einer Erläuterung je Seite ohne Navigation) | funktional belegt (eigene Qt-Reise) |
| `case_file_status` | Dateien und API | **Nur Qt** (Kennzeichen neu, importiert und schreibgeschützt im offenen Fall) | funktional belegt (eigene Qt-Reise) |
| `case_file_version` | Dateien und API | **Nur Qt** (Drei Versionsfelder des Dateikopfs im offenen Modell) | funktional belegt (eigene Qt-Reise) |
| `case_filter_details` | Seite und Navigation | **Nur Qt** (Texte des Themenfilters zu einzelnen Seiten ohne Navigation) | funktional belegt (eigene Qt-Reise) |
| `case_hash` | Dateien und API | Nicht umgestellt | funktional belegt |
| `case_navigation_settings` | Seite und Navigation | **Nur Qt** (Einstellungen zu Themenfilter, Seitenwechsel und Merken der aktuellen Seite) | funktional belegt (eigene Qt-Reise) |
| `case_note_set` | Seite und Navigation | **Nur Qt** (Notiz der offenen Seite über das Notizfenster des Programms setzen, ändern oder entfernen, ohne Tastatur und Maus) | funktional belegt (eigene Qt-Reise) |
| `case_outline` | Seite und Navigation | **Nur Qt** (Gliederung des Falls aus dem Datenmodell des Programms mit Fortschrittszählern und Notizmarken, auf Wunsch gefiltert über dessen Textsuche) | funktional belegt (eigene Qt-Reise) |
| `case_page_activation` | Seite und Navigation | **Nur Qt** (Aktivierung von Seiten und Pfaden im Fallmodell) | funktional belegt (eigene Qt-Reise) |
| `case_page_status` | Seite und Navigation | **Nur Qt** (Besuch und Bearbeitungsmarken benannter Seiten ohne Navigation) | funktional belegt (eigene Qt-Reise) |
| `case_page_topics` | Seite und Navigation | **Nur Qt** (Abschnittsname und Themenbezeichner der Seite ohne Aufruf der Hilfe) | funktional belegt (eigene Qt-Reise) |
| `case_read` | Seite und Navigation | **Nur Qt** (Felder, Tabellen, Verweise, Warnungen und Notiz benannter Seiten ohne Navigation) | funktional belegt (eigene Qt-Reise) |
| `center_cases` | Programm und Fenster | Nicht umgestellt | funktional belegt |
| `center_refresh` | Programm und Fenster | Nicht umgestellt | funktional belegt |
| `check` | Prüfen und Steuerwissen | **Qt optional** (aktuelle Seite) | funktional belegt |
| `checker_close` | Prüfen und Steuerwissen | **Qt optional** (Ergebnisleiste) | funktional belegt |
| `checker_detail` | Prüfen und Steuerwissen | **Qt optional** (aufgeklappte Karte mit strukturiertem Text) | funktional belegt |
| `checker_open` | Prüfen und Steuerwissen | **Qt optional** (eindeutige Meldung, ggf. profilierter Prüferstart) | funktional belegt |
| `checker_reset` | Prüfen und Steuerwissen | **Qt optional** (vollständige Liste, bis zu 40 offene Karten) | funktional belegt |
| `checker_results` | Prüfen und Steuerwissen | **Qt optional** | funktional belegt |
| `checker_run` | Prüfen und Steuerwissen | **Qt optional** (Teilabdeckung, nur `Gew` und `GewErfass`) | funktional belegt |
| `click` | Felder und Bedienung | **Qt optional** (gebundene Navigationsschaltflächen, Links der Anleitung zwischen zwei Seiten, Schaltflächen des Fallassistenten) | funktional belegt |
| `click_point` | Felder und Bedienung | Nicht umgestellt | funktional belegt |
| `close` | Programm und Fenster | **Win32/UIA optional** (sichtbare Instanz) | funktional belegt |
| `collect` | Seite und Navigation | **Qt optional** (gebundene Segmente mit UIA-Kanarienabfrage) | funktional belegt |
| `combo_options` | Felder und Bedienung | **Qt optional** (gebundenes Qt-Modell) | funktional belegt |
| `combo_select` | Felder und Bedienung | **Qt optional** (eindeutige Modelloption) | funktional belegt |
| `desktop_start` | Programm und Fenster | **Win32 optional** | funktional belegt |
| `desktop_status` | Programm und Fenster | **Win32 optional** | funktional belegt |
| `desktop_stop` | Programm und Fenster | **Win32/UIA optional** | funktional belegt |
| `dialog_answer` | Felder und Bedienung | **Qt optional** („Jetzt ignorieren“ bei geprüfter Warnung, Exportlink und „Schließen“/„OK“ im CSV-Export) | funktional belegt |
| `dialog_list` | Felder und Bedienung | **Qt optional** (profilierte Warnung, CSV-Export mit Erfolgsmeldung oder UIA-Ordnerdialog) oder **Win32 optional** (dialogfrei) | funktional belegt |
| `dismiss` | Felder und Bedienung | **Qt optional** (kein oder ein profiliertes Nebenfenster) | funktional belegt |
| `export_csv` | Dateien und API | **Qt optional** (gebundener Menüeintrag, Dialog mit Worker-Fingerprint) | funktional belegt |
| `file_dialog_select` | Felder und Bedienung | **Qt optional** (Ordnerdialog des CSV-Exports, Speicherdialog eines neuen Falls) | funktional belegt |
| `fill_fields` | Felder und Bedienung | **Qt optional** (vollständig profilierter Plan auf einer Seite) | funktional belegt |
| `find` | Seite und Navigation | **Qt optional** | funktional belegt |
| `get_value` | Felder und Bedienung | **Qt optional** (außer explizitem UIA-Zugriff) | funktional belegt |
| `goto` | Seite und Navigation | **Qt optional** | funktional belegt |
| `health` | Programm und Fenster | **Win32/UIA optional** (keine oder eine eindeutige Instanz) | funktional belegt |
| `help` | Seite und Navigation | **Qt optional** | funktional belegt |
| `instances` | Programm und Fenster | **Win32 optional** (Fenster- und Fallinventar) | funktional belegt |
| `known_page_state` | Seite und Navigation | **Qt optional** | funktional belegt |
| `launch` | Programm und Fenster | **Win32 optional** (sichtbarer Start und separate Bereitschaftsprüfung) | funktional belegt |
| `list_cases` | Dateien und API | Nicht umgestellt | funktional belegt |
| `make_working_copy` | Dateien und API | Nicht umgestellt | funktional belegt |
| `menu` | Felder und Bedienung | **Qt optional** (Menüleiste, einzelnes Menü und `alle` mit Freigabeprüfung) | funktional belegt |
| `menu_click` | Felder und Bedienung | **Qt optional** (drei Einträge im offenen Menü „Extras“) | funktional belegt |
| `menu_close` | Felder und Bedienung | **Qt optional** (gebundenes Menü oder bestätigte Abwesenheit) | funktional belegt |
| `page` | Seite und Navigation | **Qt optional** | funktional belegt |
| `page_objects` | Dateien und API | Nicht umgestellt | funktional belegt |
| `position_create` | Felder und Bedienung | **Qt optional** (leere Einnahmenposition über Links der Anleitung und gebundenes Namensfeld) | funktional belegt |
| `positions` | Seite und Navigation | **Qt optional** | funktional belegt |
| `product_info` | Programm und Fenster | **Win32 optional** (Produkt- und Prozessprüfung) | funktional belegt |
| `read_full` | Seite und Navigation | **Qt optional** (Teilabdeckung bei Einführung) | funktional belegt |
| `read_page` | Seite und Navigation | **Qt optional** | funktional belegt |
| `read_table` | Seite und Navigation | **Qt optional** | funktional belegt |
| `receipt_manager_action` | Belege | **Qt optional** (interne Testfreigabe) | funktional belegt |
| `receipt_manager_bulk_upsert` | Belege | **Qt optional** (interne Testfreigabe) | funktional belegt |
| `receipt_manager_classification_options` | Belege | **Qt optional** (interne Testfreigabe) | funktional belegt |
| `receipt_manager_classify` | Belege | **Qt optional** (interne Testfreigabe) | funktional belegt |
| `receipt_manager_delete` | Belege | **Qt optional** (interne Testfreigabe) | funktional belegt |
| `receipt_manager_import` | Belege | **Qt optional** (interne Testfreigabe) | funktional belegt |
| `receipt_manager_link` | Belege | **Qt optional** (interne Testfreigabe) | funktional belegt |
| `receipt_manager_list` | Belege | **Qt optional** | funktional belegt |
| `receipt_manager_read` | Belege | **Qt optional** (interne Testfreigabe) | funktional belegt |
| `receipt_manager_update` | Belege | **Qt optional** (interne Testfreigabe) | funktional belegt |
| `result_details` | Seite und Navigation | **Qt optional** (Werte-Info) | funktional belegt |
| `save` | Speichern | **Qt optional** | funktional belegt |
| `save_as` | Speichern | **Qt optional** (gebundener Menüeintrag, Speichern-Dialog des Hauptfensters) | funktional belegt |
| `scenario_run` | Dateien und API | Nicht umgestellt | funktional belegt |
| `screenshot` | Seite und Navigation | **Qt optional** (gebundenes Hauptfenster, neues PNG-Ziel) | funktional belegt |
| `scroll` | Seite und Navigation | **Qt optional** (`navigationPath` direkt, `mode: "list"` mit UIA-Musterprüfung) | funktional belegt |
| `scroll_page` | Seite und Navigation | **Qt optional** (Formularbereich) | funktional belegt |
| `set_value` | Felder und Bedienung | **Qt optional** (nur globale Suche) | funktional belegt |
| `snapshot` | Seite und Navigation | **Qt optional** | funktional belegt |
| `snapshot_compare` | Seite und Navigation | **Win32/UIA optional** (sichtbares, explizites oder eindeutiges SSE-Hauptfenster) | funktional belegt |
| `subpages` | Seite und Navigation | **Qt optional** | funktional belegt |
| `table_add` | Tabellen | **Qt optional** (profilierte Einzelanlage) | funktional belegt |
| `table_add_rows` | Tabellen | **Qt optional** (profilierte Mehrfachanlage) | funktional belegt |
| `table_delete` | Tabellen | **Qt optional** (profilierte Tabelle) | funktional belegt |
| `table_read` | Tabellen | **Qt optional** (Teilabdeckung nach Lesemodus) | funktional belegt |
| `table_update` | Tabellen | **Qt optional** (profilierte Felder) | funktional belegt |
| `tax_knowledge_search` | Prüfen und Steuerwissen | Nicht umgestellt | funktional belegt |
| `toggle` | Felder und Bedienung | **Qt optional** (profilierte binäre Kontrollkästchen) | funktional belegt |
| `tracked_set_value` | Felder und Bedienung | **Qt optional** (profilierte Text- und Betragsfelder ohne Summenvergleich) | funktional belegt |
| `tree_scroll` | Seite und Navigation | **Qt optional** | funktional belegt |
| `tree_top` | Seite und Navigation | **Qt optional** | funktional belegt |
| `ui_state` | Seite und Navigation | **Qt optional** | funktional belegt |
| `ustva_change_value` | UStVA | **Qt optional** (UStVA-Komposition) | funktional belegt |
| `ustva_open_section` | UStVA | **Qt optional** (UStVA-Komposition) | funktional belegt |
| `ustva_read` | UStVA | **Qt optional** | funktional belegt |
| `ustva_select_period` | UStVA | **Qt optional** (UStVA-Komposition) | funktional belegt |
| `ustva_set_flag` | UStVA | **Qt optional** (UStVA-Komposition) | funktional belegt |
| `vast_apply` | VaSt | Nicht umgestellt | nur Fehlerpfad |
| `vast_dialog_read` | VaSt | Nicht umgestellt | nur Fehlerpfad |
| `vast_mapping_options` | VaSt | Nicht umgestellt | nur Fehlerpfad |
| `vast_mapping_select` | VaSt | Nicht umgestellt | nur Fehlerpfad |
| `vast_row_details` | VaSt | Nicht umgestellt | nur Fehlerpfad |
| `vast_row_set_expanded` | VaSt | Nicht umgestellt | nur Fehlerpfad |
| `verify` | Dateien und API | Nicht umgestellt | funktional belegt |
| `warning_popup_read` | Seite und Navigation | **Qt optional** (Abwesenheit oder profilierte Warnung, auch mit Windows-OCR) | funktional belegt |
| `window_close` | Programm und Fenster | **Qt optional** (exakt gebundenes profiliertes Nebenfenster) | funktional belegt |
| `window_restore` | Programm und Fenster | **Win32 optional** (Zustandsprüfung, Wiederherstellung auf eigenem SSE-Desktop) | funktional belegt |
| `windows` | Programm und Fenster | **Win32 optional** (sichtbarer oder isolierter SSE-Desktop) | funktional belegt |
| `workspace_file_list` | Dateien und API | Nicht umgestellt | funktional belegt |
| `workspace_file_read_text` | Dateien und API | Nicht umgestellt | funktional belegt |
| `workspace_file_write_text` | Dateien und API | Nicht umgestellt | funktional belegt |
| `workspace_status` | Dateien und API | Nicht umgestellt | funktional belegt |

## Reichweite und offene Nachweise

### Lesen, Navigation und Bedienung

- `tree_top` und `tree_scroll` bewegen die vertikale Bildlaufleiste des
  Navigationsbaums ohne physische Eingabe. Auswahl, Modell und Endposition
  werden geprüft. `goto` kann eingeklappte Ziele über eindeutige Modellpfade öffnen.
  Mit `casePath` aus `case_outline` öffnet es jede freie Seite direkt über das
  Datenmodell des Programms, auch Listen, Einträge und Zusammenfassungen.
- `find` mit `scope: "navigation"` liest auch eingeklappte Zweige. Bei gleichen
  Namen bindet `navigationPath` den exakten Pfad für `goto` oder zeigt ihn mit
  `scroll` direkt im Baum an, ohne die Seite zu wechseln. `scope: "current"`
  liest nur den aktuellen Pfad und seine Sichtbarkeit. `includeStatus: true`
  liefert in beiden Modi Datenstand, Markierung, Besuch, Notiz- und
  Erläuterungskennzeichen sowie Summen über alle Treffer. `scope: "commands"`
  liest bekannte Werkzeuge und bereits angelegte Navigationsaktionen.
- `save` bindet eine vorhandene Datei an den aktuellen vollständigen Pfad,
  den Hash und den Schalter „Sichern“. Bei gekürztem Titel belegt der
  Dateiname aus dem Datenmodell von SSE den aktuellen Pfad. Fehlt dieser
  Beleg, bleiben gekürzte Titel beim Worker, ebenso geöffnete Suche,
  Korrekturaufträge und Fälle mit vorhandenem oder unklarem
  Übermittlungsvermerk.
- `menu` liest ohne Namen und ohne `alle: true` die Menüleiste. Ein eindeutig
  benanntes, freigegebenes Menü bleibt nach dem Lesen offen. `alle: true`
  liest die zulässigen Hauptmenüs der Reihe nach und schließt jedes wieder.
  `menu_close` prüft, dass kein Menü mehr offen ist. `menu_click` unterstützt
  „Steuerprüfer“, „Werte-Info Strg+F8“ und „BelegManager“ im bereits
  geöffneten Menü „Extras“.
  `get_value` mit `selectorNamespace: "uia"` verwendet den Worker.
- `window_close` und `dismiss` können ein eindeutig gebundenes, nichtmodales
  Tipps- oder Vergleichsfenster schließen. `window_close` schließt zusätzlich
  den exakt adressierten BelegManager. `dismiss` kann auch bestätigen,
  dass kein Nebenfenster offen ist. Andere Fensterkonstellationen benötigen
  den Worker.
- Bei einer eindeutig gebundenen modalen Prüfungswarnung können
  `dialog_list` und `warning_popup_read` Qt und die externe UIA-Prüfung
  kombinieren. Die standardmäßige Windows-OCR liefert den Fingerabdruck
  des Textes. `ocr: false` beschränkt die Lesung auf Titel und Aktionen.
  `dialog_answer` darf hier ausschließlich „Jetzt ignorieren“ nach erneuter
  Prüfung von Fenster, Struktur, Inhalt und Schaltfläche auslösen.
- Im CSV-Export schließt `dialog_answer` über Qt den Exportdialog
  („Schließen“) und bestätigt die Erfolgsmeldung („OK“), wenn der
  Fingerprint des Workers frisch zum Qt-Baum passt. Den Exportlink klickt
  die Seite des Dialogs selbst an. Der folgende Ordnerdialog wird als
  gesehen gemeldet, ohne Fingerprint.
- `dialog_list` beschreibt den offenen CSV-Exportdialog und seine
  Erfolgsmeldung über Qt mit den Fingerprints des Workers. Den zugehörigen
  sichtbaren Ordnerdialog liest der UIA-Helfer zwischen zwei identischen
  Fensterlisten. Bei unbekannten Fenstern übernimmt der Worker die Lesung.
- `accessibility_probe` prüft Schaltflächen und Menüeinträge per Runtime-ID
  gegen eine unabhängige UIA-Lesung. Zusätzliche Selektoren, MSAA und
  angeforderte RawView-Unterbäume mit Kindern erfordern den Worker.
- `screenshot` speichert ein gebundenes Fensterbild ohne Überschreiben.
  `collect` prüft vor dem Lesen und nach dem Weiterblättern Speicher,
  Erreichbarkeit und Fallbindung. Ein Seitenlimit belegt kein Zweigende.
  `scroll` listet über Qt und COM-UIA nachgewiesene Scrollmuster auf.
  Die eigentliche Bewegung über diese Muster bleibt beim Worker.
- `scroll_page` prüft den gebundenen Formularbereich und die tatsächlich
  erreichte Position. `read_full` führt die Zeilen der einzelnen Ansichten
  zusammen und prüft nach dem Rollen die Rückkehr zum Seitenanfang.
  Auf der Einführung sind nur die über Qt zugänglichen Zeilen lesbar.
  Das eingebettete Dokument kann unvollständig bleiben.
- `result_details` kann die Werte-Info bei Bedarf öffnen. Es prüft dann den
  Speicherstatus erneut. `ui_state` liest nur eine bereits geöffnete
  Werte-Info. Beide prüfen die sichtbaren Zellen gegen das Tabellenmodell,
  bevor sie Vollständigkeit melden.
- `read_page` mit `form: true` liest Feldtypen, Modellpfade, Prüfzustände und
  Tabellenstruktur des Eingabedialogs, auch außerhalb des sichtbaren Ausschnitts.
  Nur `includeValues: true` ergänzt die Feldwerte.
- `check` liest die aktuelle Seite einschließlich vorhandener Prüfhinweise.
  Mit `validation: true` liefert die [lokale Prüfung](NATIVE-QT.md#formulardaten-und-lokale-prüfung)
  die SSE-Meldungen und betroffenen Felder. Fehlende Nachweise bleiben erkennbar.
  `checker_results` liest den globalen Prüfer. `checker_open` öffnet die
  exakt bezeichnete Meldung und `checker_detail` liest den strukturierten
  Text einer offenen Karte. `checker_reset` prüft und schließt offene
  Karten einzeln. `checker_close` schließt ausschließlich die Ergebnisleiste
  und prüft Seite und Speicherstatus.
  Der [profilierte Prüferstart](../src/qt-native-checker-run.ts) gilt für
  `Gew` und `GewErfass` mit zulässigem Falljahr und im Fenstertitel erkennbarem
  Falltyp. Eine aktive Leiste wird nur gelesen. Vor dem Start prüft die Brücke,
  dass der Befehl `business_checker_toolbar` ausgeschaltet ist. Andere
  Fallarten bleiben beim Worker. Nach dem Auslösen gibt es keinen zweiten Versuch.
- `goto` prüft die erreichte Seite mit Überschrift, Pflichtfeldern, profilierten
  Tabellen und Kontrollsummen. Dialoge und fremde Fenster bleiben gesonderte
  Aufgaben. Ein blockierender Dialog kann die Seitenlesung verhindern.
  Für die Parität mit dem Worker sind weiterhin unabhängige Vergleiche auf
  verschiedenen Produktseiten erforderlich.

### Feldänderungen, UStVA und Tabellen

- `combo_options` liest die Einträge des gebundenen Modells. `combo_select`
  prüft Seite, Vorwert und eindeutige aktive Option. Nach der Auswahl müssen
  Modellposition und angezeigter Text stimmen. Beides beschreibt die Liste auf
  der Seite. Dass der Steuerfall die Auswahl übernommen hat, liest `case_read`
  aus dem Fallmodell; die Mega-Reise prüft genau das. `set_value` ist auf die globale
  Suche mit aktueller Runtime-ID begrenzt.
- Im Produktprofil 2025 ändert `toggle` katalogisierte binäre Kontrollkästchen.
  `tracked_set_value` unterstützt ausgewählte Textfelder ohne Summenvergleich
  und ein Betragsfeld in der Anzeigeform von SSE. Den Ergebnisvergleich liest
  es selbst aus der Werte-Info. `fill_fields` setzt einen vollständig unterstützten Plan
  auf derselben Seite voraus. Die API teilt ihn nicht zwischen Qt und Worker auf.
- Die [UStVA-Kompositionen](../src/ustva-executor.ts) nutzen für den Zeitraum
  `combo_select` und für Kennzeichen, Beträge und Abschnittswechsel
  [private Qt-Schritte](../src/qt-native-ustva-direct.ts). Das öffentliche
  `click` unterstützt die Abschnittswechsel und zwei Unternehmensschaltflächen
  bei exakter AutomationId und Bindung beider Seiten. Änderungen sind an Katalog, Fall,
  Seite und Vorwert gebunden.
  Für manuelle Felder gelten zusätzlich die jeweiligen Eingabebedingungen.
- `read_table` projiziert die sichtbare Tabelle aus dem Seitenbaum.
  `table_read` liest im direkten Pfad das Qt-Modell. Der Modus
  `readMode: "grid"` verwendet den Worker. `noKeys: false` führt über den
  eigenen Cursor-Ablauf mit Worker-Beteiligung.
- Die vier profilierten Zeilenschreiboperationen gelten für die Tabelle
  „Beiträge, Gebühren und Abgaben“ mit der Kontrollsumme „Summe“.
  [Einzel- und Mehrfachanlage](../src/table-profiled-add.ts) erlauben
  unbesteuerte Einträge mit Betrag sowie optional Datum und Bezeichnung.
  Jede Zeile wird einzeln bestätigt und zurückgelesen.
  [Änderung und Löschung](../src/table-profiled-row.ts) benötigen eine
  eindeutig gebundene Zeile. Änderungen betreffen jeweils die Bezeichnung
  oder einen Betrag ohne Steueranteil. Mit `focuslessOnly: true` endet ein
  nicht unterstützter Auftrag vor dem Worker. Bereits ausgelöste Änderungen
  werden bei unklarem Ausgang nicht wiederholt.

### Belege und weitere Abläufe

Im normalen Betrieb ist für den BelegManager ausschließlich
`receipt_manager_list` freigegeben. Die neun weiteren implementierten
Qt-Pfade benötigen eine [interne interaktive Testfreigabe](../src/receipt-interaction-policy.ts).
Die Liste bleibt an das exakte nichtmodale Werkzeugfenster gebunden.
Die Detailansicht bindet sieben profilierte Werte in einem gemeinsamen
Fingerabdruck. `receipt_manager_update` prüft alle Detailwerte erneut sowie
die vollständige Liste, die übrigen Belege, Fenster und den Speicherstatus.
Eine Wiederherstellung ist nur für frisch belegte eigene Werte erlaubt.

Speichern, Beenden und zusammengesetzte Abläufe benötigen eigene
Abschlussprüfungen. Ein schneller Teilschritt belegt keinen vollständigen
Ablauf. Ein Prototyp oder ein statisch gefundenes Herstellersymbol ändert
den Status dieser Matrix erst nach Integration und passendem Nachweis.

## Nachweise und Pflege

Paketbindung, Konfiguration und Prüfgrenzen stehen in [NATIVE-QT.md](NATIVE-QT.md).
[VERIFIKATION.md](VERIFIKATION.md) trennt Offline-, Live- und Leistungsnachweise.
Der [Backlog](entwicklung/automations-backlog.md) nennt die offenen Abnahmekriterien.
Laufzeiten werden über `npm run perf:api-mega` und passende Einzelszenarien gemessen,
mit Erstbindung, warmen Aufrufen und verifiziertem Abschluss getrennt.

Bei Änderungen an Katalog, Dispatch oder Testledger diese Matrix einschließlich
aller Summen abgleichen. Prototypen dürfen weder den Live-Testledger hochstufen
noch als ausgelieferte Operation gezählt werden. `npm run docs:check` prüft die
bisherigen Handdokumente, aber nicht automatisch die Vollständigkeit dieser Matrix.
