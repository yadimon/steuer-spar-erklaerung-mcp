# Verifikationsstand

Dieses Dokument trennt, was die Testsuite beweist, von dem, was nur ein echter
Lauf gegen die installierte Anwendung beweisen kann. Ein grüner Vertragstest
belegt nicht automatisch, dass eine UI-Operation auf jeder Jahresversion
praktisch funktioniert.

## Nachweisstufen und Testauswahl

| Stufe | Was sie belegt | Was offen bleibt |
| --- | --- | --- |
| Quell- und Dokumentationsvertrag | Katalog, Ergebnisformen, Sperren und dokumentierte Struktur passen zusammen | tatsächliche Bedienung und Laufzeitverhalten |
| Synthetischer Ablauf | Produktionscode reagiert an kontrollierten Grenzen auf Erfolg, Fehler, Abbruch und unbekannte Ausgänge | Verhalten des ausgelieferten Produktprofils |
| Native Komponentenprüfung | tatsächliche DLL, Broker und Runtime arbeiten mit dem synthetischen Qt-Programm zusammen | Parität mit realen SSE-Seiten und Dialogen |
| Produktprüfung | Installation, Build und freigegebenes Profil passen zur Konfiguration | erfolgreicher fachlicher Bedienablauf |
| Live-Reise | die konkret geprüfte Folge funktioniert am unterstützten Produkt mit vollständigem Readback und Cleanup | andere Seiten, Zustände, Backends oder spätere Quellstände |

`npm run test:inventory` liest ausschließlich den deklarativen Suiteplan und
führt keine Tests aus. Für maschinenlesbare Ausgabe gilt
`npm run --silent test:inventory -- --json`. Die Spalte `fullPhase` bezeichnet
die Phase der vollständigen Suite, auch wenn ein Schritt zusätzlich im
Schnellplan läuft. Voraussetzungen und Mindestchecks stehen in
[CONTRIBUTING.md](../CONTRIBUTING.md).

`npm run test:fast` ist kein rein statischer Lauf; die Suite enthält neben dem
TypeScript-Build auch Windows-PowerShell- und Worker-Verträge. `npm test` baut
zusätzlich den C#-Helfer und prüft Controllergrenzen. Produkt-, native
Komponenten- und GUI-Prüfungen bleiben eigene Schritte. Ein Testname oder die
Endung `.mjs` beweist keine Nebenwirkungsfreiheit.

Die [Windows-CI](../.github/workflows/windows-ci.yml) prüft Offline-Verträge,
Produktionsabhängigkeiten ab Schwereklasse `high`, Plugin-Abgleich und saubere
Paketinstallation. Der erforderliche Check heißt
`Offline API/MCP and package gate`; er ersetzt weder das lokale Release-Gate
`npm run check` noch eine Produktreise. Pull Requests und wirksame Main-Regeln
werden gemäß [Contributor-Anleitung](../CONTRIBUTING.md) separat kontrolliert.

## Was die Testsuite beweist

Die Suite prüft Transport, Schemas, Zustandsmaschinen, Sperren und Fehlerwege
offline; die vollständige Suite setzt voraus, dass SSE geschlossen ist.
Das umfasst den vollständigen
Operationskatalog, die Abbruch- und Zeitgrenzen, die Redaktion privater Pfade
und Beträge sowie die fail-closed-Zusagen bei unbekannter Produktversion.

Was sie **nicht** beweist: dass ein Bedienschritt am realen Programm zum Ziel
führt. Dafür zählt allein der Live-Nachweis.

Die API-Testhülle erhält den ursprünglichen Fehler und den Exitcode ihres
Testprozesses. Unabhängige Aufräumschritte werden auch nach einem Fehler
versucht; zusätzliche Fehler tragen ihre eigene Phasenkennung. Ein erfolgreicher
Test mit fehlgeschlagener Bereinigung bleibt fehlgeschlagen. Die gezielte
Regression prüft diese Regeln an echten Kindprozessen und der tatsächlichen
Hülle, einschließlich der ausdrücklich angeforderten Diagnose-Sandbox.
Die Diagnose-Datei wird dabei über ihren kanonischen Elternpfad gebunden.
Gezielt abweichende Pfadschreibweisen müssen dieselbe Öffnung und genau einen
Abschluss beobachten; sonst könnte ein verfehlter Test-Hook zugleich die
Fehlerinjektion und ihre Kontrolle umgehen.

Die Getter-Regressionen `get-value-namespace-contract.mjs` und
`get-value-worker-namespace-contract.ps1` prüfen die explizite Wahl zwischen
UIA und QObject: Legacy-Namen mit und ohne Punkte, kanonische QObject-Namen,
frische Referenzen, widersprüchliche RID-Familien und fehlendes Backend.
Ungültige Kombinationen dürfen keine Provideraktion auslösen; ein
fehlgeschlagener Read darf den Backendpfad nicht wechseln. Der erste Test
führt den echten API-Executor sowie HTTP und den registrierten MCP-Handler
über einen InMemory-Transport aus; die Backendantworten sind synthetische
Vertragsdaten. Der Worker-Test führt den echten Dispatcher bis zu seiner
Fensterresolvergrenze aus. `qt-native-client.mjs` prüft zusätzlich die
framed Fake-Peer-Grenze. Diese Tests belegen weder reale Feldbedienung noch
eine allgemeine Gleichheit der QObject-Labelauflösung mit UIA-Schreibzielen.

`receipt-manager-action-contract.ps1` prüft auch ein unbestätigtes
Menüöffnen am tatsächlichen Helfer. Auf einen Öffnungsversuch folgt höchstens
ein Zuklappen. Eine bestätigte Bereinigung verlangt eine positive Prozesskennung,
das eindeutig zugehörige Hauptfenster, keine eigenen Popups und einen lesbaren
geschlossenen Zustand. Fehlende Nachweise melden weiteren Klärungsbedarf; die
ursprüngliche Fehlerursache bleibt erhalten und die Aktion wird nicht wiederholt.
Die Diagnose enthält nur Zahlen und Wahrheitswerte. Der erfolgreiche Öffnungsweg
führt keine zusätzlichen Diagnoseabfragen aus. Diese synthetischen Gegenproben
belegen keine allgemeine Zuverlässigkeit des realen Menüöffnens.

`table-profiled-row-contract.mjs` prüft den fokusfreien Qt-Pfad für
„Beiträge, Gebühren und Abgaben“. Eine einzelne Bezeichnung oder ein Betrag
ohne Umsatzsteuer wird über das Tabellenmodell geändert. Zum Löschen wählt
Qt die gebundene Zeile und ruft den Löschbefehl der Tabelle einmal auf.
Die API liest die verzögerte Löschung bis zum vollständigen Modellvergleich
nach. Sie prüft auch Belegnummern, übrige Zellen, Seitensumme, Speicherstatus
und Prüfermeldungen. Ein ausbleibender Nachweis führt zu einem Fehler.
Die opt-in API-Prüfung `npm run perf:api-mega` misst den Weg über HTTP.

`table-native-mutation-contract.mjs` prüft die zusätzliche passive
Runtime-ID-Zuordnung bei gleichen Zeilentexten vor jeder Fokus- oder
Positionsaktion: ein Zuordnungsaufruf, weiterhin beide vollständigen
Zeilennachweise und höchstens ein Schreibaufruf. Zehn passende Modellzellen
benötigen keine wiederholten Worker-Versuche. Gegenfälle umfassen fehlende,
leere und falsche IDs, unzulässige Koordinaten, geänderte Modelle,
Abbruch, vollständig gleiche sichtbare Zeilen und private Ergebnisfelder.
Ausgeblendete, deaktivierte und Checkbox-Zellen liefern keine Zielautorität.
Löschfälle behalten eine andere gleich benannte Zeile bei und prüfen auch
eine falsch gelöschte Zeile, veränderte Restwerte und verlorene Endprüfungen.
Ein vorläufiges Worker-Ergebnis darf erst nach vollständigem Modellvergleich
als verifiziert erscheinen; interne Nachweisfelder bleiben verborgen.
Falsche Summen und Fehler nach begonnenem Schreibauftrag müssen einen
ungewissen Ausgang ohne Wiederholung melden. Private Nachweisargumente werden
in API und MCP abgewiesen; auch der Kompatibilitätspfad darf ein vorläufiges
natives Löschergebnis nicht als Erfolg ausgeben.

`table-mutation-target-contract.ps1` führt die tatsächliche
Lokalisierungsfunktion, private Planschemata und Ergebnisprojektion aus.
Der Raw-Resolver verlangt wie die kompilierte Grenze mindestens zwei
Zell-IDs; deshalb wird eine vollständige sichtbare Zeile aufgelöst.
Zusätzliche Auswahlgegenfälle prüfen die frische Löschbindung, einschließlich
fremder, doppelter, fehlender und inzwischen verschobener Auswahlzellen.
Der Tastaturfokus muss zur geprüften Zeile gehören. Für einen fokussierten
Tabellencontainer werden zusätzlich dessen Identität und genau eine aktuell
fokussierte Zeilenzelle geprüft; fremde, fehlende oder mehrere Fokuszellen
bleiben gesperrt.
Ein fokussierter Edit-Delegate bleibt auch bei gleichzeitigem Fokushinweis
der Datenzelle gesperrt. Der Vertrag prüft außerdem, dass der native Löschpfad
keinen zusätzlichen Zellklick und kein textbasiertes Rückgängigmachen ausführt.
Diese synthetischen Verträge ersetzen keinen Lauf gegen das reale Produkt.

