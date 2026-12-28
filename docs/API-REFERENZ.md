# API-Referenz

Diese Datei wird erzeugt: `node scripts/build-api-docs.mjs`. Sie von Hand zu
aendern hat keinen Bestand - der Suiteschritt `api-docs` ruft denselben
Generator mit `--check` auf und vergleicht Zeichen fuer Zeichen.

Quellen sind der MCP-Server selbst (Werkzeugnamen und Beschreibungen), die
Operationsmerkmale in `src/operation-traits.ts`, das Abdeckungsledger
`test/operation-coverage.json` und das OpenAPI-Dokument in `src/api-openapi.ts`.

## Zahlen

- Operationen insgesamt: **118**
- davon live belegt: **112**
- davon nur auf dem Fehlerpfad belegt: **6**
- davon live ungetestet: **0**
- als MCP-Werkzeug veroeffentlicht: **118**
- zusammengesetzte MCP-Werkzeuge: **1**
- API-Lebenszykluswerkzeuge: **1**
- nur lesend: **50**, destruktiv: **33**, Aufraeumen: **7**
- nach einem Produktupdate gesperrt, bis der Build neu verifiziert ist: **37**

## HTTP-Oberflaeche

OpenAPI 3.1.0, Titel „Unoffizielle lokale SteuerSparErklaerung API“.

| Pfad | Methode | Zweck |
| --- | --- | --- |
| `/v1/control/shutdown` | POST | Auftragsfreie gebundene API beenden; SSE und Steuerfaelle bleiben offen |
| `/healthz` | GET | Lokale API-Erreichbarkeit und Version |
| `/v1/operations` | GET | Vollstaendiger API-Katalog mit Schemas und Sicherheitsmerkmalen |
| `/v1/openapi.json` | GET | Diese generierte OpenAPI-3.1-Beschreibung |
| `/v1/operations/{operation}` | GET, POST | Schema und Sicherheitsmerkmale lesen beziehungsweise die Operation ausfuehren (236 Pfadeintraege fuer 118 Operationen) |

## Operationen

`Art` unterscheidet lesende, zustandsaendernde, destruktive und aufraeumende
Operationen. `Drift` markiert die Operationen, die nach einem Produktupdate
gesperrt sind, bis der neue Build live nachverifiziert wurde.

