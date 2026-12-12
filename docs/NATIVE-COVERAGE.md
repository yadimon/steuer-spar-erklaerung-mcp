# Native-Abdeckung je API-Operation

Von den 103 API-Operationen haben **52 mindestens einen implementierten Qt-Pfad**.
Die Zahl umfasst auch Teilabdeckung, zusammengesetzte Abläufe und gesperrte
Testpfade. Sie sagt nichts darüber aus, welcher Anteil der Aufrufe ohne Worker
auskommt. Maßgeblich sind [Operationskatalog](../src/api-contract.ts),
[API-Executor](../src/api-executor.ts), [Backend-Auswahl](../src/qt-native-routing.ts)
und [Qt-Executor](../src/qt-native-executor.ts).

| Kennzahl | Anzahl |
| --- | ---: |
| API-Operationen | 103 |
| Mit optionalem Qt-DLL-Pfad, einschließlich Teilabdeckung | 52 |
| Davon im Qt-Executor registriert | 33 |
| Davon Speichern mit aktuellem Pfadnachweis | 1 |
| Davon profilierter Prüferstart | 1 |
| Davon Warnfensterlesung und Prüfer-Reset ohne offene Karten | 2 |
| Davon profilierte Feldänderungen einschließlich `fill_fields` | 3 |
| Davon profilierte Navigationsschaltflächen über `click` | 1 |
| Davon `menu_close`, `window_close` und `dismiss` | 3 |
| Davon UStVA-Kompositionen | 4 |
| Davon profilierte Zeilenschreiboperationen | 4 |
| Ohne Qt-DLL-Pfad | 51 |
| Davon direkte Win32-Operationen | 4 |
| Davon Win32-/COM-UIA-Operationen | 1 |
| Davon ohne eigenen nativen Pfad | 46 |
| Funktional live belegt, unabhängig vom Backend | 97 |
| Live nur auf dem Fehlerpfad belegt | 6 |
| Live ungetestet | 0 |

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
die keine DLL in SSE benötigen.

Für die profilierten Qt-Pfade gilt die Übergabe an den Worker nur bei
ausdrücklich nicht unterstützten Varianten vor der ersten Aktion. Eine
Ablehnung bleibt verbindlich. Nach einer unbestätigten Aktion muss zuerst
der aktuelle Zustand geklärt werden. Die API wiederholt die Aktion nicht.

**Win32 optional** umfasst vier Operationen. `desktop_status` und `desktop_start` prüfen
Markierung, Prozess und Desktopfenster beziehungsweise binden nach Profil- und
Fallprüfung den Prozess an ein Job Object. Der Start übergibt den Prozess nach
exklusiver Prüfung der Eigentumsmarkierung. Startdialoge und unklare Ausgänge
bleiben explizit. Für die Startintegration gibt es synthetische Tests und
einen öffentlichen HTTP-Lauf mit einer Herstellerfallkopie, frischer
Qt-Seitenlesung und normalem Beenden. Weitere Startmodi und Dialogzustände
benötigen eigene Nachweise.

`windows` verwendet auf einem markierten SSE-Desktop die frisch erhobene
Win32-Fensterliste, wenn die Prozessbindung bestätigt ist und keine Fenster
anderer Prozesse vorhanden sind. Der Helfer muss den systemweiten
DPI-Kontext für die Koordinaten bestätigen. Mit älteren Paketen bleibt
die Abfrage beim Worker. Für `dialog_list` muss zusätzlich genau ein
eindeutiges Hauptfenster vorliegen. Daneben dürfen nur bekannte kleine
Systemindikatoren und das Tipps-Fenster sichtbar sein. Weitere Fenster,
abweichende Ziel-PIDs und die Center-Abfrage bleiben beim Worker. Ein Fehler
der nativen Abfrage beendet den Auftrag.

**Win32/UIA optional** umfasst `desktop_stop`. Der externe C++-Helfer liest
Speicherstatus und begrenzte Dialogbäume über COM-UIA, schließt ohne physische
Eingabe und beobachtet das gehaltene Prozessobjekt bis zum Ende. Er speichert
nie. Explizites Verwerfen, eindeutige Schaltflächen, Übermittlungssperren und
die exklusive Eigentumsmarkierung bleiben erforderlich. Die Stop-Integration
hat synthetische Tests und drei öffentliche HTTP-Zyklen auf einer unveränderten
Herstellerfallkopie. Tatsächliche SSE-Speicherdialoge benötigen getrennte
Live-Nachweise.