`table-uia-delete-contract.ps1` führt den tatsächlichen UIA-Transaktionsablauf
gegen rein synthetische Provider- und Eingabegrenzen aus. Er prüft unter
anderem Nullbeträge, falsche oder mehrere entfernte Zeilen, veränderte
Restwerte, fehlendes Nachlesen, Eingabe-/Fokusverlust und genau einen
abgesicherten Undo. Eine ausbleibende beobachtete Wirkung bleibt ungewiss
und darf kein Undo oder Replay auslösen. Die eigentlichen Fokus-, Raw- und
Editorprüfungen erhalten zusätzliche Gegenfälle: aktiver Editor außerhalb
der abwärts enumerierten Kinder, fremde oder zusätzliche Editoren,
abweichender Wert, verborgene und Checkbox-Ziele, angeschnittene Zellen und
ein anderer tatsächlicher Punkttreffer. Der Raw-Leser wird außerdem mit mehr
als 2048 synthetischen Zellen geprüft. Derselbe Vertrag hält das begrenzte
Nachlesen des Zustandslesers fest: Ein Baumlauf, der ausschließlich
Providerfehler meldet, wird höchstens zweimal erneut gelesen; abgeschnittene
oder wertfehlerhafte Beobachtungen und eine geänderte Fensterlage nicht. Die
API-Verträge prüfen den echten
Executor ohne Qt-Backend und verwerfen unbewiesene Erfolgs-/Rollbackangaben.
Die vollständige reale Abnahme benötigt eigene Fallkopien und muss den
Restbestand, übrige Felder sowie Speichern und Wiederöffnen einbeziehen.
Weitere Gegenfälle ändern die Eingabe-Epoche während der letzten UIA-Prüfung
vor Klick, Löschen, Undo oder Escape. Danach darf kein Eingriff mehr erfolgen.
Die Tests führen auch die neue Editorphase nach einer Löschung im gesamten
Transaktionsablauf aus und verweigern falsche Modellunterschiede sowie
fehlende oder mehrdeutige Zellen. Die Budgetprüfung berücksichtigt die
gemessenen Lesezeiten vor der Mutation. Bei wiederhergestellten Werten
prüfen Worker und API zudem separat alle Dirty-Zustandsübergänge; eine nach
der eigenen Löschung verbleibende Markierung wird sichtbar gemeldet und
weder automatisch gelöscht noch gespeichert.

`table-preparation-contract.ps1` prüft die tatsächlichen Vorbereitungs- und
Schließfunktionen mit synthetischen Fenster-/Providergrenzen: exakte eigene
nichtmodale Tips-Identität, fehlende Richtlinie, unbekannte oder zusätzliche
Fenster, aktive Editoren sowie Änderungen an Prozess, Eigentümer, Eingabe,
Vordergrund und vollständigem Seitenzustand. Fehler vor Dispatch müssen
ohne Close enden; fehlende Bestätigung nach Dispatch darf weder Replay noch
Tabellenmutation auslösen und muss den ungewissen Fokuskontext erhalten.
Die exakt bekannte zusätzliche Werte-Info benötigt einen eigenen unveränderten
nichtmodalen Root-, Eigentümer-, Inhalts- und Geometrienachweis. Sie darf kein
Vordergrundfenster sein. Gegenfälle umfassen doppelte oder falsche Peers,
späte Änderungen sowie ein nach dem Close verändertes Beobachterfenster;
entfernt werden darf ausschließlich das Tipps-Fenster.
Zusätzliche Gegenfälle prüfen die Vorbereitung auf einem ausdrücklich
isolierten Desktop ohne sichtbare Eingabeepoche: Prozesswiederverwendung,
Eigentümer-, Peer-, Feld- und Rootänderungen sowie eine veränderte
Desktopbindung bleiben gesperrt. Eine lediglich gesetzte Desktopkennung ohne
positiven Windows-Nachweis reicht nicht; ein Verlust der Isolation nach dem
Close bleibt ein ungewisser Ausgang. Der passive Beobachter wird auch auf dem
isolierten Desktop vollständig geprüft. Fehlende Eingabe- oder Vordergrunddaten auf
dem sichtbaren Desktop bleiben Fehler. Der Dialogvertrag prüft außerdem,
dass bereits bekannte kleine Systemoverlays keine blockierenden Dialoge
werden; unbekannte oder zu große Fenster behalten ihre Schutzgrenzen.
`desktop-isolation-contract.ps1` prüft die echte Interop-Signatur und lehnt
fehlende, bereits zerstörte oder zu einem anderen Desktop gehörende eigene
Testfenster ab. Das Testfenster besitzt keine sichtbare Fläche. Ein positiver
Isolationsnachweis mit tatsächlichen Tabellenänderungen benötigt zusätzlich
den opt-in Lauf gegen einen eigenen Fall auf dem versteckten Desktop.
Der zusätzliche opt-in Gegenfall
`powershell.exe -NoLogo -NoProfile -File test/desktop-isolation-input-desktop.ps1`
verlangt einen lesbaren Eingabedesktop und prüft dort mit einem eigenen
unsichtbaren Testfenster: Gleiche Worker- und Fensterkennung bedeuten noch
keine Isolation. Er wechselt keinen Desktop und führt keine Eingabe aus.
Diese Voraussetzung gehört bewusst nicht zum portablen Offline-Gate;
fehlende Voraussetzungen führen beim ausdrücklichen Aufruf zum Fehler.
`table-preparation-boundary-contract.ps1` prüft die echten Dispatcherpräfixe:
Vorbereitung nur vor öffentlichem Cursorlesen, erstem nativen `prebind` und
eigenständigen Mutationen; keine Vorbereitung für Grid, `noKeys: true`,
spätere private Cursorphasen oder geerbte Mutationsbindungen.

Diese Regressionen ersetzen keine reale GUI-Abnahme der neuen
Tabellenvorbereitung und Fokuswege. Insbesondere sind große Tabellen,
Nr.-Editorübergänge und das Zusammenwirken mit dem echten Hilfsfenster
über eine vollständig geprüfte Arbeitskopie mit unverändertem
unbeteiligtem Datenbestand und bestätigtem Abschluss zu verifizieren.
Für die Produktabnahme verlangen die vollständige Zustandsreise und die direkte
Mutations-/Cursorfolge zusätzlich vollständige Inventare, Falldatenintegrität
und bestätigtes Cleanup. Ihr Ergebnis gilt nur für den jeweils geprüften Stand.

`table-footer-focus-contract.ps1` bindet die tatsächlichen Worker-Helfer für
Nummerneditor, Zeilenauswahl und Tastaturziel. Nach dem Sprung zum Anfang
werden aktueller Eintrag und bisherige Auswahl ausdrücklich als verschiedene
Zellen modelliert. Nur eine frisch bewiesene unveränderte Nr.-Zelle auf
Modellzeile 0 darf einmal ausgewählt werden; bereits passende Auswahl,
veränderte oder fremde Editoren, falsche Gridzeilen, Kontextwechsel und
ungewisser Aktionsausgang erhalten getrennte Gegenfälle.
`table-read-public-input-contract.ps1` prüft die echten Dispatcherabschnitte
und ihre Reihenfolge vor der ersten Abwärtstaste. Die unmodifizierte
`npm run test:live-state`-Reise fordert zusätzlich Cursorlesen unmittelbar
nach verifiziertem Anlegen, Ändern und Löschen. Ein passiver Readback allein
ersetzt diese Zustandsübergänge nicht.

`table-number-click-contract.ps1` prüft außerdem den ausdrücklich profilierten
Hilfe-Root als Ausgangspunkt derselben einmaligen Nr.-Zellenaktivierung.
Provider-Version, tatsächliche Quellbindung und fehlendes TextPattern müssen
zusammenpassen. Andere Dokumente, editierbare oder geänderte Quellen, fehlende
Profilfreigabe und Fehler bleiben gesperrt. Die vollständige Zustandsreise
prüft zusätzlich die Tabellennutzung nach Seitenwechseln im echten Produkt.
Passive eigene Quellen und eine erhaltene Zeilenauswahl werden getrennt
modelliert. Die direkten Produktionshelfer müssen eine eindeutig gebundene
Auswahl vor dem Klick unverändert wiedererkennen. Gegenfälle umfassen fremde
Container, mehrere Zeilen, fehlende oder doppelte Identitäten, unbekannte
Auswahlzustände und Änderungen unmittelbar vor dem Klick. Der erfolgreiche
Klick darf die Auswahl und die alte Fokusquelle anschließend ändern; der
frische vollständige Tabellenabgleich bleibt erforderlich.
Die Sichtbarkeit des Aktivierungsziels muss unabhängig vom Provider-Flag gelten:
Eine oberhalb des Headers oder unten abgeschnittene Nr.-Zelle darf keinen Klick
erhalten. Eine getrennte vollständig sichtbare Zelle benötigt eindeutige
Rohzeilen-/Semantikzuordnung und Inhalt außerhalb der Nr.-Spalte. Tests müssen
leere oder unvollständige Alternativen sowie Änderungen von Ziel, Grid-Zeile
und Geometrie vor der Aktion abweisen; nach der Zielwahl gibt es kein Ausweichen.

`mcp-wrapper-all-tools.mjs` prüft die kompakte Tabellenantwort über tatsächliches
HTTP und den MCP-Stdio-Adapter mit `incomplete: false`, `incomplete: true` und
fehlendem Flag. Das vollständige `structuredContent` bleibt erhalten; eine
fehlende Vollständigkeitsangabe darf nicht als erfolgreicher vollständiger
Baumlauf ausgegeben werden.

Der optionale native `desktop_start` hat zusätzlich einen realen Win32-Test mit
einem eigenen synthetischen Prozess. Er prüft stabile Hauptfenster, vorübergehende
Ladebildschirme mit neuer oder gleicher Fensterkennung, Hauptfensterwechsel und
anhaltende Startdialoge, einschließlich eines kompakten Produkttitel-Dialogs beim
Start mit Fallreferenz sowie gleichzeitige Hauptfenster und Dialoge oder mehrere
Hauptfenster. Der PowerShell-Vertrag prüft zusätzlich Titel-/Geometriewechsel,
Verschwinden, unbekannte Antwortfähigkeit und Änderungen beim Abschlussabgleich.
Beide prüfen eine begrenzte Startfrist. Der native Test prüft außerdem
vorhandene Desktops, fremde und beschädigte Marker, Startup-Timeout, frühen
Prozessausstieg, Abbruch des nativen Helfers und den öffentlichen HTTP-Weg mit
Ressourcenreferenz. Die produktive Helferdatei akzeptiert keine synthetische
Startidentität; dafür wird ein gesondertes, nicht verpacktes Testprogramm gebaut.
Das belegt die Prozess-/Desktopgrenzen, ersetzt aber keinen Herstellerfall-Lauf.