| Operation | MCP-Werkzeug | Art | Drift | Stand |
| --- | --- | --- | --- | --- |
| `accessibility_probe` | `sse_accessibility_probe` | lesend | – | live belegt |
| `archive_cases` | `sse_archive_cases` | destruktiv | – | live belegt |
| `backup_cases` | `sse_backup_cases` | zustandsaendernd | – | live belegt |
| `capabilities` | `sse_capabilities` | lesend | – | live belegt |
| `case_changes` | `sse_case_changes` | lesend | – | live belegt |
| `case_checker` | `sse_case_checker` | lesend | – | live belegt |
| `case_content_versions` | `sse_case_content_versions` | lesend | – | live belegt |
| `case_create` | `sse_case_create` | destruktiv | ja | live belegt |
| `case_explanations` | `sse_case_explanations` | lesend | – | live belegt |
| `case_file_status` | `sse_case_file_status` | lesend | – | live belegt |
| `case_file_version` | `sse_case_file_version` | lesend | – | live belegt |
| `case_filter_details` | `sse_case_filter_details` | lesend | – | live belegt |
| `case_hash` | `sse_case_hash` | lesend | – | live belegt |
| `case_navigation_settings` | `sse_case_navigation_settings` | lesend | – | live belegt |
| `case_note_set` | `sse_case_note_set` | destruktiv | ja | live belegt |
| `case_outline` | `sse_case_outline` | lesend | – | live belegt |
| `case_page_activation` | `sse_case_page_activation` | lesend | – | live belegt |
| `case_page_notes` | `sse_case_page_notes` | lesend | – | live belegt |
| `case_page_status` | `sse_case_page_status` | lesend | – | live belegt |
| `case_page_topics` | `sse_case_page_topics` | lesend | – | live belegt |
| `case_read` | `sse_case_read` | lesend | – | live belegt |
| `center_cases` | `sse_center_cases` | lesend | – | live belegt |
| `center_refresh` | `sse_center_refresh` | zustandsaendernd | – | live belegt |
| `check` | `sse_check_page` | zustandsaendernd | – | live belegt |
| `checker_close` | `sse_checker_close` | Aufraeumen | – | live belegt |
| `checker_detail` | – | zustandsaendernd | – | live belegt |
| `checker_open` | `sse_checker_open` | zustandsaendernd | – | live belegt |
| `checker_reset` | `sse_checker_reset` | Aufraeumen | – | live belegt |
| `checker_results` | `sse_checker_results` | lesend | – | live belegt |
| `checker_run` | `sse_checker_run` | zustandsaendernd | ja | live belegt |
| `click` | `sse_click` | destruktiv | ja | live belegt |
| `click_point` | `sse_click_point` | destruktiv | ja | live belegt |
| `close` | `sse_close` | Aufraeumen | – | live belegt |
| `collect` | `sse_collect` | zustandsaendernd | – | live belegt |
| `combo_options` | `sse_combo_options` | zustandsaendernd | – | live belegt |
| `combo_select` | `sse_combo_select` | destruktiv | ja | live belegt |
| `desktop_start` | `sse_desktop_start` | zustandsaendernd | – | live belegt |
| `desktop_status` | `sse_desktop_status` | zustandsaendernd | – | live belegt |
| `desktop_stop` | `sse_desktop_stop` | Aufraeumen | – | live belegt |
| `dialog_answer` | `sse_dialog_answer` | destruktiv | ja | live belegt |
| `dialog_list` | `sse_dialog_list` | lesend | – | live belegt |
| `dismiss` | `sse_dismiss` | Aufraeumen | – | live belegt |
| `export_csv` | `sse_export_csv` | zustandsaendernd | – | live belegt |
| `file_dialog_select` | `sse_file_dialog_select` | destruktiv | ja | live belegt |
| `fill_fields` | `sse_fill_fields` | destruktiv | ja | live belegt |
| `find` | `sse_find` | lesend | – | live belegt |
| `get_value` | `sse_get_value` | lesend | – | live belegt |
| `goto` | `sse_goto` | zustandsaendernd | ja | live belegt |
| `health` | `sse_health` | lesend | – | live belegt |
| `help` | `sse_help` | lesend | – | live belegt |
| `instances` | `sse_instances` | lesend | – | live belegt |
| `known_page_state` | `sse_page_state` | lesend | – | live belegt |
| `launch` | `sse_launch` | zustandsaendernd | – | live belegt |
| `list_cases` | `sse_list_cases` | lesend | – | live belegt |
| `make_working_copy` | `sse_make_working_copy` | zustandsaendernd | – | live belegt |
| `menu` | `sse_menu` | zustandsaendernd | – | live belegt |
| `menu_click` | `sse_menu_click` | destruktiv | ja | live belegt |
| `menu_close` | `sse_menu_close` | Aufraeumen | – | live belegt |
| `page` | `sse_page` | lesend | – | live belegt |
| `page_objects` | `sse_page_objects` | lesend | – | live belegt |
| `position_create` | `sse_position_create` | destruktiv | ja | live belegt |
| `positions` | `sse_positions` | lesend | – | live belegt |
| `product_info` | `sse_product_info` | lesend | – | live belegt |
| `read_full` | `sse_read_full` | lesend | – | live belegt |
| `read_page` | `sse_read_page` | lesend | – | live belegt |
| `read_table` | `sse_read_table` | lesend | – | live belegt |
| `receipt_manager_action` | `sse_receipt_manager_action` | zustandsaendernd | ja | live belegt |
| `receipt_manager_bulk_upsert` | `sse_receipt_manager_bulk_upsert` | destruktiv | ja | live belegt |
| `receipt_manager_classification_options` | `sse_receipt_manager_classification_options` | zustandsaendernd | ja | live belegt |
| `receipt_manager_classify` | `sse_receipt_manager_classify` | destruktiv | ja | live belegt |
| `receipt_manager_delete` | `sse_receipt_manager_delete` | destruktiv | ja | live belegt |
| `receipt_manager_import` | `sse_receipt_manager_import` | destruktiv | ja | live belegt |
| `receipt_manager_link` | `sse_receipt_manager_link` | destruktiv | ja | live belegt |
| `receipt_manager_list` | `sse_receipt_manager_list` | lesend | – | live belegt |
| `receipt_manager_read` | `sse_receipt_manager_read` | zustandsaendernd | ja | live belegt |
| `receipt_manager_update` | `sse_receipt_manager_update` | destruktiv | ja | live belegt |
| `result_details` | `sse_result_details` | lesend | – | live belegt |
| `save` | `sse_save` | destruktiv | ja | live belegt |
| `save_as` | `sse_save_as` | destruktiv | ja | live belegt |
| `scenario_run` | `sse_run_scenario` | destruktiv | – | live belegt |
| `screenshot` | `sse_screenshot` | zustandsaendernd | – | live belegt |
| `scroll` | `sse_scroll` | zustandsaendernd | – | live belegt |
| `scroll_page` | `sse_scroll_page` | zustandsaendernd | – | live belegt |
| `set_value` | `sse_set_value` | zustandsaendernd | ja | live belegt |
| `snapshot` | `sse_snapshot` | lesend | – | live belegt |
| `snapshot_compare` | `sse_snapshot_compare` | lesend | – | live belegt |
| `subpages` | `sse_subpages` | lesend | – | live belegt |
| `table_add` | `sse_table_add` | destruktiv | ja | live belegt |
| `table_add_rows` | `sse_table_add_rows` | destruktiv | ja | live belegt |
| `table_delete` | `sse_table_delete` | destruktiv | ja | live belegt |
| `table_read` | `sse_table_read` | zustandsaendernd | – | live belegt |
| `table_update` | `sse_table_update` | destruktiv | ja | live belegt |
| `tax_knowledge_search` | `sse_tax_knowledge_search` | zustandsaendernd | – | live belegt |
| `toggle` | `sse_toggle` | destruktiv | ja | live belegt |
| `tracked_set_value` | `sse_change_known_field` | destruktiv | ja | live belegt |
| `tree_scroll` | `sse_tree_scroll` | zustandsaendernd | – | live belegt |
| `tree_top` | `sse_tree_top` | zustandsaendernd | – | live belegt |
| `ui_state` | `sse_ui_state` | lesend | – | live belegt |
| `ustva_change_value` | `sse_ustva_change_value` | destruktiv | ja | live belegt |
| `ustva_open_section` | `sse_ustva_open_section` | zustandsaendernd | ja | live belegt |
| `ustva_read` | `sse_ustva_read` | lesend | – | live belegt |
| `ustva_select_period` | `sse_ustva_select_period` | destruktiv | ja | live belegt |
| `ustva_set_flag` | `sse_ustva_set_flag` | destruktiv | ja | live belegt |
| `vast_apply` | `sse_vast_apply` | destruktiv | ja | nur Fehlerpfad belegt |
| `vast_dialog_read` | `sse_vast_dialog_read` | lesend | – | nur Fehlerpfad belegt |
| `vast_mapping_options` | `sse_vast_mapping_options` | lesend | – | nur Fehlerpfad belegt |
| `vast_mapping_select` | `sse_vast_mapping_select` | destruktiv | ja | nur Fehlerpfad belegt |
| `vast_row_details` | `sse_vast_row_details` | lesend | – | nur Fehlerpfad belegt |
| `vast_row_set_expanded` | `sse_vast_row_set_expanded` | zustandsaendernd | ja | nur Fehlerpfad belegt |
| `verify` | `sse_verify` | lesend | – | live belegt |
| `warning_popup_read` | `sse_warning_popup_read` | lesend | – | live belegt |
| `window_close` | `sse_window_close` | Aufraeumen | – | live belegt |
| `window_restore` | `sse_window_restore` | zustandsaendernd | – | live belegt |
| `windows` | `sse_windows` | lesend | – | live belegt |
| `workspace_file_list` | `sse_workspace_files` | lesend | – | live belegt |
| `workspace_file_read_text` | `sse_workspace_read_text` | lesend | – | live belegt |
| `workspace_file_write_text` | `sse_workspace_write_text` | zustandsaendernd | – | live belegt |
| `workspace_status` | `sse_workspace_status` | lesend | – | live belegt |

## MCP-Werkzeuge

Der Server meldet 120 Werkzeuge.

### `sse_accessibility_probe`

**[Diagnose] Qt-Accessibility eines Elements untersuchen**

[Diagnose] Nur bei einer konkreten strukturellen Lesefrage; sse_get_value, sse_read_page oder sse_find zuerst verwenden.

Operation: `accessibility_probe` (lesend).

### `sse_api_control`

**Lokale API steuern**

Liest den API-Status oder beendet die gebundene, auftragsfreie API und startet sie auf ausdruecklichen Auftrag erneut.

API-/Supervisor-Lebenszyklus: `status`, `shutdown`, `start`. Kein Worker- oder Steuerfallauftrag.

### `sse_archive_cases`

**Alte Steuerfaelle sicher archivieren**

Verschiebt eine exakt benannte und SHA256-gebundene Menge nicht uebermittelter Falldateien aus dem aktiven Fallordner in einen neuen Archivordner.

Operation: `archive_cases` (destruktiv).

### `sse_backup_cases`

**Steuerfaelle sichern**

Kopiert alle Falldateien in einen Sicherungsordner und schreibt SHA256-Pruefsummen.

Operation: `backup_cases` (zustandsaendernd).

### `sse_capabilities`

**SSE-API-/MCP-Faehigkeiten und sichere Fallbacks lesen**

