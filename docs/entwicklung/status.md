# Statustafel: alles, was es gibt, mit Stand

Diese Tafel ordnet bekannte Produktfähigkeiten ein. Die
[Native-Matrix](../NATIVE-COVERAGE.md) führt zusätzlich jede API-Operation mit
ihrem Qt-DLL- und funktionalen Live-Stand. „Fertig“ in dieser Tafel bedeutet
keine native Umsetzung und keine garantierte Laufzeit.

**Produktbezug:** SSE `31.0.2.0` / `[31.31]`.
Diese Tafel wird von Hand gepflegt. Die [API-Referenz](../API-REFERENZ.md)
wird aus dem aktuellen Build, Katalog und Abdeckungsledger erzeugt; ihr
Generatorvergleich erkennt Abweichungen. Sie beschreibt vorhandene
Operationen, nicht alle noch fehlenden Produktfähigkeiten.

## Legende

| Zeichen | Bedeutung |
| --- | --- |
| **fertig** | live belegt, im Ergebnisvertrag, in der Suite |
| **teils** | erreichbar, aber eingeschraenkt - Detail steht in der Zeile |
| **offen** | keine Operation, kein Profil |
| **zu** | bewusst dauerhaft geschlossen, keine Luecke |

## Die grossen Zahlen

| | Produkt | Bei uns |
| --- | --- | --- |
| Module (Fallarten) | 7 | Teilabdeckung siehe Modulübersicht; keine vollständige Modulfreigabe |
| Seiten (`.dialog`-Dateien) | 672 | generische Lese-/Schreibmechanismen, kein Vollnachweis für alle Seiten; 22 katalogisiert – siehe unten |
| Menueeintraege | 64 | 11 fertig, 9 teils, 4 zu |
| Formularvorlagen (`.frb`) | 994 | 0 |
| Operationen | – | 107: 101 funktional live belegt, 6 nur Fehlerpfad, 0 live ungetestet; historisch aggregiert |
| Direkte Qt-DLL-Handler | – | Ausführungsweg und Grenzen je Operation in der [Native-Matrix](../NATIVE-COVERAGE.md) |
| MCP-Werkzeuge | – | 109: 107 direkte, 1 Komposition, 1 API-Lebenszykluswerkzeug |

Die Qt-Brücke unterstützt ausgewählte Lese- und Navigationswege, Prüferkarten,
Feld- und Tabellenänderungen sowie Speichern mit Pfad- und Hashnachweis.
Der externe Windows-Helfer desselben Pakets übernimmt auch Produkt- und
Fensterprüfungen sowie den Prozesslebenszyklus. Das separate Paket erfordert
`qtNativeRuntime`. Die C#-Bibliothek `sse-native.dll` gehört zum Worker.

## Was „22 katalogisierte Seiten" wirklich heisst

Diese Zahl wird leicht falsch gelesen. Der Seitenkatalog ist **keine
Zugangsschranke**, sondern eine Bequemlichkeits- und Sicherheitsschicht.

Von den 107 Operationen brauchen genau **zwei** einen Katalogeintrag:

| Operation | warum |
| --- | --- |
| `fill_fields` | plant Feldänderungen über `pageId` und `fieldId` und versucht bei Fehlern, eigene abgeschlossene Schritte bestmöglich zurückzusetzen; unbekannte Ausgänge bleiben abgleichpflichtig |
| `known_page_state` | vergleicht gegen einen hinterlegten Sollzustand |

Die folgenden Mechanismen brauchen keinen Seitenkatalogeintrag; ihre
praktische Reichweite bleibt vom tatsächlichen Zielzustand abhängig:

- **Lesen** ist durchgehend generisch: `page`, `read_page`, `table_read`,
  `positions`, `collect`, `snapshot`.
- **Schreiben** geht auch ohne Katalog: `tracked_set_value` nimmt statt
  `pageId`/`fieldId` auch `name`, `aid` oder `rid` - der Aufrufer liefert dann
  Erwartungswerte und Seitenueberschrift selbst und traegt die Verantwortung
  fuer die Bindung.
- **Tabellen** kennen gar keine `pageId`: `table_add`, `table_update` und
  `table_delete` binden ueber `expectedPage` als Zeichenkette.

Für Schreibwege gelten die jeweilige Vordergrundfreigabe und Zielbindung.
Auf einem inaktiven Desktop erlaubt der Worker nur ausdrücklich profilierte
Wege ohne Vordergrundbedienung; ansonsten stoppt er mit `hidden-desktop`.
`goto` besitzt einen Workerweg über die Programmsuche und einen optionalen
Qt-Pfad. Daraus folgt keine Erreichbarkeit aller Produktseiten. Katalogisierte
Ziele und tatsächlich belegte Navigationsfolgen sind getrennt zu prüfen.