`bulk-action-interruption-contract.ps1` führt den tatsächlichen
Mehrfeld-Planexecutor mit synthetischen Kindgrenzen aus. Gewöhnliche
Vor-/Nachbedingungsfehler müssen eine weiterhin gebundene Rücknahme erlauben.
Erkannte Eingabe-/Fensterinterferenz, eine vom Kind verweigerte Rücknahme,
unbekannte Ausgänge und unlesbare oder neue Fehlerarten dürfen keine weitere
Schreiboperation auslösen. Der passive Abschlussreadback bleibt erforderlich.
Auch ein Fehler während der umgekehrten Rücknahmefolge muss deren weitere
Schritte beenden. Selbst wieder sichtbar gewordene ursprüngliche Werte heben
einen erkannten Kontextverlust nicht auf. Der Vertrag ist Teil des Voll- und
Schnellplans und startet kein Produkt und keine Eingabe.
Die tatsächliche Kindhülle und der tatsächliche Eingabevergleich prüfen zudem
Markenwechsel zwischen Vorwärts- und Rücknahmeschritten, innere Kindrücknahmen,
gültige Nullmarken, DWORD-Überlauf, unlesbare Marken und Kontextverlust beim
Abschlusslesen. Ein Kindfehler und eine Exception müssen den internen Kontext
zuverlässig freigeben. Die nativen Textverträge ergänzen die übernommene Marke
vor und während der Fokusübernahme; der tatsächliche Feldaufrufer wird bis zur
Commit-Grenze geprüft. Das Öffnen der Werte-Info reicht nur die gespeicherte
Marke seiner bestätigten eigenen Vorbereitung weiter und wiederholt eine
bereits begonnene oder ungewisse Aktion nicht.
Ein Fehler vor dem Klick und eine Interferenz nach dem Klick werden getrennt
geprüft, bis zum tatsächlichen Feldfehler-Resultat. Eine mögliche Öffnung bleibt
unbekannt und der bereits gesendete Klick wird nicht als ungesendet ausgegeben.
Ein eigener Invoke darf seinen unmittelbar erfassten Kandidaten erst nach
eindeutiger Fensterbestätigung und erhaltener Marke weitergeben. Die Fälle
trennen fehlende, verspätete und mehrdeutige Fenster, unlesbare Kandidaten,
Invoke-Fehler nach Aktionsbeginn und eine saubere Ablehnung vor Dispatch.
Ein gefangener terminaler Emit-Sentinel darf nicht überschrieben werden.
Der bestehende Invoke-Zugriff außerhalb des Plans und die Knopfbindung des
Klickwegs bleiben eigene Kontrollfälle.
`result_details` vergleicht die gelesenen Ergebniszeilen mit der Zeilenzahl
des gebundenen UIA-Tabellenmodells. Bei einem kleineren sichtbaren Ausschnitt
liest es die nachgewiesenen vier Spalten über ihre Modellkoordinaten. Das
liefert auch Zeilen außerhalb des Fensterausschnitts ohne Scrollaktion.
`ui_state` liest eine eindeutig offene Werte-Info über denselben Leser; beide
Werkzeuge melden für ein unverändertes Fenster dieselben Zeilen und denselben
Fingerprint. `value-info-window-contract.ps1` hält die gemeinsame Lesestelle
fest, der Desktop-Lebenszyklus des Live-Gates den Gleichstand am echten Fenster.
`verified-point-failure-contract.ps1` führt die produktiven Cursorhelfer bei
verweigerter Positionierung, unlesbarer Position und Drift vor dem Dispatch aus.
Der Transaktionspfad
behält die Information, dass kein Klick gesendet wurde; der direkte Aufruf
behält seinen terminalen Fehlervertrag. Auch eine normal zurückkehrende
Fehlerroutine kann diese Schutzprüfung nicht aufheben.
`table-uia-append-contract.ps1` führt die produktive Mehrzeilenanlage gegen
ein synthetisches Tabellenmodell aus, das weder Zeiger noch Tasten oder
Scrollen anbietet: zwölf Zeilen über Modellkoordinaten, alle Ablehnungen vor
der Aktivierung und vor der ersten Schreibung, die Wertrücknahme bei falschem
Rücklesewert, fehlender neuer Anlegezeile, falscher Nachsumme und neuer
Prüfermeldung sowie die Fälle ohne blinde Rücknahme. `table-grid-read-contract.ps1`
hält die beiden reinen Modellvergleiche dazu fest: exakte Anlage und
Wertrücknahme mit verbliebenen Leerzeilen. Am echten Programm legt
`npm run test:live-table-add-rows` mehr Zeilen an, als die Tabelle anzeigt,
liest sie über das vollständige Grid-Inventar nach, speichert, öffnet neu
und prüft Ablehnung und Wertrücknahme; dieselbe Reise gehört zum Live-Gate.
Derselbe Vertrag belegt, dass die Anlage das Fenster genau einmal aktiviert
und danach weder Vordergrund noch Eingaben liest - sein Modell bietet dafür
keine Endpunkte -, und dass ein verschwundenes Fenster oder ein weiteres
Fenster der Anwendung vor der nächsten Zeile stoppt: Eine passive Lesung
belegt dann die vollständig angelegten Zeilen oder lässt den Zustand
`unknown`.
`user-input-policy-contract.mjs` rechnet am Syntaxbaum des Workers nach,
welche Operationen eine Eingabepause des Menschen brauchen, und hält
Selbstbeschreibung, Werkzeugmarken und den Hinweis bei `interference` daran.
`click-point-target-contract.ps1` führt die produktive Zielauswahl des
physischen Klicks aus: Baumeinträge und Detail-Links bleiben auch auf einem
Monitor links oder oberhalb des Hauptmonitors wählbar, also bei negativen
Bildschirmkoordinaten; Ziele ohne Fläche und andere Steuerelemente bleiben
gesperrt.
`tax-knowledge-search-contract.ps1` belegt, dass die Eingabe des Steuerwissens
nicht vom aktiven Tastaturlayout abhängt: Der Suchbegriff wird als
Unicode-Eingabe gesendet, Strg+A als virtuelle Tasten in fester Reihenfolge
einschließlich Loslassen, und nur die benannte Eingabetaste läuft als
Tastenfolge. Ein zweiter Begriff ersetzt den ersten, eine unvollständig
angenommene Eingabe wird nicht abgeschickt, und die Bestätigung des Feldwerts
wartet begrenzt auf das Feld, statt nach drei Lesungen aufzugeben.
In `value-info-window-contract.ps1` durchläuft die Vorbereitung auch die
tatsächliche Tracking-Hülle sowie Markenwechsel während Baumlesung und
Fokusvorbereitung, ausgetauschte Knöpfe und ungebundene vorhandene Fenster.
Er führt außerdem den tatsächlichen globalen Worker-Trap mit einem
synthetischen Fehler aus. Der Executor-Vertrag prüft dessen strukturierte
Antwort und eine abgewiesene Worker-Promise getrennt bis zu Ergebnisschema
und MCP-Fehlerhülle: unbekannter Ausgang, kein erfundener Readback und genau
ein Workeraufruf.

`tracked-rollback-display-contract.ps1` führt den tatsächlichen
`tracked_set_value`-Handler mit zustandsbehafteten, produktfreien
Providergrenzen aus. Er prüft leere und konstante Edit-Namen, unveränderte
Rohwerte, streng gleiche Namen, unbewiesene Commit-Methoden sowie fehlende
Nachher- und Rücknahme-Lesungen. Auch ein leerer Ausgangs-/Sollwert darf eine
fehlende Probe nicht als Erfolg erscheinen lassen. Ein gültiger
Vorwärtserfolg über den UIA-Namen bleibt erhalten, wenn dessen Rohwert eine
andere Darstellung liefert. Datumsantworten werden aus der tatsächlich
angeforderten Eingabe abgeleitet; eine Rücknahme mit leerem Raw und leerer
Anzeige bleibt ausdrücklich unbewiesen. Der Vertrag gehört zum Voll- und
Schnellplan und ersetzt keine reale Feld- oder Datumsabnahme. Abgewiesenes
Leeren darf bei unverändertem Rohwert keinen Erfolg melden; ein dritter
Rohwert bleibt vor einer Rücknahme erhalten. Textunterschiede allein in
Groß-/Kleinschreibung oder Leerzeichen dürfen nicht als Wiederherstellung
verschwinden. Edit-Beschriftungen und leere DataItem-Raw-Platzhalter werden
auch bei der Vorbedingung vom tatsächlichen Feldwert unterschieden.
Ein vorhandenes ValuePattern mit `null` als Wert zählt ebenfalls als fehlende
Probe; die Typumwandlung in einen leeren Text darf daraus keinen Erfolg machen.
Zusätzlich werden Formatvertrags-Schreibweisen, Datums-/Dezimalverwechslungen,
widersprechende ausdrücklich gelesene Jahre und passive Interferenzproben
mit fehlenden beziehungsweise alternativ dargestellten Werten geprüft.
Das schließt Jahreswidersprüche bei einer Vorgabe ohne Jahr und veraltete
DataItem-Namen im allgemeinen Feldzugriff ein: Die Störungsprobe muss einen
frischen Namen lesen, ohne eine weitere Eingabe auszulösen.
Die Handlerprüfung verlangt außerdem den unverändert weitergereichten
Formatvertrag für Vorwärts- und Rücknahmeeingaben, auch an der fokuslosen
Providergrenze. Widersprüchliche lesbare Zahlenwerte in Raw und Name dürfen
keine Währungsvorbedingung bestätigen; übereinstimmende Zahlenformate und
ausdrückliche Jahre bei einer Vorgabe ohne Jahr bleiben als Positivfälle erhalten.