Liefert PC-blind die verfuegbaren Selektoren, Klickmuster, Dialogantworten und die sichere generische Fallback-Leiter.

Operation: `capabilities` (lesend).

### `sse_case_changes`

**Rueckgaengig-Liste des Falls lesen**

Liest die Schritte, die das Programm in dieser Sitzung rueckgaengig machen kann, neueste zuerst: Beschreibung (zum Beispiel die Eingabe), Seite (path, navigationPath) und Feld.

Operation: `case_changes` (lesend).

### `sse_case_checker`

**Pruefhinweise des Falls lesen**

Liest die Hinweise, die der Steuerpruefer des Programms fuer den geoeffneten Fall bereithaelt, direkt aus dem Datenmodell: Warnungen und Tipps mit vollem Text, Art (warning, info), ob sie als gelesen gelten, und ihren Zielen.

Operation: `case_checker` (lesend).

### `sse_case_content_versions`

**Versionsstand des Steuerinhalts lesen**

Liest die Versionsangaben fuer den Steuerinhalt (contentVersion) und die ERiC-Komponente (ericVersion) aus der offenen Sitzung.

Operation: `case_content_versions` (lesend).

### `sse_case_create`

**Neuen Steuerfall anlegen**

Legt einen neuen, leeren Steuerfall an: startet die SteuerSparErklaerung ohne Datei auf dem SICHTBAREN Desktop, fuehrt den echten Startassistenten (Jetzt beginnen -> Navigator-Modus -> Weiter) bis zur ersten Stammdatenseite und speichert den Fall sofort ueber den Programmdialog 'Speichern unter' unter targetRef.

Operation: `case_create` (destruktiv, drift-gesperrt).

### `sse_case_explanations`

**Erlaeuterungen einzelner Seiten lesen**

Liest zu 1 bis 20 verschiedenen Pfaden aus sse_case_outline, ob eine Erlaeuterung moeglich ist (explanationPossible), ob eine vorliegt (hasExplanation) und gegebenenfalls ihren Text (explanation).

Operation: `case_explanations` (lesend).

### `sse_case_file_status`

**Dateistatus des offenen Falls lesen**

Fragt das Datenmodell, ob die aktuelle Datei neu (newFile), importiert (importedFile) oder schreibgeschuetzt (readOnly) ist.

Operation: `case_file_status` (lesend).

### `sse_case_file_version`

**Versionsfelder der offenen Falldatei lesen**

Liest die drei Versionsfelder majorVersion, minorVersion und techVersion aus dem Dateikopf im offenen Fallmodell.

Operation: `case_file_version` (lesend).

### `sse_case_filter_details`

**Texte des Themenfilters zu einzelnen Seiten lesen**

Liest zu 1 bis 20 verschiedenen Pfaden aus sse_case_outline die Beschriftung, Beschreibung und Interviewfrage des Themenfilters.

Operation: `case_filter_details` (lesend).

### `sse_case_hash`

**Steuerfall pruefen und hashen**

Liest eine Falldatei ohne die SteuerSparErklaerung zu oeffnen.

Operation: `case_hash` (lesend).

### `sse_case_navigation_settings`

**Navigationseinstellungen des offenen Falls lesen**

Liest die Modelleinstellungen zur automatischen Aktivierung bei einem Seitenwechsel, zum Themenfilter und zum Merken der Seite in der Datei.

Operation: `case_navigation_settings` (lesend).

### `sse_case_note_set`

**Notiz der offenen Seite setzen**

Setzt, aendert oder entfernt die Notiz der gerade offenen Seite, so wie der Mensch es im Notizfenster des Programms tut, aber ohne Tastatur und Maus: Das Programm oeffnet sein Notizfenster, uebernimmt den Text in den Fall und schliesst das Fenster wieder.

Operation: `case_note_set` (destruktiv, drift-gesperrt).

### `sse_case_outline`

**Gliederung des Falls lesen**

Liest die vollstaendige Gliederung des geoeffneten Falls aus dem Datenmodell des Programms: jede verfuegbare Seite mit Pfad (fuer sse_case_read und als casePath fuer sse_goto), Titel, navigationPath, Art (page, list, entry, summary), Inhaltstyp, ob sie Daten enthaelt und ob sie eine Notiz traegt (note, Filter withNote).

Operation: `case_outline` (lesend).

### `sse_case_page_activation`

**Aktivierung von Seiten im Fallmodell lesen**

Liest die Aktivierungsmerkmale zu 1 bis 20 verschiedenen Pfaden aus sse_case_outline.

Operation: `case_page_activation` (lesend).

### `sse_case_page_notes`

**Notizmoeglichkeit und Notizen einzelner Seiten lesen**

Liest zu 1 bis 20 verschiedenen Pfaden aus sse_case_outline, ob eine Notiz moeglich ist (notePossible), ob eine vorliegt (hasNote) und gegebenenfalls ihren Text (note).

Operation: `case_page_notes` (lesend).

### `sse_case_page_status`

**Bearbeitungsstand einzelner Seiten lesen**

Liest zu 1 bis 20 verschiedenen Pfaden aus sse_case_outline, ob der Abschnitt besucht wurde (visited) und welche Markierungen das Programm fuehrt (markedReady, markedUnready).

Operation: `case_page_status` (lesend).

### `sse_case_page_topics`

**Hilfethemen und Abschnitt einer Seite bestimmen**

Liest zu 1 bis 20 verschiedenen Pfaden aus sse_case_outline die Namen des Hilfethemas (helpTopic), des Roten Fadens (guideTopic) und des Abschnitts (sectionName).

Operation: `case_page_topics` (lesend).

### `sse_case_read`

**Seiten des Falls ohne Navigation lesen**

Liest 1 bis 20 Seiten des geoeffneten Falls direkt aus dem Datenmodell des Programms, ohne sie zu oeffnen: Eingabefelder mit Beschriftung, Wert, Auswahlliste und Schreibbarkeit, Tabellen mit allen Zeilen, Verweise auf Unterseiten und Warnungen der Seite, dazu die Notiz der Seite (note).

Operation: `case_read` (lesend).

### `sse_center_cases`

**Fallliste im Steuertipps-Center lesen**

Liest den Hauptbildschirm des Steuertipps-Centers in den Modi 'Verzeichnis' und 'Zuletzt verwendet'.

Operation: `center_cases` (lesend).

### `sse_center_refresh`

**Fallliste im Steuertipps-Center aktualisieren**

Aktualisiert ausschliesslich die fingerprintgebundene Center-Fallliste, indem kurz in den jeweils anderen Modus und danach in den gelesenen Ausgangsmodus zurueckgeschaltet wird.

Operation: `center_refresh` (zustandsaendernd).

### `sse_change_field`

**Feld atomar aendern und Steuerwirkung verfolgen**

Bevorzugter schneller Schreibweg fuer ein einzelnes Feld.

Operation: `tracked_set_value` (destruktiv, drift-gesperrt).

