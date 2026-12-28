# Optionaler Qt-Pfad

Die [Native-Matrix](NATIVE-COVERAGE.md) zählt 74 API-Operationen mit mindestens
einem Qt-Pfad. 65 davon stehen im normalen Betrieb zur Verfügung, neun
erfordern eine interne Testfreigabe. Der [Qt-Executor](../src/qt-native-executor.ts)
registriert 38 Operationen. Die übrigen 36 nutzen Qt in bestimmten Profilen
oder zusammengesetzten Abläufen. Mehrere Varianten zählen einmal.

Die Konfiguration `qtNativeRuntime` aktiviert das separat gebaute, kompatible
Paket. Die npm-Pakete enthalten es noch nicht. Die externen Windows-Helfer
des Pakets unterstützen elf weitere Operationen. Der Loader prüft beispielsweise
Produkt und Instanzen und verwaltet den Prozess auf dem sichtbaren oder
isolierten Desktop. Für die Kombination aus Qt und externem Helfer bei
`dialog_list` ist der Fensterzustand ausschlaggebend.
Auf „Beiträge, Gebühren und Abgaben“ laufen auch `table_add`, `table_add_rows`, `table_update` für eine
einzelne Bezeichnung oder einen Betrag ohne Umsatzsteuer und `table_delete`
über Qt. Die Operationen prüfen die komplette Tabelle und die Seitensumme
und benötigen keinen Vordergrundwechsel. Mit `focuslessOnly: true` endet ein
Auftrag außerhalb dieses Pfads vor jedem Worker-Aufruf. Bei anderen Tabellen kann der
Worker die von Qt geprüfte Runtime-ID der Zielzelle übernehmen.
Auch die vier [UStVA-Aktionen](UMSATZSTEUER-VORANMELDUNG.md) nutzen die
gebundene Qt-Verbindung. Für `checker_run` gilt der profilierte Werkzeugleistenweg
der Gewinnermittlung und Gewinn-Erfassung.

Das [Routing](../src/qt-native-routing.ts) kann eine nicht unterstützte
Variante vor der ersten Aktion mit dem verbleibenden Zeitbudget an den Worker
übergeben. Eine Ablehnung oder ein Fehler des gewählten Qt-Pfads beendet den
Auftrag. Bei fehlender Quittung oder unklarem Ausgang wird die Aktion weder
in Qt noch durch den Worker wiederholt.

Im normalen API-/MCP-Betrieb bleibt von den BelegManager-Operationen nur
`receipt_manager_list` freigegeben. Die neun anderen BelegManager-Operationen
stoppen mit `foreground-required-operation-disabled` vor jedem UI-Zugriff.
Eine kurzlebige interaktive Lease existiert ausschließlich in der internen
Testinfrastruktur; sie ist kein öffentlicher Konfigurationsschalter. Das
Qt-Paket hebt diese Sperre nicht auf.

## Warum ein eigener Qt-Pfad?

Der bisherige Windows-Worker verbindet PowerShell, C# und Windows UI Automation
(UIA). Ein frischer Prozess pro Auftrag isoliert dabei fehlerhafte oder nicht
mehr antwortende UIA-Zustände. Diese Isolation bleibt für den Worker erhalten,
verursacht aber Vorbereitung vor jedem Auftrag.

Die C++-Brücke greift für ausgewählte Operationen direkt auf Qt-Objekte und
Tabellenmodelle im GUI-Thread der Anwendung zu. Ein dauerhaft gebundener Broker
spart wiederholte Workerstarts. Die Brücke liest trotzdem für jeden Aufruf
frische Werte und prüft Fenster-, Objekt- und Prozessidentität erneut. Das Ziel
sind weniger unnötige Prozesse und verlässlich gebundene Zugriffe; daraus folgt
weder eine allgemeine Höchstlaufzeit noch eine Freigabe aller Schreibwege.

| Bestandteil | Aufgabe | Abgrenzung |
|---|---|---|
| Node.js-API | Verträge, Ressourcen, Fristen, Komposition und direkte Dateioperationen | Einziger öffentlicher Ausführungseinstieg für MCP |
| PowerShell mit C#-Helfer `sse-native.dll` | Bestehende UIA-/Win32-Operationen in isolierten Workerprozessen | Bleibt für nicht migrierte und ausdrücklich gewählte Workerwege zuständig |
| C++-Brücke `sse-qt-read.dll` | Gebundene Qt-Lesungen und eng begrenzte, quittierte Widgetaktionen | Separates, optionales Paket; kein allgemeiner Schreibzugriff |
| Externer C++-Loader `bridge-load.exe` | Produkt- und Fensterprüfung, Prozesssteuerung, Bindung und Broker | Win32 sowie begrenzte COM-UIA-Abfragen und Windows-OCR |
| Externer C#-Leser `sse-uia.exe` | UIA-Vergleich und Beschreibung des CSV-Ordnerdialogs | Ein kurzlebiger Prozess pro Lesung auf dem sichtbaren Desktop |

`snapshot_compare` prüft die UIA-Ansicht unabhängig vom Qt-Baum. Die API
bindet den Leser an Prozesskennung, Startzeit und Hauptfenster. Ohne `hwnd`
muss der Broker die Eindeutigkeit bestätigen. Der Leser vergleicht pro Paar
eine Einzelabfrage der Eigenschaften mit der Cache-Lesung aus dem Quellcode
von `sse-native.dll`. Beide laufen in derselben UIA-Ansicht ohne Standardproxies.
Bei Abweichungen beobachtet der Leser kurz die Geometrie, bevor das nächste
vollständige Paar beginnt. Er meldet das beste Paar, alle Laufzeiten und
bei Unterschieden nur Typ und Automatisierungskennung als Beispiele.
Die Werte bleiben im Leser. Ist die benötigte .NET-Ansicht nicht verfügbar,
bricht der Vergleich ab.

Für den Vergleich und den CSV-Ordnerdialog belegt der Leser die gemeinsame
Sitzungssperre vom ersten Fensterabgleich bis zur abschließenden Prüfung.
Bei belegter Sperre meldet er vor der Lesung `busy`, bei ungeklärtem Besitz
oder fehlgeschlagener Freigabe `worker-isolation-lost`.
Der Leser gibt ein Ergebnis erst nach bestätigter Freigabe zurück.

Bei gleicher Runtime-ID vergleicht der Leser die Eigenschaften direkt.
Verschobene Knotenindizes sind zulässig, solange Tiefe und Elternkette
übereinstimmen. Bei den Texten der Eltern zählt die Groß- und Kleinschreibung,
beim Knoten selbst bleibt sie außer Betracht. Für geänderte Runtime-IDs
prüft der Leser zusätzlich den exakten Wert und den Schreibschutz.

Mit dem vollständigen Paket startet die API keinen PowerShell-Pool auf
Vorrat. `/healthz` meldet dann `prewarm: null`. Eine unterstützte
Worker-Variante startet bei Bedarf einen eigenen Prozess. Ohne natives Paket
oder mit einem älteren Manifest ohne `uia` bleibt das Vorwärmen aktiv.

```mermaid
flowchart TD
    Request["API-Aufruf"] --> Guards["Argumente, Profil und Freigaben prüfen"]
    Guards --> Route["Ausführungsweg auswählen"]
    Route --> Local["Direkte Node-Dateioperation"]
    Route --> Worker["Isolierter PowerShell-/C#-Worker"]
    Route --> Config["Optional: qtNativeRuntime + geprüftes Paket"]
    Config --> Desktop["Produkt, Fenster und Prozesssteuerung über den Windows-Helfer"]
    Config --> Bind["Qt-Operation: Ziel prüfen und Broker binden"]
    Bind --> Qt["Frischer Zugriff im Qt-GUI-Thread"]
    Qt --> Result["Gebundenes Ergebnis oder ausdrücklicher Fehler"]
    Desktop --> Result
    Result -->|"nur bei outcomeUnknown"| Unknown["Unbekannter Ausgang: Zustand abgleichen"]
```

### Wie die Umstellung abgesichert wird

Die Umstellung erfolgt je Operation, ohne einen zweiten öffentlichen
API-Vertrag einzuführen:

1. Der bestehende Operations- und Ergebnisvertrag bleibt maßgeblich. Profil,
   Selektoren, Vollständigkeit und Sicherheitsgrenzen gelten auch nativ.
2. Paketprüfung, Bindung, Transport, Fristen und Fehlerfälle werden getrennt
   durch Offline-Verträge geprüft. Synthetische Qt-Programme prüfen zusätzlich
   tatsächliche GUI-Thread-Zugriffe und den Lebenszyklus eigener Fenster.
3. Ein opt-in Live-Test mit dem passenden Paket und einer Wegwerfkopie eines
   Musterfalls muss den konkreten Produktweg belegen. Eine synthetische Fixture
   oder ein erfolgreicher Fehlerpfad ersetzt diesen Nachweis nicht.
4. Erst die getrennte Einordnung von Implementierung, synthetischer Prüfung
   und Live-Evidenz beschreibt den Stand. Die
   [Native-Matrix](NATIVE-COVERAGE.md) und
   [Verifikationsanleitung](VERIFIKATION.md) halten diese Ebenen auseinander.

Ein vorhandener Handler ist deshalb weder eine allgemeine Qt-Freigabe noch ein
Grund, den bisherigen Worker zu entfernen. Paket- oder Produktänderungen
benötigen erneut passende Identitäts- und Funktionsnachweise.

### Vollständige Beleglisten

Beleglesungen fordern intern zusätzlich zum sichtbaren Baum einen gebundenen
Tabellennachweis an. Er liest jede logische Zelle einschließlich verdeckter
Spalten und Zeilen außerhalb des sichtbaren Bereichs. Öffnen und Schließen der
Details verändern dadurch keine Fingerprints allein durch das Layout.
Runtime-IDs und Namen sichtbarer Zellen müssen zum selben Modell passen.

Der Nachweis bewegt weder Fokus noch Auswahl oder Bildlauf und lädt keine
weiteren Modellzeilen nach. Er ist auf 1.000 Zeilen, 64 Spalten und insgesamt
20.000 Zellen begrenzt. Nachladbare Modelle, ausdrücklich versteckte Zeilen und
widersprüchliche Bestandszahlen bestätigen keinen vollständigen Bestand.
Baum und Tabellennachweis teilen dasselbe Arbeitsbudget. Wird es während des
gebundenen Zellreads erschöpft, enthält der unvollständige Nachweis keine
Teilzeilen. Modelländerungssignale verwerfen den laufenden Read. Reine
BelegManager-Steueraktionen benötigen diesen zusätzlichen Modellread nicht.
Sichtbare Überschriften bleiben von den vollständigen Modellzellen getrennt.
Ältere native Pakete ohne diesen Nachweis müssen neu gebaut oder aktualisiert
werden; ein unvollständiger sichtbarer Baum ersetzt ihn nicht.

Titel, Zeilen-Runtime-ID und Entwurfskennzeichen stammen aus der profilierten
Titelspalte. Ein Text in einer führenden verborgenen Spalte ersetzt diese
Identität nicht. Beim nativen Verknüpfen muss nach einem quittierten eigenen
Checkbox-Commit der bekannte Änderungszeitstempel des exakt gebundenen
Zielbelegs fortgeschritten sein. Die API prüft dazu die profilierte Spaltenbindung und
alle anderen Zellen und Zeilen. Checkbox, Zeitstempel und Fußzeile müssen
gemeinsam bestätigt sein, bevor eine weitere Änderung oder Anwenden beginnt.
Getrennte Modell-Callbacks werden innerhalb derselben Frist nachgelesen.
Eine Änderung vor
dem eigenen Commit oder an einem anderen Beleg bleibt ein Fehler.
Ausbleibende Bestätigung oder ein verlorenes Ziel nach dem quittierten Commit
bleiben unbekannt; weder Anwenden noch Abbrechen wird dann nachgeschickt.
Wiederöffnen muss den bestätigten Zeitstempel unverändert aus dem Speicher
lesen. Eine weitere Änderung beim Anwenden bestätigt keine Persistenz.

## Tabellen und geschützte Cursorwege

Gewöhnliches `table_read` liest das gebundene QWidget-/QAbstractItemModel ohne
Accessibility-Aktivierung, Provider-Geometrie oder Cursorbindung. Der begrenzte
Modellread erhält Display/Edit/CheckState/Flags, ausgeblendete Zeilen und Spalten,
Header, Fingerprints und Vollständigkeitsnachweise. Lokale, auf diesen Read
begrenzte Model-Signale sowie frische View-/Model-/Root-Prüfungen zwischen jedem
virtuellen Callback verhindern ein erfolgreiches Ergebnis bei Invalidierung.
Katalogisierte Kfz-Teilsummen behalten ihre exakte AID-/Gruppenbindung und die
dafür benötigte Accessibility-Abfrage. Private Cursortransaktionen fordern ihren
zusätzlichen Fokus- und Geometrienachweis ausdrücklich an; öffentliche
Leseparameter können diesen internen Pfad nicht einschalten.

`table_read` mit `readMode: "grid"` wählt ausdrücklich den Worker-Lesepfad;
`noKeys: false` wählt den geschützten Cursorpfad. Beides sind getrennte
Ausführungsentscheidungen vor dem Zugriff, kein automatischer Ersatz nach
einem fehlgeschlagenen nativen Modellread. Cursorlesen kann Fokus oder Auswahl
bewegen und bleibt ein gezielter Ausweichweg. Für gewöhnliches Lesen ist der
direkte Modellpfad bei aktiviertem Qt-Paket vorzuziehen.

### Zeilen auf „Beiträge, Gebühren und Abgaben“

Für `table_add` und `table_add_rows` bindet Qt die sieben Spalten von
`/.Bankgebuehren.Tab` und die erste „Summe“. Ein Beispiel für `werte` ist
`["", "12.03", "Kontoführung", "7,50"]`. Datum (TT.MM) und Bezeichnung
sind optional. Die Nummer und die Umsatzsteuerspalten bleiben leer.
Nur ein von null verschiedener Betrag legt eine Zeile an. Bei gesetztem
`expectedAfter` prüft die API vor der ersten Änderung die erwartete Summe
aller Einträge. `focuslessOnly: true` begrenzt den Auftrag auf den Qt-Pfad.

Die Brücke bindet die letzte freie Zeile und ihre Standardwerte. Sie setzt
zuerst den Betrag über `Qt::EditRole`, danach gegebenenfalls Datum und
Bezeichnung. Vor jeder Folgezeile prüft die API den vollständigen bisherigen
Bestand, die neue Zeile, die freie Folgezeile, Netto- und Seitensumme,
Fenstertitel, Speicherstatus und neue Prüfermeldungen. Der interne
Seitensnapshot spart die bereits über das Modell geprüften Tabellenzellen
aus. Der öffentliche `snapshot` behält sie. Bei leerer Nummer verlangen
Korrektur und Löschen eine frische `targetRid` der Zelle samt passendem Text.

Ein Qt-Abbruch nach dem ersten Schreibversuch kann Änderungen hinterlassen.
`completedCount` zählt ausschließlich vollständig geprüfte Zeilen. Auch die
nächste Zeile kann bereits Werte enthalten. Bei `reconciliationRequired`
oder `outcomeUnknown` zuerst das vollständige Modell mit `table_read` und
die Seitensumme abgleichen. Es gibt keinen automatischen zweiten Versuch
und kein ungeprüftes Zurückschreiben.

Geschütztes Cursorlesen mit `noKeys: false` verwendet für nummerierte Tabellen
den einzelnen Modell-Schrittweg. Bereits ein `Nr.`- beziehungsweise `Nr`-Header
in einer der beiden Beobachtungen verlangt dessen vollständige gemeinsame
UIA-/Modellbindung vor jeder Aktion. Widersprüchliche Header, ungeeignete
Nr.-Zellrollen oder eine ausgeblendete Nr.-Spalte erlauben keinen Wechsel zum
allgemeinen Fokusweg. Die Auswahl hängt nicht vom Seitentitel ab.

Ein nach Seitenrückkehr exakt leerer nativer Cursor (`[-1,-1]`, keine Auswahl)
verlangt zusätzlich das Zielpositionierungsprotokoll. Der Einstieg plant dann
einmalig die vorhandene modellgebundene Positionierung auf die erste nicht
ausgeblendete Nr.-Zeile. Erst nach vollständigem frischem Modell-, Kontext- und
Auswahlnachweis folgt der normale Schrittweg. Eine Ablehnung führt zu keinem
alternativen Eingriff; spätere Fehler behalten den früheren Aktionsnachweis.

Eine bestätigte passive Fokusquelle darf ihre bereits vorhandene, frisch
bewiesene Tabellenauswahl behalten. Diese Übernahme wählt ohne gebundene aktuelle
Nr.-Zelle keine Ersatzzeile aus. Tabellen-, Editor-, Auswahl-, Fenster- und
Eingabenachweise sowie die native Nr.-Spaltenprüfung vor einer Taste bleiben
Pflicht. Fehler bei der Übernahme enthalten gegebenenfalls die begrenzte native
Auswahlbeobachtung von vor der Übernahme; sie ist kein nachträglicher Readback.

Bei der nativen Zielpositionierung kann ein noch nicht versuchter UIA-Fokusweg
seine Quelle an die native Prüfung übergeben, wenn UIA keinen aktuellen Fokus
oder nur einen nicht unterstützten Quelltyp meldet. Fenster-, Eingabe-,
Tabellen- und Editorprüfungen bleiben dabei Pflicht; die native Brücke prüft
ihren tatsächlichen Qt-Fokus unmittelbar vor einer Aktion. Der überprüfte
Fokuswechsel aus einem eigenen unveränderten Positionsnamen bleibt erhalten.
Die im Inhaltsbaum ausgelassene Hauptfensterquelle muss vor einer Übergabe
zusätzlich direkt über HWND, PID, Runtime-ID, AID, Fokus und Grenzen frisch
gebunden werden. Nur die Zielpositionierung erhält diese Übergabe ohne Aktion.
Ein bereits versuchter Fokuswechsel oder ein anderer Bindungsfehler erlaubt
diese Übergabe nicht.