Die C#-Hilfsbibliothek `sse-native.dll` gehört zum Worker. Als Qt-Pfad zählt
die C++-Brücke `sse-qt-read.dll` im SSE-Prozess. Native Fenstererkennung, Broker
und Transportquittungen sind gemeinsame Infrastruktur.

## Vollständiger Katalog

| Operation | Bereich | Direkter nativer Pfad | Funktionaler Live-Stand |
| --- | --- | --- | --- |
| `accessibility_probe` | Seite und Navigation | Nicht umgestellt | funktional belegt |
| `archive_cases` | Dateien und API | Nicht umgestellt | funktional belegt |
| `backup_cases` | Dateien und API | Nicht umgestellt | funktional belegt |
| `capabilities` | Dateien und API | Nicht umgestellt | funktional belegt |
| `case_create` | Programm und Fenster | Nicht umgestellt | funktional belegt |
| `case_hash` | Dateien und API | Nicht umgestellt | funktional belegt |
| `center_cases` | Programm und Fenster | Nicht umgestellt | funktional belegt |
| `center_refresh` | Programm und Fenster | Nicht umgestellt | funktional belegt |
| `check` | Prüfen und Steuerwissen | **Qt optional** (aktuelle Seite) | funktional belegt |
| `checker_close` | Prüfen und Steuerwissen | **Qt optional** (Ergebnisleiste) | funktional belegt |
| `checker_detail` | Prüfen und Steuerwissen | Nicht umgestellt | funktional belegt |
| `checker_open` | Prüfen und Steuerwissen | Nicht umgestellt | funktional belegt |
| `checker_reset` | Prüfen und Steuerwissen | **Qt optional** (nur Nachweis ohne offene Detailkarten) | funktional belegt |
| `checker_results` | Prüfen und Steuerwissen | **Qt optional** | funktional belegt |
| `checker_run` | Prüfen und Steuerwissen | **Qt optional** (Teilabdeckung, nur `Gew` und `GewErfass`) | funktional belegt |
| `click` | Felder und Bedienung | **Qt optional** (gebundene Navigationsschaltflächen) | funktional belegt |
| `click_point` | Felder und Bedienung | Nicht umgestellt | funktional belegt |
| `close` | Programm und Fenster | Nicht umgestellt | funktional belegt |
| `collect` | Seite und Navigation | Nicht umgestellt | funktional belegt |
| `combo_options` | Felder und Bedienung | **Qt optional** (gebundenes Qt-Modell) | funktional belegt |
| `combo_select` | Felder und Bedienung | **Qt optional** (eindeutige Modelloption) | funktional belegt |
| `desktop_start` | Programm und Fenster | **Win32 optional** | funktional belegt |
| `desktop_status` | Programm und Fenster | **Win32 optional** | funktional belegt |
| `desktop_stop` | Programm und Fenster | **Win32/UIA optional** | funktional belegt |
| `dialog_answer` | Felder und Bedienung | Nicht umgestellt | funktional belegt |
| `dialog_list` | Felder und Bedienung | **Win32 optional** (eindeutig dialogfreier SSE-Desktop) | funktional belegt |
| `dismiss` | Felder und Bedienung | **Qt optional** (kein oder ein profiliertes Nebenfenster) | funktional belegt |
| `export_csv` | Dateien und API | Nicht umgestellt | funktional belegt |
| `file_dialog_select` | Felder und Bedienung | Nicht umgestellt | funktional belegt |
| `fill_fields` | Felder und Bedienung | **Qt optional** (vollständig profilierter Plan auf einer Seite) | funktional belegt |
| `find` | Seite und Navigation | **Qt optional** | funktional belegt |
| `get_value` | Felder und Bedienung | **Qt optional** (außer explizitem UIA-Zugriff) | funktional belegt |
| `goto` | Seite und Navigation | **Qt optional** | funktional belegt |
| `health` | Programm und Fenster | Nicht umgestellt | funktional belegt |
| `help` | Seite und Navigation | **Qt optional** | funktional belegt |
| `instances` | Programm und Fenster | Nicht umgestellt | funktional belegt |
| `known_page_state` | Seite und Navigation | **Qt optional** | funktional belegt |
| `launch` | Programm und Fenster | Nicht umgestellt | funktional belegt |
| `list_cases` | Dateien und API | Nicht umgestellt | funktional belegt |
| `make_working_copy` | Dateien und API | Nicht umgestellt | funktional belegt |
| `menu` | Felder und Bedienung | **Qt optional** (Menüleiste, einzelnes Menü und `alle` mit Freigabeprüfung) | funktional belegt |
| `menu_click` | Felder und Bedienung | Nicht umgestellt | funktional belegt |
| `menu_close` | Felder und Bedienung | **Qt optional** (gebundenes Menü oder bestätigte Abwesenheit) | funktional belegt |
| `page` | Seite und Navigation | **Qt optional** | funktional belegt |
| `page_objects` | Dateien und API | Nicht umgestellt | funktional belegt |
| `position_create` | Felder und Bedienung | Nicht umgestellt | funktional belegt |
| `positions` | Seite und Navigation | **Qt optional** | funktional belegt |
| `product_info` | Programm und Fenster | Nicht umgestellt | funktional belegt |
| `read_full` | Seite und Navigation | **Qt optional** (Teilabdeckung bei Einführung) | funktional belegt |
| `read_page` | Seite und Navigation | **Qt optional** | funktional belegt |
| `read_table` | Seite und Navigation | **Qt optional** | funktional belegt |
| `receipt_manager_action` | Belege | **Qt optional** (interne Testfreigabe) | funktional belegt |
| `receipt_manager_bulk_upsert` | Belege | Nicht umgestellt | funktional belegt |
| `receipt_manager_classification_options` | Belege | **Qt optional** (interne Testfreigabe) | funktional belegt |
| `receipt_manager_classify` | Belege | **Qt optional** (interne Testfreigabe) | funktional belegt |
| `receipt_manager_delete` | Belege | Nicht umgestellt | funktional belegt |
| `receipt_manager_import` | Belege | Nicht umgestellt | funktional belegt |
| `receipt_manager_link` | Belege | **Qt optional** (interne Testfreigabe) | funktional belegt |
| `receipt_manager_list` | Belege | **Qt optional** | funktional belegt |
| `receipt_manager_read` | Belege | **Qt optional** (interne Testfreigabe) | funktional belegt |
| `receipt_manager_update` | Belege | **Qt optional** (interne Testfreigabe) | funktional belegt |
| `result_details` | Seite und Navigation | **Qt optional** (Werte-Info) | funktional belegt |
| `save` | Speichern | **Qt optional** | funktional belegt |
| `save_as` | Speichern | Nicht umgestellt | funktional belegt |
| `scenario_run` | Dateien und API | Nicht umgestellt | funktional belegt |
| `screenshot` | Seite und Navigation | Nicht umgestellt | funktional belegt |
| `scroll` | Seite und Navigation | Nicht umgestellt | funktional belegt |
| `scroll_page` | Seite und Navigation | **Qt optional** (Formularbereich) | funktional belegt |
| `set_value` | Felder und Bedienung | **Qt optional** (nur globale Suche) | funktional belegt |
| `snapshot` | Seite und Navigation | **Qt optional** | funktional belegt |
| `snapshot_compare` | Seite und Navigation | Nicht umgestellt | funktional belegt |
| `subpages` | Seite und Navigation | **Qt optional** | funktional belegt |
| `table_add` | Tabellen | **Qt optional** (profilierte Einzelanlage) | funktional belegt |
| `table_add_rows` | Tabellen | **Qt optional** (profilierte Mehrfachanlage) | funktional belegt |
| `table_delete` | Tabellen | **Qt optional** (profilierte Tabelle) | funktional belegt |
| `table_read` | Tabellen | **Qt optional** (Teilabdeckung nach Lesemodus) | funktional belegt |
| `table_update` | Tabellen | **Qt optional** (profilierte Felder) | funktional belegt |
| `tax_knowledge_search` | Prüfen und Steuerwissen | Nicht umgestellt | funktional belegt |
| `toggle` | Felder und Bedienung | **Qt optional** (profilierte binäre Kontrollkästchen) | funktional belegt |
| `tracked_set_value` | Felder und Bedienung | **Qt optional** (profilierte Textfelder ohne Summen- oder Ergebnisvergleich) | funktional belegt |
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
| `warning_popup_read` | Seite und Navigation | **Qt optional** (Abwesenheit oder aktive Warnung mit `ocr: false`) | funktional belegt |
| `window_close` | Programm und Fenster | **Qt optional** (exakt gebundenes profiliertes Nebenfenster) | funktional belegt |
| `window_restore` | Programm und Fenster | Nicht umgestellt | funktional belegt |
| `windows` | Programm und Fenster | **Win32 optional** (isolierter SSE-Desktop) | funktional belegt |
| `workspace_file_list` | Dateien und API | Nicht umgestellt | funktional belegt |
| `workspace_file_read_text` | Dateien und API | Nicht umgestellt | funktional belegt |
| `workspace_file_write_text` | Dateien und API | Nicht umgestellt | funktional belegt |
| `workspace_status` | Dateien und API | Nicht umgestellt | funktional belegt |