### `sse_change_known_field`

**Bekanntes Page-Object-Feld atomar aendern**

Schneller, stabiler Schreibweg fuer ein im Page-Object-Katalog definiertes Feld.

Operation: `tracked_set_value` (destruktiv, drift-gesperrt).

### `sse_check_page`

**Seite pruefen**

Liest Seitenhinweise und mit validation=true die lokale Qt-Prüfvorschau und ungültige Formularfelder.

Operation: `check` (zustandsaendernd).

### `sse_checker_close`

**Steuerpruefer-Ergebnisleiste schliessen**

Schliesst genau die linke Ergebnisleiste des globalen Steuerpruefers über ihre offizielle Automation-ID.

Operation: `checker_close` (Aufraeumen).

### `sse_checker_open`

**Steuerpruefer-Meldung oeffnen und lesen**

Oeffnet genau eine Meldung aus sse_checker_results anhand ihres exakten Textes.

Operation: `checker_open` (zustandsaendernd).

### `sse_checker_reset`

**Steuerpruefer-Detailkarten sicher schliessen**

Schliesst die Detailkarten im globalen Steuerpruefer von unten nach oben.

Operation: `checker_reset` (Aufraeumen).

### `sse_checker_results`

**Globale Steuerpruefer-Ergebnisse lesen**

Liest den aktuell sicher per UIA erreichbaren Ergebnisbaum des globalen Steuerpruefers ohne Serienklicks oder Tastaturnavigation.

Operation: `checker_results` (lesend).

### `sse_checker_run`

**Globalen Steuerpruefer starten**

Startet den fallweiten Software-Pruefer ueber den exakten Profilweg der gebundenen Fallart und liefert die sicher erreichbaren Fragen/Warnungen und Tipps samt Konsistenzstatus.

Operation: `checker_run` (zustandsaendernd, drift-gesperrt).

### `sse_click`

**[Fallback] Element ausloesen**

[Fallback] Spezialwerkzeuge bevorzugen; nur fuer sonst nicht abgedeckte Controls frisch gebunden verwenden.

Operation: `click` (destruktiv, drift-gesperrt).

### `sse_click_point`

**[Fallback] Element wirklich anklicken**

[Fallback] Nur bei belegter Luecke spezialisierter Navigation oder Aktivierung verwenden; sse_goto beziehungsweise sse_click bevorzugen.

Operation: `click_point` (destruktiv, drift-gesperrt).

### `sse_close`

**Programm beenden**

Beendet das Programm nur nach einem ausdruecklichen menschlichen Auftrag zum Schliessen.

Operation: `close` (Aufraeumen).

### `sse_collect`

**Erklaerung segmentweise erfassen**

Kontrollierter, auf hoechstens 5 Seiten begrenzter Diagnose-Snapshot ab der aktuellen Seite.

Operation: `collect` (zustandsaendernd).

### `sse_combo_options`

**Dropdown-Optionen sicher lesen**

Liest den aktuellen Wert und die Optionen genau eines Dropdowns ohne Auswahl.

Operation: `combo_options` (zustandsaendernd).

### `sse_combo_select`

**Dropdown-Option verifiziert waehlen**

AENDERT STEUERDATEN.

Operation: `combo_select` (destruktiv, drift-gesperrt).

### `sse_desktop_start`

**Programm unsichtbar starten**

Startet die SteuerSparErklaerung auf einem EIGENEN, unsichtbaren Windows-Desktop.

Operation: `desktop_start` (zustandsaendernd).

### `sse_desktop_status`

**Laeuft die Instanz versteckt?**

Prueft die markierte eigene PID und meldet auch eine veraltete oder unvollstaendige Desktop-Marke.

Operation: `desktop_status` (zustandsaendernd).

### `sse_desktop_stop`

**Unsichtbare Instanz beenden**

Beendet die Instanz auf dem versteckten Desktop und raeumt ihn auf.

Operation: `desktop_stop` (Aufraeumen).

### `sse_dialog_answer`

**Dialog sicher beantworten**

Beantwortet genau einen zuvor gelesenen Dialog.

Operation: `dialog_answer` (destruktiv, drift-gesperrt).

### `sse_dialog_list`

**Dialoge sicher lesen**

Listet alle SSE-Fenster, klassifiziert native und Qt-Dialoge und liefert Texte, erlaubte Antwortschaltflaechen sowie einen SHA256-Fingerprint.

Operation: `dialog_list` (lesend).

### `sse_dismiss`

**Warnfenster schliessen**

Schliesst nur bekannte kompakte, nicht-modale Fenster: Steuer-Spar-Tipps, Werte-Info und Schatten-Popups.

Operation: `dismiss` (Aufraeumen).

### `sse_export_csv`

**CSV-Export ausloesen**

Loest 'Datei > Export fuer das Finanzamt (CSV-Dateien)' aus.

Operation: `export_csv` (zustandsaendernd).

### `sse_file_dialog_select`

**Datei oder Ordner im offenen Windows-Dialog sicher waehlen**

Bedient genau einen bereits offenen nativen Oeffnen-, Speichern- oder Ordnerauswahl-Dialog.

Operation: `file_dialog_select` (destruktiv, drift-gesperrt).

### `sse_fill_fields`

**Mehrere bekannte Felder gemeinsam befuellen**

Befuellt ein bis 20 katalogisierte pageId/fieldId-Felder derselben bereits geoeffneten Seite gemeinsam ueber Qt oder in einem Worker.

Operation: `fill_fields` (destruktiv, drift-gesperrt).

### `sse_find`

**Element suchen**

Sucht Bedienelemente.

Operation: `find` (lesend).

### `sse_get_value`

**Feldwert lesen**

Liest den Inhalt genau eines Eingabefeldes samt Schreibschutz-Kennzeichen.

Operation: `get_value` (lesend).

### `sse_goto`

**Seite ansteuern**

Navigiert über pageId oder Überschrift und unterscheidet mit Qt gleichnamige Ziele über navigationPath.

Operation: `goto` (zustandsaendernd, drift-gesperrt).

### `sse_health`

**Zustand pruefen**

Prueft, ob die SteuerSparErklaerung laeuft und ansprechbar ist.

Operation: `health` (lesend).

### `sse_help`

**Hilfespalte lesen**

Liest die rechte Spalte: Eingabehilfe, Steuertipps und Prueferhinweise zur aktuellen Seite.

Operation: `help` (lesend).

### `sse_instances`

**Offene Steuerfaelle unterscheiden**