`tracked-native-text-contract.ps1` lädt den tatsächlichen Zahlenvergleich statt
eines strengeren Testersatzes. Der echte Commit-Code muss Änderungen von
Text, Großschreibung, Leerzeichen, Satzzeichen und Zahlenwert sowie fehlende
Roh- oder Vorwerte vor der Texteingabe abweisen. Das gilt vor dem Fokus und
nach UIA- oder Klickfokus. Beim fokuslosen Ablauf eines Eingabefelds wird
zusätzlich nach der Fokusvorbereitung vor `SetValue` geprüft; ohne bewiesenen
Fokus genau dieses Feldes gibt es dort weder `SetValue` noch den eingereihten
Tab. Der zustandsbehaftete Provider hält
echtes `null` von lesbarem leerem Text getrennt und simuliert erfolgreiche
sowie verweigerte Klickfokuswechsel. Positive Währungs- und Datumsformatierung
darf die Vorwertprüfung weiterhin passieren. Die tatsächlichen Beleg-Commit-
und Rücknahmeblöcke müssen ihren Formatvertrag ebenfalls weitergeben.
Für DataItems werden Raw, Name und fachliche Vorgabe gemeinsam bis zur letzten
Vorwertprüfung gebunden. Auf dem physischen Weg dürfen Änderungen nach
UIA-Fokus oder Klick, widersprüchliche Jahre, fehlender Rohwert und
nachträglicher Schreibschutz keine Werteingabe auslösen. Der fokuslose Weg
einer Tabellenzelle prüft dieselbe Bindung einmal unmittelbar vor der
Schreibung, schreibt genau einmal über `ValuePattern` und liest die Zelle
zurück. Zähler an den Auswahl-, Fokus- und Elternprovidern belegen, dass er
Auswahl und Tastaturfokus weder ändert noch abfragt und keinen Tab einreiht:
bei fokussierter Zelle, ganz ohne Fokus und bei verweigerter Auswahl. Bleibt
die Anzeige nach der Schreibung beim alten Wert, meldet der Weg das einmal;
er wiederholt die Schreibung nicht und weicht auf keinen Tastenweg aus. Positive
Währungsformatierung, leere Datums-/Währungsfelder und Nullbeträge bleiben
prüfbar; leer und null Euro sind dabei keine austauschbaren Vorwerte. Ein
Währungssuffix im Namen verdeckt keinen lesbaren numerischen Rohwert.
`focusless-commit-contract.mjs` hält den Profilkatalog an diesen Wegen: Ein
freigegebener Feldpfad nennt den Schreibweg seiner Steuerelementart und nur
die Nachweise, die dieser Weg führt. Der Handlervertrag prüft vollständige Namen unabhängig von einer
vereinheitlichten Baumdarstellung und verweigert `null` bei Vorher-, Nachher-
oder Rücknahmenamen. Ein leerer oder unlesbarer DataItem-Rohwert darf bei der
Rücknahme keine Platzhaltereingabe anstelle des bestätigten ursprünglichen
Anzeigenamens erzeugen. Der
Rohwertnachweis bleibt auch dann streng, wenn die Anzeige bereits wieder stimmt.
Der tatsächliche Beleg-Schreib- und Rücknahmekontrollfluss hält die typisierte
USt-Auswahl vom Texttransport getrennt.
Datumstests verschieben ein ausdrücklich sichtbares Jahr zwischen Raw und Name,
während die fachliche Vorgabe kein Jahr nennt. Alle ausdrücklich erfassten und
frisch gelesenen Jahre müssen gemeinsam übereinstimmen. Eine erstmals sichtbare
einzelne Jahresangabe ohne frühere Jahresbindung bleibt ein eigener Positivfall.
Die passive Störungsprobe darf bei fehlendem Namen keinen unveränderten
Leerwert erfinden. Ein Edit-Vorwertobjekt ohne optionalen Namen wird außerdem
unter PowerShell-StrictMode geprüft.
An den Ein- und Austrittsgrenzen des tatsächlichen Texthelfers wird außerdem
jeweils eine einzelne fremde Eingabemarke simuliert, ohne eigene Eingabe
hinzuzufügen. Der Commit muss vor dem ersten Textblock beziehungsweise vor
TAB stoppen und den tatsächlichen Änderungsbeginn melden. Eine lesbare
Nullmarke nach einem DWORD-Überlauf bleibt als positiver Gegenfall gültig.
Dabei wird der tatsächliche Markervergleich geladen; eine fremde Marke darf
auch nicht als eigene Marke in der Vordergrundbindung gespeichert werden.
Ein zusätzlicher Gegenfall mit gepufferten Unicode-Blöcken verlangt die
letzte eigene Blockmarke und verhindert TAB nach der erkannten Störung.
`tracked-native-text-contract.ps1` führt außerdem die tatsächlichen Commit-
und Diagnosefunktionen mit frisch gelesenen Vor-TAB-Werten und veränderten
Nachwerten aus. Westliche Zeichen, BMP-/Surrogat-Ersetzung, vorhandene
Fragezeichen, andere Längen oder Suffixe, ASCII-Abweichungen sowie unlesbare
oder fehlende Vor-TAB-Nachweise werden getrennt geprüft. ASCII- und DataItem-
Gegenfälle bestätigen, dass sie die zusätzliche Lesung auslassen.
Ein echter CLR-Nullwert nach TAB
darf nicht als bestätigter Leerwert erscheinen; Fremdeingabe während der
Diagnoselesung verhindert TAB. `tracked-rollback-display-contract.ps1` führt
das echte Feldkommando mit diesem Diagnosehinweis aus: Ein abweichender
Drittwert erlaubt weiterhin keine Rücknahme und bleibt abgleichpflichtig.
Die tatsächlichen BelegManager-Reader werden zusätzlich im PowerShell-Vertrag
und in `qt-native-receipt-update.mjs` geprüft: unbekannte Rohwerte, echte
Leerwerte, gültige und ungültige USt-Darstellungen sowie typisierte und
unbestimmte Checkboxzustände. Ein gemeinsamer synthetischer Prüfvektor bindet
den unveränderten Fingerprint lesbarer Werte beider Backends. Die native
Update-Komposition muss bei einem unlesbaren Nachbarfeld auch mit leerer
beziehungsweise Nullsatz-Vorgabe vor jeder fachlichen Änderung stoppen.
Lesbare schreibgeschützte Felder bleiben für No-op- und Nachwertnachweise
verwendbar. Unbestätigte Details bleiben abgleichpflichtig und erlauben keinen
automatischen Schließschritt.
Bereits geöffnete unlesbare Details erlauben auch keine Zeilenaktivierung;
die Komposition prüft das mit und ohne sichtbaren Schließknopf.
Der native Updatepfad verlangt vor dem Schreiben eine geschlossene
Detailansicht und eine frisch gelesene Liste. Ein bereits offenes Detail wird
vor jeder Aktion abgewiesen. Nach dem eigenen Detailabschluss prüfen native
Lesung und Update innerhalb der bestehenden Frist auch die wiederhergestellten
sichtbaren Spalten und unveränderte Zeilen. Ein schmalerer Zwischenstand oder
ein noch offenes Detail bestätigt keinen Abschluss. Die Regressionen prüfen
verzögert wiederkehrende Spalten, ausbleibende Wiederherstellung und fremde Werte;
der Schließknopf wird nicht wiederholt ausgelöst. Die Mega-Reise verlässt nach
dem Import die eigene Detailansicht über `goHome` und `showAllReceipts` und
bindet deren Zustände beziehungsweise die ursprünglichen sichtbaren Spalten
unabhängig zurück. Verborgene Spalten werden nicht mit geratenen Werten ergänzt;
nach einem Ansichtswechsel sind vorherige Fingerprints gegebenenfalls veraltet.
Die tatsächlichen USt-Clear-Helfer und ihre
Ergebnisübergabe werden zusätzlich mit ausgeführter Eingabe, verweigerter
Eingabe und unlesbarem Nachwert geprüft; ein Nullwert bestätigt keinen Nullsatz
und löscht keinen bereits begonnenen Eingriff aus dem Ergebnis.
`receipt-vat-precondition-contract.ps1` führt den tatsächlichen USt-Helfer
mit seinen produktiven Wertvergleichen und der Live-Warteschleife aus:
falscher No-op bei veraltetem oder unbekanntem Wert, ersetzte Feldbindung
vor dem Eingriff und beim Rücklesen,
lesbarer leerer Nullsatz und genau ein Clear mit geprüftem Rohwert. Native
Lesefehler bleiben Fehler; der tatsächliche interne `Emit`-Sentinel samt
erfasstem Ergebnis muss unverändert weitergereicht werden.
`receipt-rollback-ownership-contract.ps1` führt die tatsächlichen Vorwärts-
und Rücknahmeblöcke mit den produktiven Readern, Vergleichen, USt-Helfern,
Auflösungen und Rücklesungen aus. Fremde, unbekannte und ersetzte Bindungen,
fehlende und mehrdeutige Felder, gestoppte Rücknahmeketten und verlorener
Kontext bleiben von gewöhnlichen bestätigten Rücknahmen getrennt. Die
anfängliche Fehlerursache und die bestehende terminale Auflösung außerhalb
der laufenden Transaktion bleiben erhalten. Native Zustandslesefehler behalten
ihre Diagnose im Transaktionsergebnis und erlauben keine weitere Mutation;
interne Ergebnissentinels werden unverändert weitergereicht.
`receipt-vat-selection-contract.ps1` führt den tatsächlichen Auswahlhelfer
mit seinen Wert-, Feld-, Lease- und Popup-Prüfungen aus. Kurzzeitige fremde
oder unbekannte Werte dürfen sich nicht durch eine spätere passende Lesung
verbergen. Die Fälle prüfen Auswahl ohne Klick, verzögerte Übernahme,
genau einen gebundenen Folge-Klick, ersetzte Ziele und unbestätigtes Zuklappen.
Zusätzlich werden die tatsächliche Klickfunktion und der Checkpoint-Helfer
mit der Auswahl verbunden: Erfolg für beide positiven USt-Sätze, Ablehnung
vor Eingabe und Fehler nach Eingabe behalten ihre Dispatch-Nachweise.
Nur die nativen Grenzen sowie Uhr und Schlafen sind dabei modelliert;
die Tests belegen keine reale Vordergrundübernahme eines Produkt-Popups.
`receipt-checkbox-contract.ps1` verbindet den tatsächlichen Checkbox-Helfer
mit den gemeinsamen nativen Testgrenzen und der produktiven Klickfunktion.
Beide Schaltrichtungen, lesbare No-ops, verlorene Eingabemarken, ersetzte,
verschobene, deaktivierte und unbestimmte Ziele bleiben getrennt. Die
tatsächlichen Vorwärts-/Rücknahmeblöcke müssen vorherige Feldänderungen und
die erste Ursache erhalten; verweigerte und unbekannte Klickausgänge dürfen
keinen weiteren Eingriff auslösen. Eine gewöhnliche bestätigte Rücknahme
stellt beide eigenen Felder wieder her. Auch diese Komposition prüft den
Kontrollfluss an nativen Testgrenzen und ersetzt keine reale Produktabnahme.
`receipt-close-contract.ps1` verbindet den tatsächlichen Schließhelfer mit
Zustands-/Listenprojektion, Klick und Eingabe-Checkpoint. Es prüft den
normalen und verzögerten Abschluss, vollständige und unvollständige Listen,
ersetzte oder verschobene Schalter, verlorenen Kontext und Dispatch-Fehler.
Ein sichtbarer deaktivierter oder unbekannt aktivierter Schließknopf
blockiert den Abschluss; sein späteres Verschwinden wird passiv abgewartet.
Die optionale nichtterminale Listenprojektion erhält ihre Diagnose;
Standardaufrufe und sämtliche Schließaufrufer behalten den Ergebnissentinel.
`receipt-final-verification-contract.ps1` führt den tatsächlichen
Abschlussblock mit diesen Helfern aus. Ein ersetztes Feld mit passendem
Wert bestätigt keinen Erfolg. Späte Zustands-, Listen-, Schließ- und
Umgebungslesefehler erhalten den gemeinsamen Bericht über frühere Änderungen;
ein unbekannter Nachwert bleibt `null`. Der positive Kontrollfall prüft auch
die unveränderte Nachbarzeile und die übernommene eigene Klickmarke.
Beide Tests modellieren ausschließlich native Grenzen sowie Uhr und Schlafen;
sie belegen keine reale Produktbedienung oder atomare Datensatzidentität.
Die Qt-Update-Komposition prüft zusätzlich fremde Werte während der
Rücknahme, einen bestätigten Eingriff ohne passenden Rücklesewert und eine
verlorene Bestätigung der inversen Mutation. Frühere Felder bleiben dann
unangetastet, die Detailansicht offen und die erste Fehlerursache erhalten.
Diese Fälle prüfen den produktiven Kontrollfluss an Testgrenzen; sie belegen
keine Zustellung echter Betriebssystemeingaben.
Alle dabei verwendeten Fenster-, Eingabe- und Nachrichtenmethoden sind
produktfreie Testgrenzen; diese Regressionen ersetzen keine reale Abnahme.