Lehnt die Brücke den ersten Positionierungsauftrag nachweislich ohne Aktion
ab, bleibt dessen Ausgang bekannt. Frühere Fokusaktionen, fehlende Antworten,
unbekannte Ausgänge oder nicht bestätigte Mutationsbelege bleiben dagegen
abgleichpflichtig. Auch eine bekannte Ablehnung löst keinen automatischen
Schreibversuch aus.

Nach einer ausdrücklich bestätigten ersten lokalen No-op-Ablehnung kann die
private Transaktion ihre reservierte Fokushoheit beenden, ohne den aktuellen
Fokus oder Cursor wiederherzustellen. Dafür müssen auch die Übernahme ohne
vorherige Aktion, die unveränderte Bindung und der tatsächlich ausgelassene
Fokuswechsel bestätigt sein. Eine gewöhnliche Rückgabe, die den früheren
Vordergrund wiederherstellen kann, behält ihren eigenen Quellfokusnachweis.
Fehlende Freigabenachweise bleiben bereinigungs- und abgleichpflichtig; eine
unerwartete Fokuswiederherstellung erhält zusätzlich einen unbekannten Ausgang.
Die ursprüngliche Ablehnung bleibt in jedem Fall ein Fehler.

Die native Fixture prüft wiederholte Modell-/Seitenwechsel vor der ersten
Accessibility-Aktivierung sowie kontrollierte GUI-Blockaden vor und während
eines Modellreads. Ein vor Dispatch abgesagter Callback darf später nicht
ausgeführt werden; ein unbekannter Ausgang bleibt auch nach einem erfolgreichen
Diagnoseread unbekannt. Drucktests am framed Client prüfen zusätzlich die
begrenzte Warteschlange, fragmentierte Antworten und fehlendes Replay.
Diese synthetischen Nachweise beweisen keine Ursache oder Reparatur eines
tatsächlichen SSE-Hängers. Sie ersetzen keine Live-Abnahme des konkreten Pfads.

## Prozesswechsel und sichere Freigabe

Vor nativem `close`, `desktop_start` oder `desktop_stop` baut die Runtime
bestehende Qt-Verbindungen innerhalb des Aufrufbudgets ab. Nach einem
erfolgreichen Prozess- oder Fallwechsel über den Worker verwirft sie die
betroffene Bindung. `close` berücksichtigt die beendete PID. `save_as`
invalidiert die adressierte Fallbindung. Fehlt eine sichere Zielidentität,
werden die nicht mehr belegbaren Bindungen verworfen. Ein verifiziertes
`window_close`, das ausschließlich ein bekanntes Nebenfenster entfernt, erhält
dagegen die gesunde Hauptfensterverbindung. Fehler und unbekannte Ausgänge
erlauben keine automatische Neuverbindung oder Wiederholung.

Die Runtime behält den Besitzer einer beendenden Verbindung bis zum tatsächlich
bestätigten Brokerende. Eine erfüllte Cleanup-Promise oder ein Prozessfehler
genügt dafür nicht. Neue Bindungen und Standard-Worker-Aufrufe warten innerhalb
ihrer eigenen Frist auf diesen Abbau; dessen Wartezeit verbraucht dasselbe
Aufrufbudget. Gesunde, nicht betroffene gecachte native Bindungen bleiben nutzbar.
Das bestätigte Ergebnis einer erfolgreichen Worker-Operation bleibt erhalten,
auch wenn ihr anschließender Verbindungsabbau noch nicht bestätigt ist.

Ein Fristende beim Warten auf Abbau, gehaltenen Startup oder Desktop-Helfer
liefert `native-session-retiring`; ein abgeschlossener
Abbau ohne Exit-Beweis liefert `native-retirement-unproven`. Die noch nicht
abgesandte Folgeoperation hat dabei `outcomeUnknown: false`. Der Besitzer bleibt
gespeichert, und ein später bestätigter Exit kann die Sperre aufheben. Ein neuer
API-Prozess allein beweist weder das Ende des alten Brokers noch den Ausgang
früherer Mutationen. Ein Brokerende bestätigt außerdem nur das Ende des Relays;
ein bereits begonnener Callback im Produkt kann weiterhin abgleichpflichtig sein.

Scheitert schon die Anbindung und lässt sich ihr Brokerende nicht bestätigen,
meldet der ursprüngliche Aufrufer `native-startup-unproven` mit
`outcomeUnknown: true`. Der ursprüngliche Fehler bleibt intern als Ursache
erhalten. Eine wartende Folgeanfrage übernimmt diesen fremden Fehler nicht;
sie prüft die gehaltenen Besitzer innerhalb ihres eigenen Budgets erneut.
Bleibt die Sperre dauerhaft bestehen, müssen Brokeridentität und Prozessende
außerhalb der blockierten Worker-Aufrufe geklärt werden. Danach kann die API
neu gestartet werden; ein SSE-Fensterstatus allein bestätigt kein Brokerende.

Die [Native-Abdeckungsmatrix](NATIVE-COVERAGE.md) zählt die API-Operationen
mit direktem optionalem Qt-Pfad einschließlich der profilierten Teilwege. Sie trennt
diesen Stand von funktionaler Live-Abdeckung und noch erforderlicher Integration.
`sse-native.dll` bezeichnet dagegen die bestehende C#-Worker-Hilfsbibliothek;
die hier beschriebene C++-Brücke verwendet `sse-qt-read.dll` in SSE.

## Produkt, Instanzen und Fenster

Die [native Produktabfrage](../src/native-product.ts) verwendet den externen
Win32-Helfer. `product_info` prüft die konfigurierte Installation, die
Produktversion und laufende Prozesse. `instances` ordnet Hauptfenstern den
erkennbaren Fall und die Pfadquelle zu. Die API liest auf Wunsch mit
`includeHash: true` den Dateihash. Ein gekürzter Titel allein belegt keinen
vollständigen Pfad.

`health` kann ein nicht laufendes Produkt bestätigen. Bei laufendem Produkt
braucht der direkte Weg eine eindeutige Instanz, eine erklärbare Fensterliste
und die UIA-Kanarienabfrage. Für komplexere Zustände übernimmt der Worker
die Dialog- und Prozessprüfung. Die [Sitzungsprüfung](../src/qt-native-health.ts)
fragt zuvor bestehende Qt-Verbindungen ab. Eine offene Quittung oder
erforderliche Wiederherstellung sperrt die Freigabe. Ein Kaltstart dieser
Abfrage erzeugt keine Qt-Sitzung.