Nennt jeden offenen Steuerfall mit Fenster-ID, Falldatei, Falltyp (z.

Operation: `instances` (lesend).

### `sse_launch`

**Programm starten**

Startet die SteuerSparErklaerung, optional direkt mit einer Falldatei.

Operation: `launch` (zustandsaendernd).

### `sse_list_cases`

**Steuerfaelle auflisten**

Listet die Falldateien eines Ordners und liest ihren Klartext-Kopf: Modul, Jahr, Steuernummer, und vor allem ElsterTransferTime - daran erkennt man OHNE das Programm zu oeffnen, ob eine Erklaerung bereits ans Finanzamt uebermittelt wurde.

Operation: `list_cases` (lesend).

### `sse_make_working_copy`

**Verifizierte Kopie einer Steuerfalldatei**

Erstellt eine neue, bytegleiche Kopie einer Steuerfalldatei ohne UI, Tastatur oder Dialog.

Operation: `make_working_copy` (zustandsaendernd).

### `sse_menu`

**[Fallback] Menue oeffnen und lesen**

[Fallback] Nur wenn keine passende Spezialoperation existiert, etwa fuer einen sonst nicht abgedeckten Menuebefehl.

Operation: `menu` (zustandsaendernd).

### `sse_menu_click`

**[Fallback] Menueeintrag ausloesen**

[Fallback] Nur fuer einen nicht durch ein Spezialwerkzeug abgedeckten Befehl mit frischem Menue-Readback.

Operation: `menu_click` (destruktiv, drift-gesperrt).

### `sse_menu_close`

**Menue sicher schliessen**

Schliesst ein offenes Menue ueber dessen ExpandCollapsePattern und prueft, dass keine Popup-/Schattenfenster mehr vorhanden sind.

Operation: `menu_close` (Aufraeumen).

### `sse_page`

**Seite vollstaendig erfassen**

DAS HAUPTWERKZEUG.

Operation: `page` (lesend).

### `sse_page_objects`

**Bekannte SSE-Seiten und Felder lesen**

Liest den versionierten Page-Object-Katalog mit stabilen Seiten-, Fenster- und Feld-IDs.

Operation: `page_objects` (lesend).

### `sse_page_state`

**Bekannte Seite schnell und versionsfest lesen**

Liest eine katalogisierte Seite ueber exakte relative AutomationIds statt einer freien Volltextsuche.

Operation: `known_page_state` (lesend).

### `sse_position_create`

**Einnahmenposition anlegen**

Legt auf 'Erlöse Lieferungen/Leistungen' genau eine leere Einnahmenposition mit 19 % an.

Operation: `position_create` (destruktiv, drift-gesperrt).

### `sse_positions`

**Positionen auflisten**

Listet Positionen auf der vollstaendig gelesenen Uebersicht 'Erloese Lieferungen/Leistungen' oder 'Betriebsausgaben: Eigene Positionen'.

Operation: `positions` (lesend).

### `sse_preflight`

**Installation und Laufzeit in einem Schritt pruefen**

Fuehrt vor der ersten fachlichen Arbeit genau einmal die drei read-only Pruefungen sse_workspace_status, sse_product_info und sse_health in dieser Reihenfolge aus.

Setzt sich zusammen aus: `workspace_status`, `product_info`, `health`.

### `sse_product_info`

**Aktive SSE-Produktgrenze pruefen**

Liest die erwartete Steuerjahres-/Engine-Identitaet des von der API konfigurierten Produktprofils, prueft die installierte Standarddatei und listet laufende verifizierte bzw.

Operation: `product_info` (lesend).

### `sse_read_full`

**Seite vollstaendig lesen (mit Rollen)**

Liest eine LANGE Seite vollstaendig: rollt den Inhaltsbereich stufenweise durch und fuegt die Ergebnisse zusammen.

Operation: `read_full` (lesend).

### `sse_read_page`

**Seite lesen**

Liest die aktuell angezeigte Eingabeseite als Zeilen 'Beschriftung = Wert'.

Operation: `read_page` (lesend).

### `sse_read_table`

**[Fallback] Sichtbaren Tabellenausschnitt lesen**

[Fallback] Kompatible sichtbare Teilansicht; fuer einen Tabellenbestand sse_table_read bevorzugen.

Operation: `read_table` (lesend).

### `sse_receipt_manager_action`

**BelegManager-Navigation (gesperrt)**

Dieses Werkzeug ist im aktuellen Hintergrundbetrieb gesperrt, weil sein verifizierter BelegManager-Weg das sichtbare Fenster oder globale physische Eingabe benoetigt.

Operation: `receipt_manager_action` (zustandsaendernd, drift-gesperrt).

### `sse_receipt_manager_bulk_upsert`

**Belege gesammelt importieren (gesperrt)**

Dieses Werkzeug ist im aktuellen Hintergrundbetrieb gesperrt, weil sein verifizierter BelegManager-Weg das sichtbare Fenster oder globale physische Eingabe benoetigt.

Operation: `receipt_manager_bulk_upsert` (destruktiv, drift-gesperrt).

### `sse_receipt_manager_classification_options`

**BelegManager-Klassifikation waehlen (gesperrt)**

Dieses Werkzeug ist im aktuellen Hintergrundbetrieb gesperrt, weil sein verifizierter BelegManager-Weg das sichtbare Fenster oder globale physische Eingabe benoetigt.

Operation: `receipt_manager_classification_options` (zustandsaendernd, drift-gesperrt).

### `sse_receipt_manager_classify`

**Beleg klassifizieren (gesperrt)**

Dieses Werkzeug ist im aktuellen Hintergrundbetrieb gesperrt, weil sein verifizierter BelegManager-Weg das sichtbare Fenster oder globale physische Eingabe benoetigt.

Operation: `receipt_manager_classify` (destruktiv, drift-gesperrt).

### `sse_receipt_manager_delete`

**Beleg loeschen (gesperrt)**

Dieses Werkzeug ist im aktuellen Hintergrundbetrieb gesperrt, weil sein verifizierter BelegManager-Weg das sichtbare Fenster oder globale physische Eingabe benoetigt.

Operation: `receipt_manager_delete` (destruktiv, drift-gesperrt).

### `sse_receipt_manager_import`

**Belegdatei importieren (gesperrt)**

Dieses Werkzeug ist im aktuellen Hintergrundbetrieb gesperrt, weil sein verifizierter BelegManager-Weg das sichtbare Fenster oder globale physische Eingabe benoetigt.

Operation: `receipt_manager_import` (destruktiv, drift-gesperrt).

### `sse_receipt_manager_link`

**Beleg mit Steuerseite verknuepfen (gesperrt)**

Dieses Werkzeug ist im aktuellen Hintergrundbetrieb gesperrt, weil sein verifizierter BelegManager-Weg das sichtbare Fenster oder globale physische Eingabe benoetigt.

Operation: `receipt_manager_link` (destruktiv, drift-gesperrt).

### `sse_receipt_manager_list`

**Belege strukturiert lesen**

Liest die bereits geoeffnete BelegManager-Listenansicht ohne Klick und ohne Fokuswechsel.

Operation: `receipt_manager_list` (lesend).

### `sse_receipt_manager_read`

**Belegdetails auswaehlen (gesperrt)**

Dieses Werkzeug ist im aktuellen Hintergrundbetrieb gesperrt, weil sein verifizierter BelegManager-Weg das sichtbare Fenster oder globale physische Eingabe benoetigt.

Operation: `receipt_manager_read` (zustandsaendernd, drift-gesperrt).

### `sse_receipt_manager_update`

**Belegfelder befuellen (gesperrt)**

Dieses Werkzeug ist im aktuellen Hintergrundbetrieb gesperrt, weil sein verifizierter BelegManager-Weg das sichtbare Fenster oder globale physische Eingabe benoetigt.

Operation: `receipt_manager_update` (destruktiv, drift-gesperrt).

### `sse_result_details`

**Steuerergebnis und Auswirkungen lesen**

Liest die ausklappbare Ergebnisanzeige rechts unten als strukturierte Qt-Tabelle: Nachzahlung/Erstattung, Einkuenfte, Vorsorgeaufwendungen, Steuer, Soli, Steuersatz und weitere konfigurierte Werte.

Operation: `result_details` (lesend).

### `sse_run_scenario`

**SSE-Szenario reproduzierbar ausfuehren**

Fuehrt eine versionierte JSON-Szenariodatei aus dem API-Arbeitsbereich seriell aus.

Operation: `scenario_run` (destruktiv).

### `sse_save`

**Steuerfall sicher speichern**

Speichert nur den bereits geoeffneten, referenzierten Steuerfall.

Operation: `save` (destruktiv, drift-gesperrt).

### `sse_save_as`

**Steuerfall sicher speichern unter**

Oeffnet den echten SSE-Dialog 'Speichern unter...' ueber das exakt gebundene Datei-Menue, setzt den Zielpfad ueber UI Automation und prueft anschliessend Zieldatei, SHA256 und Fenstertitel.

Operation: `save_as` (destruktiv, drift-gesperrt).

### `sse_screenshot`

**[Diagnose] Bildschirmfoto**

[Diagnose] Nur fuer eine konkrete Darstellungsfrage oder einen Diagnoseauftrag; strukturierte Lesungen zuerst verwenden.

Operation: `screenshot` (zustandsaendernd).

### `sse_scroll`

**[Fallback] Scrollen**

[Fallback] Scrollt zu einem Element oder zeigt mit Qt einen Navigationspfad ohne Seitenwechsel an.

Operation: `scroll` (zustandsaendernd).

### `sse_scroll_page`

**[Fallback] Inhaltsbereich rollen**

[Fallback] Nur bei konkret benoetigter manueller Seitensicht; strukturierte Lesung oder sse_read_full bevorzugen.

Operation: `scroll_page` (zustandsaendernd).

### `sse_set_value`

**[Fallback] Globales Suchfeld setzen und pruefen**

[Fallback] Setzt oder leert nur das steuerneutrale globale SSE-Suchfeld.

Operation: `set_value` (zustandsaendernd, drift-gesperrt).

### `sse_snapshot`

**Elementbaum**

Vollstaendiger Elementbaum des Fensters (schneller UIA-Bulk-Cache mit explizitem TreeWalker-Fallback).

Operation: `snapshot` (lesend).

### `sse_snapshot_compare`

**[Diagnose] Bulk-Snapshot gegen sicheren Altpfad vergleichen**

[Diagnose] Nur zur gezielten Untersuchung einer Provider-/Darstellungsgrenze, nicht als routinemaessiger Readback.

Operation: `snapshot_compare` (lesend).

### `sse_subpages`

**Unterseiten auflisten**

Listet die weiterfuehrenden Schalter der Seite ('Erfassen', 'Bearbeiten', 'Position erfassen' ...) samt der Beschriftung links davon - also wozu jeder fuehrt.

Operation: `subpages` (lesend).

### `sse_table_add`

**Tabellenzeile anlegen**

Legt eine neue Tabellenzeile als gepruefte Transaktion an.

Operation: `table_add` (destruktiv, drift-gesperrt).

### `sse_table_add_rows`

**Mehrere Tabellenzeilen in einem Auftrag anlegen**

Legt 1 bis 50 Zeilen an.

Operation: `table_add_rows` (destruktiv, drift-gesperrt).

### `sse_table_delete`

**Tabellenzeile loeschen**

Loescht genau eine Tabellenzeile.

Operation: `table_delete` (destruktiv, drift-gesperrt).

### `sse_table_read`

**Tabellenbestand passiv lesen**

Bevorzugter Tabellenleser.

Operation: `table_read` (zustandsaendernd).

### `sse_table_update`

**Sichtbare Tabellenzeile sicher aktualisieren**

Bindet die Zeile ueber einen Zelltext, auch auf dem versteckten Desktop.

Operation: `table_update` (destruktiv, drift-gesperrt).

### `sse_tax_knowledge_search`

**Steuerwissen nachschlagen**

Schlaegt einen Begriff im Steuerwissen nach und gibt Textabschnitte und Verweise zurueck.

Operation: `tax_knowledge_search` (zustandsaendernd).

### `sse_toggle`

**Checkbox transaktional setzen**

Setzt genau eine Checkbox auf einen erwarteten booleschen Zustand.

Operation: `toggle` (destruktiv, drift-gesperrt).

### `sse_tree_scroll`

**[Fallback] Navigationsbaum kontrolliert rollen**

[Fallback] Zuerst sse_goto verwenden.

Operation: `tree_scroll` (zustandsaendernd).

### `sse_tree_top`

**[Fallback] Navigationsbaum nach oben rollen**

[Fallback] Zuerst sse_goto verwenden.

Operation: `tree_top` (zustandsaendernd).

### `sse_ui_state`

**Lagebeurteilung**

Schneller, konsistenter Read-only-Snapshot fuer die laufende SSE-Instanz.

Operation: `ui_state` (lesend).

### `sse_ustva_change_value`

**UStVA-Wert aendern und pruefen**

AENDERT STEUERDATEN.

Operation: `ustva_change_value` (destruktiv, drift-gesperrt).

### `sse_ustva_open_section`

**Eindeutigen UStVA-Unterbereich oeffnen**

Navigiert von der UStVA-Uebersicht zu §13b, Vorsteuer, Kleinunternehmer-Angaben, steuerfreien oder nicht steuerbaren Umsaetzen.

Operation: `ustva_open_section` (zustandsaendernd, drift-gesperrt).

### `sse_ustva_read`

**Umsatzsteuer-Voranmeldung strukturiert lesen**

Liest die UStVA-Uebersicht sowie die gebundenen §13b- und Vorsteuer-Detailseiten 2025/2026 als stabile Fachstruktur: Zeitraum, Kennzeichen, Bemessungsgrundlagen, Steuerbetraege, Vorsteuer, Zahllast/Erstattung und Herkunft der Uebersichtswerte.

Operation: `ustva_read` (lesend).

### `sse_ustva_select_period`

**UStVA-Zeitraum sicher auswaehlen**

AENDERT STEUERDATEN.

Operation: `ustva_select_period` (destruktiv, drift-gesperrt).

### `sse_ustva_set_flag`

**UStVA-Kennzeichen sicher setzen**

AENDERT STEUERDATEN.

Operation: `ustva_set_flag` (destruktiv, drift-gesperrt).

### `sse_vast_apply`

**VaSt-Zuordnungsplan übernehmen**

Übernimmt genau den zuvor vollständig gelesenen VaSt-Zuordnungsplan in den offenen Steuerfall.

Operation: `vast_apply` (destruktiv, drift-gesperrt).

### `sse_vast_dialog_read`

**VaSt-Zuordnungen sicher lesen**

Liest den offiziellen Dialog 'Daten der vorausgefüllten Steuererklärung' als sieben bzw.

Operation: `vast_dialog_read` (lesend).

### `sse_vast_mapping_options`

**VaSt-Zuordnungsziele lesen**

Öffnet nur das Dropdown einer exakt gebundenen VaSt-Zeile, liest dessen Ziele aus dem sichtbaren Qt-Popup und schließt es ausschließlich nach bestätigtem Popup per Escape.

Operation: `vast_mapping_options` (lesend).

### `sse_vast_mapping_select`

**Eine VaSt-Zuordnung ändern**

Wählt genau ein zuvor gelesenes lokales Ziel für eine FA-Bescheinigung.

Operation: `vast_mapping_select` (destruktiv, drift-gesperrt).

### `sse_vast_row_details`

**Eine VaSt-Bescheinigung lesen**

Klappt genau eine durch certificate+occurrence adressierte VaSt-Zeile kurz auf, liest die FA-Werte strukturiert mit OCR-Rückfall und stellt anschließend denselben mappingFingerprint und Aufklappzustand wieder her.

Operation: `vast_row_details` (lesend).

### `sse_vast_row_set_expanded`

**VaSt-Zeile kontrolliert auf- oder zuklappen**

Ändert nur den Ansichtszustand einer exakt fingerprintgebundenen VaSt-Zeile.

Operation: `vast_row_set_expanded` (zustandsaendernd, drift-gesperrt).

### `sse_verify`

**Sollwerte abgleichen**

Vergleicht erwartete Werte gegen einen exakt SHA256-gebundenen sse_collect-JSON-Stand und meldet jede Abweichung mit Soll, Ist und Differenz.

Operation: `verify` (lesend).

### `sse_warning_popup_read`

**Automatische Pruefhinweise lesen**

Liest das offene Qt-Fenster 'Die Pruefung hat ergeben ...'.

Operation: `warning_popup_read` (lesend).

### `sse_window_close`

**Nebenfenster sicher schliessen**

Schliesst nur ein im Produktprofil freigegebenes nicht-modales Hilfe- oder Ergebnisfenster.

Operation: `window_close` (Aufraeumen).

### `sse_window_restore`

**Minimiertes Hauptfenster sicher wiederherstellen**

Stellt ausschliesslich ein von sse_windows frisch gelesenes, verifiziertes SSE-Hauptfenster aus dem minimierten Zustand wieder her.

Operation: `window_restore` (zustandsaendernd).

### `sse_windows`

**Fenster auflisten**

Listet alle sichtbaren Fenster des aktiven, verifizierten SSE-Produktprofils oder des SteuertippsCenters samt Groesse und Haenge-Status.

Operation: `windows` (lesend).

### `sse_workspace_files`

**SSE-Arbeitsdateien auflisten**

Listet maschinenneutrale Dateireferenzen, Groesse und SHA256 in einem konfigurierten API-Ressourcenbereich.

Operation: `workspace_file_list` (lesend).

### `sse_workspace_read_text`

**SSE-Textdatei lesen**

Liest UTF-8-Text, SSE-Briefe im RTF-Format oder eine gescannte PDF-Seite mit lokaler Windows-OCR.

Operation: `workspace_file_read_text` (lesend).

### `sse_workspace_status`

**SSE-Arbeitsbereich pruefen**

Prueft ueber die API, ob Arbeits-/Ergebnisbereich, Fallordner und optionaler SSE-Programmpfad eingerichtet sind.

Operation: `workspace_status` (lesend).

### `sse_workspace_write_text`

**SSE-Textdatei sicher schreiben**

Schreibt hoechstens 1 MiB UTF-8-Text exklusiv in eine neue relative Dateireferenz.

Operation: `workspace_file_write_text` (zustandsaendernd).

## Serveranweisung

Der MCP-Server gibt Clients diese Anweisung mit:

> Diese Tools steuern eine lokal installierte SteuerSparErklaerung unter Windows.
> Als ersten fachlichen Tool-Aufruf sse_preflight verwenden und
> dessen Blocker befolgen. Nur bei ready=true danach mit sse_instances den Arbeitsfall binden.
>
> Werkzeugwahl: Standard vor Fallback vor Diagnose:
> - Strukturierte Lesungen und verifizierte Spezialtransaktionen bevorzugen:
>   sse_page_state, sse_read_page, sse_get_value, sse_goto, sse_change_known_field,
>   sse_change_field, sse_fill_fields, Tabellen-, Checkbox-, Dropdown- und Fachwerkzeuge.
>   sse_snapshot und sse_find bleiben normale lesende Entdeckung fuer unbekannte Controls.
> - sse_table_read setzt bei fehlendem noKeys im MCP noKeys:true: native Modelllesung
>   bevorzugen. Standard-UIA liefert damit nur sichtbare Zeilen; fuer den vollstaendigen
>   passiven UIA-Bestand readMode:'grid' ausdruecklich waehlen. Vollstaendigkeit beachten.
>   noKeys:false ist ein langsamer expliziter Kompatibilitaets-/Diagnosemodus, nur bei
>   belegter fehlender passiver Vollstaendigkeit, nachweislich benoetigter UIA-Schreibposition
>   oder gezielter GUI-Diagnose einsetzen. Ein voller Lauf zeigt nur das Tabellenende,
>   nicht eine beliebige Zielzeile; vor dem Schreiben Ziel und Vorwerte frisch pruefen.
>   Nicht vor Tabellenmutationen pauschal alle Zeilen mit dem Cursor durchlaufen.
> - [Fallback]-Werkzeuge nur selten nutzen, wenn eine konkret benoetigte Faehigkeit
>   durch kein passendes Spezialwerkzeug abgedeckt ist. Frische Bindung und Readback
>   bleiben Pflicht. sse_click pattern='select' ist die unterstuetzte RadioButton-
>   Transaktion; sse_set_value bleibt ausschliesslich das globale Suchfeld.
>   sse_read_table ist nur eine sichtbare Teilansicht, kein vollstaendiges Inventar.
> - [Diagnose]-Werkzeuge nur fuer eine konkrete Untersuchung oder einen Diagnoseauftrag.
> - Ein Fehler ist keine Erlaubnis fuer einen anderen Schreibweg: bei outcomeUnknown,
>   ungeklaerter mutationAttempted, Recovery, Transport-/Readbackfehlern, Interferenz,
>   veralteter Bindung, Hash-/Dialog- oder Guardablehnung stoppen und lesend abgleichen.
>   Kein blinder Wiederholungsversuch und kein automatischer Backendwechsel.
>   Selektoren, RID oder selectorNamespace nicht zur Umgehung einer Ablehnung austauschen.
>   sse_capabilities beschreibt die Gruppen und ihre erlaubten Einsatzbedingungen.
>
> Eingaben des Menschen waehrend eines Aufrufs:
> - Werkzeuge mit der Marke [Eingabepause] holen das Programmfenster nach vorn und
>   bedienen es mit Zeiger und Tasten oder ueberwachen fremde Eingaben. Solange so
>   ein Aufruf laeuft, darf der Mensch Maus und Tastatur nicht benutzen. Vor dem
>   ersten solchen Aufruf einer Aufgabe darauf hinweisen. Werkzeuge ohne Marke
>   stoeren seine Arbeit nicht.
> - Fuer sse_table_add, sse_table_add_rows, sse_table_update und sse_table_delete
>   bei laufender Arbeit des Menschen focuslessOnly:true setzen.
>   Der Aufruf verwendet den fokusfreien Qt-Pfad oder endet vor dem Worker.
> - Der Worker fuer sse_table_add_rows holt das Fenster nach vorn, sendet aber keine Eingabe und
>   ueberwacht keine: Eine Mausbewegung stoert nicht, Tasten des Menschen wuerden
>   aber im Programm landen. Ob alles wie beauftragt steht, entscheidet der
>   Tabellenzustand vor und nach dem Schreiben. Weicht er ab, frisch nachlesen und
>   den Menschen fragen, ob er selbst etwas geaendert hat; nicht wiederholen.
> - kind 'interference' heisst: Eine Eingabe oder ein Fensterwechsel hat den
>   Auftrag gestoppt. Den Menschen um Eingabepause bitten. Nur bei retryable:true
>   ist der gemeldete Zustand belegt (resultingState, completedCount, sumAfter);
>   dann den fehlenden Teil mit diesen Werten erneut anfordern. Sonst zuerst
>   lesend abgleichen. sse_capabilities nennt je Operation
>   operationPolicy.<operation>.userInput.
>
> Auftrag, Originalfall und technische Grenzen:
> - Niemals ueber ELSTER senden, uebermitteln, bestaetigen oder abschliessen.
> - Der Originalfall ist der normale Arbeitsfall. Ein Uebermittlungsvermerk allein
>   ist keine Schreibsperre: Eine Gewinn-Erfassung wird fuer weitere Zeitraeume
>   im selben Fall fortgefuehrt. Ausdruecklich beauftragte Aenderungen und
>   Speichern mit sse_save sind auch im Original erlaubt. Einen bereits
>   uebermittelten Zielzeitraum nur auf ausdruecklichen Korrekturauftrag aendern.
>   Keine Arbeits-/Korrekturkopie als Voraussetzung fuer Originalarbeit verlangen.
>   Falldateien nicht ausserhalb der Anwendung binaer ueberschreiben und nicht
>   ungefragt loeschen, umbenennen oder verschieben.
> - Eine klare Freigabe gilt fuer alle beauftragten Teilschritte und bleibt in
>   der laufenden Aufgabe gueltig. Nicht erneut bestaetigen lassen; nur fehlende
>   wesentliche Entscheidungen oder Erweiterungen des Auftrags klaeren.
> - Ist genau ein Steuerfall bereits offen, ist er der Arbeitsfall. Nicht still
>   eine Arbeits-/Korrekturkopie erzeugen oder oeffnen, keinen anderen Fall
>   starten und den offenen Fall nicht ungefragt speichern oder schliessen.
> - Vor der ersten Aenderung oder einer UI-Navigation, die den Fall dirty machen
>   kann, den aktuellen Dateihash lesen und mit sse_make_working_copy genau eine
>   hashverifizierte Sicherung nach backups: erzeugen. Dieselbe Sicherung fuer
>   denselben Fall und unveraenderten Dateihash in der laufenden Aufgabe
>   wiederverwenden; nicht vor jedem Tool-Aufruf neu sichern. Nur nach einem
>   bestaetigten Speichern mit geaendertem Disk-Hash vor der naechsten Aenderung
>   den neuen Dateistand sichern; noChanges=true bei gleichem Hash behaelt die
>   bisherige Sicherung. Eine backups:-Sicherung niemals oeffnen.
> - Aendern erlaubt kein Speichern. Ein Auftrag wie 'aendern und speichern'
>   erlaubt beides ohne zweite Bestaetigung. sse_save nur nach ausdruecklichem
>   Auftrag zum Speichern; sse_save_as oder eine cases:-Kopie nur, wenn der Mensch genau eine
>   neue Datei/Kopie verlangt. Muss fuer einen anderen Fall gewechselt werden und
>   der offene Fall ist ungespeichert, eine noch fehlende Entscheidung klaeren; nie still
>   speichern, verwerfen, schliessen oder wechseln.
> - Erfolg erst nach Readback behaupten; ein Exitcode genuegt nicht.
>
> Wenn du dem Menschen fachliche Ergebnisse mitteilst:
> - Belege strittige oder betragsrelevante Punkte an offiziellen deutschen
>   Quellen, sofern dir Websuche zur Verfuegung steht. Ohne Webzugriff erklaere
>   die steuerfachliche Bewertung ausdruecklich fuer unterblieben.
>   Rangfolge: Gesetz (gesetze-im-internet.de), dann BMF-Schreiben
>   (bundesfinanzministerium.de; aeltere nur noch im Bundessteuerblatt,
>   bstbl.de), dann amtliche Anleitungen (formulare-bfinv.de, elster.de),
>   dann BFH (bundesfinanzhof.de), dazu bzst.de fuer Belegabruf und
>   Auslandsfaelle. Ratgeberseiten und Foren sind keine Belegstellen.
>   Pruefe immer, ob die Fundstelle zum Veranlagungszeitraum des Falls passt.
> - Die Steuertipps im Programm (sse_help, rechte Spalte) und das
>   Steuertipps-Center geben die Auffassung des Herstellers fuer dieses
>   Produktjahr wieder. Guter Einstieg und guter Hinweis, wo etwas hingehoert
>   - aber keine Rechtsquelle. Vor der Websuche lohnt trotzdem der Blick
>   dorthin: schneller und sicher zum Falljahr passend.
> - Sag Unsicherheit offen, statt zu raten.
> - Nenne bei jeder fachlichen Aussage beides: dass dies keine Steuerberatung
>   im Sinne des Steuerberatungsgesetzes ist und keine ersetzt, und dass
>   KI-Aussagen Fehler enthalten koennen und vor der Abgabe zu pruefen sind.
>
> Den vollstaendigen sicheren Ablauf beschreibt der Skill
> steuer-spar-erklaerung. Ist er verfuegbar, folge ihm.