## Live-Abdeckung

Der Center-Test liest die aktuelle Ansicht auf einem privaten Desktop,
wechselt bei `center_refresh` kurz den Modus und prüft nach der Rückkehr
erneut Fallliste, Suche und Sortierung. Bei leerem Verlauf ersetzt das Center
die Liste durch eine eigene Seite. `test/center-view-contract.ps1` prüft,
dass Seite, Grafik und Umschalter zum selben Inhaltsbereich gehören und
dass ein unvollständiger Baum oder widersprüchliche Einträge keinen leeren
Verlauf belegen können.

Der maßgebliche Stand steht maschinenlesbar in `test/operation-coverage.json`;
ein Vertragstest hält dieses Dokument dagegen. Dort stehen 112 der 118
Operationen als live-funktional.

Sechzehn Ledger-Einträge verwenden einen übernommenen separaten Nachweis statt
der laufenden Live-Trace-Prüfung: neun BelegManager-Operationen, `instances` und
die sechs VaSt-Operationen. Davon sind zehn funktional und sechs ausschließlich
auf dem Fehlerpfad belegt. `receipt_manager_update` gehört dagegen zum regulären
Live-Nachweis. Ein übernommener Eintrag beweist keinen erneuten Lauf auf dem
aktuellen Quellstand.

Fünfzehn weitere Einträge tragen den Nachweis `qt-nativ`. Sie setzen das
Qt-Backend voraus.

- Gliederung und Inhalte lesen `case_outline`, `case_read`,
  `case_page_status`, `case_page_topics` und `case_explanations`.
- `case_page_notes` liest Notizen, `case_note_set` ändert sie.
- `case_navigation_settings`, `case_page_activation` und `case_filter_details`
  beschreiben Navigation und Themenfilter.
- `case_file_status`, `case_file_version` und `case_content_versions` lesen
  Dateimerkmale und Versionsangaben.
- `case_checker` und `case_changes` lesen Prüfhinweise und Rückgängig-Liste.

Die Live-Trace-Prüfung zählt Läufe
mit dem Worker und kann sie deshalb nicht führen. Ihr Nachweis ist die eigene
Reise `npm run test:live-case-model` gegen die Qt-Brücke. Für beide
Musterfälle werden eigene Arbeitskopien angelegt. Beim Einkommensteuerfall
vergleicht die Reise die Seitenkennzeichen mit dem Themenfilter und liest
vorhandene Erläuterungen gezielt nach. Bei der Gewinnermittlung liest sie die
Gliederung des offiziellen Musterfalls, vergleicht Felder und Tabellenzeilen
des Modells mit der geöffneten Seite und der sichtbaren Tabelle und liest
dieselbe Tabelle danach von einer anderen Seite aus. Das Fenster bleibt dabei
stehen. Eine neu angelegte, ungespeicherte Zeile steht sofort im Modell.
Die Zähler der Gliederung stimmen nach Art mit den Prüfhinweisen überein, und
die Zahl der besuchten Abschnitte fällt beim Besuch aller Seiten nicht.
Die Textsuche findet einen Feldwert auf seiner Seite, den Text der neuen
Zeile auf genau einer Seite und für eine Zeichenfolge ohne Vorkommen nichts.
Die Rückgängig-Liste ist vorher leer und nennt danach Seite und Zelle dieser
Zeile. Die Prüfhinweise des Modells stimmen in Anzahl, Art und Titeln mit dem
Prüferfenster des Programms überein, und ihre Seitenziele stehen in der
Gliederung.
Eine Notiz wird an der offenen Seite gesetzt, geändert und wieder entfernt.
Gliederung, Notizzähler und `case_read` zeigen jeden Stand, auch von einer
anderen Seite aus; der Fall gilt danach als geändert, die Rückgängig-Liste
bleibt leer. Eine Notiz für eine nicht offene Seite, für einen
Übermittlungsbereich oder für eine unbekannte Seite wird abgelehnt und
hinterlässt nichts.
Übermittlungsbereiche und unbekannte Seiten werden abgelehnt. Die Kopie wird
nie gespeichert und bleibt byteidentisch. Der Ledger-Vertrag lässt diesen
Nachweis nur für Operationen ohne Worker-Weg und nur als bestandene Reise zu.
Das Live-Gate führt diese Reise nicht selbst aus. Wie bei `isoliert` ist der
Eintrag deshalb übernommen und belegt keinen erneuten Lauf auf dem aktuellen
Quellstand; nach Änderungen am Fallmodell gehört die Reise zur Prüfung.

„Funktional“ bewertet den registrierten Operationsvertrag: Das kann ein
erfolgreicher Ablauf oder ein vollständig geprüfter, beabsichtigter globaler
Policy-Block sein. Insbesondere bedeutet BelegManager-Abdeckung keine
öffentliche Freigabe der gesperrten Vordergrundwege. Allgemeine Fehler zählen
weiterhin nur als Fehlerpfad. Die Einteilung stammt aus
`test/operation-coverage-contract.mjs` und darf nicht als Erfolg jeder Mutation
gelesen werden.

Noch 6 der 118 Operationen sind nicht live-funktional belegt.
Diese Bilanz bezieht sich auf den aggregierten Release-Snapshot und ersetzt
keinen erneuten Nachweis pro Paketversion, Backend und API-/MCP-Zugang.

Positive funktionale Nachweise fehlen für `vast_apply`, `vast_dialog_read`,
`vast_mapping_options`, `vast_mapping_select`, `vast_row_details` und
`vast_row_set_expanded`.

Die Bilanz zählt ausschließlich die dort registrierten Suite-Belege.
Erfolgreiche automatische Positions- und Steuerwissen-Prüfungen sind darin
registriert. Ein zusätzlicher Lauf ändert die Bilanz erst durch die reguläre
Ledger-Regeneration. Manuelle Stichproben ersetzen keinen automatisierten
Nachweis. Die weiteren Freigabekriterien stehen in der
[Stable-Abnahme](entwicklung/stable-freigabe.md).

`positions` und `position_create` werden durch
`npm run test:live-income-positions` geprüft: eine getrennte opt-in Live-Prüfung
mit einem vollständig neuen synthetischen Folgejahresfall. Sie ist auch im
vollständigen `npm run test:live` registriert. Eine beliebige Musterfallseite
ersetzt die ausdrücklich unterstützte Positionsübersicht nicht.
Sie prüft die erste und eine weitere Einnahmenposition, das genaue Inventar,
Speichern und Wiederöffnen. Falscher Dateihash, fehlendes Backup, ein anderer
Fall, doppelte Namen und abweichende erwartete Nettobeträge müssen vor einer
weiteren Anlage abgewiesen werden. Dabei bleiben Inventar und Dateien
unverändert. Sie benötigt eine freie sichtbare Windows-Sitzung.
Der Lauf verwendet die gewählte Backend-Konfiguration und überspringt keine
Schritte; seine Einzelbelege ersetzen keine umfassende Paketabnahme.
Für Profil 2024 prüft der Musterfall zusätzlich das genaue Positionsinventar
seiner Einnahmenübersicht über den regulären Lesepfad.

`npm run test:live-goto-search` prüft den UIA-Suchweg über MCP an drei eigenen
Kopien des Hersteller-Gewinnermittlungsfalls im Profil 2025. Der erste Suchsprung
jeder Kopie beginnt in einem frisch gestarteten Produktprozess, ohne vorherige Suche oder
Zeilenauswahl. Ziele sind „Sonstige Vorsteuerbeträge“, „Bürobedarf“ und
„Betriebsausgaben“; anschließend folgen jeweils ein anderer Seitenaufruf und
der Rücksprung. Der erste Sprung muss über die Suche erfolgen und durch einen
unabhängigen Seiten-Readback bestätigt werden. Nach den Rücksprüngen müssen
Prüferstart, Ergebnisleser und UI-Zustand auch die ausgelassene leere
Warnungsgruppe konsistent behandeln. Der Lauf benötigt eine freie
sichtbare Windows-Sitzung und eine geschlossene SSE, speichert keine Falldatei
und schließt nur die eigenen Testprozesse. Fehler führen nicht zu einem
Methodenwechsel oder einer Wiederholung des Suchklicks. Der Bericht liegt im
isolierten Ergebnisbereich der Test-API. Dieser getrennte opt-in Test ändert
die Live-Bilanz erst durch die reguläre Ledger-Regeneration.

`npm run test:live-tax-knowledge` prüft `tax_knowledge_search` über API und MCP.
Das vollständige Live-Gate stellt dafür selbst einen offiziellen Musterfall
aus Profil 2025 und einen isolierten Testordner bereit.
Für den Einzellauf müssen `SSE_KNOWLEDGE_SOURCE_FILE` auf eine kompatible
Hersteller-Musterdatei (`.ESt2025`) und `SSE_CASE_DIR` auf einen neuen Testordner
außerhalb des Repositorys gesetzt sein. Alle SSE-/Steuerwissen-Fenster müssen geschlossen
und die sichtbare Windows-Sitzung frei sein. Der Test kopiert die Musterdatei,
prüft Treffer, wiederholte Suchbegriffe, bestätigte und wiederholte Nulltreffer,
den Wechsel zurück zu Treffern sowie eine falsche Fensterbindung und
beweist die Zugehörigkeit des gestarteten Helfers über ein Windows Job Object.
Er schließt nur die eigenen Prozesse normal und vergleicht die Dateihashes.
Mehrfenster-/Interferenz- und Leistungsabnahme bleiben eigene Prüffälle.