## Reichweite und offene Nachweise

### Lesen, Navigation und Bedienung

- `tree_top` und `tree_scroll` bewegen die vertikale Bildlaufleiste des
  Navigationsbaums ohne physische Eingabe. Auswahl, Modell und Endposition
  werden geprüft. `goto` kann eingeklappte Ziele über eindeutige Modellpfade öffnen.
- `save` bindet eine vorhandene Datei an den aktuellen vollständigen Pfad,
  den Hash und den Schalter „Sichern“. Gekürzte Titel ohne aktuellen
  Qt-Dateipfad, geöffnete Suche, Korrekturaufträge und Fälle mit vorhandenem
  oder unklarem Übermittlungsvermerk bleiben beim Worker.
- `menu` liest ohne Namen und ohne `alle: true` die Menüleiste. Ein eindeutig
  benanntes, freigegebenes Menü bleibt nach dem Lesen offen. `alle: true`
  liest die zulässigen Hauptmenüs der Reihe nach und schließt jedes wieder.
  `menu_close` prüft, dass kein Menü mehr offen ist. `menu_click` und
  `get_value` mit `selectorNamespace: "uia"` verwenden den Worker.
- `window_close` und `dismiss` können ein eindeutig gebundenes, nichtmodales
  Tipps- oder Vergleichsfenster schließen. `dismiss` kann auch bestätigen,
  dass kein Nebenfenster offen ist. Andere Fensterkonstellationen benötigen
  den Worker.