`windows` verwendet für SSE auf dem sichtbaren Desktop das Produktinventar,
auf dem markierten Desktop die Statusabfrage mit Prozess- und Eigentumsprüfung.
Die Koordinaten erfordern den bestätigten DPI-Kontext. `dialog_list` kann
eine leere Dialogliste direkt über Win32 liefern. Eine profilierte
Prüfungswarnung hat einen eigenen [Qt-Weg](#menüs-und-nebenfenster).
Andere Dialoge und das SteuertippsCenter erfordern die Worker-Prüfung.

`window_restore` bindet PID, HWND und Titelfingerabdruck. Der Helfer kann
den bereits normalen Zustand bestätigen. Ein minimiertes Hauptfenster
stellt er nur auf dem eigenen markierten SSE-Desktop wieder her. Er prüft
bestehende Qt-Bindungen des Ziels und vergleicht die Nebenfenster vor und
nach dem Auftrag. Ein zuvor verborgenes katalogisiertes Werkzeug darf mit
identischer Eigentümerbindung und Normalposition wieder sichtbar werden.

## Sichtbarer Start und Abschluss

[Start](../src/native-launch.ts) und [Bereitschaftsprüfung](../src/native-launch-probe.ts)
sind getrennte Schritte von `launch`. Ohne Desktopmarkierung kann der Helfer
das geprüfte Programm auf dem interaktiven Desktop einmal starten.
Voraussetzungen sind ein unterstütztes Vollprofil, die passende Programmdatei
einschließlich Hash, ein zulässiger Modus und gegebenenfalls ein kompatibler
Fall. Der Helfer prüft vor dem Start Controller, Prozesslebensdauer und die
weiterhin fehlende Markierung. Die Quittung enthält PID und Erstellungszeit.

Die Probe kann auch einen vom Worker gestarteten Prozess prüfen. Sie bindet
Programm, Startzeitfenster, PID und bei nativem Start die exakte Erstellungszeit.
Das Startzeitfenster endet einen Zeitgebertakt nach der Startquittung, weil die
Uhr der Laufzeitumgebung der Systemuhr um bis zu einen Takt nachlaufen kann.
Drei stabile Beobachtungen und ein abschließender Vergleich der Fensterliste
sichern die Bereitschaft. Bei unklaren Fenstern kann der Worker innerhalb der
Restfrist die UIA-/MSAA-Prüfung übernehmen. Die Übergabe betrifft nur die
Lesung. Nach einer fehlenden Startquittung bleibt der Prozesszustand zu klären.

[Schließen](../src/native-close.ts) über `close` bindet das Hauptfenster
der sichtbaren Instanz und hält das Prozessobjekt. Der Helfer prüft den
Speicherzustand über COM-UIA und sendet einmal `WM_CLOSE`. Ein bekanntes,
eindeutig zugeordnetes Tipps-Fenster darf beim Schließen mit verschwinden,
auch neben einer Speicherrückfrage. Nur `force: true` und ein hängender
Prozess bleiben mit Tipps-Fenster beim Worker. `save: true` ist gesperrt.
Ungespeicherte Änderungen erfordern vorheriges Speichern oder
`discardChanges: true`. Auch `force: true` oder das Beenden eines hängenden
Prozesses setzt die ausdrückliche Freigabe zum Verwerfen voraus. Ein Erfolg
erfordert das bestätigte Prozessende.

Das Programm fragt beim Schließen auch dann nach dem Speichern, wenn nur
Einstellungen des Falls geändert sind und der Speichern-Button aus ist.
`discardChanges: true` deckt beide Rückfragen ab; `unsavedChanges` nennt
weiterhin nur den Zustand des Speichern-Buttons vor dem Schließen. Ohne die
Freigabe meldet `close` den offenen Dialog. Eine Rückfrage ist kurz sichtbar,
bevor sie ihr Hauptfenster sperrt. Der Helfer beurteilt ein neues Fenster
deshalb erst, wenn zwei aufeinanderfolgende Beobachtungen
[dasselbe Bild](../native/qt/bridge-close-settle.h) zeigen.

Ein eben erst gestartetes Programm beendet sich verzögert, solange eine beim
Start begonnene Hintergrundabfrage noch auf ihre Antwort wartet. Die
[Brücke](../native/qt/bridge-exit-wait.h) verkürzt diese Wartezeit mit dem
programmeigenen Abbruchschalter. Sie sucht ihn über die Form des Codes, der
ihn liest und setzt, und verlangt genau eine Wartestelle und genau eine
Setzstelle für dieselbe Adresse im Datenbereich. Gesetzt wird der Schalter
erst mit dem Ende der Ereignisschleife, also wenn das Beenden nicht mehr
abgebrochen werden kann. Findet die Brücke die Stelle nicht eindeutig, bleibt
alles unverändert. `ping` meldet den Zustand als `exitWaitAbort`. Ein Prozess
ohne Brücke, etwa nach `launch` ohne weiteren Qt-Aufruf, beendet sich wie
bisher.

## Desktopstatus, Start und Stop

`desktop_status` liefert `backend: "win32"`. Der gebundene Loader liest die
Prozessversion der markierten PID und inventarisiert die sichtbaren Fenster
des ausdrücklich geöffneten Desktops. Er injiziert keine DLL, benötigt keinen UIA-Worker und verwendet
keinen Desktopwechsel. Der Marker wird vor und nach der Abfrage gelesen; geändertes
Eigentum, nicht lesbare Identität, Controller-Konflikte und ungültige Ergebnisse
scheitern ausdrücklich. Ohne Marker wird der inaktive Zustand direkt in Node
ermittelt. Alte Marker und Center-Testmarker bleiben diagnostizierbar. Der Status
belegt keinen gespeicherten Fall und ersetzt keine vollständige Startbereitschaft.

Zusätzliche sichtbare Fenster anderer Prozesse stehen in `weitereInstanzen`
mit PID und HWND. Die Liste bleibt auch nach dem Ende des Marker-Owners
diagnostizierbar; sie überträgt keine Eigentumsrechte auf diese Prozesse.

`desktop_start` verwendet ebenfalls `backend: "win32"`: Ressourcenreferenzen,
Programmpfad, Produkt-Pin, Startmodus und Falljahr werden vor dem Prozessstart geprüft.
Ein vorhandener Desktop wird nicht übernommen. Ein toter Marker darf nur entfernt
werden, wenn sein Desktop keine sichtbaren Fenster mehr enthält; fremde, lebende
und unklare Marker scheitern ausdrücklich. Der Controller-Lease umfasst den Start.

Der Prozess wird unter Windows 10 oder neuer atomar einem Job Object zugeordnet,
zunächst angehalten erstellt und erst danach fortgesetzt. Bis zum exklusiv
geschriebenen und zurückgelesenen Eigentumsmarker beendet ein Absturz des Helfers
seinen Prozessbaum. Danach bleibt die Instanz für weitere API-Aufrufe verfügbar.
Timeouts prüfen Prozessende und Markerabbau; ein unvollständiger Abschluss liefert
die Cleanup-Felder. Ein verlorener oder abgebrochener Antwortweg kann
`outcomeUnknown: true` liefern und wird nie automatisch wiederholt.
Vor einem weiteren Start ist dann `desktop_status` zu prüfen.

`ready` setzt ein eindeutig erkanntes, nicht als hängend gemeldetes Hauptfenster
ohne erkannten Startdialog voraus. Drei Beobachtungen im Abstand von 250 ms
müssen dieselbe Fensteridentität, denselben Titel und dieselbe Geometrie zeigen;
anschließend bestätigt ein frischer Abgleich den gesamten Fensterbestand.
Fensterwechsel, Größenänderungen und Startdialoge setzen die Bestätigung zurück.
Ein kompaktes Startfenster kann Ladebildschirm oder Rückfrage sein. Beide
Startpfade beobachten deshalb denselben Prozess innerhalb der ursprünglichen
Startfrist weiter, ohne Eingabe oder erneuten Prozessstart. Bleibt ein solcher
Kandidat bis zum Fristende bestehen, steht er separat in `dialogWindows`;
`blockedByDialog: true` beschreibt dabei den noch ungeklärten Startzustand.
Ein kompakter Produkttitel-Dialog wird auch mit Fallreferenz nicht als Hauptfenster
gebunden. Bei Dialogen, mehreren Hauptfenstern oder fehlender Stabilitätsbestätigung
bleiben `ready: false` und `instance: null`. Ohne Hauptfenster- oder Dialogkandidaten
gilt weiterhin der Startup-Timeout mit überprüfter Bereinigung.
Das ist keine Zusage, dass der komplette Fall bereits
geladen ist. Der Messweg trennt Helferstart, SSE-Ladezeit und Antwortabschluss.
Synthetische Prozess-/Desktop- und HTTP-Tests prüfen den Startvertrag. Bei der
HWND-Ersetzung mit angefordertem Fall bleibt das erste breite Testfenster
generisch und damit noch nicht übergabefähig. Ein verspäteter Fixture-Timer
kann dadurch keinen vorzeitigen Erfolg mit dem alten HWND erzeugen. Der Test
belegt den Übergang vom noch ungeklärten Startfenster zum neuen Fallfenster.
Für die Produktabnahme sind zusätzlich Start, frischer Qt-Seiten-Readback und normales
Beenden mit einer Hersteller-Musterfallkopie über mehrere Zyklen zu prüfen.
Das ist eine Abnahmeanforderung und kein pauschaler Nachweis aller Startmodi
oder Dialogzustände.

`desktop_stop` liefert `backend: "win32-uia"`. Der Helfer bindet seinen Thread an
den markierten Desktop, prüft das gepinnte Programm und hält Prozessobjekt,
Eigentumsmarker und Controller-Lease bis zum bestätigten Ende. Er fragt den exakten
Speichern-Button ab und stellt `WM_CLOSE` einmal in die Nachrichtenwarteschlange.
Ein normaler erfolgreicher Stop benötigt keine festen Nachlaufpausen.

`save: true` bleibt gesperrt; Speichern erfolgt vorher über die hashgebundene
Speicheroperation. Unsichere oder ungespeicherte Zustände benötigen eine ausdrückliche
Entscheidung. Nur `discardChanges: true` erlaubt einen eindeutigen aktiven Button
`Nein`, `Nicht speichern` oder `Verwerfen` und gegebenenfalls das Beenden des exakt
gehaltenen Prozesses. Vorhandene unbekannte Fenster müssen separat behandelt werden.
Dialoge mit Übermittlungsbezug, unvollständige Bäume, fehlende Invoke-Muster und
veränderte Inhalte scheitern ausdrücklich; es gibt keinen Maus- oder Worker-Fallback.

`desktop_stop` verweigert das Schließen mit `desktop-other-instances`, solange
weitere sichtbare Fenster zu einem anderen Prozess gehören. Diese Instanzen
zuerst explizit mit PID/HWND schließen. Fenster anderer Programme müssen
regulär geschlossen werden. Der Marker bleibt bis dahin erhalten; die
Peer-Prüfung erfolgt erneut unmittelbar vor der Markerbereinigung.
Erscheint ein Peer erst nach der Schließaktion, kann der Owner schon beendet
sein. Die Fehlerantwort erhält diesen bekannten Ausgang und die ausgeführten
Schließaktionen. Dann mit `desktop_status` die verbleibenden Fenster prüfen,
diese gezielt schließen und erst auf dem leeren Desktop die Stale-Marker-
Bereinigung eines folgenden `desktop_start` verwenden. Ein erneuter Stop
einer bereits beendeten Owner-PID ist kein zusätzlicher Schließversuch.

Bricht die Fenstererfassung nach dem Schließen des Hauptfensters ab, wartet
der Helfer höchstens bis zum bisherigen Fristende auf das gehaltene
Prozessobjekt. Er wiederholt keine Eingabe und erzwingt kein Prozessende.
Nur bei bestätigtem Prozessende und nach erneuter Prüfung auf weitere
Instanzen darf er die Markierung entfernen. Andernfalls bleibt sie erhalten.

Die an native Start- und Stop-Helfer übergebenen Budgets sind auf höchstens
120 Sekunden begrenzt. Größere gültige API-Fristen erweitern diese Helfergrenze
nicht; kürzere Aufruferfristen bleiben kürzer. Der vorherige Session-Abbau
verbraucht dieses Restbudget und ist einschließlich Abbruch daran gebunden.
Scheitert der Abbau, wird kein neuer Start- oder Stop-Helfer abgesandt. Während
eines laufenden Desktop-Helfers veröffentlicht die Runtime keine neue Bindung.

COM-Verbindungs- und Transaktionsaufrufe sowie Baumgröße, Tiefe und Gesamtdauer sind
begrenzt. API und Helfer verwenden einen gemeinsamen absoluten Deadline-Wert;
Start, Hashprüfung und Hilfsfenster verbrauchen dasselbe Budget. Vor jeder Änderung
muss genug Zeit für die anschließende Prozessbeobachtung verbleiben.
Vor dem Invoke werden der vollständige Baum, die Fensteridentität und die
gewählte Schaltfläche erneut geprüft. Die erneute Inventarprüfung vergleicht
dieselben relevanten Fenster wie die Auswahl; bereits ausgeschlossene kleine
Systemindikatoren und Schattenfenster verändern diese Menge nicht. Neue echte
Dialoge oder veränderte relevante Fenster blockieren weiterhin jede Änderung. Ein verlorener Antwortweg oder ein unterbrochener
Invoke wird nicht wiederholt. `outcomeUnknown` verlangt eine frische Statusprüfung.
Der API-Timeout muss das Budget für Providerprüfung und bestätigtes Prozessende
enthalten; ein kurzer durchschnittlicher Aufruf ist keine garantierte Höchstdauer.

Die Stop-Tests verwenden ein separates Qt-Programm auf einem nicht aktiven Desktop.
Sie prüfen normale und erzwungene Ausgänge, Dirty-State, Dialogantworten, doppelte
Schaltflächen, Übermittlungssperren und Lesegrenzen. Zur Produktabnahme gehören
zusätzlich öffentliche HTTP-Zyklen mit einer Herstellerfallkopie, frischem
Qt-Seiten-Readback, normalem Prozessende und Markerabbau. Tatsächliche
SSE-Speicherdialoge und Hilfsfenster benötigen einen eigenen Live-Nachweis.

## Lese- und Navigationsverträge

`tree_scroll` und `tree_top` steuern die vertikale Bildlaufleiste des
Navigationsbaums. Der direkte Zugriff auf die Qt-Ansicht funktioniert auch
auf dem versteckten Desktop. Aktueller Modellpfad und Auswahl müssen
unverändert bleiben. Am bereits erreichten Rand entfällt der Schreibzugriff.

`snapshot` liest den Qt-Accessibility-Baum im GUI-Thread. Es liefert die bestehenden
Knotenfelder und UIA-kompatible `rid`-Referenzen, auch an nativen Kindfenstergrenzen.
`get_value` kann diese Referenzen durch einen frischen nativen Baum auflösen;
die bisherigen `qt:`-Referenzen bleiben ebenfalls gültig. `types` und `namedOnly`
filtern nach dem begrenzten Baumlauf, ohne Knoten- oder Elternindizes umzunummerieren.
Katalogisierte nichtmodale `toolWindow`-Ziele werden innerhalb derselben gebundenen
PID anhand ihres exakten Titels gelesen; fehlende und mehrdeutige Fenster scheitern.
Vor dem ersten Accessibility-Zugriff aktiviert der Client im GUI-Thread den
Qt-Plattformdienst. Dadurch verarbeitet Qt Modelländerungen auch ohne einen
Windows-UIA-Client und verwirft veraltete Tabellen- und Baumzellen. Ungültige
Kinder liefern `NATIVE_ACCESSIBILITY_INCOMPLETE`; sie werden weder übersprungen
noch als vollständiger Baum ausgegeben. Der Client deaktiviert den Dienst nicht.

Für `get_value` wählt das optionale Feld `selectorNamespace` den Lesepfad vor
dem ersten Backendaufruf:

- `uia` benutzt den bestehenden UIA-Worker auch bei konfiguriertem Qt-Backend.
  `aid` ist eine AutomationId oder ein eindeutiges Endstück; `rid` gehört zur
  UIA-Familie `42.`. Die Beschriftungszuordnung verwendet den UIA-Feldresolver.
- `qt-object` benötigt das Qt-Backend und einen vollständigen beobachteten
  QObject-`objectName` als `aid` oder eine frische `qt:`-Referenz als `rid`.
  Ein zusätzliches `name` oder `type` muss dasselbe Objekt einschränken.
  Teilnamen und erfundene Elternpräfixe gelten hier nicht als Objektidentität.
- Ohne das Feld bleibt das bisherige Routing erhalten: Bei konfiguriertem
  Qt-Backend verwendet eine `42.`-RID den nativen Accessibility-Snapshot,
  alle anderen Selektoren die QObject-Wertprojektion. Punkte in einem Namen
  ändern diesen Weg nicht. Die bisherigen QObject-Suffix-/Präfixaliase bleiben
  kompatibel; sie beweisen keinen vollständigen UIA-Elternpfad. Ohne
  Qt-Backend bleibt der bisherige UIA-Worker zuständig.

Widersprüchliche RID-Familien und `qt-object` ohne Qt-Backend scheitern vor
Dispatch mit `bad-args`. Ein fehlgeschlagener Read wechselt den Namensraum
nicht. Beide Wege lesen frische Werte; das Ergebnisformat bleibt unverändert.
Im QObject-Ergebnis ist `node.aid` ein `objectName` und `node.rid` eine
`qt:`-Referenz, keine UIA-Schreibidentität. Für UIA-Schreiboperationen sind
frische UIA-Selektoren nötig; eine Referenz wird nicht durch Weglassen der RID
in eine andere Identität umgewandelt. Der Getter liest Textwerte. Checkboxen
verwenden den typisierten Snapshot-Zustand und `toggle`, Combos `combo_select`.

Die Wurzel wird wie beim Worker nicht ausgegeben. Vorgabe sind 4000 Knoten,
Maximum 5000 und Tiefe 16; `stats.truncated` meldet eine überschrittene Grenze.
Zeit-, Zyklus-, Text- und Ausgabebegrenzungen scheitern ausdrücklich. Passwortwerte
bleiben verborgen. `stats.source: "qt"` und `responsivenessCheck: "bounded-gui-thread"`
kennzeichnen den neuen Messweg; `canaryMs` ist `null`, da kein UIA-Kanarienaufruf
stattfindet. Ein über die Snapshot-ID gelesener Wert benötigt einen vollständigen Baum.
Der Umfang ist Qt-Inhalt, kein allgemeiner Ersatz für native Windows-Dialoge oder
nicht von Qt bereitgestellte Fensterdekoration.

`find` ohne `scope`, `read_page` ohne `form` und `subpages` verwenden denselben frischen Qt-Baum ohne
PowerShell-Prozess. `find` liest keine Feldwerte; Namens-/Typvergleich und
AutomationId-Endungen behalten die Suchsemantik des Workers einschließlich
Wildcard-Zeichen und Backtick-Escapes. Exakte Vergleiche laufen über die
invariante Windows-Zeichenfolgenordnung; die Wildcard-Auswertung ist begrenzt
und scheitert bei überschrittenem Budget ausdrücklich.

`read_page` behält Inhaltsgrenzen, den kataloggebundenen Überschriftencontainer
und die gegen den Zeilenanker berechnete Textgruppierung. `subpages` bindet
Beschriftung und Wert über direkte Geschwister, filtert Übermittlungsaktionen
und entfernt doppelt exponierte Verweise. Ein abgeschnittener Unterseitenbaum
scheitert mit `native-incomplete`; `find` meldet wie bisher `incomplete` und
`stats.truncated`. `positions` liest die sichtbaren, eindeutig formatierten
`»…« bearbeiten`-Verweise als read-only-Projektion; Anlegen und Löschen bleiben
gesperrt. Ist nach einem Seitenwechsel bereits die erwartete Überschrift,
aber noch nicht der vollständige Inhalt sichtbar, liest `positions` dieselbe
Übersicht in kurzen Abständen bis zu zwanzigmal innerhalb der ursprünglichen
Frist; die Pausen dazwischen ergeben zusammen etwa eine halbe Sekunde. Der Inhalt der Übersicht erschien in
der Praxis später, als zwei kurze Pausen abdecken. Es führt dabei
keine weitere Navigation aus. Für eine weitere Lesung muss ausreichend Zeit
für die Brückenwarteschlange bleiben; ein Abbruch bleibt als solcher erkennbar.
Ein Seitenwechsel, ein abgeschnittener Baum oder
ein weiterhin unvollständiges Inventar bleibt ein Fehler.
`ustva_read` projiziert einen einzelnen gebundenen GUI-Thread-Snapshot
in dasselbe fachliche UStVA-Modell wie der bisherige Worker-Pfad. Ein modaler
Dialog oder ein abgeschnittener Baum bricht die Lesung fail-closed ab; die
Übermittlung bleibt gesperrt. `ustva_select_period`, `ustva_open_section`,
`ustva_set_flag` und `ustva_change_value` verwenden dieselbe Seitenprojektion
für die Kontrolle nach der Aktion. `receipt_manager_list` liest das katalogisierte nichtmodale BelegManager-
Fenster und den Dirty-State des gebundenen Hauptfensters direkt aus zwei
begrenzten Qt-Snapshots. Runtime-IDs und Fingerprints bleiben mit den bestehenden
quittierten Belegmutationen kompatibel; eine nicht vollständig exponierte Liste
wird als unvollständig markiert und nicht als sichere Mutationsgrundlage ausgegeben.

### Formulardaten und lokale Prüfung

Mit `read_page({ form: true })` liest die Qt-Brücke den aktiven Eingabedialog
einschließlich der Felder außerhalb des sichtbaren Ausschnitts. Der Aufruf
scrollt nicht. `minX` und `maxX` gelten nur beim Lesen von Bildschirmzeilen.
Bei `form: true` und bei `check` mit `validation: true` kann `expectedPage`
die exakte Überschrift vorgeben. Beide Abfragen lesen den gebundenen Dialog
ohne vollständige Aufnahme des Fensters.

- `form.fields` nennt unter anderem Typ, Beschriftung, Gruppe, `objectName`,
  bestätigten SSE-Knoten `nodeName`, Schreibschutz und `inViewport`. Fehlende
  Nachweise ergeben `null`. Objektnamen gelten im jeweiligen Dialog und
  erlauben keinen Schreibzugriff.
- Erst `includeValues: true` ergänzt Text, Leerzustand, Auswahlindex und
  Schaltzustand. Passwortfelder, geschützte Eingaben sowie Kommentar- und
  Notizfelder werden ausgelassen. `form.uncovered` zählt ausgelassene
  Bedienelemente. Auch Beschriftungen und Prüftexte können Falldaten enthalten.
- `form.tables` beschreibt Spalten, Überschriften und Modellgröße. Zeilen
  können Platzhalter und Summen enthalten. Zellwerte liefert `table_read`.
- `form.summary` zählt ungültige und nicht beurteilte Felder und Tabellen.
  SSE meldet `contentIsValid` am einzelnen Element. Qt prüft mit
  `acceptableInput` die Eingabe gegen Maske und Validator. Ein formal
  passender Text kann in SSE fachlich beanstandet werden.

`check({ validation: true })` liest die lokale Vorschau `ValidationPreview`
und die Prüfflags des Formulars gemeinsam. `validation.fields.invalid` nennt
die von SSE beanstandeten Felder und Tabellen. `checked` und `uncovered`
zeigen die Reichweite der Prüfung. Die Meldungen in `preview.messages`
haben unter demselben Index in `preview.details` ihre Unterzeilen. Wiederholt
eine Unterzeile nur den Titel ihres Elternknotens, entfällt diese Wiederholung.
Gleichlautende, eigenständige Meldungen bleiben erhalten.

| `validation.state` | `beanstandungsfrei` | Bedeutung |
| --- | --- | --- |
| `issues` | `false` | Lokale Hinweise, ungültiger Dialog oder einzelne ungültige Elemente |
| `clear` | `true` | Vorschau meldet ausdrücklich keine Hinweise, Dialog ist gültig und kein gelesenes Element meldet einen Fehler |
| `unknown` | `null` | Ohne positiven Befund fehlen Nachweise, etwa bei ausgeblendeter Vorschau |

Ein lokales Ergebnis bewertet nur den aktuellen Dialog und die erfassten
Elemente. Es startet keine globale Prüfung. Die Angaben aus dem globalen
Prüfer und der Ergebnisleiste entfallen. Bei `validation: true` bleibt
`leerePflichtfelder` auf `null`, da eine leere Auswahl allein keine
Pflichtverletzung belegt. `ok` bestätigt den Lesevorgang.

### Navigation und Werkzeuge direkt im Qt-Modell

`find` mit `scope: "navigation"` und `type: "TreeItem"` liest auch geladene
Knoten unter eingeklappten Eltern. Jeder Treffer enthält den vollständigen
`path`, die Zustände `selected`, `expanded` und `on` sowie `gesperrt` für
Übermittlungszweige. Die Abfrage klappt nichts auf und lädt keine Kinder nach.
Ein unvollständiges oder verändertes Modell beendet die Abfrage mit einem Fehler.

Mit `scope: "current"` und `type: "TreeItem"` liest `find` nur den aktuellen
Index und seine Vorfahren. Das Feld `visible` beschreibt die Sichtbarkeit
der Zeile im Baum. Ohne aktuellen Index gibt es keinen Treffer. Die Auswahl
im Baum allein bestätigt keinen Wechsel der Formularseite.

Bei beiden Abfragen ergänzt `includeStatus: true` den `status` jedes Treffers.
Die Brücke verwendet ausschließlich das typisierte Element des gebundenen
`NavigationViewModel` und festgelegte Lesezugriffe der geprüften `Dm.dll`.
Sie hält keine Elementzeiger über die Abfrage hinaus. Eine andere Modellversion,
ein unpassender Rollentyp oder ein veraltetes Protokoll bricht die Abfrage ab.

| Feld | Aussage von SSE |
| --- | --- |
| `hasData` | Der Abschnitt selbst enthält Daten. |
| `hasDataInBranch` | Der Abschnitt oder mindestens ein Unterabschnitt enthält Daten. |
| `marked` | Explizite Markierung `ready`, `unready` oder `unmarked` |
| `visited` | SSE führt den Abschnitt als besucht. |
| `hasNote`, `hasExplanation` | Vorhandensein einer Notiz bzw. Erläuterung, jeweils ohne deren Text |

`statusSummary` zählt alle gefilterten Treffer vor der Seiteneinteilung.
`withData`, `branchOnly` und `empty` unterscheiden eigene Daten, Daten
ausschließlich in Unterabschnitten und leere Zweige. Die Markierungen werden
getrennt gezählt. Weder ein Besuch noch ein gefüllter Abschnitt belegt eine
abgeschlossene Prüfung. Die Abfrage verändert keine Markierung.

`scope: "commands"` erfasst bekannte Schaltflächen der Werkzeugleiste
(`Button`) und bereits angelegte Einträge des Navigationsmenüs (`MenuItem`).
Die Abfrage öffnet kein Menü und liefert keine Aktionskennungen. Der Zustand
einer Kontextaktion kann sich beim Öffnen des Menüs ändern.

Alle drei Abfragen erlauben auch `name` und `contains`. Eine AutomationId ist hier
unzulässig. `count` zählt die Treffer der Antwort, `total` alle Treffer.
Pro Antwort werden bis zu 100 Einträge geliefert. Bei `incomplete: true`
dieselbe Abfrage mit `nextOffset` als `offset` wiederholen. Jede Abfrage liest
das aktuelle Modell neu. Nach einer Änderung wieder bei null beginnen.

Bei gleichnamigen Seiten übernimmt `goto` den vollständigen `path` als
`navigationPath` zusätzlich zu `pageId` oder `name`. Nur dieser Pfad darf
geöffnet werden. Danach müssen Zielseite und aktuell ausgewählter Modellpfad
übereinstimmen. Fehlt der Pfad oder ist er gesperrt oder mehrdeutig, endet
der Auftrag ohne Klick, globale Suche oder Blättern. Blätteroptionen sind
mit einem expliziten Pfad nicht kombinierbar.

Um den Eintrag nur einzublenden, übernimmt `scroll` mit `mode: "intoview"`
denselben `navigationPath`. Qt zeigt die Zeile an und kann dabei Vorfahren
aufklappen. Überschrift, Modell, Auswahl und Sichtbarkeit werden geprüft.
Eine bereits sichtbare Zeile erfordert keine Aktion. Beide Pfadvarianten und
die Kataloge benötigen eine passende Qt-Brücke. Eine fehlende Bestätigung
führt zu keinem zweiten Versuch.

### Navigation ohne expliziten Pfad

`goto` führt Navigation vollständig über die gebundene Qt-Verbindung aus.
Es unterstützt die bestehenden Ziel-/Suchaliase, `pageId`, Schrittgrenzen und
Richtungen. Ein sichtbarer Navigationseintrag bindet über seinen exakten Namen,
Runtime-ID, das Fenster und die Viewportposition den hierarchischen Modellindex;
ein abgeflachter Accessibility-Zeilenindex wird nicht als Wurzelindex verwendet.
Der gebundene Index wird über das vorhandene Qt-Signal `gotoModelIndex` geöffnet;
eine bloße Auswahl oder ein physischer Mausklick ist dafür nicht erforderlich.
Bei eingeklappten Zweigen kann die Brücke das begrenzte Navigationsmodell
nach einem exakten Namen durchsuchen. Ein eindeutiger, auswählbarer Treffer
bindet Baum, Modell, sämtliche Vorfahren, Startseite und Fenster. Direkt
vor der Aktivierung werden Pfad und Übermittlungssperre erneut geprüft.
Mehrdeutige, unvollständige oder gesperrte Treffer stoppen die Navigation.
Erst eine vollständige Suche ohne Treffer gibt den bisherigen Suchweg frei.
Die globale Suche bindet Feldvorwert, Suchschaltfläche und die Titelspalte des
Ergebnisses. Der bestehende Formularpfad berücksichtigt Rückwärtsverlauf,
Wiederholungen, Überschreiten, Stillstand und Prüferdialoge. Bei nummerierten
Einträgen bindet die Zyklushistorie zusätzlich die vollständige zuletzt gelesene
Eintragsüberschrift; gleiche Detailseiten verschiedener Einträge sind dadurch
unterscheidbar. Frühere Übergänge bleiben auch nach einem Kontextwechsel
gespeichert. Jeder Weg verlangt
einen vollständigen frischen Inhaltsbeweis einschließlich aller Pflichtfelder
und profilierten Tabellen-/Summenprüfungen. Eine bereits sichtbare, aber
unvollständige Zielseite beendet weitere Navigation. Unbestätigte Aktionen werden
nicht wiederholt; ein ausgewählter Treffer gilt noch nicht als erreichte Seite.

Läuft die begrenzte Bereitschaft der globalen Suche ab, endet `goto` mit einem
Fehler, bevor weitere Navigationsaktionen beginnen. Später erscheinende Treffer
machen den abgebrochenen Auftrag nicht erfolgreich. Der vollständige normale
Such-/Tabellen-/Belegablauf benötigt einen eigenen Live-Nachweis; ein bestandener
Timeout-/Bereinigungsvertrag ersetzt ihn nicht.

### Fallmodell des Programms lesen

`case_outline` und `case_read` verwenden das Datenmodell hinter dem
Navigationsbaum. Die [Brücke](../native/qt/bridge-case-model.h) nimmt das
Modellelement der ersten Baumzeile und ruft darauf ausschließlich lesende,
exportierte Funktionen der Programmbibliothek `Dm.dll` auf: die Gliederung
als JSON-Text, die Suche eines Knotens über seinen Pfad und den Inhalt eines
Knotens als JSON. Dieselben Funktionen nutzt das Programm für seine eigene
Darstellung. Es wird keine Seite geöffnet und keine Auswahl geändert.

`case_page_status` verlangt `casePageStatusProtocol: 1`. Für die mit
`pageInfo` angeforderten Zustände liest die Brücke am selben Knoten
`getSectionVisited`, `isMarkedAsReady` und `isMarkedAsUnready`. Sie löst die
drei Funktionen einmal je Anfrage auf. Weder Seiteninhalt noch Notizen oder
Prüferzähler werden dabei angefordert. Die Qt-Reise vergleicht dieselben
Seiten vor und nach einem Rundgang im Programm.

`case_explanations` verlangt `caseExplanationsProtocol: 1`. Es liest
`isExplanationPossible` und `hasExplanation` je Knoten. Nur für eine
vorhandene Erläuterung fragt die Brücke mit `getExplanation` den Text ab
und wandelt ihn aus Windows-1252 nach UTF-8. Die Qt-Reise prüft das Lesen
vor und nach dem Setzen einer persönlichen Notiz. Ein eigener Vertragstest
prüft auch mehrzeiligen Text und widersprüchliche Angaben zur Präsenz.

Vor jedem Aufruf prüft die Brücke Fenster, Prozess und Fenstertitel, genau
einen Navigationsbaum, dessen Modellklasse, den GUI-Thread und den Typ des
Modellelements. Seitenpfade bestehen aus druckbaren ASCII-Zeichen und sind
in Länge und Anzahl begrenzt. Die JSON-Werte des Herstellers kommen als Wert
zurück und werden in der Brücke freigegeben; das setzt dieselbe Laufzeit- und
JSON-Bibliothek voraus. Die [Kompatibilitätsliste](../native/qt/compatibility.json)
bindet deshalb den genauen Stand von `Dm.dll`. Ein Zugriffsfehler in der
Herstellerbibliothek wird abgefangen, als `case-model-fault` gemeldet und
sperrt weitere Modellabfragen dieser Sitzung. Der Dateiname der Modelldatei
des Herstellers verlässt den Prozess nicht in einem Ergebnis: Die
[Projektion](../src/case-model-projection.ts) übernimmt nur benannte Felder.

Der [Executor](../src/qt-native-case-model.ts) bindet zuerst den Fall wie alle
Leseoperationen und liest dann Gliederung und angeforderte Seiten in einer
einzigen Anfrage. Eine Seite, die in der Gliederung fehlt, wird nicht
ausgegeben. Übermittlungsbereiche folgen derselben Namensregel wie der
Navigationskatalog. Weichen Gliederung und Seiteninhalt in der Inhaltsart
voneinander ab, endet der Aufruf mit `native-contract`.

`goto` mit `casePath` öffnet eine Seite über denselben Weg, den die
Oberfläche des Programms bei jedem Seitenwechsel nimmt: Die Brücke lässt
sich vom Modellknoten dessen eigenen Sprungpfad geben und reicht ihn an die
Navigationsfunktion des Modells weiter. Ein Sprungpfad wird nie aus Text
zusammengesetzt. Vorher gelten dieselben Bindungen wie beim Lesen;
zusätzlich muss die Seite offen sein, die der Aufrufer zuletzt gelesen hat,
das Fenster frei von Dialogen und Menüs sein und der Knoten existieren. Der
Aufruf ist eine eingezäunte Änderung mit Quittung. Fehler nach der Auslösung
gelten als unbekannter Ausgang. Der [Executor](../src/qt-native-case-goto.ts)
löst genau einmal aus und wartet begrenzt, bis das Modell die Seite als
offen nennt und die Überschrift im Fenster der Überschrift der Seite im
Modell entspricht: der eigenen Überschrift des Seiteninhalts, sonst dem Namen
im Navigationsbaum.

Die Zähler in `summary` liefert die Sitzung des Programms selbst; es ist
derselbe Aufruf, aus dem die Oberfläche ihre Fortschrittsanzeige speist. Die
Brücke fragt sie nur für `case_outline` ab, weil das Programm dabei seine
Prüfhinweise neu zählt.

Der Filter `text` von `case_outline` fragt die Suchfunktion des Modells
Seite für Seite in der Reihenfolge der Gliederung. Der Suchtext wird vorher
in den Zeichensatz des Programms übertragen; lässt sich ein Zeichen dort
nicht darstellen, lehnt die Brücke ab, statt ein ähnliches Zeichen zu
suchen. Die Antwort nennt nur Seitenpfade. Der Executor verlangt, dass jeder
Treffer eine Seite der Gliederung ist, und lässt Übermittlungsbereiche weg.
Ein ganzer Fall wird in mehreren Aufrufen durchsucht: Jeder hält die
Oberfläche des Programms nur für einen begrenzten Abschnitt an und nennt den
Eintrag der Gliederung, an dem der nächste fortsetzt. Der Executor verlangt,
dass jeder Abschnitt weiterkommt, dass Gliederung und offene Seite zwischen
den Abschnitten gleich bleiben und dass keine Seite zweimal genannt wird.
Zähler und Notizmarken liest nur der erste Aufruf.

`case_page_topics` verlangt `casePageTopicsProtocol: 1`. Es liest am
Modellknoten `getSectionName`, `getHelpTopicName` und
`getRedThreadTopicName`. Die Ausgabe enthält nur Namen mit höchstens
512 Zeichen. Steuerzeichen und Pfadtrenner führen zur Ablehnung. Die
Schnittstelle wertet keine Argumente oder Hilfedokumente aus.

`case_page_activation` verlangt `casePageActivationProtocol: 1`. Es liest
`isActive`, `isPathActive`, `isExplicitlySetFilterItem` und `isDeactivatable`
am Knoten der aktuellen Gliederung. Die Modellreise vergleicht Aktivierung
und Deaktivierbarkeit mit den entsprechenden Einträgen der Themenfilter.

`case_filter_details` verlangt `caseFilterDetailsProtocol: 1`. Es liest
`getFilterItemCaption`, `getFilterItemDescription` und
`getFilterItemInterviewQuestion`. Alle drei Texte stammen vom Knoten
der angefragten Seite. Die Modellreise und API Mega prüfen die Beschriftung
gegen die Einträge der Filterseiten des Einkommensteuerfalls.

`case_navigation_settings` verlangt `caseInsightProtocol: 1` und
`caseNavigationSettingsProtocol: 1`. Es liest am Navigationsmodell
`getAutoActivateFilterItemsOnGoto`, `isFilterItemActiveByDefault`,
`isAvailableFilterSet` und `isStoreCurrentNodeToFileActive`. Für diese
Abfrage sind weder Gliederung noch Schemakontext nötig.

`case_page_notes` verlangt `casePageNotesProtocol: 1`. Es liest
`isNotePossible`, `hasNote` und bei vorhandener Notiz `getNote` an den
angefragten Knoten. Die Brücke löst die Funktionen einmal je Anfrage auf.
Für die Notizmarken der Gliederung fragt sie je Knoten nur `hasNote` ab.
Das getrennte Protokoll des Notizfensters bleibt unverändert.

`case_file_status` verlangt `caseInsightProtocol: 1` und
`caseFileStatusProtocol: 1`. Die Brücke liest über den Schemakontext die
konstante Referenz der Datei und nur die Ergebnisse von `isNewFile`,
`isImportedFile` und `isReadOnly`. Die Bindung an Prozess, Fenster und
Falltitel wird geprüft. Die Abfrage braucht keine Gliederung und fordert
weder Prüfer noch Rückgängig-Liste an. Die Qt-Reise vergleicht den Zustand
vor und nach einer ungespeicherten Notiz.

`case_file_version` verlangt `caseInsightProtocol: 1` und
`caseFileVersionProtocol: 1`. Es liest über `getFileHeader` ausschließlich
die drei vorzeichenlosen 16-Bit-Werte aus `getMajorVersion`,
`getMinorVersion` und `getTechVersion`. Die Brücke öffnet keine Datei.

`case_content_versions` verlangt `caseInsightProtocol: 1` und
`caseContentVersionsProtocol: 1`. Über die konstante Referenz von
`getSharedSessionData` liest die Brücke ausschließlich `getContentVersion`
und `getElsterEricVersion`. Jeder Wert ist auf 64 Zeichen begrenzt. Die
Antwort lässt ausschließlich Versionsziffern mit Punkttrennung zu. Bei
fehlenden oder ungültigen Werten scheitert die gesamte Abfrage.

`case_checker` und `case_changes` lesen über dasselbe Modellelement zwei
Objekte der Sitzung: das Prüfermodell und den Rückgängig-Stapel. Die Brücke
erreicht beide über exportierte Zugriffsfunktionen und lässt sich ihren
Inhalt als JSON-Wert geben, das Prüfermodell über dessen eigene exportierte
Funktion, den Stapel über seine Beschreibung als Datenwert. Die exportierte
Funktion des Prüfermodells wird direkt aufgerufen; deshalb prüft die Brücke
vorher, dass das Objekt genau diese Klasse hat. Eine neue Prüfung wird nicht
angestoßen: Auch das Prüferfenster des Programms liest das Modell, wie es
steht. Es gelten dieselben Bindungen und dieselbe Fehlerbehandlung wie beim
Lesen der Seiten. Der [Executor](../src/qt-native-case-insight.ts) liest
zuerst die Gliederung und bindet jedes Ziel an eine Seite, die der Fall
anbietet; die [Projektion](../src/case-insight-projection.ts) übernimmt nur
benannte Felder und wandelt Absatzmarken in Klartext um.

Seitennotizen liest die Brücke über drei weitere exportierte Funktionen des
Modellelements: ob eine Seite eine Notiz tragen kann, ob sie eine trägt, und
deren Text. `case_outline` erhält die Pfade aller Seiten mit Notiz,
`case_read` den Text der gelesenen Seiten.

`case_note_set` schreibt eine Notiz nicht am Modell vorbei. Ein direkter
Schreibaufruf am Modellelement ändert zwar den Text, kennzeichnet den Fall
aber nicht als geändert; die Notiz ginge beim Schließen ohne Rückfrage
verloren. Die [Brücke](../native/qt/bridge-case-note.h) nutzt deshalb das
Notizfenster des Programms. Sie hat drei einzeln quittierte Schritte:

1. `show` ruft über den programmeigenen Befehlseingang den Befehl auf, mit
   dem auch die Schaltfläche der Werkzeugleiste das Notizfenster öffnet. Der
   Befehl läuft über die Warteschlange des Programms; das Fenster erscheint
   kurz danach.
2. `write` setzt den Text in das Eingabefeld des Fensters und ruft dessen
   eigene Übernahmefunktion auf. Danach liest die Brücke die Notiz aus dem
   Modell und gibt sie zurück.
3. `hide` schließt das Fenster.

Vor jedem Schritt prüft die Brücke Fenster, Prozess, Fenstertitel und
Fallmodell, dass die genannte Seite die offene ist und eine Notiz tragen
kann, und dass kein Dialog oder Menü über dem Hauptfenster liegt. `write`
verlangt außerdem genau ein sichtbares Notizfenster der erwarteten Klasse mit
genau einem Eingabefeld, dessen Text der Notiz des Modells entspricht. Der
Befehl schaltet das Fenster um; `show` wird deshalb abgelehnt, wenn es schon
offen ist. Der Text wird in den Zeichensatz des Programms (Windows-1252)
gewandelt; was sich nicht verlustfrei wandeln lässt, lehnt die Brücke vor
jeder Wirkung ab.

Der [Executor](../src/qt-native-case-note.ts) liest Gliederung und
Notizstand, lehnt gesperrte, unbekannte und nicht offene Seiten ab und lässt
ein Notizfenster unberührt, das schon offen ist: Es kann ungesendeten Text
des Menschen enthalten. Nach `show` wartet er, bis das Fenster die Notiz
dieser Seite zeigt, und löst keinen Schritt zweimal aus. Vor jeder erneuten
Abfrage prüft er, ob die Wartefrist nach dem Aufwachen noch läuft. Ist sie
abgelaufen, meldet er `native-incomplete` und versucht keine Texteingabe.
Das Fenster folgt der offenen Seite, deshalb bindet jeder Schritt die Seite neu.

Die synthetischen Tests prüfen [Projektion, Filter, Sperren und
Ablehnungen](../test/qt-native-case-model.mjs), den
[Seitenwechsel](../test/qt-native-case-goto.mjs) über Schema, Routing und
Executor, [Prüfhinweise und Rückgängig-Liste](../test/qt-native-case-insight.mjs)
sowie das [Schreiben von Notizen](../test/qt-native-case-note.mjs) mit
verspätetem Fenster, fremdem Fensterinhalt und abweichender Rückmeldung.
Die Live-Reise
`npm run test:live-case-model` vergleicht das Modell am offiziellen Musterfall
mit der geöffneten Seite und der sichtbaren Tabelle und öffnet jede freie
Seite des Falls einmal über ihren Pfad. Die Textsuche muss einen Wert der
zweiten Seite und einen ungespeicherten Zellentext genau auf dessen Seite
finden. Sie hält außerdem die Hinweise des
Modells gegen das Prüferfenster des Programms und die Rückgängig-Liste gegen
eine neu angelegte Tabellenzeile. Eine Notiz wird gesetzt, geändert, von
einer anderen Seite aus gelesen und wieder entfernt. `npm run perf:api-mega`
speichert zusätzlich eine Notiz mit dem Fall und liest sie nach dem
Wiederöffnen aus dem Modell.

#### Bekannte, noch nicht angebundene Wege

Die Untersuchung des Fallmodells hat weitere Wege des Programms gezeigt, die
ohne Tastatur und Maus auskämen. Sie sind am Programm beobachtet, aber nicht
Teil der API. Vor einer Anbindung braucht jeder einen eigenen Vertrag,
synthetische Gegenfälle und eine Live-Reise.

| Weg | Beobachtet | Offen |
| --- | --- | --- |
| Datenstand der Falldatei | Zusätzlich zu den Kennzeichen von `case_file_status` kennt die Datei einen Datenstand. | Eine belastbare Zuordnung der Zustände fehlt. |
| Erläuterung schreiben | `case_explanations` liest die Erläuterungen des Falls. | Ein Schreibweg ist nicht untersucht. |
| Altdaten je Seite | Die Gliederung liefert die Summe in `summary.withOldData`. | Die Bedeutung des Parameters für den einzelnen Knoten ist noch offen. |
| Seite als fertig oder unfertig markieren | Das Programm führt dafür eigene Befehle für die offene Seite. | Wirkung auf den Fall, Rücknahme und Nachweis über das Modell sind nicht belegt. |
| Befehlseingang des Programms | Über ihn lassen sich benannte Programmbefehle auslösen und ihre Verfügbarkeit abfragen. `case_note_set` nutzt genau einen davon. | Nur einzeln freigegebene Befehle mit eigenem Vertrag; kein freies Durchreichen. Befehle für Übermittlung, Versand und Druck bleiben ausgeschlossen. |
| Prüfung nach einer Änderung | Die Prüfhinweise von `case_checker` sind der Stand, den das Programm gerade führt. | Ob und wann das Programm sie nach einer regelrelevanten Änderung selbst erneuert, ist nicht belegt. |

Nicht verwendet werden die sitzungsweiten Variablen des Programms: Sie
enthalten Lizenzangaben und gehören in keine Antwort. Die Variablen des
Datenschemas lassen sich nicht stabil lesen.

## Interne Belegtransaktionen

Die folgenden nativen Belegwege bleiben im normalen API-/MCP-Betrieb gesperrt.
Ihre Implementierung und interne Verifikation sind von der öffentlichen
Freigabe getrennt; insbesondere aktiviert `qtNativeRuntime` keine interaktive
Test-Lease.

`receipt_manager_update` bindet die vollständige Liste, die exakte Zeile und den
Detailfingerprint vor jeder Feldänderung. Die sieben profilierten Belegfelder
bleiben an dasselbe BelegManager-HWND gebunden; ein neu geöffnetes Fenster
beendet die Transaktion vor weiteren Eingaben. Die Felder
werden im GUI-Thread über ihre Qt-Widgets geändert: literal eingefügter Text mit
Modell-Commit, typisierte Steuersatzauswahl und binärer Netto-Schalter. Jede Aktion
prüft den frischen Vorwert und erhält eine Transportquittung; danach folgen ein
unabhängiger Detail-Readback, das Schließen der Detailansicht und die Prüfung von
Zielidentität, allen übrigen Zeilen, Belegzähler, Fenstermenge und Dirty-State.
Unbekannte Ausgänge werden nicht wiederholt. Ein Rollback schreibt ausschließlich
eindeutig eigene, weiterhin unveränderte Zielwerte zurück und prüft den Abschluss.
Ohne beweisbaren Abschluss meldet die API `cleanupRequired`. Die interaktive
Belegfreigabe und die Profilgrenzen gelten auch für diesen Pfad.

`receipt_manager_import` prüft Endung, PDF-Kopf und SHA-256 der Quelldatei sowie
Liste, Zähler, Entwurfsfreiheit, Fenstermenge und Dirty-State, bevor es etwas
auslöst. Danach drückt es im GUI-Thread die katalogisierten Schaltflächen
„Neuer Beleg“ und „Datei auswählen“. Den dadurch geöffneten nativen
Öffnen-Dialog bedient die Brücke im SSE-Prozess: Sie verlangt genau einen
sichtbaren Dialog dieses Prozesses mit profiliertem Titel, dem BelegManager als
Besitzer, Dateiname-Beschriftung und Öffnen-Schalter, setzt den exakten Pfad,
liest ihn zurück und stellt Öffnen erst danach in die Nachrichtenschlange.
Erfolg verlangt einen geschlossenen Dialog, die Vorschauseite mit Bild statt
der Auswahlseite, genau einen neuen Entwurf, unveränderte übrige Belege,
Fenstermenge und Dirty-State sowie eine unveränderte Quelldatei, jeweils in
zwei Beobachtungen. Scheitert der Ablauf bei offenem Dialog, bricht die Brücke
genau diesen Dialog ab; der Entwurf wird gemeldet und nie automatisch erneut
angelegt. Der Weg braucht weder Vordergrund noch physische Eingabe und
funktioniert auch auf dem versteckten Desktop.

`receipt_manager_delete` bindet Liste, Zähler, Zeile, Fenstermenge und Dirty-State
und wählt die Zeile über die Tabellenzelle. Danach drückt es den profilierten
Toolbarbefehl „Löschen“; der namenlose Löschbefehl der Belegdatei in der
Vorschau trägt eine andere AutomationId und ist nie erreichbar. Die Bestätigung
muss genau einmal mit profiliertem Titel, Text und den zwei Antworten
erscheinen, sonst beantwortet die API sie mit der profilierten Abbruchantwort.
Ist die Bestätigungsantwort einmal ausgelöst, folgt nie mehr eine Gegenantwort.
Erfolg verlangt einen geschlossenen Dialog, genau eine Zeile weniger,
unveränderte übrige Belege, Fenstermenge und Dirty-State in zwei
Beobachtungen.

Mit Qt-Backend setzt die API `receipt_manager_bulk_upsert` aus den öffentlichen
Einzeloperationen Liste, Lesen, Import, Update und Klassifikation zusammen,
statt den Worker-Plan zu starten. Jeder Schritt trägt dabei seine eigenen
Bindungen und Prüfungen. Nach einem Import liest der Plan den neuen Entwurf
einmal, damit das Update genau den vom Einzelread gemeldeten Detail-Fingerabdruck
bindet. Identitätsprüfung, Abbruch beim ersten unklaren Eintrag, Rücknahme
importierter Entwürfe über `receipt_manager_delete` und der abschließende
Listenvergleich folgen dem bisherigen Plan. Ohne Qt-Backend bleibt der
Worker-Plan zuständig.

`receipt_manager_link` bindet Zielseite, Start- und Footertext sowie die vollständige
Belegliste ohne Entwürfe. Jede binäre Checkboxänderung prüft im GUI-Thread das
unveränderte Fenster, die exakte Zeile und den alten Modellzustand, bevor sie
`Qt::CheckStateRole` setzt. Nach jeder Änderung müssen sämtliche Beleginhalte,
übrigen Checkboxzustände und der Zähler stimmen. Der Dirty-State der Hauptseite
wird vor Übernehmen hinter dem eigenen Dialog gelesen; dessen Titel und konkrete
Fenster-ID müssen zusammenpassen. Fremde Dialoge bleiben gesperrt. Nach Übernehmen
folgen die bestehende Beobachtungsfrist für den fingerprintgebundenen
Belegwerte-Dialog und ein erneutes Öffnen mit vollständiger Persistenzprüfung.
Ein unveränderter Auftrag schließt mit Abbrechen. Unbestätigte Änderungen werden
weder wiederholt noch durch eine Gegenänderung verdeckt; unsichere Zustände melden
`cleanupRequired`. Batch- und Legacy-Einzelmodus behalten ihre API-Verträge.

## Speichern

Für `save` muss der aktuelle vollständige Pfad aus dem Titel, der
Qt-Dokumenteigenschaft oder dem Datenmodell von SSE hervorgehen. Ein
Startargument allein reicht auch bei passendem Dateinamen und Hash nicht.
SSE setzt die Qt-Dokumenteigenschaft nicht. Die [Brücke](../native/qt/bridge-model-file.h)
liest deshalb über exportierte, nur lesende Zugriffe von `Dm.dll` und
`DMBasicServices.dll` den Dateinamen, den das Modell für den offenen Fall
führt. Der Lader prüft beide Bibliotheken über ihren SHA-256-Wert. Ist das
Modell nicht lesbar, liefert die Brücke keinen Beleg. Bei gekürztem Titel
ohne Pfadbeleg, offener Suche, Korrekturen und Fällen mit vorhandenem oder
unbekanntem Übermittlungsstatus gilt weiterhin der Worker-Vertrag.
Die API prüft den Vorher-Hash und den stabilen Dateistand. Der GUI-Thread
bindet den Schalter „Sichern“ an Hauptfenster, Fall und Seite und vergleicht
den Hash unmittelbar vor dem Auslösen erneut. Dafür muss die Datei auf
einem lokalen Festlaufwerk liegen und darf höchstens 64 MiB groß sein.
Während dieser Prüfung ist sie gegen Änderungen gesperrt. SSE benötigt
die Freigabe zum Austausch der Datei beim Speichern. Bei bereits
deaktiviertem Schalter wird der Zustand erneut gelesen.

Nach der einmaligen Aktivierung wartet die API auf die beständige
Deaktivierung des Schalters, bevor sie die Datei erneut öffnet. Sie prüft
Hashwechsel, nicht rückläufige Schreibzeit, Fallart, Jahr, Übermittlungsstatus,
Dateipfad und Fensterzustand. Ein unbestätigter Ausgang erfordert den
Abgleich von Datei und SSE-Fenster. Die API wiederholt das Speichern nicht.

## Profilierte Feldänderungen

Im [Produktprofil 2025](../src/qt-native-public-profile.ts) benötigt `toggle`
ein eindeutig gebundenes binäres Kontrollkästchen mit dem Katalogeintrag
`sse_toggle`. `tracked_set_value` ist auf einzeilige Textfelder mit geprüftem
Fallpfad und Hash begrenzt. Unter `gew_erfass.allgemeine_angaben_unternehmen`
sind `name_unternehmer`, `vorname_unternehmer`, `firmenname`,
`art_des_unternehmens`, `strasse` und `adressergaenzung` freigegeben.
Auf der Wirtschaftsgutseite von `Gew` und `GewErfass` ist es `belegnummer`.
Für beide Operationen muss der Katalog das Rücklesen des Feldes ohne
Ergebnisvergleich oder Seitensummen vorsehen.

Als Betragsfeld ist `kontofuehrungsgebuehren_pauschal` unter
`est.sonstige_werbungskosten_fahrten` freigegeben. Es hat keine Seitensummen.
Qt schreibt nur, wenn `value` und
`expectedAfter` übereinstimmen und schon der Anzeigeform von SSE entsprechen,
etwa `18,00` oder `1.234,00`. SSE würde jede andere Eingabe beim Übernehmen
umformatieren. Solche Eingaben bleiben deshalb beim Worker.

Wie beim Worker verfolgt ein Schreiben auf dem sichtbaren Desktop
standardmäßig die Werte-Info. Auf dem isolierten Desktop geschieht das nur mit
`trackResults: true`. Die [Qt-Verfolgung](../src/qt-native-public-results.ts)
prüft zuerst Fallbindung, Seite, Vorwert und Epoche. Erst dann öffnet sie die
Werte-Info über „Mehr Details“, falls sie noch nicht offen ist. Ist neben
Tipps und Werte-Info ein weiteres Werkzeugfenster offen, entscheidet der
Worker vor jeder Aktion. Ein frisch geöffnetes Fenster muss zweimal gleich und
vollständig gelesen werden; scheitert das, schließt die Verfolgung es wieder.
Nach jedem geänderten Wert liest sie die Tabelle nach 500 ms erneut. `ergebnisDiff`
nennt wie beim Worker die Zeilen, deren Spalte „Aktuell“ sich nicht nur in der
Schreibweise geändert hat. Eine unvollständige
Lesung gilt als verfehlte Nachbedingung und nimmt den eigenen Wert zurück.
Ein Fenster, das die Verfolgung selbst geöffnet hat, schließt sie am Ende über
den Qt-Weg von `window_close`. `fill_fields` hält es über den ganzen Plan offen.
Rücknahmeschritte werden wie beim Worker nicht verfolgt. `resultLabels`,
Summenvergleiche und andere Feldprofile bleiben beim Worker. Unzulässiger Text in einem erkannten Profil wird abgelehnt.
Die API prüft vor jeder Änderung den Vorwert und anschließend den Zielwert
und Speicherstatus. Ein bereits erreichter Zielwert wird ohne Eingriff geprüft.
Öffnet das Textfeld beim Einfügen eine eigene Vervollständigungsliste, darf
die Brücke ausschließlich das zu diesem Feld und Modell gehörende Popup
ausblenden. Sie wählt keinen Vorschlag aus. Ein fremdes Popup stoppt den
Commit und erfordert die Kontrolle des Feldzustands.

`fill_fields` prüft vorab, ob sämtliche Schritte unterschiedliche unterstützte
Textfelder auf derselben Seite betreffen. Prozess, Fenster, Fallpfad, Hash und
`trackResults` müssen im ganzen Plan übereinstimmen. Ein nicht unterstützter
Plan bleibt als Ganzes beim Worker. Die [Qt-Sitzung](../src/qt-native-public-bulk.ts)
prüft Vorwerte und liest das Ergebnis jedes Schritts sowie abschließend die
Seite zurück. Eine Rücknahme setzt eine unveränderte Bindung und den erneuten
Nachweis der eigenen Werte voraus. Bei ungeklärtem Ausgang oder verlorener
Bindung endet der Plan ohne weitere Schreibversuche.

## Navigationsschaltflächen

`click` kann die fünf Schaltflächen aus [USTVA_SECTIONS](../src/ustva.ts)
auf der Seite „Umsatzsteuer-Voranmeldungen“ direkt aufrufen. In der
Gewinn-Erfassung führen zwei weitere Bindungen von „Allgemeine Angaben zum
Unternehmen“ zum Themenfilter Umsatzsteuer und zu den Finanzamtsangaben.
Voraussetzungen sind die genaue AutomationId aus dem
[Navigationsprofil](../src/qt-native-navigation-buttons.ts), die passende
Fallart und beide Seitenüberschriften. Der Aufruf prüft die tatsächliche
Zielseite und den unveränderten Speicherzustand. Nach einem ausgelösten
Qt-Befehl gibt es keinen Mausklick zur Wiederholung. Für `name: "Zurück"`
ohne AutomationId genügen beide verschiedenen Seitenüberschriften in jeder
Fallart. Die Seite muss genau eine aktive, sichtbare Schaltfläche „Zurück“
zeigen, sonst entscheidet der Worker vor jeder Aktion. „Zurück“ folgt dem
Seitenverlauf der Sitzung. Andere Aufrufe wie Radioauswahl, Baumerweiterung
oder die freie Textsuche bleiben beim Worker.

Links der Anleitung neben einer Seite folgt `click` über den
[Anleitungslink](../src/qt-native-guide-link.ts) ebenfalls ohne Mausklick,
auch auf dem isolierten Desktop. Die Anleitung ist Webinhalt, dessen Links
keine Accessibility-Aktion anbieten. Die [Brücke](../native/qt/bridge-web-link.h)
lässt deshalb die Seite selbst den einen Link mit genau diesem Text anklicken
und meldet deren Antwort über ein Ticket. Voraussetzungen sind `name` ohne
AutomationId und beide verschiedenen Seitenüberschriften. Der
Accessibility-Baum muss genau einen aktiven, sichtbaren Link dieses Namens in
der Anleitung zeigen und kein gleichnamiges Bedienelement außerhalb. Sonst
entscheidet der Worker vor jeder Aktion, ebenso bei einer Brücke ohne
`webLinkProtocol`. Findet die Seite den Link nicht genau einmal sichtbar,
klickt sie nichts, und der Zustand gilt als unverändert. Nach dem Klick
belegt nur die erwartete Zielseite den Erfolg. Bleibt sie aus, ist der
Ausgang unbekannt, und die API wiederholt den Klick nicht. Ein Link, der nur
ein Symbol zeigt, heißt wie sein Accessibility-Knoten nach seinem Titel. Öffnet
oder schließt das Programm beim Seitenwechsel sein eigenes Fenster
Steuer-Spar-Tipps, gilt das nicht als Störung.

`position_create` legt eine leere Einnahmenposition über die
[Positionsanlage](../src/qt-native-position-create.ts) ohne Mausklick an. Die
Abfolge entspricht der des Workers. Der Erfassungslink der Anleitung öffnet
die neue Position, die Bezeichnung wird in das eine beschreibbare Namensfeld
geschrieben, „Zurück“ führt zur Übersicht, und der Link „»Name« bearbeiten“
öffnet die neue Zeile als Beleg noch einmal. Vor dem ersten Link gelten die
Bedingungen des Workers: Fall und Hash stimmen, die getrennte Sicherung ist
bytegleich, die Übersicht „Erlöse Lieferungen/Leistungen“ ist vollständig
gelesen, und ihr Inventar entspricht `expectedPositions`. Was davon
abweicht, entscheidet und meldet der Worker, ebenso ohne `webLinkProtocol`.
Jeder Schritt wartet begrenzt auf seine vollständig geladene Seite. Die neue
Position muss leer sein, 19 Prozent zeigen und darf keinen vergebenen Namen
tragen. Nach dem ersten Link endet jeder Zweifel mit
`position-create-incomplete` und `cleanupRequired: true`. Die API wiederholt
nichts und löscht nichts. Hat die Seite den Erfassungslink nachweislich
nicht angeklickt, bleibt der Zustand unverändert.

## Menüs und Nebenfenster

`menu` liest ohne `name` und ohne `alle: true` die Menüleiste. Mit dem
Menüprotokoll der Brücke liest die API dafür nur den Zustand der Leiste
am gebundenen Fenster. Ältere Brücken liefern die Leiste über den gesamten
Accessibility-Baum. Mit `name`
öffnet die API ein eindeutig passendes, freigegebenes Hauptmenü oder liest
das bereits offene Menü desselben Namens. Es bleibt anschließend geöffnet.
`alle: true` erfordert geschlossene Menüs und liest die Hauptmenüs von links
nach rechts. Übermittlungsmenüs werden als gesperrt aufgeführt. Die API
schließt jedes selbst geöffnete Menü vor dem nächsten. `menu_close` schließt
nur das gebundene aktive Menü, falls ein angegebener Name dazu passt.
Erfolg verlangt, dass anschließend kein Popup mehr sichtbar ist.

`menu_click` unterstützt im offenen Menü „Extras“ ausschließlich die
exakten Einträge „Steuerprüfer“, „Werte-Info Strg+F8“ und „BelegManager“. Das zugehörige
Werkzeug muss geschlossen sein. Die [Menüaktion](../src/qt-native-menu-trigger.ts)
benötigt genau einen aktiven, gebundenen Eintrag. Nach dem Auslösen prüft
die API das geschlossene Menü, das neu sichtbare Werkzeug, unveränderte
Nebenfenster und den Speicherstatus. Andere Einträge behalten den Worker-Weg.

SSE baut den BelegManager innerhalb des ausgelösten Befehls als
anwendungsmodales Fenster auf und bleibt dabei länger im Befehl, als eine
Brückenanfrage dauern darf. Die Brücke stellt diesen einen Befehl deshalb in
die Ereigniswarteschlange und prüft die Bindung beim Ausführen erneut. Den
Ausgang belegen danach das vollständige Fensterinventar und der
Speicherstatus des Hauptfensters, den die Brücke trotz des modalen
BelegManagers lesen darf. Eine Leseanfrage, die vor ihrer Ausführung
abgebrochen wurde, weil SSE den BelegManager noch aufbaut, wird bis zum Ende
von `waitMs` wiederholt.

`export_csv` öffnet über den [Qt-Export](../src/qt-native-csv-export.ts) das
Menü „Datei“ und löst darin genau den gebundenen Eintrag „Export für das
Finanzamt (CSV-Dateien)“ aus. Auch der Exportdialog ist anwendungsmodal; die
Brücke stellt den Befehl deshalb ebenso in die Ereigniswarteschlange. Danach
kann der Menüzustand nicht mehr gelesen werden. Das vollständige
Fensterinventar belegt deshalb, dass das Popup geschlossen und genau ein
Exportdialog erschienen ist. Die API beschreibt den Dialog wie der Worker:
Sie nimmt die Qt-Schaltflächen unter denselben zwei relativen Prüfpunkten und
bildet daraus denselben Entscheidungs-Fingerprint. `dialog_answer` des
Workers erkennt den Dialog dadurch unverändert. Andere Nebenfenster als
Steuer-Spar-Tipps und Werte-Info, ein bereits offener Exportdialog oder eine
Brücke ohne `csvExportTriggerProtocol` lassen den Aufruf vor dem Öffnen des
Menüs beim Worker. Erscheint der Dialog, lässt sich aber nicht exakt so
beschreiben, meldet die API ihn als offen und beantwortet nichts.

Die [Exportantwort](../src/qt-native-csv-export-answer.ts) beantwortet
„Schließen“ im Exportdialog und „OK“ in der Meldung „Export erfolgreich
durchgeführt!“ ohne Mausklick. Der übergebene Fingerprint muss frisch dem
entsprechen, den der Worker für den Qt-Baum bildet: der
Zwei-Punkt-Beschreibung des Exportdialogs oder der vierteiligen
Dialogbeschreibung der Meldung. Der Dialog muss das aktive modale Fenster
sein. Danach muss er innerhalb von `waitMs` aus dem vollständigen
Fensterinventar verschwinden. Ein danach neu erschienenes Fenster beschreibt
Qt nicht; die Antwort meldet es zur frischen Lesung. Jede Antwort, die die
Brücke vor dem Auslösen ablehnt, bleibt beim Worker.

Der Exportlink „Klicken Sie hier, um Ihre Daten zu exportieren“ bietet in Qt
keine zugängliche Aktion. Wie bei den Links der Anleitung lässt die Brücke
deshalb die Seite des Dialogs selbst den einen Link mit diesem Text anklicken.
Sie nimmt dafür nur den aktiven modalen Exportdialog an, den Titel und
Fensterhandle benennen. Als Beleg gilt wie beim Worker: Der Exportdialog
bleibt offen, und innerhalb von `waitMs` erscheint als einziges neues Fenster
der Windows-Dialog „Ausgabe-Verzeichnis wählen“. Die Antwort nennt ihn unter
`newDialogs` als gesehen, nicht als gelesen. Schaltflächen und Fingerprint
fehlen, denn die Brücke liest keine fremden Windows-Dialoge.
`file_dialog_select` bindet ihn über Titel und Besitzer. Wer ihn stattdessen
beantworten will, liest ihn mit `dialog_list`. Hat die Seite
nachweislich nichts angeklickt, bleibt der Zustand unverändert. Bleibt der
Ordnerdialog aus oder erscheint etwas anderes, ist der Ausgang unbekannt.
Eine Brücke ohne `exportLinkProtocol` lässt den Link beim Worker.

Solange der Exportdialog offen ist, liest `dialog_list` ihn über die
[Qt-Exportliste](../src/qt-native-csv-export-list.ts), allein oder unter
seiner Erfolgsmeldung. Beide Beschreibungen tragen den Fingerprint, den der
Worker bildet, sodass jeder der beiden Antwortwege sie annimmt. Die Fenster
erscheinen wie beim Worker nach absteigender Fläche. Die Schaltflächen
nennen als Quelle `qt-accessibility`, und `qtReadOk` ersetzt die UIA- und
MSAA-Marken. Daneben dürfen nur das Hauptfenster, Steuer-Spar-Tipps und
Eingabeanzeigen des Systems offen sein. Für den sichtbaren Ordnerdialog
prüft `sse-uia.exe` Klasse, Titel, Prozess und Besitzer vor und nach der
Lesung. Stimmen zudem beide Fensterlisten überein, liefert die API die
Qt-Beschreibung des Exportdialogs und die Windows-Schaltflächen samt
Fingerabdruck mit `backend: "qt-win32-uia"`. Bei unbekannten Fenstern
oder einer geänderten Fensterliste kann der Worker erneut lesen. Wechselt
während der Qt-Bindung das Startfenster, prüft Win32 für eine explizite PID
noch einmal das gesamte Inventar. Nur ein bestätigtes Hauptfenster ohne
Dialog erlaubt dabei die direkte Antwort.

Den Ordnerdialog „Ausgabe-Verzeichnis wählen“ bedient
`file_dialog_select` über den [Qt-Exportordner](../src/qt-native-export-folder.ts)
ebenfalls ohne Mausklick. Die Brücke schreibt den exakten, leeren Zielordner
in das Ordnerfeld des Dialogs und löst dessen Befehl „Ordner auswählen“ aus.
Vorher legt sie den Fokus auf diesen Befehl. Mit dem Fokus im Feld würde der
Dialog den Ordner nur öffnen, statt ihn auszuwählen. Der Dialog muss dem
gebundenen Hauptfenster gehören, während genau ein CSV-Exportfenster wartet.
Danach muss er innerhalb von `waitMs` verschwinden. Andere Datei- und
Ordnerdialoge, ein nicht leerer Ordner und eine Brücke ohne
`exportFolderProtocol` bleiben beim Worker.

`save_as` läuft über [Qt-Speichern-unter](../src/qt-native-save-as.ts) ohne
Tasten und Mausklicks. Die Brücke löst den gebundenen Eintrag „Speichern
unter...“ im Menü „Datei“ aus, schreibt den exakten Zielpfad in das
Dateinamenfeld des Windows-Dialogs und löst dessen Befehl „Speichern“ aus.
Der Dialog muss dem gebundenen Hauptfenster gehören und einen Titel der Form
„… speichern“ tragen. Vorher gelten die Bedingungen des Workers: Quelldatei
und Hash stimmen, die Zieldatei fehlt, der Zielordner besteht, und neben dem
Hauptfenster ist höchstens Steuer-Spar-Tipps offen. Was davon abweicht,
bleibt beim Worker, ebenso eine Brücke ohne `saveAsProtocol`. Als Beleg
dient dieselbe Rücklesung wie beim Worker. Der Dialog ist verschwunden, die
Zieldatei liest sich zweimal gleich, die Quelldatei ist unverändert, das
Fenster nennt den Zielpfad, und die Kopfdaten weisen denselben Fall aus.
Erkennt die Brücke den Dialog nicht, bricht sie ihn ab und meldet den
unveränderten Zustand. Eine Rückfrage nach dem Speichern beantwortet sie
nicht. Das Ergebnis nennt dann die offenen Dialoge und einen unbekannten
Ausgang.

Beim Start erkennt die native Dialogliste auch das breite Qt-Hauptfenster
„Steuerprogramm“, sofern es der einzige Hauptfensterkandidat ist. Eine
schmale Rückfrage zur Wiederherstellung bleibt in der Dialogprüfung.

Die Schaltfläche für „Erlöse Lieferungen/Leistungen“ in „Übersicht
Betriebseinnahmen“ ist für `click` über Qt freigegeben, wenn beide
Überschriften und die AutomationId `.BE.Einnahmen.Button` gebunden sind.

`archive_cases` verwendet mit nativer Laufzeit vor dem Archivieren und vor
jedem Entfernen einer Quelldatei die frische Win32-Prozessliste. Auch
laufende SSE-Versionen anderer Profile sperren die Archivierung.

`case_create` führt die Schritte des Fallassistenten ohne Mausklick aus,
sobald die Startseite gelesen ist. Den Startlink löst die Anleitung selbst
aus. Die Auswahl des Navigator-Modus und „Weiter“ sind Schaltflächendrücke
auf der Seite „Beginn der Datenbearbeitung“. Die Auswahl bleibt auf ihrer
Seite und hat keinen eigenen lesbaren Zustand. Erst „Weiter“ mit der
erwarteten Zielseite belegt sie. Den Speicherdialog eines Falls ohne Datei
öffnet der [Qt-Speicherdialog](../src/qt-native-save-dialog.ts) über
denselben gebundenen Menüeintrag wie `save_as`. Vorher müssen die Seite der
Stammdaten, das eine Fallfenster und das geschlossene Menü „Datei“ gelesen
sein. `file_dialog_select` trägt danach den neuen Pfad ein und löst
„Speichern“ aus. Dafür muss der Dialog dem gebundenen Hauptfenster gehören
und einen Titel der Form „… speichern“ tragen. Das Ziel ist eine neue
Falldatei des Profils in einem bestehenden Ordner, und daneben ist
höchstens Steuer-Spar-Tipps offen. Wie beim Worker muss der Dialog
innerhalb von `waitMs` verschwinden und die neue Datei sich zweimal gleich
lesen. Bleibt ein weiterer Dialog offen, meldet das Ergebnis einen
unbekannten Ausgang und bestätigt nichts. Zeigt die native Lesung den
Startlink nicht, liest der Worker die Seite einmal. Die Prüfung auf
Startdialoge vor dem ersten Fallfenster bleibt beim Worker, und der
Assistent braucht weiterhin den sichtbaren Desktop.

Die [Menübrücke](../native/qt/bridge-menu.h) prüft Qt-Menü, Popup-Fenster
und gegebenenfalls Schatten zusammen. Sie sendet keine Tasten und holt SSE
nicht in den Vordergrund. Auf dem interaktiven Desktop muss das Hauptfenster
für die Menüaktion bereits im Vordergrund sein. Andernfalls übernimmt der
Worker vor der Aktion. Dasselbe gilt, wenn die erste Zustandsabfrage das
Menüprotokoll ausdrücklich als nicht unterstützt meldet.

`window_close` und `dismiss` dürfen über Qt ein nichtmodales Fenster
„Steuer-Spar-Tipps“ oder das Vergleichsfenster der Werte-Info schließen.
Sind beide offen, schließt `dismiss` zuerst die Werte-Info. Die Tipps werden
erst nach erneuter Prüfung der unveränderten übrigen Fenster geschlossen.
`window_close` schließt außerdem den exakt adressierten BelegManager. Er ist
das einzige modale Fenster, das die Brücke schließt, und nur, wenn er selbst
das aktive modale Fenster ist. `dismiss` lässt den BelegManager stehen.
`window_close` bindet PID und Fensterhandle sowie Titel oder Titelfingerabdruck.
`dismiss` kann auch bestätigen, dass kein Nebenfenster offen ist.
Schließt `window_close` den BelegManager oder die Werte-Info, darf daneben
genau ein passives Fenster „Steuer-Spar-Tipps“ desselben Hauptfensters offen
sein. Es bleibt stehen und muss danach unverändert vorhanden sein.
Weitere Nebenfenster und andere Dialogtypen bleiben beim Worker.
Nach dem Schließen muss das ursprüngliche Fensterhandle verschwunden sein.
Alle anderen Fenster müssen unverändert nachweisbar bleiben.

Für diese Fensterprüfung und `warning_popup_read` muss das Inventar alle
sichtbaren Fenster des gebundenen Prozesses erfassen. Bei Aufrufen ohne
Fensterhandle muss es auch die Gesamtzahl sichtbarer Produktfenster erklären.
Die Prüfung zählt kleine UAC-Eingabeindikatoren mit, behandelt sie aber als
Systemfenster. Dazu muss die Fensterklasse mit `UAC` und einem Leerzeichen
oder Unterstrich beginnen. Das Fenster darf höchstens 80 × 80 Pixel messen.
Andere unbenannte Fenster verhindern diesen Qt-Pfad.

`warning_popup_read` kann die Abwesenheit einer Warnung über Fensterinventar,
Hauptfenster und Qt-Modalzustand bestätigen. Bei `ocr: false` liefert
`qt-title-actions` die zugänglichen Titel und Aktionen ohne Bild und
`bodyFingerprint`. Damit ist eine Antwort auf den Prüfhinweis ausgeschlossen.

Eine einzelne aktive modale Warnung „Die Prüfung hat ergeben …“ kann die
[Dialogprüfung](../src/qt-native-dialog-proof.ts) über den gebundenen Qt-Baum
und eine unabhängige COM-UIA-Abfrage im Broker bestätigen. `dialog_list`
liefert dabei die Dialogstruktur und ihren `fingerprint`. Für die
Standardlesung von `warning_popup_read` rendert die Brücke das Warnfenster
in den Speicher. Der Broker liest den Fließtext mit Windows-OCR. Die API
prüft die Struktur und das Bild erneut und bildet `bodyFingerprint` als
SHA-256 des erkannten UTF-8-Textes. Nur `includeImage: true` gibt das Bild
zurück. Leerer OCR-Text genügt nicht.

`dialog_answer` unterstützt über Qt neben dem CSV-Export nur „Jetzt
ignorieren“ für diese Prüfungswarnung im Vollprofil 2025. HWND und beide Fingerabdrücke müssen
frisch passen. Ein Übermittlungsbezug sperrt die Aktion. Vor dem einmaligen
Klick prüft die Brücke die aktive modale Bindung, die genaue Schaltfläche,
den Eingabestand, Baum und Bild. Anschließend prüft sie das Verschwinden
des Dialogs sowie den Fensterbestand und meldet den Speicherzustand vor
und nach der Aktion. Für Wiederherstellung, Aktualisierung und sonstige
Dialogantworten gelten die bisherigen Worker-Regeln.

## Diagnose und Sammlung

`accessibility_probe` kann eine Schaltfläche oder einen Menüeintrag mit
aktueller UIA-Runtime-ID (`42.`) untersuchen. Für diesen Weg müssen Qt und
der externe COM-UIA-Leser die Knotenreihenfolge, die Elternkette bis zum
Hauptfenster und die Geometrie bestätigen. Bei `includeRaw: true` muss der
Knoten auch in der RawView ein Blatt sein. Zusätzliche Namens-, Typ- oder
AutomationId-Selektoren, MSAA und komplexere Elemente bleiben beim Worker.
Die [Probe](../src/qt-native-accessibility-probe.ts) führt keine Aktion aus.

`screenshot` bindet das sichtbare, nicht minimierte Hauptfenster und lässt
es einschließlich Rahmen über `PrintWindow` zeichnen. Es werden keine
Desktop-Pixel gelesen. Größe, PID und HWND müssen unverändert sein. Die
API prüft das PNG vor der Ausgabe. `includeImage: true` liefert zusätzlich
die Bilddaten.

`collect` liest im Profil 2025 ein bis fünf Seiten je Segment, standardmäßig
drei. Vor den Seitenlesungen und nach „Weiter“ prüft die
[Sitzung](../src/qt-native-collect-session.ts) den privaten Speicher
(höchstens 1536 MiB und höchstens 512 MiB Zuwachs), die externe
UIA-Kanarienabfrage (höchstens 1500 ms), die Fallbindung und auf dem
interaktiven Desktop den Eingabestand. „Weiter“ muss eindeutig an die
aktuelle Seite gebunden sein. Auch am Limit kann der Aufruf bereits zur
Folgeseite wechseln. `advancedAfterLastCaptured` und `currentHeadingAfter`
geben den bestätigten Stand an. Nur `end-of-branch` belegt Vollständigkeit
für den ab der Startseite erreichbaren Blätterpfad. Dialoge, Zyklen,
abgeschnittene Bäume oder fehlender Fortschritt beenden das Segment.

Mit `resultRef` veröffentlicht die [Dateiausgabe](../src/qt-native-diagnostic-file.ts)
das PNG bzw. JSON unter einem freien Namen im Ergebnisordner. Die API prüft
Ordner und Dateiidentität und liest den Hash zurück. Ein vorhandenes Ziel
wird nie ersetzt. Ohne Ausgabedatei liefert `collect` die Seiten inline.

`scroll` mit `mode: "list"` gleicht die Qt-Knoten mit einem externen
Nachweis der COM-UIA-Scrollmuster ab. Fehlt ein verlangtes Muster nachweislich,
endet der Auftrag mit `no-scroll-pattern`. Für eine Bewegung über die
Windows-Muster bleibt der Worker zuständig. `scroll_page`, `tree_top` und
`tree_scroll` besitzen eigene Qt-Aktionen.

## Seiten und Prüfer

`read_full` und `scroll_page` binden die Scrollfläche des aktuellen Formulars.
Beim Zusammenführen der Lesestufen bleiben feste Kopf- und Fußzeilen vom
beweglichen Inhalt getrennt. Nach vollständigem Lesen steht die Seite oben.
Die Einführung liefert nur die zugänglichen Zeilen des eingebetteten Dokuments.
`result_details` und `ui_state` prüfen für die Werte-Info die vollständige
Vergleichstabelle einschließlich nicht sichtbarer Modellzeilen.

`combo_options` und `combo_select` lesen
eine geschlossene, flache Auswahlliste einschließlich der unsichtbaren
Einträge. Für die Auswahl müssen Feld, Modell, bisheriger Wert und
eindeutiger Zieltext stimmen. Die Auswahl meldet wie eine Auswahl von Hand
beide Signale der Liste, zuerst die Zeile und dann ihren Text. Die Formulare
des Programms übernehmen die Auswahl aus dem Textsignal in den Steuerfall;
ohne es zeigt die Liste den neuen Wert, der Steuerfall behält den alten.
Ob der Steuerfall die Auswahl trägt, zeigt `case_read`. `set_value` bleibt auf das globale Suchfeld
mit frischer Runtime-ID beschränkt. Öffnet die Eingabe synchron eine
Vorschlagsliste, blendet die Brücke ausschließlich die nachweislich zu
diesem Suchfeld gehörende Liste aus. Sie übernimmt keinen Vorschlag.
Bereits offene oder fremde Pop-ups bleiben geschützt. `check` liest die Hinweise der Seite.
`checker_run` startet den globalen Prüfer über den ausgeschalteten,
profilierten Schalter. Bei aktiver Leiste liest die API nur das Ergebnis.
`checker_open` benötigt die exakte, eindeutige Meldung und eine vollständige
Liste. Es kann den Prüfer über denselben profilierten Start öffnen. Die
[Prüferbindung](../src/qt-native-checker-session.ts) prüft Baum, Modellzeile
und strukturierten Kartentext vor und nach dem Aufklappen. Eine geöffnete
Karte bleibt offen. `checker_detail` liest eine bereits aufgeklappte Karte.
Der Qt-Weg folgt keinen Links und liefert Text ohne OCR und Kontrollbild.
`checker_reset` bindet vorab bis zu 40 offene Karten, klappt sie von unten
nach oben ein und prüft nach jeder Karte die Meldungsliste. Ohne offene
Karten genügt die vollständige Lesung. Bei geschlossener Leiste endet der
Reset mit `precondition-failed`.
`checker_close` bindet die Schließen-Schaltfläche an die Titelleiste
des Prüfers und prüft anschließend Seite und Speicherstatus.

`page`, `help`, `read_table` und `checker_results` projizieren jeweils einen
frischen, gebundenen GUI-Thread-Snapshot in genau die Ergebnisform des bisherigen
Worker-Zweigs: Beschriftungen, Felder, sichtbare Tabellenzeilen, Aktionen mit
Übermittlungssperre, Hilfeabschnitte, Kopfspalten mit typisierten Zellzuständen
und die gruppierte Prüferliste. Fremde Fensterteilbäume werden wie bisher als
`ausgeschlosseneFenster` ausgewiesen. Ein modaler Dialog bricht `page`, `help`,
`read_table` und `checker_results` fail-closed mit `dialog-open` ab, weil der
Qt-Pfad fremde Dialoge nicht beschreibt; `page` prüft davor das Win32-Fensterinventar
des gebundenen Prozesses und scheitert ebenso mit `dialog-open`, sobald ein
Fenster offen ist, das weder Werte-Info, Steuer-Spar-Tipps, ein Systemoverlay
noch ein katalogisiertes nichtmodales Werkzeugfenster mit exakt gleichem Titel
ist, oder ein namenloses Fenster sichtbar ist, das weder Schatten-,
Tooltip- noch kleines Windows-Eingabeindikatorfenster ist; ein
minimiertes Hauptfenster scheitert mit `minimized`, ein zweites Fallfenster
desselben Prozesses wird wie beim Worker geduldet. `help` prüft das Inventar
genauso und liest offene katalogisierte Nebenfenster wie die Steuer-Spar-Tipps
über ihren Titel mit, weil der Worker-Baum sie unter dem Hauptfenster enthält. `page`, `help` und `checker_results`
scheitern zusätzlich bei abgeschnittenem Baum mit `native-incomplete`, wobei
die Meldung benennt, ob die Knotengrenze oder die Tiefengrenze von 16 Ebenen
erreicht wurde; `read_table` meldet wie der Worker `incomplete`. `checker_results`
prüft vorher nur, ob das gebundene Hauptfenster noch besteht und nicht
minimiert ist, weil der Worker es vor dem Lesen wiederherstellt; weitere
Fenster lässt es wie der Worker unbeachtet. Unsichtbare
Teilbäume lässt die Bridge aus, genau wie Qt sie der UIA-Steuerungsansicht
vorenthält; beide Pfade sehen von einer Liste deshalb nur die Zeilen im
Sichtbereich, und `konsistent` vergleicht auf beiden Pfaden dieselben Zeilen
mit der angekündigten Anzahl. `page` zählt in `offeneFenster` wie
`Get-Windows` beim Worker jedes sichtbare Fenster aller Prozesse, deren
Programmdatei und Installationsordner denselben Namen tragen, auch namenlose
und Schattenfenster; gelistet, klassifiziert und
gelesen werden nur Fenster des gebundenen Prozesses. `dialoge` bleibt dort
immer leer, weil ein unbekanntes Fenster die Lesung bereits beendet hat. `page`, `help` und `checker_results`
lesen bis zu 5000 statt 4000 Knoten, damit eine große Seite vollständig statt
abgeschnitten gelesen wird, und ein leerer Baum gilt wie beim Worker als
fehlgeschlagene Lesung; `read_table` behält die Grenze von 4000 Knoten und
meldet Abschneidung, scheitert bei leerem Baum aber ebenso mit
`native-incomplete`.
Besessene Nebenfenster hängen im Qt-Accessibility-Baum nicht unter dem
Hauptfenster; `page` und `read_table` lesen offene katalogisierte Nebenfenster
deshalb über ihren Titel und führen sie mit Fensterkennung, Name, AutomationId,
Geometrie und Knotenzahl unter `ausgeschlosseneFenster`; Name und AutomationId
der Fensterwurzel meldet der Snapshot des Nebenfensters selbst. `read_table` prüft das Fensterinventar wie
`page` und scheitert bei nicht katalogisierten Fenstern mit `dialog-open`.
Ein Nebenfenster, das selbst modal blockiert oder deaktiviert ist, beendet
die Lesung mit `dialog-open`, ein Nebenfenster über der Lesegrenze mit
`native-incomplete`, ein Nebenfenster, das zwischen Inventar und Lesung
verschwindet oder sich verdoppelt, mit `stale-window`; ein Systemoverlay und
ein zweites Fallfenster werden nur gezählt, nie gelesen.
Die Liste ausgeschlossener Nebenfenster folgt dabei der Inventarreihenfolge;
ihre Reihenfolge kann von der UIA-Baumreihenfolge abweichen.

## Interne Klassifikationsverträge

Auch diese beiden Belegoperationen benötigen die interne Test-Lease und sind
im normalen API-/MCP-Betrieb gesperrt.

`receipt_manager_classification_options` liest nach exakter Zeilen-, Listen-
und Sieben-Felder-Detailbindung den katalogisierten Kategorie- oder Personendialog.
Eine private Qt-Abfrage enumeriert dessen gesamte `QAccessibleTableInterface`
einschließlich Zeilen außerhalb des Sichtbereichs. Fensterkennung, AutomationId,
Modell-/Tabellendimensionen, profilierte Spalten und binäre Checkbox-Zustände
müssen übereinstimmen; nachladbare Modelle, doppelte Namen, unbestimmte Zustände
und unvollständige Tabellen werden abgewiesen. Der Dialog-Fingerprint sowie
Abbruch und Rückkehr werden unabhängig geprüft. Die Operation speichert keine
Klassifikation und beweist anschließend unveränderte Detailfelder, vollständige
Belegliste, Fenster und Dirty-State. Verlorene Quittungen führen ohne erneuten
Klick zu einem expliziten unbekannten Ausgang. Der allgemeine Snapshot bleibt
auf den sichtbaren Baum begrenzt; diese vollständige Grid-Abfrage ist ausschließlich
an den profilierten Auswahldialog gebunden.

`receipt_manager_classify` verwendet dieselbe vollständige Dialog- und
Detailbindung. Es ändert ausschließlich abweichende binäre Modellzustände und
sendet dabei einmal die exakt gebundene `clicked(QModelIndex)`-Benachrichtigung,
auf die der Anwendungsdialog seine Speicherbereitschaft stützt. Ein identischer
Zielzustand löst weder Checkbox-Änderung noch Speichern aus. Nach dem Speichern
wird jeder bearbeitete Dialog erneut geöffnet und sein gesamter Optionssatz
unabhängig geprüft. Die sieben Detailfelder, übrigen Belege, vollständige
Liste, Fenster und Dirty-State bleiben durch eigene Nachprüfungen geschützt.
Scheitert eine spätere Zuordnung eindeutig, werden bereits gespeicherte
Zuordnungen in umgekehrter Reihenfolge zurückgesetzt, sofern ihre aktuellen
Werte noch genau zur Transaktion gehören. Unbekannte Quittungen, geänderte
Bindungen oder fremde Optionszustände sperren weitere Schreibversuche;
Speichern und Benachrichtigung werden niemals wiederholt.
Lässt SSE den Speichern-Schalter für die gewünschte Auswahl deaktiviert,
meldet die Operation einen Fehler und prüft den Abbruch sowie die Rückkehr
zum ursprünglichen Belegzustand; sie umgeht die Anwendungsbedingung nicht.

## UI-Zustand

`ui_state` liest Hauptfensterbaum und Win32-Fensterinventar des gebundenen
Prozesses direkt; eine geöffnete Werte-Info wird unabhängig von ihrer Größe
über ihren exakten Titel als zweiter Snapshot gelesen und in dasselbe
`ergebnis`-Modell projiziert. Das Inventar belegt dabei das Fenster: Ein Baum
ohne die Wertetabelle meldet die Werte-Info als offen, aber nicht lesbar, nie
als geschlossen. Ein leerer oder abgeschnittener Hauptfensterbaum scheitert
wie bei den anderen Lesungen mit `native-incomplete`; dabei werden weder ein
erfolgreicher Zustand noch ein `stateFingerprint` aus Teilinformationen
ausgegeben. Die Fehlermeldung unterscheidet die Knoten- von der Tiefengrenze.
Kleine Windows-Eingabeindikatoren werden auch ohne Titel als `system-overlay`
erfasst und beeinflussen weder den Blockzustand noch den Fingerprint.
Dialoge, unbekannte und übrige namenlose Fenster werden nicht beschrieben, sondern
mit ihrer Fensterkennung als `nicht-lesbar` unter `unsichereFenster` geführt;
katalogisierte nichtmodale Werkzeugfenster wie der BelegManager gelten wie beim
Worker als `unbekannt`. Der Zustand gilt dann als blockiert, und
`sse_dialog_list` bleibt der Weg zum fingerprintgebundenen Dialog. Die
Fensterliste ist wie beim Worker nach Fläche absteigend und bei gleicher
Fläche in Aufzählungsreihenfolge geordnet, und
`fensterAnzahl` zählt jedes sichtbare Fenster des Prozesses; nur Fenster mit
einer Schattenklasse fehlen wie beim Worker in der Liste. Ein minimiertes Hauptfenster stellt dieser Lesepfad nicht wieder her,
sondern scheitert mit `minimized`; zwei gleichzeitig offene Werte-Info-Fenster
scheitern mit `ambiguous`. Der `stateFingerprint` verwendet dieselbe
Feldreihenfolge und dieselben JSON-Bytes wie der Worker, damit
`previousFingerprint` backendübergreifend vergleichbar bleibt, solange kein
fremdes Fenster offen ist; `dialoge` bleibt auf diesem Pfad immer leer.

## Interne Laufzeitmessung

Der kanonische Mega-Lauf erzeugt zusätzlich einen create-only JSONL-Sidecar
außerhalb des Repositorys. Jede ausgeführte API-Operation wird über ihre echte
HTTP-`requestId`, den Operationsnamen und die Serverdauer mit dem Bericht
verbunden. Die öffentlichen API-Antworten und Argumentschemata bleiben unverändert.

Die Traces enthalten nur katalogisierte Operationsnamen, numerische Zeiten,
Backend-/Phasennamen, Elternbeziehungen und explizit zugelassene Zähler.
Argumente, Feldwerte, Fehlermeldungen, Fenstertitel und Dateipfade werden nicht
übernommen. Erfasst werden API-Orchestrierung, Workeraufrufe, instrumentierte
lokale Arbeit, Qt-/Win32-Aufrufe sowie erstmalige Suche und Bindung.
Nicht vorhandene Phasen oder Zähler sind **nicht gemessen**, nicht null.
Die Zeiten sind inklusiv: Eltern enthalten ihre Kinder; verschachtelte
Spans dürfen nicht als exklusive Gesamtzeit addiert werden.
`worker-queue` misst die tatsächliche Wartezeit bis zur Übergabe oder zum Abbruch.
Die Zuordnung bleibt auch beim Start aus der Fortsetzung eines anderen Aufrufs
an den ursprünglichen Trace gebunden. `worker-prepare` misst ausschließlich die
synchrone Node-Vorbereitung: Marker, Argumentdatei, Prozessstart beziehungsweise
Übergabe an einen Reservearbeiter. PowerShell-Parsing, dessen Initialisierung
und UI-Ausführung sind darin nicht enthalten.

Unvollständige Traces, Pufferverluste, widersprüchliche Zuordnungen und
Schreibfehler lassen die Benchmark-Verifikation scheitern, ohne eine
ausgeführte Steueroperation zu wiederholen. Die Erfassung ist eine interne
Testabhängigkeit und im regulären API-Start nicht aktiviert.

Der private native Texteingriff liefert zusätzlich `nativeEditTrace` im
ursprünglichen RPC-Ergebnis, auch bei `GUI_OPERATION_TIMEOUT`. Der feste
Puffer enthält höchstens 32 Phasengrenzen mit Sequenz, monotoner Zeit und
GUI-Thread-ID. Er enthält keine Werte, Selektoren oder Pfade. Die bestehende
Antwort-ID ordnet ihn genau der ursprünglichen Anfrage zu. Ein während der
Ausführung erfasster Präfix hat `captureComplete: false`; auch eine vollständige
Erfassung beweist für sich keinen erfolgreichen Eingriff. Bei Transportverlust
kann diese Diagnose fehlen. Sie ändert weder Frist noch Ergebnisbewertung und
veranlasst keine erneute Mutation.

Bei einem Texteingabefeld ohne Eingabemaske unterteilen feste
`prepare.layout.*`-Grenzen die lesende Vorbereitung: Erzeugen und Konfigurieren
des Layouts, Beginn der Layoutberechnung, Erzeugen der Textzeile, Ende der
Layoutberechnung und Verlassen des Layoutblocks. Der folgende Marker
`prepare.after` liegt hinter dessen lokalen Destruktoren. So lässt sich eine
Verzögerung innerhalb dieser Vorbereitung eingrenzen, ohne Feldinhalte zu
erfassen oder das Zeitbudget und den Schreibschutz zu ändern.
Lehnt die Vorbereitung ein ungültiges Layout ab, fehlt
`prepare.layout.destroy.before`; der Block wird auch bei diesem Fehler regulär
verlassen.

Die Uhr `request-relative-steady-microseconds` beginnt für jede Anfrage neu.
Zeiten des unabhängigen Fixture-Journals haben einen anderen Ursprung und
dürfen davon nicht direkt abgezogen werden. Der Abschnitt `insert` enthält
auch die synchronen Anwendungscallbacks. Der ältere Wert `lookupMs` enthält
auf dem Aktionspfad weiterhin den anschließenden Eingriff; er ist keine
exklusive Lookupdauer.

Der private `replace-edit-text`-Pfad trennt lesende Vorbereitung und ersten
Eingriff durch einen atomaren Permit. Eine noch wartende Anfrage oder laufende
Vorbereitung kann innerhalb der unveränderten GUI-Frist abgebrochen werden.
Gewinnt der Abbruch, darf derselbe Callback später weder Auswahl noch Text
oder Commit ändern. Solange eine bereits laufende Vorbereitung drainiert,
bleiben ihre Controller-Sperre und der Schutz vor verschachtelter Ausführung
gehalten; eine verschachtelte Anfrage erhält `busy`, ohne
den äußeren Session-, Mutations- oder Permit-Kontext zu löschen.

Ein Literal oberhalb der tatsächlichen `QLineEdit.maxLength` wird bereits vor
Layoutvorbereitung und Permit mit `EDIT_VALIDATION_FAILED`,
`mutationAttempted: false` und `outcomeUnknown: false` abgelehnt. Die Prüfung
zählt wie Qt UTF-16-Codeeinheiten; ein Zeichen außerhalb der BMP benötigt zwei.
Die Brücke kürzt den Text nicht. Bei passenden Längen bleiben Validator,
Eingabemaske und die Prüfung nach dem Einfügen maßgeblich. Deren Ablehnung
kann weiterhin einen bereits versuchten Eingriff melden.

Ein bestätigter Abbruch meldet `GUI_QUEUE_TIMEOUT` beziehungsweise
`GUI_PREPARATION_CANCELLED`, `mutationAttempted: false`, `outcomeUnknown: false`
und die privaten Belege `preMutationCancellationProtocol: 1` sowie
`dispatchCancellation: "queued"` oder `"preparing"`. Er erzeugt keine
Mutationsquittung. Das belegt ausschließlich den ausgebliebenen angeforderten
Eingriff; gelesene Provider und Schriftcaches können bereits initialisiert
sein. Hat der Permit gewonnen, bleibt eine Zeitüberschreitung unbekannt und
sperrt weitere Änderungen wie bisher. Keine dieser Antworten löst eine
automatische Wiederholung aus.

Nach bestätigtem Ende des ursprünglichen Callbacks kann der Aufrufer einen
neuen Versuch ausdrücklich stellen. Er benötigt erneut frische Ziel- und
Ausgangswertprüfungen. Die Cancellation bestätigt nur den ausgebliebenen
Texteingriff dieses Auftrags; frühere Aktionen oder ungeklärte Ausgänge einer
umgebenden Transaktion bleiben davon unberührt.

Für normale unmaskierte `QLineEdit`-Felder bereitet ein lokales `QTextLayout`
die gewünschte Anzeigezeichenfolge mit einer Kopie der tatsächlichen Schrift
auf demselben GUI-Thread vor. Feld, Fokus, Validator und Signale bleiben dabei
unberührt. Die Vorbereitung verwendet automatische Schreibrichtung; eine
intern erzwungene Richtung des echten Feldes kann weitere Shapingarbeit
erfordern. Es wird keine vollständige Layoutäquivalenz behauptet. Danach werden ursprünglicher Wert, exaktes Ziel, Session und
Fensterbindung frisch geprüft, bevor der Permit beansprucht wird. Die
bisherige Insert-/Validierungs-/Commitfolge bleibt erhalten. Diese Aufteilung
soll teure Schriftinitialisierung in die abbrechbare Phase verschieben; sie
beweist weder eine allgemeine Latenzgrenze noch die Ursache jedes früheren
Unicode-Ausreißers. `prepare.before`, `prepare.after` und `permit.claimed`
trennen diese Abschnitte im begrenzten Trace; `permit.refused` kennzeichnet
den verweigerten Einstieg.

## Natives Paket selbst bauen

Die C++-Quellen und der Paketbau liegen unter [native/qt](../native/qt/CMakeLists.txt).
Voraussetzungen sind Windows x64, MSVC, ein Windows-SDK mit C++/WinRT
und `WindowsApp.lib`, CMake ab 3.24, Node.js und das Qt-6.9.2-SDK für
MSVC x64 einschließlich privater Gui-Header. Der UIA-Leser benötigt zusätzlich
den x64-C#-Compiler und die WPF-UIA-Bibliotheken des .NET Framework 4.x.
Der normale npm-Build benötigt
das zusätzliche Qt-SDK nicht. Für die OCR-Prüfung muss Windows eine
unterstützte Erkennungssprache des Benutzerprofils bereitstellen.

```powershell
npm run build
cmake -S native/qt -B artifacts/qt-native -DCMAKE_BUILD_TYPE=Release -DCMAKE_PREFIX_PATH="C:\Qt\6.9.2\msvc2022_64" -DSSE_QT_BUILD_TESTS=ON
cmake --build artifacts/qt-native --config Release
npm run test:qt-native
```

Passe den Qt-SDK-Pfad an die eigene Installation an. Der Build verlangt exakt
Qt 6.9.2 und die Release-Konfiguration. Er lädt keine Abhängigkeiten herunter.
Die verwendeten Drittanbieterquellen und Hinweise stehen in
[THIRD_PARTY.md](../native/qt/THIRD_PARTY.md).

Nach erfolgreichem Build enthält `artifacts/qt-native/native-package.json` das
fertige `qtNativeRuntime`-Objekt für die API-Konfiguration. Das zugehörige
Verzeichnis unter `artifacts/qt-native/packages/` enthält Loader, DLL, UIA-Leser, Manifest
und Lizenzhinweise. Sein Name ist der Manifest-Hash. Gleiche Binärdateien
verwenden dasselbe geprüfte Verzeichnis; veränderte Builds erzeugen ein neues.
Beim Verschieben des vollständigen Pakets muss nur `directory` angepasst werden.

Der Paketbau bindet alle drei Binärdateien an die aktuelle Quellenidentität und
prüft PE-Format, x64-Architektur sowie die Übereinstimmung des nativen Profils
mit dem öffentlichen Produktprofil. Zur Laufzeit prüft der Loader zusätzlich
die Produkt- und Qt-Binärdateien gegen `native/qt/compatibility.json`.
Die privaten Accessibility-/DPI-Schnittstellen binden zusätzlich `Qt6Gui.dll`
an den hinterlegten Hash; eine abweichende Qt-Binärdatei wird vor dem Laden abgelehnt.

Der explizite CTest-Lauf erstellt eine eigene, nicht aktive Windows-Arbeitsfläche
und startet dort synthetische Qt-Fenster. Er verwendet das gebaute Paket und den
regulären API-Prozess, mit einer ausdrücklich synthetischen Testabhängigkeit für
die Profilauswahl. Das Fensterinventar wird tatsächlich über Win32 gelesen.
Geprüft werden unter anderem frische HTTP-Lesewerte, Tabellen, Fenster-
und Objektlebensdauer, Passwortfelder, Menüaktionen, Warnungsantworten,
Vervollständigungslisten und das Beenden der Helfer. Diese synthetischen
Prüfungen ersetzen keinen Funktionsnachweis an einer installierten SSE.

Der einzelne CTest `native-edit-length` prüft dagegen ausschließlich den
privaten Schreibhelfer an nie angezeigten Offscreen-Widgets, ohne native
Session oder Controller-Sperre. Er prüft die Ablehnung zu langer Literale samt
unverändertem Feld, Auswahl, Undo-Zustand, Signalen und Modell sowie die
Längengrenzen für ASCII, UTF-16 und Eingabemasken. Passende Literale erreichen
die vorhandene Bindungsprüfung; mangels Session wird dort abgelehnt. Dieser
Test belegt keinen vollständigen erfolgreichen Schreibvorgang in der Anwendung.

## Konfiguration und Paketvertrag

`qtNativeRuntime` hat genau zwei Felder: `directory` ist ein absoluter lokaler
Windows-Verzeichnispfad, `manifestSha256` der SHA256-Hash der exakten Bytes von
`manifest.json` in diesem Verzeichnis, als 64 kleine Hexadezimalzeichen. Das
Profil muss unterstützt sein, vollen Operationszugriff besitzen und eine
`nativeQtVersion` festlegen. `sseExecutable` bestimmt die Produktinstallation;
ohne diese Angabe muss genau eine Standardinstallation erkannt werden.

Das Manifest hat folgende Struktur; die Platzhalter sind durch tatsächliche
Werte des kompatiblen Pakets zu ersetzen:

```json
{
  "schemaVersion": 1,
  "startupAbi": 2,
  "bridgeProtocol": 1,
  "discoveryProtocol": 1,
  "buildIdentity": "SSE_NATIVE_BRIDGE_V2:<64 kleine Hexadezimalzeichen>",
  "profile": {
    "id": "2025",
    "taxYear": 2025,
    "engineFileMajor": 31,
    "verifiedBuild": "31.0.2.0",
    "qtVersion": "6.9.2"
  },
  "loader": { "file": "bridge-load.exe", "sha256": "<SHA256 des Helfers>" },
  "bridge": { "file": "sse-qt-read.dll", "sha256": "<SHA256 der DLL>" },
  "uia": { "file": "sse-uia.exe", "sha256": "<SHA256 des UIA-Lesers>" }
}
```

Ältere Manifeste ohne `uia` bleiben gültig. Die zusätzlichen UIA-Lesepfade
erfordern einen Neubau. Die API prüft die Datei des Lesers vor jedem Aufruf.
Der API-Start prüft Manifest-Pin, Schema, Profilzuordnung und alle Binärdateien,
bevor ein Helfer gestartet werden kann. Zusätzliche Felder, abweichende
Dateinamen und symbolische Dateiverknüpfungen werden abgelehnt. Manifest und
Binärdateien werden begrenzt gelesen. Diese Integritätsprüfung ersetzt keine
Signaturprüfung und ist keine Sicherheitsgrenze gegen Änderungen durch
denselben Windows-Benutzer. Verzeichnis und Manifest-Pin fließen in den
Konfigurationsfingerprint ein; es gibt keine zusätzliche Umgebungsvariable zum
Aktivieren dieses Pfades.

## Bindung, Fehler und Laufzeit

Beim ersten Qt-Leseaufruf liest Node den bestehenden Desktop-Marker mit
demselben strengen Parser wie der Worker. Ein beschädigter oder fremder Marker
führt zum Abbruch. Ein eigener, rein lesender Win32-Helfer findet auf dieser
Arbeitsfläche das Hauptfenster der konfigurierten Installation und bestätigt
Produkt-, Prozess-, HWND- und Erstellungszeit-Identität. Ein explizites `hwnd`
kann ein weiteres verifiziertes SSE-Hauptfenster auf demselben markierten
Desktop auswählen. Ohne `hwnd` bleibt die Marker-PID maßgeblich und die
Auswahl muss eindeutig sein. Vor jeder Cache-Nutzung werden Desktop und
gegebenenfalls Marker-PID frisch abgeglichen. Eine ausdrücklich gebundene
zweite Instanz erhält dadurch keine implizite Autorität, wenn der Owner
beendet ist oder vorübergehend kein erkennbares Hauptfenster hat.
Ein Markerwechsel während der Erkennung verhindert die Anbindung; ein
explizites Ziel auf einem anderen Desktop oder mit falscher Produktidentität
wird abgewiesen.

Diese Erkennung startet keine PowerShell und lädt noch keine DLL in das Ziel.
Danach startet die API den dauerhaften Helfer mit der bereits geprüften
Prozess-/Fensterbindung. Er bestätigt Produkt-, DLL- und Pipe-Server-Identität
erneut. Die API prüft außerdem den Sitzungsbesitzer. Erkennung, Anbindung und
Lesezugriff teilen die Frist des API-Aufrufs. `discoveryProtocol: 1` ist im
nativen Manifest erforderlich; ältere Pakete ohne diesen Vertrag müssen mit
den aktuellen Quellen neu gebaut und mit dem neuen Manifest-Pin konfiguriert
werden. Es gibt keinen Wechsel zurück zu einer PowerShell-Erkennung.

Weitere Leseaufrufe verwenden dieselbe Verbindung. Sie prüfen den aktuellen
nativen Hauptfensterkontext und lesen frische Qt-Werte oder einen begrenzten
Modellschnappschuss. Werte werden nicht zwischen Aufrufen gespeichert.
Ein zweites Hauptfenster derselben Installation verlangt ein explizites
`hwnd`; ein nicht mehr gültiges gebundenes Fenster wird abgelehnt. Bis zu vier
Prozesse können gebunden sein, jeweils mit einem Hauptfenster. Die erstmalige
Erkennung bleibt teurer als ein Aufruf über eine bestehende Verbindung.

Bei ausgeschöpfter Kapazität darf nur eine nachweislich tote alte Bindung einen
Platz freigeben: Der eigene Broker muss bereits beendet sein und eine passive
Prozessprüfung muss die frühere Ziel-PID ausdrücklich als nicht existent
bestätigen. Nur das tatsächliche Broker-`exit`-Ereignis beweist sein Ende;
ein Prozessfehler oder eine erfüllte Cleanup-Promise genügt nicht.
Die Prüfung verwendet ausschließlich Signal 0; andere Fehler oder
eine lebende beziehungsweise wiederverwendete PID behalten die Bindung. Ein
beendeter Broker allein, ein verschwundenes Fenster oder ein Transportfehler
genügen nicht. Der frisch erkannte Zielprozess und eine unmittelbar angeforderte
bestehende Bindung werden auf diesem Weg nicht neu verbunden. Das Limit von vier
Bindungen bleibt bestehen. Eine Platzfreigabe erklärt frühere unbekannte
Mutationsausgänge nicht für geklärt und wiederholt keinen Auftrag.

Lifecycle-Änderungen verhindern, dass eine ältere laufende Anbindung danach
veröffentlicht wird. Auch der ursprüngliche Startup-Aufrufer wartet begrenzt;
sein Fristende vergisst keinen noch laufenden Anbindungsversuch. Eigene Helfer
werden beim Shutdown zum Beenden aufgefordert. Das interne Warten ist auf
höchstens fünf Sekunden begrenzt; fehlende Exit-Beweise bleiben als Fehler und
gehaltene Besitzer erhalten. Ein Transportfehler löst weder einen automatischen
Neustart noch eine Wiederholung oder einen Wechsel zum Worker aus.

Ein synchroner Sendefehler beendet die Verbindung und alle wartenden Anfragen
sofort; Timer und Abbruch-Listener werden freigegeben. Sobald die Übermittlung
begonnen hat, bleibt der Ausgang unbekannt. Ein Verbindungsfehler vor der ersten
Anfrage meldet dagegen keine mögliche Ausführung. Betriebssystem- und
JSON-Parserdetails werden nicht in öffentliche Transportfehler übernommen,
weil sie Sitzungsbindungen oder Antwortinhalte enthalten können. Beim Fehler
einer Empfangsbestätigung bleibt die zuvor empfangene Schreibantwort erhalten.
Schon die erste Bootstrap-Übermittlung und das Warten auf Brokerbereitschaft
besitzen einen gemeinsamen Abschluss. Ein Sendefehler beendet dieses Warten
direkt und gibt seine Beobachter frei; eine abgewiesene Bereitschaft bleibt
nicht als unbehandelte Promise-Ablehnung zurück.
Auch Fehler der Ein-, Ausgabe- oder Diagnosekanäle werden während des gesamten
Brokerlebens behandelt. Sie schließen die gebundene Verbindung und beenden
den eigenen Broker. Fehler vor der Bereitschaft beenden das Warten; sie führen
nicht zu einer unbehandelten Ausnahme im API-Prozess. Das tatsächliche
Prozessende bleibt unabhängig nachweispflichtig.
Nach jeder asynchronen Bereitschaftsphase wird ein inzwischen beobachteter
I/O-Fehler, Prozessabbruch, geschlossener Protokollkanal oder Aufrufabbruch erneut
geprüft. Auch ein zuvor vollständig empfangener Ping erlaubt keine erfolgreiche
Anbindung einer bereits beendeten oder abgebrochenen Sitzung. Endet der
Protokollkanal vor der Bereitschaft, schlägt der Start direkt fehl und wartet
nicht bis zum Ablauf seiner gesamten Frist.

Dieser Pfad erweitert keine Schreib- oder Belegfreigaben. Native Ergebnisse
kennzeichnet `backend: "qt"`; nach einem unsicheren Transportende bleibt
`outcomeUnknown` erhalten. Die internen TypeScript-Testabhängigkeiten sind
weder per Konfiguration noch über HTTP setzbar.

### Wiederholen und unbekannte Ausgänge

Es gibt keine pauschale Regel, einen fehlgeschlagenen Auftrag dreimal
auszuführen. Eine Frist begrenzt den Aufruf; sie beweist nicht, dass keine
Änderung stattgefunden hat.

| Situation | Vertrag und nächster Schritt |
|---|---|
| Paket-, Profil-, Selektor- oder Bindungsfehler | Fehlerursache korrigieren; kein automatischer Wechsel des Backends oder Namensraums |
| Explizites HWND unmittelbar nach dem Start noch nicht erkennbar | Nur die lesende Suche nach demselben Fenster darf begrenzt erneut erfolgen; kein neues Ziel und keine Mutation |
| Bestätigter Abbruch vor dem Texteingriff | Kein Texteingriff dieses Auftrags; erst nach bestätigtem Callback-Ende und frischen Ziel-/Vorwertprüfungen ist ein ausdrücklich neuer Versuch möglich |
| Transportverlust, fehlende Quittung oder `outcomeUnknown: true` | Keine Wiederholung; Zielzustand und frühere Aktionen unabhängig abgleichen |
| Brokerende nicht bestätigt | Besitzer bleibt gehalten; Folgeauftrag wird vor Dispatch gesperrt, bis ein echter Exit bewiesen ist |

Ein erfolgreicher Diagnoseread löscht keinen früheren unbekannten
Mutationsausgang. Ein API-Neustart liefert ebenfalls keinen Nachweis darüber,
was eine bereits abgesandte Aktion im Produkt bewirkt hat.

Nach einem abgebrochenen Worker kann die erste native Lesung eine aufgegebene
Controllersperre als `worker-isolation-lost` melden. Ein neuer rein lesender
Aufruf kann anschließend den Bestand prüfen; der Schreibauftrag wird nicht
wiederholt. Die Bridge behält ihre Schreibsperre für diese Produktinstanz.
Erst den vollständigen betroffenen Bestand abgleichen, dann bewusst speichern
oder verwerfen und die eigene Produktinstanz normal schließen. Ein neuer
Produktstart benötigt erneut frische Fall-, Fenster- und Vorwertprüfungen.

## Prüfung

Die opt-in CTest-Prüfung `native-menu-motion` verwendet ein echtes Qt-Menü
auf einem eigenen inaktiven Desktop. Ein bewusst gesetzter alter Cursor-Cache
reproduziert den wirkungslosen Einzelklick. Zehn verschiedene Bewegungen im
selben Eintrag müssen anschließend genügend Qt-Mausereignisse und genau eine
Auslösung durch ein einziges Drücken/Loslassen nachweisen. Drei Durchläufe
prüfen dieselbe Menügeometrie. Die Fixture sendet native Fensternachrichten,
bewegt keinen physischen Cursor und wechselt nicht den Eingabedesktop.
Damit prüft sie den Ereignisweg und den eingesetzten Cache-Zustand; die reale
Cursor-Rückstellung und der vollständige Produktablauf bleiben getrennte
Live-Nachweise.

Für interne native Schreibpfade bietet `QtNativeClient.requestAcknowledged`
eine zusammenhängende Anfrage samt Empfangsbestätigung an. Beide Schritte
teilen eine Frist; andere Aufrufe auf derselben Verbindung werden währenddessen
abgelehnt. Eine bekannte versuchte Mutation verlangt eine gültige, exakt
bestätigte Quittung. Auch ein fachlich fehlgeschlagener Schreibversuch kann
quittiert werden; sein Ergebnis bleibt dabei unverändert. Eine explizit
unbekannte Ausführung wird nicht quittiert. Der native Server behält die
Wiederherstellungsanforderung; Lesezugriff kann weiterhin möglich sein.

Fehlt die Bestätigung, wird die Verbindung geschlossen und die Mutation nie
wiederholt. `QtNativeAcknowledgmentError.mutationResult` erhält die bereits
empfangene Schreibantwort zur Auswertung. Die Quittung bestätigt den Empfang
durch den Transportbesitzer, weder fachlichen Erfolg noch Speichern auf Platte
oder Zustellung einer HTTP-Antwort. Diese interne Funktion aktiviert keine
zusätzliche öffentliche Schreiboperation.

`npm test` prüft Konfiguration, Dateiintegrität, Profilgrenzen, Framing,
Ergebnisform, Markerwechsel, Bindungswiederverwendung, Mehrdeutigkeit, Abbruch
und Lifecycle.
Diese Offline-Prüfung lädt keine DLL in eine installierte SSE und ersetzt
keine reale Prüfung eines konkreten nativen Pakets mit dem unterstützten
Produkt. Leistung wird mit dem tatsächlichen Aufrufweg gemessen; ein kurzer
Pipe-Rundlauf allein belegt keine entsprechende Ende-zu-Ende-Laufzeit.

Der native Modellleser meldet `no-table`, wenn die gewählte Seite kein
sichtbares Eingabemodell enthält; mehrere passende Modelle bleiben
`ambiguous-table`. Eine leere Teilansicht eines Legacy-Lesers ist dafür kein
Erfolgsnachweis. Der opt-in Live-Test kann die bekannte tabellenfreie
ESt-Startseite ausdrücklich mit `--table-contract=native-empty-page` prüfen:
Er verlangt Profil `2025`, `SSE_LIVE_MUSTER_MODE=core-read`,
`SSE_LIVE_MUSTER_CASES=est` und ein über `SSE_TEST_NATIVE_PACKAGE` sowie
`SSE_TEST_NATIVE_MANIFEST_SHA256` gepinntes natives Paket.

```powershell
node test/with-api.mjs node test/live-muster-cases.mjs --table-contract=native-empty-page
node test/with-api.mjs node test/live-model-page-cycles.mjs
```

Der erste Lauf beweist die Tabellenabwesenheit unabhängig über Seite und
sichtbares Inventar, prüft den genauen Fehlervertrag und unveränderte Felder.
Der zweite prüft wiederholte native Navigation und vollständig gelesene,
befüllte Modelle mit unveränderten Original- und Arbeitsdateien. Beide
verwenden ausschließlich eigene Wegwerfkopien offizieller Musterfälle.