`node test/with-api.mjs node test/live-income-table.mjs --rows=60` prüft eine
weitere neue Einnahmenposition mit vielen synthetischen Buchungen. Nach jeder
Anlage müssen sämtliche Zeilen, Netto-/Bruttobeträge und die Summe stimmen.
Danach folgen ein absichtlich fehlgeschlagenes Update mit Rollback, ein
erfolgreiches Update, die Löschung einer nicht sichtbaren Zeile sowie
Speichern/Wiederöffnen und unveränderte Backup-Hashes. Der normale Lauf nutzt
den vollständigen Cursorread. Mit ausdrücklich konfiguriertem nativen
Testbackend wählt `--model-read` den vollständigen Qt-Modellread; beide Wege
verlangen denselben vollständigen Inventarnachweis und überspringen keine
Mutationen. Ein fehlgeschlagener Lauf bleibt ein fehlgeschlagener Live-Nachweis.

## Native-Integration getrennt zählen

Die [Native-Matrix](NATIVE-COVERAGE.md) führt die 118 Operationen getrennt
vom historischen Live-Stand. 74 haben einen Qt-Pfad, davon 65 im normalen
Betrieb und neun ausschließlich mit interner Testfreigabe. 38 sind im
Qt-Executor registriert, 36 weitere nutzen Qt für bestimmte Profile oder
Abläufe. Elf zusätzliche Operationen unterstützen die Windows-Helfer.
`dialog_list` zählt trotz mehrerer nativer Varianten nur bei Qt.

Die [synthetischen Tests](../test/qt-native-extra.mjs) prüfen die Übergabe
an den Worker vor einer Aktion und den verbindlichen Stopp bei unbekanntem
Ausgang. Eigene Verträge prüfen die [Produktabfrage](../test/native-product.mjs),
[Wiederherstellung](../test/native-product-restore.mjs), [Startprobe](../test/native-launch-probe.mjs)
und das [Schließen](../test/native-close.mjs). Die
[Startorchestrierung](../test/launch-orchestration.mjs) trennt den einmaligen
Prozessstart vom lesenden Wechsel zur Worker-Probe.

Die [Diagnosetests](../test/qt-native-diagnostics.mjs) prüfen die Bindung der
PNG-Aufnahme, eine konkurrierend angelegte Zieldatei und ausstehende native
Quittungen. Die [Sammlung](../test/qt-native-collect.mjs) unterscheidet
Zweigende, Seitenlimit und Abbruch. Neben den [Prüferkarten](../test/qt-native-checker-card.mjs)
werden die [Menüaktionen](../test/qt-native-menus.mjs), die
[Scrollmuster](../test/qt-native-scroll.mjs) und die Grenzen der
[öffentlichen Feldprofile](../test/qt-native-public-fields.mjs) geprüft.

Die [Qt-Integration](../test/qt-native-integration.mjs) verwendet eigene
Fenster für Menü, Nebenfenster und [Vervollständigung](../test/qt-native-completion-live.mjs).
Der [Warnungstest](../test/qt-native-warning-live.mjs) vergleicht den
Fingerabdruck mit einer unabhängigen UIA-Lesung. Er ändert ausschließlich
den gezeichneten Fließtext zwischen OCR und Antwort. Weder der veraltete
Bildnachweis noch der alte Textfingerabdruck darf einen Klick auslösen.
Nach frischer Lesung muss genau eine Antwort nachweisbar sein. Diese
Prüfung setzt eine verfügbare Windows-OCR voraus. Für die aktive Warnung
in SSE bleibt ein eigener Produktnachweis erforderlich.

Die Navigation per `pageId` erkennt dynamische Titel auch im sichtbaren
Navigationsbaum über dieselbe Katalogregel wie auf der Zielseite. Der Eintrag
muss eindeutig, aktiv und vollständig im Baumausschnitt liegen; ein expliziter
abweichender Baumname bleibt exakt gebunden. Erfolg verlangt weiterhin die
passende Überschrift und sämtliche Pflichtfelder. Ein reines Nummernpräfix
wie `1. ` gilt nicht als dynamischer Baumanker. Die Mega-Reise öffnet nach
der separaten ESt-Vorbereitungsseite zunächst den profilierten Formular- und
Arbeitnehmerbereich, jeweils mit eigenem Seiten-Readback. Ein geschlossener
Formularbereich wird nicht durch ungezielte Suchtreffer oder Klicks ersetzt.
Die native Qt-Prüfung vergleicht Suchtreffer, Seitenzeilen und Unterseiten mit
den tatsächlichen Worker-Projektionsfunktionen über unabhängig gelesene UIA-Knoten
und Win32-Fenstergrenzen. Die Offline-Suite prüft zusätzlich Wildcards,
Zeilenanker, mehrdeutige Überschriftencontainer und Übermittlungsfilter sowie
die Seiten-, Hilfe-, Tabellen-, Prüfer- und Zustandsprojektionen gegen
synthetische Qt-Bäume. Unter Windows führt der Differenzorakel-Test dieselben
Worker-Zweige über denselben Knotenbestand aus.
Die rechte Inhaltsgrenze bindet in UIA und Qt bevorzugt den eindeutigen
`LibraryFrameSSE`-Container. Damit wird auch eine breite Einführungsansicht
ohne die Überschrift „Eingabehilfe“ gelesen. Positive Geometrie begrenzt den
Inhalt auch bei einem deaktivierten Container. Bei eingeklappter Hilfespalte
bleibt die bisherige Projektion einschließlich der Nebenfenster bestehen;
mehrdeutige Container und widersprüchliche Geometrie werden abgewiesen.
Die rechte Kante wird gegen den exakt gebundenen Client desselben Baums
geprüft, damit unterschiedliche DPI-Koordinatenräume nicht vermischt werden.
Die neutrale Toggle-Reise liest auch unbeschriftete Toolbar-Checkboxen und
bindet ihr Ziel über AutomationId, Typ, Aktivierung, Geometrie und booleschen Zustand.
Auch der profilierte Prüferstart erkennt die reine Symbolanzeige seiner exakt
gebundenen Toolbar-Checkbox. Der frische Aus-Zustand und der Invoke-Nachweis
bleiben Pflicht; fremde Beschriftungen und unbeschriftete Seitenschalter werden
abgewiesen. Die Steuerwissen-Reise öffnet ihren Toolbar-Schalter über dessen feste ID.

`page-scroll-contract.ps1` prüft die tatsächlichen Dispatcher für `scroll_page`
und `read_full`. Ohne Modus liest `scroll_page` nur die Position. Der zentrale
Qt-Inhalt wird über seinen eindeutigen Viewport, Inhaltskörper und vertikalen
Scrollbalken gebunden. Ein einzelner `RangeValue`-Aufruf muss sowohl die
gelesene Stellung als auch die tatsächliche Inhaltsbewegung bestätigen.
Windows-DPI ersetzt dabei keinen Qt-Geometrienachweis. Fehlende, mehrdeutige
oder veraltete Bindungen werden abgewiesen; ein unbestätigter Aufruf wird nicht
wiederholt. `read_full` beginnt in diesem Bereich oben, liest fünf begrenzte
Scrollstufen und bestätigt die Rückkehr nach oben. Unlesbare Werte oder ein
fehlgeschlagener Schritt ergeben einen Fehler statt eines scheinbar vollständigen Reads.
Bereich und Layout müssen über alle Stufen unverändert bleiben. Würden die
begrenzten Sprünge bei einer sehr langen Seite Leselücken lassen, wird der
Vollread vor einer Bewegung abgewiesen; die tatsächlichen Leseintervalle
müssen zusätzlich überlappen.
`read_full` bindet sowohl die anfängliche Rollaufnahme als auch jede
Wertelesung an den profilierten Formularbereich. Bei einem UIA-Baumlauffehler
dürfen `read_full` und `scroll_page` denselben Ausschnitt bis zu fünfmal neu
lesen, jeweils nach einer kurzen Pause: Liest ein zweiter UIA-Client dasselbe
Fenster, bleibt der Formularbaum für einige hundert Millisekunden unlesbar,
und unmittelbar aufeinanderfolgende Lesungen fielen alle in diese Störung.
Die Prüfung verlangt dasselbe Formular, dieselbe Überschrift und bei
gebundenen Qt-Lesestufen auch dieselbe Rollstellung. Nur der vollständige
Snapshot zählt. Fehler zwischen den Lesestufen nennen einen festen
Ursachencode; fremde Providertexte werden dabei nicht ausgegeben.
Die UStVA-Mega-Reise stellt vor dem Betragscommit die Sichtbarkeit des konkreten
Feldes im eigenen Viewport sicher und liest anschließend die ursprüngliche
Rollposition zurück. Die Fall-, Vorwert-, Fokus- und Eingabeprüfungen des
Feldcommits bleiben eigenständige Voraussetzungen.

Der UStVA-Vertrag führt die produktiven PowerShell-Funktionen für getrennte
Formular- und Hinweislesungen gegen synthetische Providergrenzen aus. Er prüft
fehlende oder fehlerhafte Teilbäume, lange Warntexte, geänderte Überschrift oder
Spaltenbindung, eigene und fremde Dialoge sowie das gemeinsame Lesebudget.
Für die Hinweisspalte prüft er auch zwei gebundene Neulesungen nach einem
Baumlauffehler und den Abbruch bei Seitenwechsel oder dauerhafter Störung.
Die API-Tests verweigern fehlende Vollständigkeitsangaben und beweisen, dass
eine unvollständige Vorbereitung keine Mutation startet. Der interne Lesekontext
kann nicht über öffentliche `page`-Argumente eingeschleust werden. Native
Regressionen prüfen zusätzlich erhaltene Warnungen, unbekannte Fenster und
abgeschnittene Bäume. Bei fest gebundenen und verwalteten Qt-Sitzungen nutzen
auch die notwendigen Vorbereitungslesungen denselben Hinweisspalten-Validator.
Fehlende oder eingeklappte Spalten verhindern jede Folgeaktion; vollständige
Kontrollfälle behalten ihre bisherige Folgeaktion. Eine übergebene Überschrift
ersetzt bei manuellen Übersichtswerten nicht die Prüfung des live gelesenen
Kennzeichens. Öffentliche `page`-Lesungen bleiben unverändert. Diese Gegenfälle
ersetzen keine reale UStVA-Abnahme.