Ein Katalogeintrag bringt also: benannte, stabile `pageId`/`fieldId` statt
selbst gebauter Selektoren, hinterlegte Beschriftung, Wertart und Ueberschrift,
Zustandsvergleiche und den geplanten Mehrfeld-Schreibweg mit Rollback.

`set_value` ist die eine Ausnahme in die andere Richtung: absichtlich auf das
globale Suchfeld beschraenkt, weil ein direkter Schreibzugriff Qt-Commit,
Ergebnis-Diff und Seitenobjekte umgehen wuerde.

### Belegt in einer gemeinsamen Reise

Jedes Seitenobjekt einzeln zu belegen genügt nicht: Der Live-Sweep muss die
katalogisierten Seiten auch nacheinander ansteuern und ihre Felder lesen.
Ein erforderliches Zwischenziel steht im jeweiligen `reachedBy`.
Die aktuelle Abdeckung ergibt sich aus den Profilen und dem
maschinenlesbaren Verifikationsstand.

## Module

| Modul | Endung | Rubriken | Stand | Weg |
| --- | --- | --- | --- | --- |
| Einkommensteuer | `.ESt2025` | 9 | **teils** – Hauptmodul der Live-Reisen, 13 Seitenobjekte | Seiten profilieren |
| Gewinnermittlung | `.Gew2025` | 15 | **teils** – 7 Seitenobjekte, UStVA ausgebaut, Jahreserklaerung angefangen | Seiten profilieren |
| Gewinn-Erfassung | `.GewErfass2026` | 12 | **teils** – 2 Seitenobjekte, live gefahren (`case_create`, Folgejahr-UStVA) | Seiten profilieren |
| Gesonderte Feststellung | `.GesondFest2025` | 11 | **offen** | Profil, dann Seiten |
| Lohnsteuer-Ermaessigung | `.Freib2026` | 14 | **offen** | Profil, dann Seiten |
| Prognose | `.EStProg2026` | 4 | **offen** | Profil, dann Seiten |
| Konsolidierte Umsatzsteuer | `.KonsUSt2025` | – | **offen** – laesst sich per Dateiargument gar nicht oeffnen („Ungueltiger Modus") | erst den Startweg klaeren |

Die 672 Seiten liegen in **einem** flachen Ordner, nicht je Modul getrennt; die
sieben Module sind sieben Datenmodelle ueber demselben Seitenvorrat. „Ein Modul
profilieren" ist deshalb keine sinnvolle Einheit - profiliert wird eine Seite.
Belege in der [Seitenlandkarte](seitenlandkarte.md).

## Fall und Datei

| Faehigkeit | Stand | Beleg / Detail |
| --- | --- | --- |
| Fall anlegen | **fertig** | `case_create` |
| Fall oeffnen | **fertig** | `launch`, Dateidialog ueber `file_dialog_select` |
| Zuletzt verwendete Dateien | **offen** | wir listen aus dem Dateisystem, nicht aus der Programmhistorie |
| Speichern / Speichern unter | **fertig** | `save`, `save_as`, `make_working_copy` |
| Fall schliessen | **fertig** | `close` |
| Falldatei hashen und binden | **fertig** | `case_hash`, `list_cases` |
| Sicherung, Archiv | **teils** | `backup_cases`, `archive_cases` arbeiten auf Dateiebene; die programmeigene Sicherungskopie ist etwas anderes |
| Passwortschutz | **offen** | Menue „Passwort setzen/aufheben…"; `setPassword`/`checkPassword` im Datenmodell |
| Autosave und Wiederherstellung | **zu** | nur die Rueckfrage wird beantwortet, und dort ausschliesslich `Nein` |
| Anonymisierter Export | **offen** | `writeAnonymizedDataFile` im Datenmodell; im Handbuch nicht genannt |

## Navigieren und Lesen

| Faehigkeit | Stand | Beleg / Detail |
| --- | --- | --- |
| Zu einer Seite navigieren | **fertig** | `goto` – Workerweg über Suche und Aktivierung oder optionaler gebundener Qt-Pfad; Grenzen je Ziel in der [Native-Matrix](../NATIVE-COVERAGE.md) |
| Seite lesen | **fertig** | `page`, `read_page`, `known_page_state`, `ui_state` |
| Tabellen lesen | **fertig** | `table_read`, `read_table` und `positions` lesen optional über Qt; `read_table` prüft dabei das Fensterinventar und führt offene Nebenfenster unter `ausgeschlosseneFenster` |
| Unterseiten finden | **fertig** | `subpages` – „Erfassen"-Verweise sind echte Schaltflaechen |
| Baum blaettern | **teils** | `tree_top`, `tree_scroll` – Aufzaehlen der Seiten geht darueber nicht |
| Suche als eigene Operation | **offen** | `goto` nutzt die Suche intern; es gibt keinen direkten Zugriff |
| Einzelwerte und Elemente lesen | **fertig** | `find`, `get_value`, `read_full`, `accessibility_probe` |
| Rollen und Bildschirmfoto | **fertig** | `scroll`, `scroll_page`, `screenshot` |
| Seitenkatalog abfragen | **fertig** | `page_objects` – gibt aus, welche Seiten und Felder benannt sind |
| Ansicht umschalten (Anlage, Formular, Darstellung) | **offen** | Menue Ansicht |

## Schreiben

| Faehigkeit | Stand | Beleg / Detail |
| --- | --- | --- |
| Felder schreiben | **fertig** | `tracked_set_value` über geprüfte Selektoren, `fill_fields` auf katalogisierten Seiten. Für beide gelten die [Qt-Feldprofile](../NATIVE-QT.md#profilierte-feldänderungen). `set_value` bleibt auf die globale Suche beschränkt. |
| Tabellenzeilen fuehren | **fertig** | `table_add`, `table_update`, `table_delete` |
| Auswahlfelder | **fertig** | `combo_options`, `combo_select`, `toggle` |
| Klicken | **fertig** | `click` kann gebundene Navigationsschaltflächen über Qt auslösen. Physische Klicks einschließlich `click_point` erfordern eine sichtbare Vordergrundbindung. |
| Rueckgaengig / Wiederherstellen | **offen** | es gibt kein Undo ueber die API |
| Zwischenablage | **offen** | Ausschneiden, Kopieren, Einfuegen |
| Erlaeuterung, Notiz | **offen** | Menue Bearbeiten |
| Beliebige Herstellerkommandos ins Datenmodell senden | **zu** | kein allgemeiner `WriteToDM`-Zugang; begrenzte Qt-Belegänderungen prüfen Commit und Readback gemäß [Native-Matrix](../NATIVE-COVERAGE.md) |

## Belege

| Faehigkeit | Stand | Beleg / Detail |
| --- | --- | --- |
| Belege auflisten | **fertig** | `receipt_manager_list` – der einzige fokuslose Weg |
| Lesen, Aendern, Klassifizieren, Importieren, Loeschen, Verknuepfen, Massenpflege | **teils** | `receipt_manager_*` – neun weitere registrierte Operationen sind im normalen API-/MCP-Betrieb mit `foreground-required-operation-disabled` gesperrt; vorhandene Qt-Implementierungen und interne Verifikation heben diese Sperre nicht auf |
| Belege entknuepfen | **teils** | `receipt_manager_link` unterstützt `linked: false`; im normalen API-/MCP-Betrieb wie Verknüpfen gesperrt |
| Belegempfehler und Checkliste | **offen** | gehoert zum Druckweg |

## Umsatzsteuer und Selbstaendige

| Faehigkeit | Stand | Beleg / Detail |
| --- | --- | --- |
| Umsatzsteuer-Voranmeldung | **fertig** | fuenf `ustva_*`-Operationen |
| Anlagevermoegen, Fahrzeugkosten | **teils** | Seitenobjekte vorhanden |
| Umsatzsteuer-Jahreserklaerung | **teils** | `gew.umsatzsteuer_jahreserklaerung` – die vier Schalter und die Null-Prozent-Zeilen. Die Betraege zu 19 und 7 Prozent rechnet SSE aus den Buchungen, solange der Schalter fuer manuelle Erfassung nicht gesetzt ist |
| Gewerbesteuererklaerung | **offen** | eigene Rubrik der Gewinnermittlung |
| Lohnsteuer-Anmeldung | **offen** | eigene Rubrik der Gewinn-Erfassung |
| Dauerfristverlaengerung | **offen** | vom Hersteller genannt |

## Pruefen

| Faehigkeit | Stand | Beleg / Detail |
| --- | --- | --- |
| Eingabepruefung | **fertig** | `check` |
| Steuerpruefer | **fertig** | sechs `checker_*`-Operationen |
| Ergebnis und Vergleich | **teils** | `result_details`, Fenster `resultComparison` profiliert |
| Steuer-Spar-Tipps | **teils** | Fenster `taxTips`: Lesen und exakt gebundenes Schließen |
| Sollwerte abgleichen | **fertig** | `verify`, `snapshot_compare` |
| Automatische Pruefhinweise | **fertig** | `warning_popup_read` |
| Sparpotenzial | **offen** | vermutet Teil des Ergebnisbereichs, nicht gemessen |
| Szenarien „Was waere wenn" | **offen** | **Namensfalle:** unser `scenario_run` ist ein Arbeitsbereichs-Skriptlauf, nicht diese Funktion |

## Bescheid

| Faehigkeit | Stand | Beleg / Detail |
| --- | --- | --- |
| Bescheiddaten abholen | **offen** | eigene Rubrik im Navigationsbaum |
| Steuerbescheidpruefung | **offen** | lesende Funktion, faellt **nicht** unter die ELSTER-Sperre |
| Einspruchs-Generator | **offen** | eigene Rubrik im Navigationsbaum |

## Import und Uebernahme

| Faehigkeit | Stand | Beleg / Detail |
| --- | --- | --- |
| Datenuebernahme aus dem Vorjahr | **offen** | eigene Rubrik und Menueeintrag |
| VaSt-Abruf | **teils** | sechs `vast_*`-Operationen, live nur auf dem Fehlerpfad – ohne Zertifikat-PIN kam kein Datensatz |
| Fremdformate (SSX, QIF, CSV, SDI) | **offen** | Menue „Import" |
| Daten des Ehepartners | **offen** | `isSpouseVisible` im Datenmodell |
| VLH-Import und -Export | **offen** | `vlhImport`, `vlhExport` im Datenmodell; im Handbuch nicht genannt |

## Ausgabe

| Faehigkeit | Stand | Beleg / Detail |
| --- | --- | --- |
| GoBD-CSV-Export | **fertig** | `export_csv` – die **einzige** Ausgabe, die wir haben |
| Drucken, Druckfilter, Druckvorschau | **offen** | 994 Formularvorlagen im Programm |
| Formulardruck in amtliche Formulare | **offen** | |
| Ausgabe als PDF oder RTF | **offen** | |
| Musterbriefe (neun Vorlagentypen) | **offen** | vollstaendig leeres Menue |

## Programm und Umgebung

| Faehigkeit | Stand | Beleg / Detail |
| --- | --- | --- |
| Instanzen, Fenster, Dialoge | **fertig** | `instances`, `windows`, `dialog_list`, `dialog_answer`, `dismiss`, `window_close`, `window_restore` |
| Steuertipps-Center | **fertig** | `center_cases`, `center_refresh` |
| Diagnose, Arbeitsbereich | **fertig** | `health`, `product_info`, `capabilities`, `workspace_*` |
| Privater Desktop | **fertig** | `desktop_start`, `desktop_status`, `desktop_stop` |
| Menuezeile bedienen | **fertig** | `menu` (mit `alle` die ganze Leiste in einem Aufruf), `menu_click`, `menu_close` |
| Update-Angebot erkennen | **fertig** | `updatePrompt` am Dialog – ausloesen bleibt gesperrt |
| Optionen und Einstellungen | **offen** | Menue Extras |
| Steuerrechner, Steuertabellen, Kalender | **offen** | Menue Extras |
| Hilfe, Steuerwissen, KI-Assistent | **teils** | `help` liest die Hilfespalte; alles Uebrige offen |

## Dauerhaft geschlossen

| Faehigkeit | Warum |
| --- | --- |
| ELSTER und jede Uebermittlung | Grenze des Projekts |
| Automatisches Speichern | der Zeitpunkt bleibt beim Benutzer |
| Freischaltcode, Lizenzierung | fassen wir nicht an |
| Online-Zugang, Fernwartung (TeamViewer) | gehoert nicht in eine Automatisierung |
| Umgehen der Build-Sperre | nach einem Produktupdate bleiben Mutationen gesperrt, bis der Build live nachverifiziert ist |
| Steuerberatung | die API bedient ein Programm, sie beurteilt nichts |

## Woher die Angaben stammen

| Quelle | Was daraus kommt |
| --- | --- |
| UIA-Inventar des unterstützten Produktprofils | Module und Rubriken, Menüinventar und Verhalten der UIA-Muster; auf Herstellermusterfällen nachprüfbar |
| Programmdateien der Installation | 672 Seiten, 994 Vorlagen, 7 Datenmodelle, 2 Stichwortverzeichnisse |
| Statische Analyse (sanitisierte Zusammenfassung; Rohartefakte außerhalb des Repositorys) | Kommandonamen und `DMSession`-Methoden; kein Nachweis ihrer API-Erreichbarkeit |
| Herstellerhandbuch | Funktionsgruppen – oeffentlich nur Jahrgang **2023**, fuer 2025 nicht belegt |
| Unser Repository | Operationsliste, Seitenkatalog, Verifikationsstand |

Details und Belege: [Funktionskatalog](funktionskatalog.md),
[Aktionsinventar](aktionsinventar.md), [Roadmap](../ROADMAP.md).