- `warning_popup_read` kann die Abwesenheit einer Warnung bestätigen. Bei
  aktiver Warnung liest Qt nur mit `ocr: false` Warnungstitel und Aktionen.
  Die standardmäßige Texterkennung bleibt beim Worker.
- `scroll_page` prüft den gebundenen Formularbereich und die tatsächlich
  erreichte Position. `read_full` führt die Zeilen der einzelnen Ansichten
  zusammen und prüft nach dem Rollen die Rückkehr zum Seitenanfang.
  Auf der Einführung sind nur die über Qt zugänglichen Zeilen lesbar.
  Das eingebettete Dokument kann unvollständig bleiben.
- `result_details` kann die Werte-Info bei Bedarf öffnen. Es prüft dann den
  Speicherstatus erneut. `ui_state` liest nur eine bereits geöffnete
  Werte-Info. Beide prüfen die sichtbaren Zellen gegen das Tabellenmodell,
  bevor sie Vollständigkeit melden.
- `check` liest die aktuelle Seite einschließlich vorhandener Prüfhinweise.
  `checker_results` liest den globalen Prüfer. `checker_reset` kann bei
  vollständiger Liste bestätigen, dass keine Detailkarte offen ist.
  Das Einklappen offener Karten bleibt beim Worker. `checker_close` schließt
  ausschließlich seine Ergebnisleiste und prüft Seite und Speicherstatus.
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
  Modellposition und angezeigter Text stimmen. `set_value` ist auf die globale
  Suche mit aktueller Runtime-ID begrenzt.
- Im Produktprofil 2025 ändert `toggle` katalogisierte binäre Kontrollkästchen.
  `tracked_set_value` unterstützt ausgewählte Textfelder ohne Summen- oder
  Ergebnisvergleich. `fill_fields` setzt einen vollständig unterstützten Plan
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
`receipt_manager_list` freigegeben. Die sechs weiteren implementierten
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