Die 112 funktionalen Live-Nachweise im [Testledger](../test/operation-coverage.json)
zählen unabhängig vom verwendeten Backend.
Zweck und schrittweise Abnahme der Umstellung stehen in der
[Roadmap](ROADMAP.md); technische Bindung und Ausführung beschreibt
[NATIVE-QT.md](NATIVE-QT.md). Keine Nachweisstufe wird allein durch einen
implementierten Handler oder eine schnellere Teilstrecke erreicht.

`table-native-mutation-contract.mjs` prüft den echten Positionierer an
synthetischen nativen Ablehnungen und erfolgreichen, unbestätigten oder
fehlschlagenden Lease-Freigaben. Die Freigabefehler werden zusätzlich durch
den tatsächlichen API-Resultatparser geprüft, auch nach einem zuvor
erfolgreichen Schritt und für den Cursor-Seek vor dem Anhängen.
`table-native-step-contract.mjs` prüft denselben Vertrag beim schrittweisen
Lesen, ohne eine Taste oder die Freigabe zu wiederholen. Bestehende
Primärfehler bleiben trotz zusätzlichem Freigabefehler erhalten.
`api-mega-contract.mjs` prüft die tatsächliche
Berichtsgrenze, erhaltene Primärfehler und die wertfreie Projektion.
Die vollständige native Mega-Reise ist ein separater Produktnachweis; eine
erfolgreiche Folgereise klärt frühere sporadische Ablehnungen nicht automatisch.

Der native CTest-Lauf prüft reale DLL, Broker, Discovery und HTTP-Runtime mit
einem synthetischen Qt-Programm. Er ersetzt weder SSE-Live-Parität noch einen
vollständigen Lauf mit dem ausgelieferten Produktprofil. Ein statisch gefundenes
Symbol, ein privater Prototyp und ein integrierter Handler sind unterschiedliche
Nachweisstufen. Die Qt-Brücke führt profilierte Aktionen für Navigation,
Felder, Tabellen und Speichern durch. Ihre fachlichen Abschlussprüfungen
bleiben je Operation erforderlich. Interne Belegtests erweitern die
öffentliche Freigabe nicht.

Der atomare Texteingriffs-Permit hat eigene native Zustands- und
Verschachtelungsverträge: Abbruch vor Permit verhindert jeden späteren Einstieg,
Gewinnt der Permit und überschreitet die noch laufende Ausführung danach die
Antwortfrist, bleibt ihr Ausgang unbekannt. Eine zusätzliche frische
Qt-Fixture verzögert einen tatsächlich gelesenen Accessible-Namen vor der
ersten Auswahl. Nach bestätigtem Abbruch und Drain müssen Text, Modell,
Auswahl, Cursor, Fokus und Signalzähler unverändert bleiben; anschließend muss
ein frischer quittierter Edit genau einmal im Modell ankommen. Die ursprüngliche
erste Unicode-Insertion und die Zeitgrenzen bleiben erhalten. Eine absichtlich
zu langsame Anwendungskommitierung bleibt dagegen unbekannt; ein späterer
Schreibversuch muss gesperrt sein. Ein erfolgreicher späterer Lauf klärt einen
früheren sporadischen Timeout nicht automatisch.

Für `snapshot` vergleicht der native Test alle Knoten mit einem unabhängig
gestarteten Windows-UIA-Client, einschließlich nativer Kindfenster, Runtime-IDs,
Eltern, Typen, Geometrie und Werten. Passwortwerte werden ausdrücklich nicht
ausgegeben. Begrenzungen, Filter und frischer `get_value`-Readback über die
Snapshot-ID werden gesondert geprüft. Weitere SSE-Seiten und Nebenfenster
benötigen eigene Paritätsnachweise; ein synthetisches Fenster deckt sie nicht ab.

Bei Schreibwegen sind vorangehende Bindung, Commit, frischer Readback und
gegebenenfalls Summen-/Ergebnisprüfung zu unterscheiden. Eine Transportquittung
bestätigt nur den Empfang der Antwort. Speichern braucht einen eigenen
Datei-/Abschlussnachweis; ein Wiederöffnen prüft zusätzlich die Persistenz.
Ein unbekannter Ausgang darf nicht als Erfolg oder als Erlaubnis zur blinden
Wiederholung gezählt werden.

## Ausdrücklich nicht belegt

- Jahresversionen außerhalb des freigegebenen Produktprofils. Eine unbekannte
  Version wird fail-closed abgewiesen, nicht geraten.
- Jede Übermittlung ans Finanzamt. ELSTER ist gesperrt und bleibt es.
- Vollständige praktische UI-Abdeckung aller Operationen. Transportparität
  bedeutet nicht Bedienbarkeit jedes Zustands.

## Leistung selbst messen

Leistungszahlen hängen so stark von der Maschine ab, dass eine hier
abgedruckte Zahl mehr verspricht, als sie halten kann. Wer sie braucht, misst
sie selbst — die Messwege liegen bei:

```powershell
npm run perf:api-mega
```

Nach einem erfolgreichen Lauf spart `npm run perf:api-mega:repeat` den
erneuten Build. Die Wiederholung prüft im selben Evidenzverzeichnis vor
dem Start, ob Profil, Commit, Laufzeitdateien und natives Paket mit einem
erfolgreichen Lauf ohne Worker übereinstimmen. Der Referenzbericht muss alle
vorgesehenen Operationen und Rücklesungen sowie vollständige Ausführungsspuren
enthalten. Nur bei optionalen Dialogen zählt ein dokumentierter Grund für
deren Ausbleiben. Ein geänderter Arbeitsbaum
oder veraltete Build-Dateien stoppen den Lauf. Alle Schritte, Rücklesungen
und Abschlussprüfungen laufen erneut. Die gemeldete API-Zeit umfasst
keinen Build.

Der Lauf führt eine vollständige Referenzreise gegen die installierte Anwendung
aus und meldet die Gesamtzeit sowie die Zeit je Aufruf. Wer eine Änderung
bewertet, misst davor und danach auf **derselben** Maschine, abwechselnd und
mehrfach; eine einzelne Messung trägt keine Aussage.

Die Reise braucht die native Laufzeit: `SSE_TEST_NATIVE_PACKAGE` und
`SSE_TEST_NATIVE_MANIFEST_SHA256` müssen gemeinsam auf ein kompatibles, separat gebautes
Paket einschließlich `sse-uia.exe` zeigen. Ein älteres Paket ohne diesen
Leser wird vor der interaktiven Prüfung abgewiesen. Der Bericht nennt den
Ausführungsmodus und die Manifestidentität.
Die Prüfung der interaktiven Sitzung verwendet den verifizierten
Win32-Helfer ohne PowerShell-Kompilierung. Ohne die beiden Einstellungen
startet der Lauf nicht, denn die Reise umfasst das Fallmodell, das es nur mit
dem Qt-Backend gibt: Sie liest Gliederung, Seiten, Prüfhinweise und
Rückgängig-Liste aus dem Modell, öffnet eine Seite über ihren Pfad und
hinterlässt dort eine Notiz. Die Notiz wird mit dem Fall gespeichert, nach dem
Wiederöffnen aus dem Modell zurückgelesen und wieder entfernt.

Die Reise ruft jede Operation der API auf, deren Voraussetzung sie selbst
herstellen kann, und liest jede Änderung auf einem zweiten Weg zurück. Neben
dem Musterfall gehören dazu:

- der Steuerprüfer mit Start, einer aufgeklappten Meldung, Zurücksetzen und
  Schließen sowie die Seitenprüfung `check`,
- mehrere Tabellenzeilen in einem Aufruf, ein gespeichertes Szenario und das
  Speichern des offenen Falls unter einem zweiten Namen,
- ein neu angelegter Fall: ein Stammdatenfeld, eine Auswahlliste, ein
  Kontrollkästchen, eine eigene Einnahmenposition und das Suchfeld,
- derselbe Musterfall auf dem versteckten Desktop, gestartet, gelesen und
  beendet,
- das Archivieren der beiden Dateien, die der Lauf selbst erzeugt hat.

Die Ausführungsspuren der Reise prüfen auch den Weg zum Ziel. Ein erfolgreicher
Aufruf von `click`, `set_value`, `dismiss` oder `window_close` muss bei den hier
verwendeten Zielen Qt erreichen. Für `windows`, `close`, `archive_cases`,
`snapshot_compare` und die Rücklesung des Export-Ordnerdialogs muss die Spur
Win32 enthalten. Die Reise deaktiviert das Vorwärmen der PowerShell-Worker.
Ein Worker-Aufruf lässt die Prüfung in jedem Schritt scheitern, auch wenn
der gelesene Wert stimmt.

Sobald alle SSE-Prozesse beendet sind, stellt der Test die eigene Änderung
an der BelegManager-Konfiguration vor der abschließenden Git- und
Dateiprüfung wieder her. Auch bei einer unerwarteten Ausführungsroute
bleiben die Fallkopien zur Diagnose erhalten.

Erscheint beim Start das Update-Angebot, darf die Mega-Reise nur
`Abbrechen` wählen. Sie prüft dafür die Prozesskennung, das Fenster, den
Fingerabdruck, den Angebotstext und die Schalter einschließlich des gesperrten
`Weiter`. Anschließend müssen der Dialog verschwunden und die Fallkopie über
Dateinamen und Prüfsumme wieder demselben Prozess zugeordnet sein.

Die Auswahl in der Liste liest die Reise aus dem Fallmodell zurück und nicht
von der Seite. Der folgende Schritt verlässt die Seite; fehlt dem Fall der
gewählte Wert, meldet das Programm dort eine Warnung, und der Lauf schlägt
fehl. Ein abgebrochener Lauf beendet zuerst einen Fall, der noch auf dem
versteckten Desktop läuft.

Außerhalb der Reise bleiben nur Operationen, deren Voraussetzung sie nicht
herstellen kann. Der Bericht nennt jede mit ihrem Grund:

| Operationen | Grund |
| --- | --- |
| `center_cases`, `center_refresh`, `vast_*`, `tax_knowledge_search` | brauchen ein weiteres Programm, ein Konto, ein Zertifikat oder einen Dienst |
| `click_point` | ein Klick auf freie Koordinaten ist echte Zeigereingabe; die Reise erreicht jedes Bedienelement über typisierte Operationen |
| `window_restore` | setzt ein minimiertes Hauptfenster voraus, und keine Operation der API minimiert eines |

`api-mega-contract.mjs` hält diese Liste fest: Eine weitere Operation ohne
Aufruf in der Reise lässt den Vertrag fehlschlagen.
Native Messungen ändern das Worker-Coverage-Ledger nicht.
Ein früherer Lauf zählt als Vergleichskandidat, wenn er erfolgreich war und
Commit, Laufzeitartefakte, Ausführungsmodus und gegebenenfalls der native
Manifest-Hash übereinstimmen. Ein fehlender oder ungültiger Rohbericht lässt
den Lauf auch bei Exit-Code 0 des Kindprozesses fehlschlagen.
Andere Tests mit aktivem Worker-Pool übernehmen
`SSE_WORKER_PREWARM_STARTUP_TIMEOUT_MS` aus der Pool-Konfiguration.
Das Startbudget von standardmäßig 30 Sekunden gilt für das Vorwärmen
im Hintergrund und verändert kein Operationszeitlimit.
Ein vor dem ersten Aufruf fehlgeschlagener Lauf liefert keine Gesamtlatenz der Reise.

Die Mega-Reise isoliert den BelegManager-Datenordner vorübergehend in der
Benutzerkonfiguration. Jede Änderung prüft unter einer exklusiven Dateisperre
den erwarteten Ausgangsstand, sichert dessen Bytes und liest das Ergebnis
zurück. Beim Aufräumen wird die ursprüngliche Konfiguration nur bei bekannten
Laufzeitänderungen vollständig wiederhergestellt. Andere Änderungen bleiben
erhalten; dann wird ausschließlich der eigene `DataDir`-Wert zurückgenommen.
Der Bericht unterscheidet `ownChangeRestored`, `fullConfigRestored`,
`driftPreserved` und `restoreMode`. Ein fremder oder mehrdeutiger `DataDir`,
eine belegte Datei oder ein abweichender Ausgangsstand verhindert das Schreiben;
die Wiederherstellungskopien bleiben zur Diagnose erhalten. Dieser Ablauf ist
gegen konkurrierendes Schreiben geschützt, aber keine Zusage für atomare
Wiederherstellung bei Prozessabbruch oder Stromausfall.
Eine create-only Reservierung an der Benutzerkonfiguration verhindert
gleichzeitige Mega-Isolationen auch bei verschiedenen Ergebnisordnern. Bleibt
sie nach einem Abbruch zurück, startet kein weiterer Lauf, bis Konfiguration
und private Wiederherstellungskopien geprüft wurden. Die Reservierung wird
nicht automatisch als veraltet gelöscht. Alle Konfigurationskopien erhalten
einen geschützten Windows-Zugriff für den ausführenden Benutzer und SYSTEM.
Die Bereinigung der Kopien wird getrennt als `cleanupComplete` ausgewiesen;
ein Fehler dabei macht eine bereits bestätigte Konfigurationsrücknahme nicht
rückgängig. Der Bericht enthält keine Konfigurationsbytes oder deren Hashes.

Für produktfreie Teilstrecken stehen `npm run perf:tax-journeys`,
`npm run perf:receipt-workload` und `npm run perf:api-load-soak` bereit; der
Rahmen dazu ist in [`test/performance/README.md`](../test/performance/README.md)
beschrieben.

Der produktfreie Lasttest prüft auch einen frühen Testfehler zusammen mit einem
Fehler beim Schließen der eigenen API oder des MCP-Prozesses. Im Fehlerabschluss wird ein
fehlgeschlagenes Schließen einmal erneut versucht. Scheitern beide Versuche,
führt der Abschluss die bestehende Freigabe der eigenen API oder des Transports direkt aus.
Die Prüfungen der Prozessidentität und bestätigten Ruhephasen bleiben bestehen;
`apiForcedRelease` und `mcpForcedRelease` kennzeichnen diese zusätzliche Freigabe
getrennt. Eigene Prozessregressionen prüfen auch das natürliche Ende des äußeren Prüfers.
Fehlerberichte behalten in `primaryFailureStage` und `primaryErrorName` die
ursprüngliche Fehlerstelle und Fehlerklasse. `cleanupFailureStages` hält die
Bereinigungsfehler einschließlich Wiederholungsfehlern und Fehlern beim Anlegen
des Fehlerindexes fest. Ein Fehler im abschließenden Erfolgsindex
(`artifact-index`) ist selbst die ursprüngliche Fehlerstelle und erscheint
deshalb nicht zusätzlich unter `cleanupFailureStages`.
Ist die Bereinigung selbst der erste Fehler, steht ihre Stelle auch als
ursprüngliche Fehlerstelle im Bericht. Das bisherige `failureStage` behält bei
einem gescheiterten Schließversuch samt Wiederholung die gemeinsame
Bereinigungsphase. Eine erfolgreiche Bereinigung macht den fehlgeschlagenen
Test nicht erfolgreich. Auch ein gescheiterter Abschlussbericht erhält die
ursprüngliche Ursache in der geworfenen Fehlerkette. Ein selbst angelegter,
unvollständiger Fehlerindex wird nur nach erneuter Verzeichnis- und Dateibindung
entfernt; eine bereits vor dem Schreibversuch vorhandene Datei bleibt erhalten.
Derselbe Dateischutz gilt für den Erfolgsindex. Auch ein Fehler beim Schließen
des Index-Dateihandles darf einen vorherigen Schreibfehler nicht verdecken.

Die drei Nachweise sind getrennt zu bewerten: `test:live` prüft die installierte
Anwendung über seine deklarierten Live-Schritte; `perf:api-mega` prüft eine
zusammenhängende HTTP-Reise mit der nativen Laufzeit; der produktfreie
HTTP/MCP-Soak verwendet einen synthetischen Executor. Ein grüner Worker-Lauf
oder Soak beweist keine vollständige native Qt-Reise. Ein abgebrochener
Mega-Lauf mit erfolgreicher Bereinigung bleibt ein fehlgeschlagener Lauf und
ist keine Gesamtzeit-Baseline.

### Zustandsübergänge getrennt prüfen

`npm run test:live-state` fordert den geschützten Cursor ausdrücklich mit
`noKeys: false` an, auch bei nativer Konfiguration. Die Mega-Reise behält ihren
getrennten passiven Modell-Readback mit `noKeys: true`.

`test:live-native-add-update` prüft unmittelbar `table_add` → passives
`table_read` → `table_update` mit der von Add gelieferten Zellidentität.
Zwischen diesen Aufrufen bereitet kein weiterer Fokus- oder Cursoraufruf den
Zustand vor. Jeder Durchlauf verwendet eine neue Herstellerfallkopie und einen
frischen Produktprozess. Vollständige Werte, Zelltypen, Checkboxzustände und
unveränderte andere Zeilen werden geprüft. Eine fehlgeschlagene Mutation wird
nicht wiederholt; die erste Abweichung beendet die Serie.

Nach dem Update prüft jeder Durchlauf einen geschützten Cursorlauf, wechselt
auf die zum Dokument passende profilierte Jahreserklärungsseite und zurück
und prüft erneut den geschützten Cursor. Passive vollständige Modellabgleiche
vor und nach diesem zweiten Cursor vergleichen Werte, Typen, Checkboxzustände,
Summe und Zeilenfingerprints. Der Seitenwechsel liegt nach der unmittelbaren
Add-/Read-/Update-Folge; die Reise speichert keine Änderungen.

Anschließend folgt eine zweite Folge mit Bezeichnung und Betrag:
Add → passives Lesen → Update → passives Lesen → Delete. Sie prüft den
natürlichen Fokuszustand nach einer Texteingabe, der auch auf der eingebetteten
Hilfe liegen kann. Kein zusätzlicher Fokusaufruf bereitet das Update vor.
Nach dem Löschen muss der vollständige vorherige Tabellenbestand wieder
übereinstimmen. Der native Schreibpfad darf den Fokus nur von der exakt
profilierten, nicht editierbaren Hilfe mit geprüfter Qt-Provider-Version auf
den gebundenen Weiter-Button setzen. Dabei wird der Button nicht ausgelöst.
Fremde oder veränderte Dokumente erhalten diese Berechtigung nicht. Eine
fehlgeschlagene Help-Prüfung beendet den Versuch vor jeder Fokusaktion; sie
wird nicht als allgemeine native Fokusquelle weitergereicht.

Nach einem kompatiblen nativen Build, ohne vorhandene SSE-Instanz und in einer
unbenutzten entsperrten Windows-Sitzung:

```powershell
$nativePackage = (Get-Content -Raw -LiteralPath artifacts/qt-native/native-package.json | ConvertFrom-Json).qtNativeRuntime
$env:SSE_TEST_NATIVE_PACKAGE = $nativePackage.directory
$env:SSE_TEST_NATIVE_MANIFEST_SHA256 = $nativePackage.manifestSha256
$env:SSE_TEST_API_PREWARM = '1'
$env:SSE_PRESERVE_TEST_SANDBOX_ON_FAILURE = '1'
$env:SSE_NATIVE_ADD_UPDATE_REPORT = Join-Path ([IO.Path]::GetTempPath()) ('sse-native-transition-' + [guid]::NewGuid().ToString('N') + '.json')
npm run test:live-native-add-update -- --cycles=3
```

Bericht und `.calls.jsonl` bleiben außerhalb des Repositorys. Nach dem Lauf die
gesetzten Testvariablen aus der Sitzung entfernen. Alle GUI-/Controller-Läufe
bleiben seriell. Der vollständige native Mega-Lauf bleibt ein eigener Nachweis;
eine erfolgreiche Wiederholung beweist keine Reparatur einer früheren
sporadischen Ablehnung. Diese Live-Prüfung bleibt ausdrücklich opt-in.

`test:privacy` prüft Arbeitsbaum, nicht ignorierte neue Textdateien und die
Git-Historie aller Referenzen auf private Daten und verbotene Pfade. Die eng
geprüfte Ausnahme für eine unveränderte Herstellerbibliothek bindet Pfad und
SHA-256. Historische Treffer werden über Git-Blob-Identitäten geprüft; derselbe
unveränderliche Blob wird innerhalb eines Laufs nur einmal gehasht. Alle
Revisionen und Suchregeln bleiben geprüft; unbekannte oder beschädigte
Blob-Metadaten führen zum Fehler.
