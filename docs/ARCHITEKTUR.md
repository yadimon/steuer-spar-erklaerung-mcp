# Produktarchitektur

Der optionale [Qt-Pfad](NATIVE-QT.md) beschreibt Paketprüfung, dauerhafte
Prozessbindung und den konfigurierten nativen Runtime-Start.
Die [Native-Matrix](NATIVE-COVERAGE.md) ordnet alle API-Operationen zu. Die
C++-Qt-Brücke in SSE und der bisherige C#-Worker-Helfer sind getrennte Backends.
Der externe Windows-Helfer prüft Produkt und Prozesse über Win32. Er kann
`launch` auf dem sichtbaren Desktop starten und die Bereitschaft getrennt
beobachten. Der isolierte `desktop_start` bindet den Prozess atomar an ein
Job Object und übergibt ihn erst nach Prüfung der Eigentumsmarkierung.
`desktop_status` prüft diesen Besitz, `windows` das Fensterinventar.
`window_restore` darf ein minimiertes Hauptfenster nativ nur auf dem eigenen
isolierten Desktop wiederherstellen. `close` und `desktop_stop` halten
das Prozessobjekt bis zur Abschlussprüfung. Beide verwenden für
Speicherstatus und Dialoge begrenztes COM-UIA.

Einige Qt-Aufrufe benötigen zusätzliche Nachweise außerhalb des GUI-Threads.
Der Broker liefert die Kanarienabfrage für `collect`, prüft die
Windows-Muster für `scroll`, die Elementbindung für `accessibility_probe`
und die UIA-Struktur der profilierten Prüfungswarnung. Die
Windows-OCR verarbeitet das im Speicher gerenderte Warnfenster.
`dialog_list` wählt je nach Zustand das einfache Win32-Inventar, die
gebundene Qt-Warnung oder die allgemeine Worker-Lesung.

Dieses Dokument ist der überprüfbare Zielvertrag für API, MCP,
Steuerjahrprofile und öffentliche Skills. Es beschreibt das Produkt, nicht die
Entstehungsgeschichte einzelner UIA-Lösungen.

> **Statushinweis:** Dieses Dokument enthält auch Zielverträge, die noch nicht
> vollständig erreicht sind. Der aktuell belegte Produktstand und offene Gates
> stehen in `test/operation-coverage.json`; Transportdetails stehen in
> [API-MCP-VERTRAG.md](API-MCP-VERTRAG.md).

## Inhalt

- [Produktziel](#produktziel)
- [Zweck der Qt-Umstellung](#zweck-der-qt-umstellung)
- [Verbindliche Grenzen](#verbindliche-grenzen)
- [Nebenfenster](#nebenfenster-allgemein-lesbar-nur-rollenbezogen-bedienbar)
- [Inhaltsbereich einer Seite](#der-inhaltsbereich-einer-seite-gemessen-oder-geraten)
- [Ressourcen statt PC-Pfade](#ressourcen-statt-pc-pfade)
- [Laufzeit und Installation](#laufzeit-und-installation)
- [Steuerjahrprofile](#steuerjahrprofile)
- [Erster Start](#erster-start-statt-einrichtungsprogramm)
- [Öffentliche Skills](#öffentliche-skills)
- [Szenario- und Paritätsvertrag](#szenario--und-paritätsvertrag)
- [Testsuite](#testsuite)
- [Definition of Done](#definition-of-done-ziel-noch-nicht-vollständig-erreicht)

## Produktziel

Ein Windows-Nutzer soll die SteuerSparErklärung nach der client-spezifischen
Installation mit einem Agenten prüfen und kontrolliert bearbeiten können.
Codex verwendet direkt registriertes npm-MCP mit passender API und separatem
Skill; für Claude Code bleibt das Agent Plugin unterstützt.
Node.js 22+ ist die zusätzliche Runtime; Git wird nur beim
einmaligen Klonen für den Plugin-Installer benötigt. npm, npx, Python oder PowerShell 7 dürfen beim
MCP-Start nicht benötigt werden. Sichtbar bleibt die SteuerSparErklärung
selbst; API-, MCP- und Worker-Prozesse dürfen keine schwarzen Konsolenfenster
öffnen.

Die API wählt den passenden Ausführungsweg. MCP und eigene HTTP-Clients
verwenden dabei dieselben Operationen und Sicherheitsprüfungen:

```mermaid
flowchart TD
    Agent["Codex / Claude Code + Skill"] --> MCP["MCP: stdio, ohne Zugriff auf Steuerdateien"]
    MCP --> API["Lokale HTTP/JSON-API: Verträge, Queue, Fristen, Ressourcen"]
    Client["Eigenes Programm"] --> API
    API --> Local["Node.js: Datei- und Metadatenoperationen"]
    API --> Worker["Frischer PowerShell-Worker mit C# / UIA / Win32"]
    API --> Native["Optional: geprüftes natives Paket"]
    Native --> Broker["Dauerhaft gebundener Broker"]
    Broker --> Qt["C++-Brücke im Qt-GUI-Thread von SSE"]
    Broker --> Provider["Begrenzte COM-UIA-Abfragen und Windows-OCR"]
    Native --> Lifecycle["Externer Win32-Helfer für Produkt, Fenster und Prozesssteuerung"]
    Provider --> SSE
    Worker --> SSE["SteuerSparErklärung"]
    Qt --> SSE
    Lifecycle --> SSE
```

### Zweck der Qt-Umstellung

Die Umstellung ersetzt schrittweise ausgewählte UIA-Wege. Die native Brücke
kann Qt-Objekte und Tabellenmodelle im GUI-Thread direkt lesen und eng
gebundene Aktionen dort ausführen. Eine bestehende Verbindung spart bei diesen
Aufrufen den erneuten PowerShell-Start. Frische Ziel-, Vorwert- und
Ergebnisprüfungen bleiben erhalten; die Verbindung ist kein Cache für Feldwerte.

Der Qt-Pfad ist ausdrücklich optional: Er benötigt ein separat gebautes und
gepinntes Paket sowie `qtNativeRuntime` in der API-Konfiguration. Die normalen
npm- und Plugin-Pakete enthalten dieses Paket nicht. Ohne diese Konfiguration
bleiben die bisherigen Wege aktiv. Auch mit Qt werden Dateioperationen weiter
in Node.js und nicht migrierte Operationen im isolierten Worker ausgeführt.
Die C#-Bibliothek `sse-native.dll` unterstützt diesen Worker; sie ist nicht die
C++-Brücke `sse-qt-read.dll`.

Eine migrierte Operation fällt nach einem Qt-Fehler nicht still auf UIA,
Cursorsteuerung oder erneute Ausführung zurück. Insbesondere kann ein
Transportabbruch eine bereits ausgeführte Änderung verbergen. Dann verlangt
`outcomeUnknown` einen gezielten Zustandsabgleich. Die genaue Auswahl und die
verbleibenden Grenzen stehen in [NATIVE-QT.md](NATIVE-QT.md).

## Verbindliche Grenzen

### API

- Die lokale HTTP/JSON-API ist die einzige fachliche Ausführungsgrenze.
- POST-Nutzdaten müssen `application/json` und gültiges UTF-8 sein; fehlerhafte
  Transportdaten erreichen weder Argumentparser noch Executor.
- Der API-Client hält Aufruferabbruch und eigene Frist bis zum letzten Byte
  des begrenzten Antwortkörpers aktiv und liest nur JSON in gültigem UTF-8
  und höchstens 40 MiB; ein
  optionales Screenshot-Bild wird vor Base64 auf höchstens 20 MiB begrenzt
  und nur mit gültiger PNG-Signatur als Bild ausgeliefert.
- Frühe Client-Protokollabbrüche wie ein falscher Response-`Content-Type`
  canceln den ungenutzten Body, bevor sie den Fehler liefern. Streaming-Body
  und Keep-alive-Socket bleiben dadurch nicht im lokalen Prozess gebunden.
- Der produktive Defaulttransport nutzt direkt Nodes Loopback-HTTP-Client und
  besitzt keine zusätzliche 300-Sekunden-`fetch`-/Undici-Frist. Damit bleibt
  das zwölfsekündige Prozessbaum-Cleanup-Fenster auch nach einer maximalen
  Fünf-Minuten-Operation erhalten. Injizierte Test-/Alternativtransporte mit
  eindeutigen Header-/Body-Timeoutcodes werden weiterhin als `timeout` mit
  unbekanntem Operationszustand behandelt, niemals als `network`.
- Direkte Node- und verschachtelte Undici-Fehlercodes werden gleich
  ausgewertet. Verbindungsabbrüche während eines Operations-POSTs liefern
  `transport-unknown` samt verpflichtendem Zustands-Readback; ein sicher
  verweigerter Verbindungsaufbau bleibt `network`.
- HTTP 204, 205 und 304 werden als gültige Antworten ohne Body-Stream
  konstruiert; die strengere Redirect-Sperre des API-Clients bleibt davon
  unberührt.
- Der Client folgt keinen HTTP-Redirects und akzeptiert Erfolgs- oder
  Fehlerhüllen nur mit passender API-Version und gültiger Request-ID; bei
  Erfolgen sind zusätzlich Operation und nichtnegative Dauer gebunden.
- Sie bindet ausschließlich an Loopback und weist Aufrufe aus einem Browser
  anhand von `Origin`, `Sec-Fetch-Site` und `Host` mit `403` ab. Eine
  Anmeldung gibt es nicht; siehe [SECURITY.md](../SECURITY.md).
- Sie besitzt Operationen, Schemas, Queue, Abbruch, Dateiverwaltung,
  Szenarioausführung und Auflösung maschinenneutraler Ressourcen.
- Ihr lokaler Katalog `GET /v1/operations` veröffentlicht alle
  Argumentverträge und die versionierten `Result_<operation>`-Mindestverträge
  als JSON Schema Draft 7 zusammen mit Traits, Grenzen, Fallback-Planung und
  Sicherheitsstatus. Reine API-Clients brauchen MCP daher weder zur Discovery
  noch zur Wahl des sicheren generischen Folgeschritts.
- `GET /v1/operations/{operation}` liefert denselben Vertrag für eine einzelne
  Operation, damit ein Agent nicht für jeden unbekannten Aufruf den Gesamtkatalog
  übertragen und verarbeiten muss.
- `GET /v1/openapi.json` projiziert genau diese Laufzeitquelle zusätzlich auf
  OpenAPI 3.1. Neben den Operationspfaden stehen dort auch Healthcheck,
  Gesamtkatalog und OpenAPI-Abruf selbst. Operationsnamen, Zeitlimits und
  wiederkehrende Eingabefelder mit identischen Regeln und Beschreibungen
  können über `$ref` auf gemeinsame Komponenten verweisen. Die Pflichtfelder
  bleiben Teil des jeweiligen Argumentvertrags. Auch Ergebnisfelder wie
  optionaler Text, Flag und SHA-256 nutzen gemeinsame Komponenten.
  Jedes `Result_<operation>` kombiniert den gemeinsamen Transportvertrag
  `OperationResultEnvelope` per `allOf` mit seinen eigenen Fachfeldern.
  Die Vertragstests lösen die Verweise auf und vergleichen die Eingaben
  jeder Operation mit dem Discovery-Katalog.
- Der direkte CLI-Client akzeptiert komplexe Argumente nur aus einer begrenzten
  UTF-8-Datei oder aus begrenztem stdin, nie als Steuerwerte in Prozessargumenten.
  Mehrzeilige oder nicht-ASCII Nutzdaten verwenden immer die Datei: Eine
  Windows-PowerShell-Pipeline kann gültiges JSON erzeugen und dabei trotzdem
  Umlaute durch `?` ersetzen. Stdin bleibt kleinen, im selben Prozess
  erzeugten ASCII-Objekten vorbehalten.
- Direkte API-Aufrufe liefern das vollständige Executor-/Worker-/Kompositionsergebnis.
  Dieses wird vor der HTTP-Ausgabe gegen den operationsspezifischen
  Ergebnisvertrag geprüft; malformed Ergebnisse werden redigiert als
  `invalid-operation-result` gestoppt.
  Die gemeinsamen MCP-Registrierer veröffentlichen dieses Ergebnis zusätzlich
  PC-pfad-redigiert und ohne bereits als Bildblock übertragene Base64-Bytes als
  `structuredContent`; kompakte Textprojektionen bleiben vorerst aus
  Kompatibilitätsgründen bestehen. Auch die spezialisierten Bild-,
  Prüfer-, Workspace- und Navigationshandler nutzen dieselbe Strukturgrenze.
  Transportmetadaten
  wie Request-ID und Dauer liegen außerhalb des fachlichen Ergebnisses.
- Nur die API kennt absolute Installations-, Fall-, Dokument-, Arbeits- und
  Ergebnisverzeichnisse.
- `case_hash` hasht die Datei und liest den begrenzten AKAD-Kopf im API-Prozess.
  Interne Prüfungen, die nur den Hash benötigen, lesen weiterhin die gesamte
  Datei und prüfen deren Identität, ohne Kopf und Metadaten aufzubereiten.
  `list_cases` liest die Köpfe aller profilkonformen Fälle lokal. Bei
  `verbose: true` liefert derselbe Durchlauf zusätzlich die typisierten
  Metadaten. Nicht sicher lesbare Köpfe oder uneindeutige Metadaten bleiben
  beim Worker. Das optionale Live-Gate vergleicht beide Varianten auf jedem
  Profil feldgenau. Die API
  verwirft lokale Ergebnisse, wenn eine Datei während des Lesens geändert oder
  ersetzt wird. Versteckte/System-Falldateien gehören dabei ausdrücklich zum
  Bestand; Liste, Sicherung und Archiv-Inventar verwenden dieselbe Regel.
  Dateiöffnung, Stream und ein eventueller Worker-Fallback verbrauchen ein
  gemeinsames Abbruch-/Timeout-Budget statt die Client-Frist neu zu starten.
  Unter zwei Sekunden Rest startet die API keinen neuen PowerShell-Fallback.
- `page_objects` liefert den öffentlichen, profilierten UI-Metadatenkatalog
  ebenfalls direkt aus der API. Manifest und Katalog werden pro Aufruf neu
  gelesen und gemeinsam validiert; ein Startzeit-Cache wäre während der
  schrittweisen Profilentwicklung veraltet. Exakte und eindeutig
  case-insensitive IDs entsprechen der PowerShell-Auflösung; IDs, die sich nur
  in Groß-/Kleinschreibung unterscheiden, sind bereits im Profilschema
  ungültig. Lokaler Profildrift fällt mit demselben Restbudget auf den Worker
  zurück. Ein eigener Offline-Paritätstest vergleicht beide Pfade auf jedem
  ausgelieferten Profil und beweist Reload, Timeout sowie Fallback separat.
- `verify` prüft den strikt UTF-8-/JSON- und SHA-256-gebundenen `collect`-Stand
  direkt im API-Prozess. Der Dateihandle ist auf 16 MiB begrenzt; Hash,
  Dateigröße, Geräte-/Dateiidentität und Zeitstempel werden vor und nach der
  Auswertung stabil gebunden. Fehlender Seiten-Array oder ein nicht-boolesches
  `vollstaendig` sind fail-closed. Der reine Vergleich bildet deutsche und
  invariante Zahlenformate mit exakter Dezimalarithmetik und Banker's-Rounding
  ab. Unicode-/Quelltypen außerhalb der nachgewiesenen PowerShell-Parität
  fallen mit demselben Restbudget auf den Worker zurück, statt lokal einen
  möglicherweise großzügigeren Treffer zu bestätigen.
- `make_working_copy` kopiert profilkonforme Falldateien direkt im API-Prozess
  in ein atomar neues `cases:`- oder `backups:`-Ziel. Der Bereich entscheidet
  zwischen ausdrücklich verlangter Arbeitskopie und privater Sicherung. Quelle
  und Ziel bleiben bis zum
  vollständigen Doppel-Readback geöffnet; SHA-256, Geräte-/Dateiidentität,
  Größe und Zeitstempel müssen konsistent bleiben. Abort/Timeout räumt nur
  nach erneut bewiesener Eigentümerschaft auf, fremder Zielinhalt wird nie
  blind gelöscht, und nach begonnener Mutation existiert kein Worker-Fallback.
  Der Node-Dateihandle kann die exklusiven Windows-Share-Modi des Workers nicht
  ausdrücken: Konkurrenz wird daher erkannt statt präventiv ausgeschlossen.
  Auch der sichere Rollback besitzt ohne `DELETE_ON_CLOSE` ein kleines
  Restfenster zwischen letzter Identitätsprüfung und `unlink`; dieser
  Unterschied ist Teil des veröffentlichten Betriebsvertrags. Dateiöffnungen
  sind deadlinegebunden und ein spät erzeugtes leeres Ziel wird nachgeräumt;
  die nicht abbrechbaren Node-`FileHandle`-Operationen prüfen kooperativ
  zwischen 1-MiB-Blöcken. Ein einzelner hängender Kernel-/Netzlaufwerkaufruf
  kann das Zeitbudget daher überschreiten, während eigentumsgeprüftes Cleanup
  absichtlich nicht mitten im Sicherheitsnachweis abgebrochen wird.
- `backup_cases` komponiert dieselbe verifizierte Einzelkopie ebenfalls im
  API-Prozess und startet über API oder MCP keinen PowerShell-Worker. Das Ziel
  und bei Bedarf seine verschachtelte Elternkette entstehen komponentenweise
  exklusiv neu; vor jeder Kopie sowie vor dem Manifest müssen Quell-
  Fallinventar, Zielinventar und Verzeichnisidentitäten exakt zum erwarteten
  Stand passen. Nach dem Manifest werden Quelle sowie Zielinventar und
  Zielidentität erneut geprüft. Jede Datei wird vor und nach der Kopie gehasht,
  das CSV-Manifest bleibt bytekompatibel zum direkten Worker. Bei Abort,
  Timeout oder Interferenz entfernt der Rollback nur Dateien mit weiterhin
  passender Identität, Größe und Eigenhash. Ein partielles Eigenmanifest gilt
  nur bei unveränderter Identität und exaktem Präfix der beabsichtigten Bytes
  als löschbar. Fremde oder veränderte Ziele bleiben erhalten und werden als
  `retainedTargets` gemeldet. Die für `make_working_copy`
  dokumentierten Windows-Share- und Rollback-TOCTOU-Grenzen gelten auch hier;
  der direkte Worker bleibt Kompatibilitätsschnittstelle und Paritätsreferenz.
- `archive_cases` bindet über API und MCP den vollständigen aktiven
  Fallbestand einschließlich profilkonformer `_Backup`-Dateien, alle
  erwarteten Hashes und den sicher falschen Übermittlungsstatus, ohne einen
  Worker zu starten. `SSE.exe` wird per fail-closed Prozessprobe vor dem
  Preflight und nochmals direkt vor jeder Quellentfernung ausgeschlossen. Jede
  Archivdatei entsteht mit `wx+`, wird vollständig verifiziert und erst dann
  vom Quellpfad entfernt; ein überschreibendes Node-`rename` wird bewusst nicht
  verwendet. Offene Quell-Handles bleiben bis zur Endfreigabe oder zum
  Rollback erhalten, sodass selbst ein nachträglich fremd verändertes
  Archivziel nicht als Rücksicherungsquelle vertraut werden muss. Bei
  gleichzeitig fremd belegtem Quell- und Zielpfad bewahrt eine exklusive,
  hashgeprüfte `.sse-recovery-*`-Datei die Originalbytes im identitätsgebundenen
  Fallordner. Manifest, verschachtelte Zielkette, Abort/Timeout und fremde
  Einträge folgen denselben Eigentums- und Cleanup-Regeln wie die lokale
  Fallsicherung. Dateisysteme ohne sichere Namensentfernung bei offenem Handle
  enden fail-closed mit einer erhaltenen, gemeldeten Archivkopie. Der direkte
  Worker bleibt für direkte Aufrufer und als
  Paritätsreferenz bestehen.
- Konfiguration und Wizard verweigern überlappende Fall-, Dokument-, Ergebnis-
  und Backupbereiche. `documents`, `results` und `backups` dürfen als getrennte
  Unterordner im Workspace oder ganz außerhalb liegen; keiner darf den
  Workspace selbst enthalten oder ersetzen. Vorhandene Junctions/Symlinks und
  der reale nächste Vorfahr noch nicht angelegter Ziele fließen in denselben
  Vergleich ein; vorhandene Nicht-Ordner werden vor API-Start abgewiesen.
- Fachliche Kompositionen wie `ustva_*` liegen in der API. Der MCP veröffentlicht
  nur dasselbe Schema und reicht den Aufruf weiter; der Worker erhält daraus
  eng gebundene generische UI-Transaktionen.
- `capabilities` beschreibt ohne Worker- oder PC-Zugriff Selektoren,
  Klickmuster, Dialog-Button-Allowlist, Fallback-Stufen, harte
  Sicherheitsmerkmale, die vollständige profilabhängige Operationsmatrix und
  eine releasegebundene, rein informative Live-Evidenz je Operation. Agenten
  lesen diese Laufzeitquelle statt Methoden oder Verifikationsstand zu
  erraten; `liveEvidence` verändert niemals `operationPolicy` und steht auch
  in der direkten API-Discovery ohne MCP bereit.
- Fachliche Fehler bleiben als strukturierte, redigierte API-Ergebnisse bis
  zum MCP-Client erhalten. Ein `ok=false` darf nicht in einen unklassifizierten
  Textfehler umgewandelt werden.

### MCP

- MCP ist die PC-blinde fachliche Orientierungs- und Orchestrierungsschicht
  über der API. Seine Werkzeuge bleiben dünne Adapter; die einzige Komposition
  ist der read-only Preflight. Sein eng begrenzter Supervisor darf außerdem die
  eigene, exakt gepinnte API-Dependency auflösen, identifizieren und bei freiem
  Loopback-Port starten. Lokale Ausführung und Einzeloperationsguards bleiben
  ausschließlich in der API.
- Ein MCP-Abbruch wird über den HTTP-Client zur API propagiert, damit deren
  Abort-/Prozessbaum-Cleanup greift; der nächste mutierende Versuch verlangt
  erneut einen gezielten Zustands-Readback.
- MCP startet keine UI-Worker, durchsucht keinen PC und liest keine Steuerfall-
  oder Arbeitsinhalte. Nur `mcp-api-supervisor.ts` darf das eigene API-Manifest
  sowie eine ausdrücklich benannte, begrenzte `SSE_API_CONFIG` lesen. Deren
  Ressourcenpfade werden ausschließlich für den pfadfreien
  Konfigurationsfingerprint verarbeitet und nie als MCP-Ergebnis ausgegeben.
- Der Grenzvertrag verfolgt alle transitiven Importe der `mcp-*.ts`-Module.
  Er erlaubt aus der PC-Umgebung ausschließlich `SSE_API_URL` und
  `SSE_API_CONFIG`; Worker-, Workspace- und Produktpfadmodule sind von
  dieser Abhängigkeitsfläche ausgeschlossen.
- Öffentliche MCP-Schemas akzeptieren Ressourcenreferenzen wie
  `cases:arbeitsfall.Gew2025` oder `documents:rechnung.pdf`, keine absoluten
  PC-Pfade.
- Die letzte MCP-Ausgabegrenze redigiert zusätzlich nicht konfigurierte
  Windows-/UNC-/Datei-URLs und typische POSIX-Systempfade. Normale HTTPS-URLs
  bleiben unverändert, damit ein separat installierter Wrapper weder Details
  des API-Rechners noch seines eigenen Hosts preisgibt.
- Werkzeugnamen, API-Zuordnung, Eingaben und versionierte
  Ergebnismindestverträge werden aus gemeinsamen Katalogen abgeleitet. Alle 104
  Werkzeuge deklarieren ein `outputSchema` und liefern
  das vollständige, pfadredigierte nicht-binäre Ergebnis als
  `structuredContent`. Bereits als MCP-Bildblock gelieferte Base64-Bytes werden
  nicht dupliziert. Die offenen Zusatzfelder halten neue fachliche Readbacks
  kompatibel; sie ersetzen keine Live-Evidenz für noch ungetestete
  UI-Varianten.
- Jede veröffentlichte Eingabeeigenschaft muss auch verschachtelt eine eigene
  Agentenbeschreibung tragen; der echte MCP-Katalog wird darauf geprüft.
- Standardisierte MCP-Annotations und `capabilities` beziehen read-only-,
  nicht-destruktiv-zustandsbehaftete und potenziell destruktive Gruppen aus
  derselben typisierten Quelle. Beide Partitionen sind lückenlos.
- Der Prozesseinstieg bleibt minimal; Werkzeugdefinitionen liegen exakt einmal
  in sieben fachlichen Modulen. Ein Quellvertrag begrenzt jedes Modul auf
  24 KiB, ohne den gemeinsamen Laufzeitkatalog zu duplizieren.
- Vor dem stdio-Handshake, bei `--selftest` und vor jedem späteren API-Aufruf
  prüft MCP `/healthz` auf exakten Paketnamen, Releaseversion, API-Version,
  Prozess-/Instanz-ID und eine syntaktisch gültige Konfigurationsidentität.
  Jeder POST trägt die unmittelbar geprüfte Instanz-ID, die der Server noch
  vor dem Executor vergleicht. Bei einer
  von MCP verwalteten Konfiguration muss deren pfadfreier Fingerprint außerdem
  exakt zur erwarteten Ressourcenbindung passen. Ist die
  Standardadresse frei, startet er die Dependency direkt mit `node`,
  `detached`, `windowsHide` und vollständig ignoriertem stdio. Der Port ist die
  Rennentscheidung: Ein paralleler Verlierer wartet auf den Sieger und übernimmt
  ihn. MCP beendet niemals einen Prozess, weder anhand eines Namens noch nach
  einem verlorenen Rennen.
- Ein erreichbarer fremder Dienst, eine nicht eindeutige Health-Antwort oder
  eine andere Paketversion stoppt redigiert und fail-closed. Eine ausdrücklich
  gesetzte `SSE_API_URL` ist autoritativ und deaktiviert Autostart und Fallback;
  gemeinsam mit `SSE_API_CONFIG` ist sie als mehrdeutige Wahl gesperrt.
- `sse_preflight` ist die einzige MCP-Komposition ohne eigene API-Operation.
  Sie liest sequenziell `workspace_status`, `product_info` und `health`,
  projiziert nur PC-blinde Fakten und stabile Blockercodes und startet weder
  Anwendung noch Fall. Neben der Installation muss auch der tatsächlich
  laufende Build explizit `buildDrift.drifted=false` melden; unbekannte oder
  abweichende Runtime-Evidenz sperrt die Freigabe. Ein positiver UIA-Test
  bei `health` genügt nur zusammen mit einer erfolgreichen Antwort, ohne
  hängendes Fenster, offenen Dialog oder ungeklärte Qt-Aktion.
  Server-Instruktionen verlangen
  sie als ersten fachlichen Tool-Aufruf. Die API-Identitäts- und Operationsguards bleiben trotzdem
  bei jedem einzelnen Folgeaufruf maßgeblich; ein Preflight-Ergebnis ist keine
  Mutationsfreigabe.
- Spezialwerkzeuge werden bevorzugt. Fehlen sie für ein Control, führt die
  veröffentlichte Fallback-Leiter von einem frischen Zustand über rein lesende
  Entdeckung zu genau einer gebundenen Interaktion samt Readback.

### Windows-Worker

- Jeder UIA-Auftrag des PowerShell-Workers läuft in einem frischen Prozess. Das isoliert den
  bekannten Qt/UIA-Fehlerzustand, in dem spätere Reads still leer werden.
- Der dauerhafte API-Server hält vollständig initialisierte, aber noch
  UIA-unbenutzte Reserveprozesse. Jeder davon übernimmt weiterhin genau einen
  Auftrag und endet danach; die Prozessisolation wird also nicht aufgeweicht.
  Vor seiner Bereitschaft durchläuft ein Reserveprozess den Rahmen, den jeder
  Auftrag um seine Operation herum braucht, einmal trocken mit eigenen,
  bedeutungslosen Werten: Argumente prüfen, Prozesse und Fenster suchen,
  Eingabe-Epoche lesen, Ergebnis schreiben. PowerShell übersetzt und bindet
  Anweisungen erst bei der ersten Ausführung; so fällt dieser einmalige
  Aufwand nicht in den Auftrag. Der Trockenlauf stellt keine UIA- oder
  MSAA-Abfrage, nimmt keinen Sitzungsmutex, schreibt nichts, sendet keine
  Eingabe und bewegt kein Fenster.
  Wie viele es sind, richtet sich nach der Ausstattung des Rechners: vier ab
  24 GiB Arbeitsspeicher und acht Kernen, drei ab 12 GiB und vier Kernen, sonst
  zwei. Der Vorrat berücksichtigt den Speicherbedarf wartender Prozesse.
  Treffen Aufträge schneller ein, als Reserven nachwachsen, wartet der nächste
  Auftrag auf eine Reserve, die schon mindestens ein Viertel ihres zuletzt
  beobachteten Startbedarfs hinter sich hat - sie ist früher fertig als ein
  Kaltstart. Das Warten endet spätestens beim Anderthalbfachen dieses Bedarfs
  und verbraucht höchstens die Hälfte der Frist des Auftrags; die Wartezeit
  zählt zu dieser Frist. Ohne eine solche Reserve, nach Ablauf der Wartezeit
  und auf einem markierten Privatdesktop bleibt es beim Kaltstart.
  `SSE_WORKER_PREWARM_POOL_SIZE` übersteuert das und begrenzt den Vorrat auf 1 bis 4.
- Jeder Worker wählt für seinen eigenen Prozess die Energiedrosselung ab, die
  Windows unter Energiesparplänen wenige Sekunden nach dem Start auf Prozesse
  ohne Vordergrundfenster legt. Ein wartender Reserveprozess führte seinen
  Auftrag sonst um ein Mehrfaches langsamer aus, obwohl er vollständig
  vorbereitet ist. Der Verzicht ändert keine Systemeinstellung; ein wartender
  Worker verbraucht weiterhin keine Rechenzeit.
- Auch der dauerhafte API-Prozess läuft ohne Fenster und bliebe für jede
  Anfrage gedrosselt, die er weiterreicht. Er kann den Verzicht nicht selbst
  erklären und nennt deshalb seinen Workern die eigene Prozess-ID. Ein Worker
  folgt dieser Bitte ausschließlich für seinen tatsächlichen Elternprozess;
  ohne die Angabe, etwa beim Direktstart aus einer Konsole, bleibt jeder
  andere Prozess unberührt.
- Ein gesetzter Privatdesktop-Marker wird vor dem Routing in Node und nach der
  Auftragsannahme im Worker weiterhin fail-closed auf Format und Eigentum
  geprüft. Nur die beiden statischen, mutexfreien Reads `page_objects` und
  `product_info` dürfen danach eine schon bereite Reserve übernehmen. Ist keine
  Reserve bereit, bleibt für sie der bisherige Kaltstart auf dem markierten
  Desktop erhalten. Alle übrigen Operationen behalten ihre bisherigen engen
  Marker-Routingregeln; insbesondere umgehen UI-, Health-, Fenster- und
  Center-Wege diese Grenze nicht. `desktop_start` und `desktop_status` behalten
  ihre bereits dokumentierten Sonderwege.
- Ein frischer Worker benötigt PowerShell-Start, Skriptübersetzung,
  UIA-Assemblies und Interop-Initialisierung vor der eigentlichen Operation.
  Diese Phasen lassen sich mit `npm run perf:api-mega` untersuchen; ihre
  Anteile hängen von Operation, Rechner und Last ab.
- Reine Datei-/Metadatenoperationen werden nach feldgenauer Parität in den
  API-Prozess gezogen. Verbleibende Worker-Aufrufe profitieren von weniger
  Skriptvorbereitung oder fachlich gebündelten Plänen. Der optionale Qt-Pfad
  umgeht für ausgewählte Operationen den Worker vollständig. Ein langlebiger
  UIA-Worker ist dagegen wegen des oben genannten Fehlerzustands kein Ersatz.
- Interne Schreib- und VaSt-Entscheidungen überspringen die teure
  Prozess-Kommandozeilenabfrage nur dann, wenn bereits ein vollständiger,
  nicht gekürzter Fenstertitel den erwarteten Fallpfad exakt beweist.
  Gekürzte Titel, der schwächere `title-leaf`-Fallback und die öffentlich
  zurückgegebenen `save`-/`save_as`-Bindungsbelege fragen die Kommandozeile
  weiterhin ab. Der Worker versucht dafür zuerst einen eng begrenzten,
  read-only Native-Leser für genau die PID. Schlägt der interne Windows-Aufruf
  fehl oder ist er auf dem Host nicht verfügbar, bleibt `Win32_Process` über
  CIM der unveränderte Kompatibilitäts-Fallback. Annahmemenge und öffentliche
  Evidenz bleiben dadurch gleich: Die gelesene Zeichenfolge durchläuft
  unverändert denselben profilergebundenen Pfad- und Bindungsvertrag; Fehler
  erweitern die Annahmemenge nicht.
- Der PowerShell-Desktopstart erhält seine äußere Frist erst mit dem Auftrag,
  nicht beim Vorwärmen. Kalte Workerinitialisierung und Startvorbereitung
  verbrauchen dieselbe Frist. Vor der Prozessanlage wird das Restbudget erneut
  geprüft; die Fensterbeobachtung lässt sechs Sekunden für Eigentumsübergabe
  und verifizierte Bereinigung frei. Zu wenig Zeit beendet den Auftrag vor
  einem neuen Prozess. Direkte PowerShell-Aufrufe ohne Transportfrist behalten
  ihre lokale begrenzte Wartezeit.
- Sichtbare physische Eingabe ist in einer verschachtelbaren Vordergrund-Lease
  gekapselt. Innerhalb einer atomaren Action wird dasselbe SSE-Fenster nur
  einmal angehoben. Erfolg, Fachfehler und globaler Trap laufen vor der
  Ergebnisserialisierung durch denselben Cleanup: alle vom Worker gesetzten
  TOPMOST-Zustände werden entfernt; bei unveränderter Windows-Input-Epoche
  werden vorheriges Vordergrundfenster und eigener Mauszeiger best effort
  wiederhergestellt. `focusTelemetry` macht Raise-Zahl, Haltezeit und Restore
  in API und MCP messbar.
  Hält ein Fenster den Vordergrund, dessen Eingabewarteschlange sich nicht
  koppeln lässt – etwa die Benachrichtigungsfläche der Shell, auf die der
  Vordergrund fällt, wenn das zuvor aktive Fenster schließt –, scheitern beide
  eingabefreien Aktivierungswege. Nur dann aktiviert der Worker sein Ziel über
  genau eine eigene Eingabe: einen Klick auf ein eigenes, praktisch
  unsichtbares Fenster unter dem unbewegten Mauszeiger. Der Klick erreicht kein
  fremdes Fenster. Sein Vorher-/Nachher-Paar der Eingabe-Epoche gilt als eigene
  Eingabe; jede andere Änderung bleibt ein Eingriff. Gibt eine Phase ihre
  Epoche an die nächste Phase oder an die native Brücke weiter, enthält der
  weitergegebene Wert diese eigene Eingabe bereits, denn dort wird ohne Kenntnis
  des abgebenden Prozesses verglichen. Hält eine Shell-Oberfläche den
  Vordergrund, geschieht die Aktivierung für Operationen, die den Vordergrund
  ohnehin holen können, schon vor dem Auftrag und damit vor jedem
  Eingabewächter; reine Leser lösen sie nie aus. An ein solches Fenster
  gibt der Cleanup den Vordergrund nicht zurück
  (`restoreSkippedReason: previous-window-refused-input-attachment`), weil er
  von dort nicht wieder zu holen wäre. Auf dem privaten Desktop, vor dem
  Sperrbildschirm und nach drei Versuchen je Auftrag unterbleibt diese Stufe.
  Menüklicks aktivieren das Popup nicht erneut. Auch beim zusammengesetzten
  Speichern-unter-Ablauf und beim ersten Speichern eines neuen Falls bleibt
  der ursprüngliche Vordergrund- und Cursor-Kontext bis zum Cleanup erhalten.
- API-Single-Flight bleibt pro Node-Prozess. Zusaetzlich erwirbt jeder
  lock-pflichtige aeussere Worker einen festen `Local\`-Mutex der Windows-
  Sitzung ueber den vorab integritaetsgeprueften nativen Helfer mit
  `WaitForSingleObject(..., 0)`, bevor Desktopmarker, Build/PID/HWND und Dispatcher
  beruehrt werden. Damit koennen ein zweiter API-Prozess und ein direkter Worker
  nicht gleichzeitig SSE/UIA steuern. Lokale API-Arbeit liegt ausserhalb; auch
  zwischen mehreren aeusseren Worker-Schritten einer zusammengesetzten
  API-Operation besteht keine sitzungsweite Transaktion. Jeder Schritt bindet
  deshalb den Produktzustand frisch. Interne Planoperationen im selben Worker
  erben den Lease; wartende Reserveworker halten ihn nicht. Nur `page_objects`
  und `product_info` umgehen ihn. Belegung liefert sofort strukturiertes `busy`
  statt einer zweiten Queue. Beobachtete Mutex-Aufgabe stoppt als
  `worker-isolation-lost`; sie ist kein dauerhaftes Crashgedaechtnis, weil ein
  Kernelobjekt nach dem letzten geschlossenen Handle verschwinden kann.
- Prozesse werden fensterlos gestartet, an eine Queue gebunden und bei
  Timeout oder API-Shutdown als eigener Prozessbaum beendet. Ein Exitcode des
  direkten Parents genügt nicht als Cleanup-Beweis: Erst Nodes `close` nach
  geschlossenen stdout/stderr-Handles gilt als regulärer Abschluss. Bleibt
  dieses Lifecycle-Signal auch nach beiden Cleanup-Wächtern aus, wird der
  aktuelle Platz nur im global verriegelten Zustand freigegeben;
  `worker-isolation-lost` sperrt alle weiteren Workerstarts bis zum API-Neustart.
- Die native Top-Level-Fensterenumeration akzeptiert nur einen vollständigen
  `EnumWindows`-Durchlauf oder den belegten leeren Privatdesktop ohne Callback
  und Fehlercode. Callback-Ausnahmen, Win32-Fehler und ein Abbruch nach bereits
  besuchten Fenstern liefern niemals ein leeres oder partielles Inventar;
  gleich große Fenster behalten ihre native Enumerationsreihenfolge.
- Beim fachlichen `close` muss der verifizierte SSE-Prozess vor der ersten
  Schließaktion einen lesbaren, gültigen und offenen `SafeProcessHandle`
  liefern. Fehlende, ungebundene oder bereits freigegebene Prozessobjekte
  stoppen ohne Mutation. Das Ende wird mit gehaltener SafeHandle-Referenz
  direkt über `WaitForSingleObject` beobachtet, nicht per PID/`Get-Process`
  oder `.WaitForExit`. Timeout bedeutet ausschließlich „läuft noch“;
  ungültige Handles, Wait-Fehler und unbekannte Rückgabewerte bleiben
  fail-closed. PID-Wiederverwendung kann dadurch weder Erfolg noch den
  Fortbestand eines anderen Prozesses vortäuschen.
  Nach einer regulären Schließanforderung wird das Kernel-Signal in kurzen
  Abschnitten beobachtet. Ein neuer Dialog derselben PID liefert früh
  `dialog-open` mit `closeRequested=true` und Fingerprint; er wird ohne
  ausdrückliches Verwerfen nicht beantwortet. Scheitert die zusätzliche
  Dialoglese, bleibt ihr Fehlertyp sichtbar und nur das Kernel-Signal kann
  ein Ende belegen. Force-/Hängerpfade führen diese Dialoglese nicht aus.
- Interne MSAA-Proben für Dialoge und verifizierte Schaltflächen lesen über
  das gebundene Fensterobjekt. Eine überdeckende Anwendung darf ihre Texte
  nicht in die Zielbeschreibung einschleusen. Die ausdrücklich angeforderte
  globale Accessibility-Diagnose behält ihren separaten Punktlesevertrag.
  Kompakte MSAA-Raster stoppen nach dem ersten Lesefehler oder ihrem
  Startbudget für weitere Proben. Bereits erkannte Schalter bleiben als
  Diagnose erhalten; nur ein vollständiger Leseweg erzeugt den
  Antwort-Fingerprint. Eine einzelne blockierende Providerabfrage bleibt
  zusätzlich durch das äußere Workerbudget begrenzt.
  Neue Folgefenster werden vor jeder tiefen Lese an dieselbe PID und ein
  noch aktuelles HWND gebunden. Verschwundene Nebenfenster vergiften den
  Schließ-Readback nicht. Ein unlesbarer eigener Folgezustand wird nach
  einer ausgeführten Antwort ausdrücklich gemeldet und nicht als fehlende
  Dialoge ausgegeben.
- Die Positionsübersicht braucht zusätzlich zum vollständigen Baum positive
  fachliche Evidenz: Überschrift, Zeilenaktionen, eindeutige Namen und Beträge
  sowie Leerzustand und Erfassungsbefehl. Ein generischer unvollständiger
  Eintrag darf weder als Leerbestand erscheinen noch bei einer weiteren
  Anlage übersehen werden. Qt- und Worker-Projektion prüfen denselben Vertrag;
  ein differentieller Test führt dafür den tatsächlichen PowerShell-Parser aus.
- Operationsargumente liegen in einer exklusiven, auf 8 MiB begrenzten
  UTF-8-Tempdatei. Dadurch gelten weder Windows' Kommandozeilenlimit noch
  Base64-Steuerwerte in der Prozessliste; die Node-Brücke entfernt die Datei
  nach Erfolg, Fehler, Timeout oder Abbruch.
- Die Queue ist auf 32 tatsächlich laufende/wartende Aufträge begrenzt.
  Vorab abgebrochene Aufträge werden nicht aufgenommen; ein abgebrochener
  wartender Auftrag gibt seinen Platz sofort frei und startet später keinen
  Worker. Nur echte Überlast liefert `busy`.
- Auch der direkte Worker besitzt keinen Versand-Freischalter. stdout/stderr
  sind begrenzt und werden als striktes UTF-8 dekodiert.
- Die vorkompilierte native Brücke wird vor dem Laden gegen getrennte SHA256-
  Werte für C#-Quelle und DLL-Bytes geprüft. Die Hashes werden begrenzt
  gestreamt; Quelle, DLL und Manifest besitzen eigene Größenlimits. Jede
  Abweichung wechselt vor `Add-Type` auf den getesteten Quelltext-Fallback.
- Der Build verwendet die vorhandene DLL nur bei strikt gültigem Manifest,
  passendem aktuellen Quellhash, passendem tatsächlichen DLL-Hash und
  vollständiger Typ-/Methodenoberfläche wieder.
  Das verhindert unnötigen Binärdrift bei wiederholten Paket-Builds. Der
  Windows-PowerShell-5.1-Compiler selbst verspricht für zwei frische Builds
  keine byteidentische Ausgabe; Integrität und Archive binden daher die
  tatsächlich erzeugten Bytes statt compilerübergreifende Reproduzierbarkeit
  zu behaupten.
- Drei interne MSAA-Punktproben für Klickbindung und Dialogerkennung lesen nur
  Name, Wert, Rolle, Status und Rechteck. Der öffentliche Accessibility-
  Diagnosepfad behält zusätzlich Beschreibung, Hilfe, Tastenkürzel und
  Standardaktion; Sicherheitsbindung und Ergebnisform bleiben identisch.
- UI-Mutationen bleiben an PID, HWND, Seite, Element, Vorwert und
  Nachbedingungen gebunden.
- Weicht der installierte Minor-/Patch-Build vom `verifiedBuild` des Profils
  ab, stoppen API und direkter Worker die in
  `capabilities.operationPolicy[*].blockedOnBuildDrift` ausgewiesenen
  UI-/Steuerfallmutationen mit `build-drift`. Lese-, Diagnose- und sichere
  Cleanup-Operationen bleiben zur Ursachenklärung verfügbar. Fehlende oder
  grundsätzlich fremde Binaries behalten ihre präzisere
  Launch-/Versionsfehlerart.
- Reine UIA-Leser können im Hintergrund arbeiten. Schreiben ohne Vordergrund
  ist nur für profilierte Ziele mit frischer Prüfung von Feld,
  Speicherzustand und gegebenenfalls Summen erlaubt. Physische Eingabe
  erfordert eine sichtbare Vordergrundbindung und Zustimmung. Der private
  Desktop trennt die Bedienoberflächen und ist keine Sicherheits-Sandbox.
- Für den BelegManager gilt eine engere aktuelle Laufzeitgrenze:
  `receipt_manager_list` ist als `focusless-read` freigegeben. Die neun übrigen
  BelegManager-Operationen sind im normalen API-/MCP-Betrieb gesperrt. Nur die
  interne Testinfrastruktur kann eine kurzlebige interaktive Lease erteilen.
  Ohne sie stoppen die Operationen nach der öffentlichen Argumentprüfung,
  aber vor Ressourcenauflösung,
  Workerstart und Qt-Dispatch. Das gilt auch für native Handler, die selbst
  keine globale physische Eingabe verwenden. API und direkter Worker setzen
  dieselbe zusätzliche Interaktionsgrenze durch. Diese Testfreigabe ist weder
  ein Feld der öffentlichen Konfigurationsdatei noch ein Operationsargument.
- Seine Zustandsprüfung klassifiziert die sechs profilierten, ordinalen
  AutomationId-Suffixe einmal je frischem UIA-Snapshot. Doppelte oder
  deaktivierte Treffer bleiben fail-closed; Knotenmenge und Fingerprint werden
  nicht zwischen zwei Reads wiederverwendet. Auch die Listenprojektion ordnet
  Tabelle, Zähler, Header, Zellen und Suche in einem Snapshot-Durchlauf zu;
  Sortierung, Gruppierung und GridPattern-Fallback bleiben nachgelagert.
- Feld-, Tabellen- und UStVA-Beträge werden mit gemeinsam getesteter deutscher
  Gruppierung und exakter Dezimalgleichheit zurückgelesen. Präfixe sowie
  mehrdeutige Punktfolgen gelten nicht als Übereinstimmung.
- Die Zuordnung sichtbarer Summenlabels zu Tabellenfeldern baut pro bereits
  gelesenem UIA-Snapshot einen kurzlebigen X-Sweep-Index. AutomationId-Scope
  bleibt vorrangig; Geometrie bindet nur das nächste strikt links liegende
  Label innerhalb von ±14 Pixeln und hält keine UI-Knoten über den Aufruf.
- Roh-Tastatur, generische Lösch- oder Versandwege sind keine öffentliche
  Operation.
- Unbekannte Dialogbuttons werden inventarisiert und als nicht unterstützt
  gemeldet. Nur die gemeinsame feste Allowlist ist ausführbar; ein Agent kann
  die Sperre nicht durch frei formulierten Buttontext umgehen.

### Semantische Seitennavigation

`goto` akzeptiert bevorzugt dieselbe stabile `pageId` wie
`known_page_state`; die exakte Überschrift bleibt als kompatibler API-Pfad
erhalten. Für eine katalogisierte Seite leitet der Worker den Suchbegriff aus
dem Page Object ab und erkennt das Ziel über dessen Überschriftenvertrag plus
alle profilierten Pflichtfelder. Damit bleibt beispielsweise
`1. Fahrzeug: Chevrolet Camaro` an `gew.fahrzeug` gebunden, obwohl der
fallabhängige Zusatz nicht vorher bekannt ist. Eine bloß ähnlich benannte
Seite oder eine andere Fahrzeug-Unterseite mit derselben Überschrift reicht
nicht aus.

Ohne besondere Angabe sind alle Katalogfelder Pflichtfelder der Seitenbindung.
`bindingFieldIds` kann einen ausdrücklich profilierten, nicht leeren Satz
vorhandener Feldkennungen festlegen. Bei Wirtschaftsgütern bleiben so ältere
Anschaffungen erkennbar, deren Formular keine Kaufpreis-/Umsatzsteuergruppe
anzeigt. Fehlende Variantenfelder bleiben im Readback als `present: false`
sichtbar und Teil der Epoche. Schreiben benötigt unabhängig von der
Seitenbindung das konkrete, frisch gebundene und beschreibbare Zielfeld.
UIA und der native Qt-Pfad verwenden denselben Pflichtfeldsatz.

Eine Katalogkennung belegt nicht, dass die betreffende Formularvariante im
geöffneten Fall vorhanden ist. Getrennte Bereiche wie die Fahrzeugverwaltung
können zunächst einen ausdrücklich gewählten Einstieg über den frisch gelesenen
Navigationsbaum benötigen. Leasing- oder Privatnutzungsfelder werden nicht aus
einer passenden Überschrift abgeleitet, wenn die konkrete Variante sie nicht zeigt.

Der semantische Worker-Pfad liest Überschrift und Pflichtfelder direkt über
ihre vollständigen AutomationIds. Er vermeidet den generischen 400-Knoten-Baum
bei der Start-, Warte- und Zielprüfung, behält aber Suche, linearen Fallback,
Dialogstopp und Schrittlimit bei. Mit konfiguriertem Qt-Paket nutzt `goto`
stattdessen die gebundene native Navigation und prüft das Ziel ebenfalls
vollständig. Eine bereits erreichte Seite benötigt keinen weiteren Übergang.

### Typisierte Ein-Worker-Pläne

`fill_fields` validiert den vollständigen Plan bereits im API-Prozess gegen
das aktive Page-Object-Profil. Zugelassen sind ein bis 20 eindeutige
`pageId`/`fieldId`-Felder derselben bereits geöffneten Seite. Das API kompiliert
sie ausschließlich in bestehende `tracked_set_value`-Operationen und genau
einen abschließenden `known_page_state`-Readback. Die Auswahl des Backends
gilt für den vollständigen Plan. Die Qt-Variante verlangt profilierte Textfelder,
Fallreferenz und Datei-Hash, prüft vor jedem Zugriff den aktuellen Zustand
und verwendet dieselbe Sitzung auch für eine mögliche Rücknahme. Die letzte
Lesung prüft die Werte aller Felder des Plans. Für die übrigen Varianten
startet ein Worker. Der interne Name `bulk_action` ist weder ein frei befüllbares
PowerShell- noch ein Selektor-API; der Worker akzeptiert nur diese Planform,
einen geschlossenen Operationskatalog und exakte Argumentfelder.

Innerhalb des Workers fängt der Planexecutor die kanonischen strukturierten
Ergebnisse bestehender Operationen ab, statt nach jedem `Emit` den Prozess zu
beenden. Jeder Feldschritt behält Vorwert-, Page-Object-, Build-, Case- und
Nachwert-Guards. Nach dem ersten Fehler endet die Vorwärtsausführung:
restliche Schritte werden `skipped`, reversible Feldänderungen laufen in
umgekehrter Reihenfolge best effort zurück. Bei erkannter Fremdeingabe,
veränderter Fensterbindung oder unbekanntem Ausgang beginnt keine neue
Rücknahme; beim ersten unbewiesenen Rücknahme-Ergebnis endet auch die
Rollback-Kette. Ein solcher Kontextverlust bleibt trotz passivem Readback
`unknown`. Andernfalls bestimmt der vollständige Readback
`unchanged`, `completed-verified`, `rolled-back-verified`,
`partially-mutated-verified` oder `unknown`. Timeout und Cancellation werden
immer als `unknown` ohne automatischen Retry zurückgegeben.
Das gilt auch für die strukturierte Antwort des globalen PowerShell-Traps:
Der API-Planexecutor erhält Fehlerart und Diagnose, ergänzt aber ausdrücklich
`unknown`, `cleanupRequired` und den fehlenden Abschlussreadback.
Die Fortsetzung ist auf bekannte gewöhnliche Fehlerarten begrenzt. Ein
unbewiesenes Vorwärtsergebnis oder eine unbekannte Fehlerart nach erledigten
Schritten verlangt Abgleich. Bekannte klare Ablehnungen vor dem ersten geänderten Feld
bleiben bei bestätigtem unverändertem Readback präzise. Die optionalen Gründe
`failed-action-lost-context` und `rollback-lost-context` unterscheiden die
verweigerte Rücknahme vom Abbruch einer schon begonnenen Rücknahmekette.
Leere oder nicht klassifizierte erste Fehler bleiben ebenfalls ungewiss;
ein Nachbedingungsfehler braucht einen bestätigten eigenen Kind-Rollback,
bevor weitere Schritte zurückgenommen werden dürfen.

`receipt_manager_bulk_upsert` nutzt denselben Ein-Prozess-Grundsatz für
vollständige Liste, fachliche Identitätsprüfung, Import oder Update, optionale
Klassifikation und Abschlussreadback. Die API löst alle `documents:`-Ressourcen
und SHA-256-Bindungen vor dem Workerstart auf. Weil Qt die Tabelle erst nach
Freigabe einer sichtbaren Foreground-Lease endgültig stabilisieren kann, folgt
auf einen ansonsten exakten Detailread bei Bedarf ein weiterer reiner
Listenread im selben Prozess. Nur ein vollständiges, hashgleiches semantisches
Zeilen-Multiset hebt diesen Zwischenzustand auf; der öffentliche Einzelread
bleibt unverändert fail-closed.
Mit Qt-Backend entfällt dieser Workerplan: Die API setzt denselben Ablauf aus
den öffentlichen Einzeloperationen zusammen ([NATIVE-QT.md](NATIVE-QT.md)).

Ein Plan spart wiederholte Workerstarts, indem er mehrere fachlich gebundene
Schritte im selben isolierten Prozess ausführt. Er hebt weder Dialog- noch
Readback-Prüfungen auf. Im Worker-Pfad liest `receipt_manager_update` zwischen
vollständigen Bindungs- und Abschluss-Snapshots bereits gebundene Felder über
ihre exakten AutomationIds und wartet auf den tatsächlichen Wert. Der native
Einzelaufruf verwendet dagegen die Qt-Widgettransaktion. Beide Wege benötigen
einen unabhängigen Abschlussnachweis; die interaktive Belegfreigabe gilt auch
für den gebündelten Plan. Welche Phase Zeit beansprucht, ist über den gesamten
Aufrufweg zu messen; aus einem kurzen Einzelzugriff folgt keine allgemeine
Latenzgarantie.

### Harte Sicherheit

- ELSTER, Senden und sonstige Übermittlung ans Finanzamt bleiben immer
  gesperrt.
- Der Originalfall ist der normale Arbeitsfall. Ein Übermittlungsvermerk allein
  ist keine Schreibsperre; eine Gewinn-Erfassung bleibt für weitere Zeiträume
  bearbeitbar. Ausdrücklich beauftragte Änderungen und Speichern sind im Original
  erlaubt. Bereits übermittelte Zielzeiträume brauchen einen Korrekturauftrag;
  eine separate Korrekturdatei entsteht nur auf ausdrücklichen Wunsch.
- Falldateien werden nicht außerhalb der Anwendung binär überschrieben und
  nicht ungefragt gelöscht, umbenannt oder verschoben.
- Ein eindeutig geöffneter Fall ist der normale Arbeitsfall. Vor der ersten
  Mutation oder UI-Navigation mit möglichem Dirty-State wird sein aktueller
  Disk-Hash einmal als bytegleiche Sicherung im privaten Backupbereich
  geschützt; dieselbe Sicherung wird für denselben Fall und unveränderten Hash
  innerhalb der laufenden Aufgabe wiederverwendet.
- Mutation, Persistenz und Dateiauswahl sind getrennte Handlungen, die gemeinsam
  in einem klaren Auftrag freigegeben werden können. Ohne ausdrücklichen
  Speicherauftrag bleibt der geänderte Fall offen und
  ungespeichert; Arbeits-/Korrekturkopie, `save_as`, Schließen, Verwerfen oder
  Wechseln sind keine automatischen Sicherheitswege.
- `save_as` bestätigt zusätzlich zum Zielhash, unveränderten Quellhash und
  neuen Fensterbezug auch die Fallidentität und den bekannten Versandstatus.
  Die im Dateikopf genannte Programmversion darf sich beim Speichern ändern.
  Leerer Text, `-` und `0` sind nur bei nachweislich unversendeten Dateien
  gleichwertige Versandplatzhalter. Ein echter Versandzeitpunkt muss exakt
  erhalten bleiben; zwei unbekannte Versandzustände gelten nicht als Nachweis.
- Eine hashverifizierte Prüffallkopie bleibt für einen ausdrücklich isolierten
  Audit verfügbar. Sie ist nicht der Standard für den bereits geöffneten Fall.
- UStVA-Frequenz, Monat/Quartal, Kennzeichen und Betragsfelder sind
  semantisch katalogisiert. Gleich benannte UI-Aktionen dürfen nicht generisch
  erraten werden; ein bereits übermittelter Zeitraum wird nie still dupliziert.
  Der vorgeschaltete Seiten-Read und jede Folgeaktion verbrauchen dieselbe
  absolute Deadline; unter zwei Sekunden Rest beginnt keine Folgeaktion.
- Ein fehlgeschlagener, abgebrochener oder unvollständiger Read gilt niemals
  als leerer Steuerstand.
- Wenn SSE nicht läuft, ist der aktuelle Build nicht messbar. Health bleibt
  mit leerem `buildDrift.current` und `drifted=true` fail-closed; das bedeutet
  „unbekannt“, nicht den Nachweis einer abweichend installierten Version. Nach
  dem Launch liefert `product_info` den eigentlichen Buildvergleich.

## Nebenfenster: allgemein lesbar, nur rollenbezogen bedienbar

SteuerSparErklärung hostet in **einem** Prozess mehrere Fenster: das
Hauptfenster mit dem Fall, die Werte-Info, Dialoge, den BelegManager, den
Einwilligungsdialog beim ersten Start — und ELSTER-, Versand-, Speicher- und
Dateidialoge.

Deshalb gilt: Nebenfenster desselben verifizierten Prozesses dürfen **gelesen**
werden (`windows`, `dialog_list`, `snapshot`). Die allgemeinen Interaktions-
operationen binden weiterhin ausschließlich an ein echtes Hauptfenster.
„Gleiche PID" ist keine Berechtigung, und Breite allein ist keine
Rollenprüfung: Der BelegManager ist 963 px breit, die
Wiederherstellungsfrage trägt den Produktnamen im Titel. Die allgemeine Bindung
verlangt daher Rolle **und** Geometrie (`Get-SSEMainWindowCandidates` plus
Breitenschwelle), im Lese- wie im Schreibpfad. Nur eine eigene, profilierte
Rollenoperation darf davon abweichen.

Die schmale Wiederherstellungsfrage ist ein eigener fail-closed Sonderfall im
Dialogvertrag. `dialog_list` klassifiziert sie nur bei exakt passendem
Produkt-/Jahrestitel, Qt-Klasse, gemessener Geometrie, vollständigem Textvektor
und genau den aktiven Schaltern `Ja`/`Nein`; sonst bleibt sie unbedienbar.
`dialog_answer` erlaubt für diese Rolle ausschließlich `Nein` und verlangt
zusätzlich eine `cases:`-Referenz samt aktuellem SHA256. Der Worker beweist vor
dem Klick, dass die gestartete PID laut Command-Line genau diese reguläre Datei
geöffnet hat und ihr Parser sie lesen kann. Danach werden geschlossenes
Recovery-Fenster, unveränderter Disk-Hash und genau ein reguläres, nicht mit
`(Wiederhergestellt)` markiertes Fallfenster erneut gelesen. Dadurch kann
`launch` den Dialog früh als `blockedByDialog` melden, statt fünf Minuten auf
einen unbedienbaren `startup-question`-Timeout zu warten.

### Öffnen und Schließen sind davon nicht betroffen

Nicht bedienbar heißt nicht lebenszykluslos. Ein Nebenfenster, das die API
öffnen kann, muss sie auch wieder schließen können — sonst gelingt eine
Operation und lässt den Aufrufer in einer Sackgasse zurück. Genau das passierte
mit dem BelegManager: `menu_click` öffnete ihn, aber Qt führt ihn als Dialog
ohne einen einzigen Schalter, sodass weder `dialog_answer` noch `window_close`
griffen und `close` dauerhaft mit `dialog-open` verweigerte.

Ein Nebenfenster, dessen Öffnen die API anbietet, gehört deshalb in den
Profilkatalog — mit exaktem Titel und `closePolicy`. Die Rolle
`nonmodal-tool-window` steht für ein eigenes Programmfenster, das die
allgemeinen Werkzeuge nur öffnen, lesen und schließen dürfen. Seine Freigabe
hängt allein am exakten, gross-/kleinschreibungsgenauen Titel, nicht an einer
Größenschranke: Ein Werkzeugfenster wächst mit dem Bildschirm.

`window_close` prüft nach genau einer Zustellung, dass nur das gebundene
Nebenfenster geschlossen wurde und alle übrigen Anwendungsfenster sowie die
Dialogfreiheit erhalten bleiben. Native `SysShadow`-Fenster, exakt erkannte
Qt-Tooltips und kleine Windows-Eingabeindikatoren gehören als kurzlebige
Dekorationen nicht zum Peer-Vergleich. Interaktive Qt-Menüs, unbekannte Fenster
und Änderungen der Identität eines anderen Anwendungsfensters bleiben Fehler.

Der BelegManager wird **nicht** durch eine gelockerte allgemeine Bindung
bedienbar — ein „Klick auf ein beliebiges Fenster derselben PID" würde denselben
Weg für Versand- und Speicherdialoge öffnen. Stattdessen besitzt er zehn
spezialisierte Operationen: `receipt_manager_action` für zwei reversible
Navigationen, `receipt_manager_list`, `receipt_manager_read`,
`receipt_manager_update`, `receipt_manager_import`, `receipt_manager_delete`,
die beiden Klassifikationsoperationen, `receipt_manager_link` und
`receipt_manager_bulk_upsert`. Auf einer frischen
Installation lässt sich der Einwilligungsdialog weiterhin nicht beantworten.

**Aktuelle Verfügbarkeit:** Im normalen API-/MCP-Betrieb ist nur
`receipt_manager_list` nutzbar. Die neun anderen Operationen liefern
`reason=foreground-required-operation-disabled`, `retryable=false`,
`mutationStarted=false` und `resultingState=unchanged`, bevor ein Fenster
gelesen oder verändert wird. Ausschließlich die interne Testinfrastruktur kann
eine kurzlebige interaktive Lease erteilen; alle Profil-, Build-, Bindungs-
und Nachprüfungen bleiben bestehen. Es gibt dafür keinen öffentlichen
Konfigurationsschalter. Mit konfiguriertem Qt-Paket besitzen
`receipt_manager_action`, `receipt_manager_read`, `receipt_manager_update`,
`receipt_manager_link` und beide Klassifikationsoperationen neben
`receipt_manager_list` direkte native Handler. Auch `receipt_manager_import`
und `receipt_manager_delete` laufen dann ohne physische Eingabe über Qt, und
`receipt_manager_bulk_upsert` setzt sich aus diesen Einzeloperationen zusammen.
Ohne Qt-Paket bleiben diese drei workerbasiert. Die folgenden Beschreibungen unterscheiden diese Wege; allein
ein vorhandener Handler beweist keine vollständige Live-Abdeckung.

Der vorgesehene Weg sind stattdessen eigene, eng gefasste Operationen je
katalogisierter Fensterrolle. Eine solche Operation braucht mindestens:
Prozessbindung an das profilierte Produkt, eine im Profil katalogisierte
Fensterrolle mit Titel, Klasse und Pflichtsteuerelementen, eine vom Aufrufer
benannte katalogisierte `actionId` statt eines freien Selektors, einen
Zustandsfingerprint samt Aktivierungs- und Auswahlzuständen, Dialogfreiheit im
Prozess, die vorhandene Klickprüfung unmittelbar vor der Eingabe und eine
semantische Nachbedingung. Ohne all das entsteht kein neuer Pfad.

`receipt_manager_action` setzt diesen Vertrag für die zwei reversiblen
Zustandswechsel `showAllReceipts` (`start` → `list`) und `goHome`
(`list` → `start`) um. `receipt_manager_list` projiziert die vollständige
sichtbare Liste und erzeugt Zeilen- und Listenfingerprints. Optional liefert
dieselbe Operation ohne zusätzlichen UI-Durchlauf eine begrenzte, kompakte
Treffermenge nach exaktem Titel, Titelbestandteil und Entwurfsstatus; die
Mutation bleibt trotzdem an die vollständige Liste gebunden. `read` und `delete`
akzeptieren nur solche frischen Zeilenbindungen; `delete` verlangt zusätzlich
eine ausdrückliche Bestätigung und den exakt profilierten Löschdialog.
`receipt_manager_read` bindet die exakte Tabellenzelle, aktiviert sie direkt im
Qt-GUI-Thread, liest die katalogisierten Detailfelder aus einer begrenzten
Accessibility-Projektion und schließt die Detailansicht quittiert. Vor und nach
der Transaktion müssen Dirty-State, Fenstersatz und das fachliche Zeilen-Multiset
unverändert sein; Maus, Tastatur und Vordergrund-Lease werden nicht verwendet.
Der Detailfingerprint wird backend-unabhängig aus den sieben kanonisch gelesenen,
katalogisierten Detailwerten gebildet und bleibt dadurch zwischen Qt-Lesung und
den noch workerbasierten Folgeoperationen exakt vergleichbar.
`receipt_manager_update` verlangt zusätzlich den frischen Detailfingerprint
und `acknowledgeUpdate=true`. Ein Aufruf kann Titel, Datum, Belegnummer,
Betrag, Umsatzsteuersatz, Netto-Kennzeichen und Notiz gemeinsam setzen. Jeder
Feldwert wird nach dem Commit am exakt gebundenen Element geprüft. Ein
Rollback ist nur bei bekanntem Ausgang und weiterhin eindeutig eigenen
Werten erlaubt. Der Worker bindet die profilierten AutomationIds über
vollständige UIA-Projektionen; der native Pfad verwendet gebundene Qt-Widgets,
quittierte Aktionen und einen unabhängigen Detail- und Listenabgleich.
`receipt_manager_import` lehnt nicht profilierte Dateiendungen und Dateien ohne
PDF-Header bereits vor jeder UI-Bindung ab. Erst danach legt die Operation bei
vollständiger Liste ohne vorhandenen Entwurf einen neuen Beleg an, bindet die
Quelle an `documents:` plus SHA-256,
verifiziert den nativen Öffnen-Dialog und verlangt eine geänderte visuelle
Vorschau bei unverändertem Quellhash. Der Profilkatalog nennt die exakten
AutomationId-Suffixe, Dialogtexte und Fingerprints. Haupt- und Werkzeugfenster,
Dialogfreiheit, physischer Klick, Top-Level-Fenstersatz und Dirty-State werden
vor und nach jeder Mutation geprüft. Alle übrigen BelegManager-Schalter bleiben
unerreichbar.

`receipt_manager_bulk_upsert` verwendet deshalb nicht nur den Dateipfad als
Identität. Exakter Titel plus Belegnummer oder exakter Titel plus Datum und
Betrag entscheiden, ob aktualisiert, übersprungen oder neu importiert wird.
Mehrere exakte Treffer stoppen ohne `force`. Import, Update und Klassifikation
liefern jeweils eine frische Bindung; überflüssige Zwischenlesungen entfallen.
`receipt_manager_link` kann ein bis 20 exakte Titel auf der aktuellen
Steuerseite auflösen, schaltet alle Zielzustände in einem geöffneten Manager,
übernimmt einmal und öffnet einmal für den Persistenz-Readback. Erst nach dem
Auflösen aller Selektoren beginnt die Mutation. Die davon getrennte
Werteübernahme in Steuerzeilen wird weiterhin abgebrochen, weil dafür noch kein
seiten- und tabellenspezifischer Buchungsvertrag nachgewiesen ist.

## Der Inhaltsbereich einer Seite: gemessen oder geraten

Jede Seitenlesung grenzt links die Navigationsspalte und rechts die Hilfespalte
ab. Links wird die Grenze **gemessen**, wenn ein Navigationsbaum gefunden wird,
und sonst auf einen Anteil der Fensterbreite **geraten**. Der Unterschied ist
kein Detail: Eine eingeklappte Navigationsspalte erscheint als Baum der Breite
0, wird nicht erkannt, und die geratene Grenze schnitt dann die
Beschriftungsspalte ab — mit der Folge, dass Seiten ohne Beschriftungen
zurückkamen, `get_value` still leere Werte lieferte und jeder Schreibweg
`bad-target` meldete.

Daraus folgen zwei Invarianten, die `Get-CaptionMinX` festhält und
`test/content-bounds-contract.ps1` prüft:

- Wo die Grenze **gemessen** ist, bleibt sie bindend. Navigationseinträge sind
  keine Beschriftungen und dürfen nie in die Beschriftungssuche geraten.
- Wo sie **geraten** ist, darf die Beschriftungssuche nach links ausweichen,
  denn dort steht dann keine Navigation.

Die Zuordnung Beschriftung → Feld bleibt dabei additiv: Sie nimmt den nächsten
Text links vom Feld. Ein weiter links stehender Text kann einen bereits
gefundenen näheren nie verdrängen, also behalten beschriftete Felder genau ihre
Beschriftung. Lesepfad und Schreibpfad benutzen dieselbe Grenze; liefen sie
auseinander, bedeutete derselbe Feldname beim Lesen und beim Schreiben
Verschiedenes.

## Ressourcen statt PC-Pfade

Die lokale Konfiguration ordnet logische Bereiche absoluten Verzeichnissen zu:

| Bereich | Inhalt | Schreibregel |
|---|---|---|
| `cases` | aktive Fälle und Arbeitskopien | hashgebunden |
| `documents` | Rechnungen, Belege, Exporte | standardmäßig nur lesen/kopieren |
| `workspace` | Szenarien, Text- und JSON-Eingaben | neue Datei oder Expected-SHA256 |
| `results` | kanonische Ergebnisdateien | neue Datei oder Expected-SHA256 |
| `backups` | Sicherungen und Archive | nur neue Ziele |

Eine Referenz besteht aus Bereich und relativem, normalisiertem Pfad. Die API
blockiert `..`, absolute Pfade, Junction-/Symlink-Ausbrüche und unerwartete
Dateitypen. In API-Antworten wird die stabile Referenz zurückgegeben; absolute
Pfade bleiben lokal und werden nicht in MCP-Ergebnisse oder Szenarioartefakte
übernommen.

Für Fallbezüge gilt eine wichtige Einschränkung: Der Bereich `cases` und damit
auch `--case-dir` ist die Auflösungs- und Schwärzungsgrenze für
`cases:`-Referenzen sowie der Vorgabeordner für `list_cases`, `backup_cases`
und `archive_cases`. Er ist **keine** Zugriffssperre der direkten lokalen API:
Fallbezogene Operationen akzeptieren weiterhin ausdrücklich benannte absolute
Windows-Pfade. Ohne konfigurierten `cases`-Bereich entfällt zusätzlich die
Pfadschwärzung, sodass ein direkter API-Client übergebene absolute Pfade
ungeschwärzt zurückerhält. Der MCP-Wrapper ist davon nicht betroffen; er kennt
grundsätzlich keine Pfadfelder. Die Zusage „nur der bestätigte Fall, Original
nie geöffnet“ ist deshalb eine Ablaufzusage der Skills, keine API-Sperre.

## Laufzeit und Installation

### Nutzerstandard

Für Codex ist das direkt registrierte npm-MCP mit exakt versionsgleicher
API-Dependency und separat installiertem Skill der empfohlene Agentenweg.
Die Runtime liegt auf einem lokalen, nicht synchronisierten Laufwerk;
`SSE_API_CONFIG` bindet die bestätigten Arbeitsdaten unabhängig davon.
Die Codex-Plugin-Empfehlung ist vorläufig ausgesetzt: Sein 64-000-Bytes-Budget
für Agent-Plugin-Metadaten kann Werkzeuge trotz vollständigem `tools/list`
verbergen. Der Client muss den vollständigen Modellkatalog und den echten
`sse_preflight` nachweisen. Andere Codex-Plugins bleiben davon unberührt.

Für Claude Code bleibt das Agent Plugin unterstützt. Es enthält den Skill,
den MCP-Server, die exakt passende API, Windows-PowerShell-/Native-Runtime,
Profile, Hilfsassets und alle JavaScript-Dependencies. Eine zentrale
Metadatenquelle erzeugt `plugin.json`, `mcp.json`, Marketplace- und tatsächlich
getestete Zielmanifeste. Build und Release stoppen bei Manifestdrift oder
abweichender Plugin-/MCP-/API-/Runtimeversion.

Der einmalige `plugins@1.3.4 add`-Aufruf benötigt Git auf `PATH`, weil er das
Repository klont. Danach ist Node.js 22+ die einzige zusätzliche Runtime. Der
MCP-Eintrag startet `node` direkt mit
`${PLUGIN_ROOT}/runtime/dist/mcp.js`, Arbeitsverzeichnis `${PLUGIN_ROOT}`. Ein
Runtime-`npx`, `npm install`, `postinstall` oder Netzwerkdownload ist verboten;
im Auftragsworkspace wird kein `node_modules` vorausgesetzt.

Für bestehende Codex-Plugin-Installationen und Diagnosen bleiben externer
Plugin-Cache und target-native Registrierung zwei
getrennte Zustände. Mit Codex CLI 0.151 schreibt `plugins@1.3.4 add` Cache,
Marketplace und Konfiguration, lässt den Status-Readback
`codex plugin list --json` aber auf
`not installed`. Deshalb gehört
`codex plugin add steuer-spar-erklaerung@plugins-cli --json` zwingend zum
Codex-Installationsvertrag; erst der zurückgelesene Status
`installed, enabled` erlaubt Neustart und Preflight. Claude Code registriert
den Eintrag dagegen mit dem einzelnen zielgenauen `plugins@1 add`-Aufruf als
`enabled`.

`codex plugin list --json` ist in diesem Ablauf als Zustands-Readback und nicht
als vorgesehener dritter Installationsschritt dokumentiert. Die beobachtete
Codex-Alpha kann dabei dennoch Cache-/Konfigurationszustand materialisieren;
Readback-Evidenz braucht deshalb einen isolierten bekannten Ausgangszustand.

Das aktuell verwendete `plugins@1.3.4` ignoriert den Scope bei Codex und
schreibt bei beiden dokumentierten Zielen in clientverwaltete Benutzer-Caches
beziehungsweise Konfiguration. Claude Code verwendet bewusst `--scope user`,
weil nur dieser Zustand target-nativ gelesen und entfernt werden kann. Beide Wege sind daher keine physische Projektisolation. Der gewählte Ordner trennt den
Agentenkontext; ein eigener absoluter `SSE_API_CONFIG`-Pfad trennt zusätzlich
die API-Arbeitsdaten. Ohne ihn gilt der private Standard unter
`%LOCALAPPDATA%\SteuerSparErklaerungApi`.

Der gebündelte MCP bleibt PC-blind. Sein Supervisor übernimmt eine vorhandene
API nur bei exakt passender Identität und Ressourcenbindung oder startet die
mitgelieferte API unsichtbar. Der Singleton darf über das Ende eines Clients
hinaus weiterlaufen. `sse_api_control` bindet den bewussten Shutdown an Paket,
Version, Konfiguration und exakte Health-Instanz. Die API nimmt den Auftrag
nur ohne laufende Operation an und beendet sich selbst; der Supervisor prüft
anschließend das Ende des gebundenen Prozesses. Prozessname-Sweeps sind kein
Teil der Architektur. Nach einem absichtlichen Stopp bleibt MCP erreichbar,
startet die API aber erst auf einen eigenen, konfigurationsgebundenen Auftrag
erneut. Ein verlorener Antwortkanal bleibt als unbekannter Ausgang gesperrt.

`SSE_API_URL` benennt eine autoritative separat verwaltete Loopback-API und
verhindert jeden Autostart. `SSE_API_CONFIG` benennt dagegen einen absoluten
eigenen Arbeitsbereich. Beide Variablen gleichzeitig sind als mehrdeutige
Identität gesperrt. Steuerfall- und Dokumentinhalte bleiben ausschließlich im
API-Prozess.

Das Root-Manifest bleibt ein privater Build-Workspace. Das Windows-x64-npm-
Paket `@yadimon/steuer-spar-erklaerung-api` enthält API, CLI,
PowerShell-/Native-Runtime und Profile; das npm-MCP-Paket hängt exakt von
derselben Version ab. Das standalone MCP ist der empfohlene Codex-Einstieg;
API-only bleibt ein eigener Integrationsweg. Beide und das Plugin werden aus
derselben TypeScript-/Profilquelle gebaut. Python und PowerShell 7 gehören nicht zur
Produkt-Runtime; Windows PowerShell 5.1 wird als Windows-Systembestandteil
genutzt.

### Betriebsarten

1. **Standalone MCP für Codex:** Das npm-MCP-Paket lokal installieren und
   direkt anbinden. npm installiert die passende API automatisch. Den Skill
   separat laden und anschließend den vollständigen Werkzeugkatalog und
   `sse_preflight` im Client prüfen.
2. **Agent Plugin für Claude Code:** Den zielgenauen `plugins@1`-Aufruf
   verwenden, Aktivstatus zurücklesen, Client neu laden und `sse_preflight`
   ausführen. Bestehende Codex-Plugin-Installationen sind dokumentiert, werden
   wegen der Metadatengrenze aber vorläufig nicht empfohlen.
3. **Direkte API:** Das API-Paket separat installieren, bewusst im Vordergrund
   starten und CLI/HTTP ohne MCP verwenden.

Der Singleton ist kein Windows-Dienst, keine geplante Aufgabe und kein
allgemeiner Autostart: Er entsteht nur beim MCP-/Selftest-Start, lauscht nur auf
Loopback und startet weder SteuerSparErklärung noch eine fachliche Operation von
sich aus. VBS-Launcher und `install-api-task.ps1` bleiben entfernt.

## Steuerjahrprofile

API, MCP, Queue, Ressourcen und Sicherheitsverträge bleiben gemeinsam. Nur
produktabhängige Daten liegen in einem Jahresprofil:

```text
profiles/
  2024/
    profile.json
    page-objects.json
    fixtures/
    tests/
  2025/
    profile.json
    page-objects.json
    fixtures/
    tests/
```

Ein Profil definiert mindestens Steuerjahr, unterstützte Engine-Hauptversion,
Installationsmerkmale, Dateiendungen, Startmodi und Page Objects. Eine
Jahresversion gilt erst dann als unterstützt, wenn Build, Vertragsprüfungen und
ein realer read-only Smoke für dieses Profil bestanden sind.

Profil `2025` ist produktiv unterstützt. Profil `2024` ist experimentell: Der
aktuelle Opt-in-Sweep belegt Lesen, Navigation, Ergebnisse, Prüfer und UStVA-
Read auf Build `30.0.127.0`, aber keine allgemeine Schreibfreigabe und keinen
Focusless-Commit. Produktiv angeboten werden ausschließlich `supported`-Profile.
Die Dialogantwort der Automation ist zusätzlich auf eine exakt gebundene passive
Gewinnaktualisierungsnotiz mit `OK` beschränkt; Recovery-Dateien werden nicht
automatisch verworfen. Das Manifest trennt `status` von `operationAccess`:
2025 trägt `full`, 2024 `verification-only`. Freigabe und voller Betriebsraum
öffnen sich nur bei `supported` **und** `full`; eine reine Status-Promotion
bleibt daher fail-closed. `capabilities.operationPolicy` klassifiziert alle 118
Operationen als Lesen, Navigation, bedingtes Focusless-Schreiben, Mutation,
destruktiv oder Cleanup und nennt Opt-in- sowie Build-Drift-Gates. Ein zweiter
MCP-Server pro Jahr ist nicht vorgesehen, solange sich nur Profildaten ändern.
Erst eine nachgewiesene, grundlegende UI-/Protokollabweichung rechtfertigt
einen separaten Worker-Adapter.

## Erster Start statt Einrichtungsprogramm

Es gibt kein separates Setup-Programm und keine versteckte Systemänderung. Nach
der direkten MCP-Registrierung mit separatem Skill oder einer unterstützten
Plugin-Installation lädt eine neue Client-Sitzung Skill und MCP. Der Skill
merkt sich den ursprünglichen Auftrag, ruft `sse_preflight` auf und stellt
höchstens eine Frage pro Nachricht. Ein bereits eindeutig geöffneter Fall
gewinnt; andernfalls werden Fall und vollständige Belegquellen bestätigt. Erst
nach einem gemeinsam bestätigten sicheren Plan setzt er den ursprünglichen
Auftrag fort.

Beim MCP-Start liest die API ihre Konfiguration aus dem optionalen absoluten
`SSE_API_CONFIG`-Pfad beziehungsweise dem Standardort, ergänzt fehlende Felder
durch sichere Vorgaben und legt Ressourcenbereiche sowie Logverzeichnis an.
Fehlt die Datei vollständig, ist das der Normalfall. Eine ausdrücklich benannte
Datei wird nie stillschweigend durch eine andere ersetzt.

Eine ältere Betakonfiguration mit `token` wird beim Laden nicht ignoriert,
sondern mit einer Meldung abgelehnt, die die zu löschende Zeile nennt. Eine
stillschweigend akzeptierte tote Einstellung wäre der schlechtere Weg.

Die einzige verbleibende Erkennung ist die Suche nach `SSE.exe` in beiden
Programmordnern; sie greift nur, wenn keine Executable konfiguriert ist.
API-Konfigurationen, Produktprofile und Workspace-Texte werden strikt als UTF-8
und mit festen Größenlimits gelesen; ein während des Lesens wachsendes Ziel kann
diese Grenzen nicht überlaufen.

## Öffentliche Skills

Der Plugin-Skill liegt im Standardlayout
`skills/steuer-spar-erklaerung/SKILL.md`. Der kurze Einstieg enthält nur
Preflight, harte Grenzen, den wiederverwendbaren Hauptablauf und eine
situationsbezogene Referenzroute. First run, Fallsitzung, UStVA,
steuerfachliche Quellen, UI-Fallback und die getrennte BelegManager-Sicherung
bleiben fokussierte Referenzen.

Der Skill installiert nichts, ändert keine Clientkonfiguration und behandelt
fehlendes MCP als sichtbaren Blocker mit Verweis auf die öffentliche
Installationsanleitung. Dieselbe Preflight-Pflicht und die harten Fachgrenzen
liegen zusätzlich in den MCP-Server-Instruktionen, damit der sichere
Grundbetrieb nicht allein von der Skillauswahl abhängt.

Skills enthalten nur:

- Berechtigungs- und Sicherheitsgrenzen;
- First-run-Dialog und wiederverwendbare Fachabläufe;
- Backup-, Bindungs-, Readback- und Speicherverträge;
- situationsbezogene Fehlerdiagnose und sichere Recovery.

Gescheiterte Entwicklungsversuche, historische Bugs, Messprotokolle und
Refactoring-Entscheidungen gehören nicht in installierte Skills.

## Szenario- und Paritätsvertrag

Ein Szenario muss dynamische Ausgaben vorheriger Schritte referenzieren und
garantierte Cleanup-Schritte besitzen. Der komplexe Test-Referenzfall umfasst
mindestens:

1. Eingabedateien inventarisieren und hashen;
2. eine ausdrücklich als Testfixture vorgesehene Arbeitskopie erzeugen;
3. Fall und SSE-Version verifizieren;
4. SSE starten und PID/HWND binden;
5. aktuellen Zustand lesen;
6. eine explizit erlaubte Änderung auf der Wegwerfkopie ausführen;
7. Feld und abhängige Summe/Prüferzustand zurücklesen;
8. hashgebunden speichern;
9. Ergebnis und Kopie erneut hashen;
10. garantiert schließen oder einen eindeutig dokumentierten offenen Zustand
    zurückgeben.

Der gleiche Fall wird einmal direkt über HTTP und einmal über MCP ausgeführt.
Beide Wege müssen byteidentische kanonische Ergebnisdateien und denselben
SHA256 liefern. Ein Mock-Test bleibt als schneller Vertragstest erhalten,
ersetzt aber nicht den explizit freigegebenen realen Fixture-Test. Der
gegenwärtige automatisierte Paritätstest ist noch mockbasiert; der reale
zweifache Fixture-Lauf ist ein offenes Release-Gate.

`continueOnError` ist nur für ausdrücklich katalogisierte read-only Schritte
zulässig. Danach darf im Hauptlauf keine Mutation folgen. `finally` akzeptiert
nur denselben Read-only-Katalog plus sieben explizite Cleanup-Operationen und
kein `continueOnError`. Alle Operationsnamen werden vor dem ersten UI-Schritt
geprüft. Szenario-Rekursion und direkte Textschreiboperationen bleiben gesperrt.
Unbekannte Szenario-/Schrittfelder werden strikt abgelehnt. Capture- und
Erwartungsdetails sind begrenzt; ein Bericht über 1 MiB wird deterministisch auf
Status, Bytezahl und SHA-256 der ausgelassenen Details verdichtet, damit nach
bereits ausgeführten UI-Schritten weiterhin eine Ergebnisdatei entsteht.

## Testsuite

Der Suite-Plan in `test/suite-plan.mjs` trennt serielle Vorbereitung und Builds,
Vertragstests mit begrenzter Parallelität, exklusive Prüfungen und eine
abschließende Abdeckungsbilanz. `npm run test:inventory` zeigt den aktuellen
Plan, ohne Tests auszuführen; JSON liefert
`npm run --silent test:inventory -- --json`. Schritte, die einen echten
lock-pflichtigen Worker starten, teilen im parallelen Scheduler einen
Konfliktschlüssel; untereinander laufen sie seriell, während reine Quell- und
lokale Tests weiter parallel bleiben. Der Controller-Mutex-Vertrag und der
No-Console-Test laufen exklusiv. Jeder Schritt behält eigenen Namen, Dauer,
begrenzte Diagnoseausgabe und
Fehlerzuordnung. Erfolgreiche Unterausgabe ist nur mit `SSE_TEST_VERBOSE=1`
sichtbar; Fehler liefern stets einen kompakten Auszug.
`SSE_TEST_CONCURRENCY` darf die Parallelität für Diagnose oder
schwächere Rechner reduzieren, aber keine Prüfung aus dem Plan entfernen. Eine
harte Schrittfrist und ein begrenzter Ausgabepuffer beenden Hänger oder
Log-Stürme samt exakt gestartetem Prozessbaum.
Kann selbst nach dem harten Wachhund kein Prozessende nachgewiesen werden,
sperrt der API-Prozess alle weiteren Worker-Aufrufe bis zum Neustart. So kann
kein möglicherweise verwaister UI-Worker mit einem Folgeauftrag konkurrieren.

`npm run test:fast` und `npm test` starten absichtlich keine reale SSE-UI,
enthalten aber Windows- und Controllerprüfungen. Sie sind deshalb keine
Zusicherung einer reinen, nebenwirkungsfreien Node-Prüfung; Voraussetzungen
und geeignete Auswahl stehen in [CONTRIBUTING.md](../CONTRIBUTING.md).
`npm run test:live-core-read` belegt für beide Profile die auf der offenen
Herstellermusterseite möglichen, fallunverändernden Leseverträge; sein Ergebnis
weist die nicht enthaltene Bereichsnavigation, Prüfer, UStVA und den
Tiefensweep ausdrücklich aus. `npm run test:live` ist weiterhin das strikte,
weitergehende opt-in Gate für 2025 und 2024: fehlende Voraussetzungen oder
verbliebene SSE-Prozesse sind Fehler, kein grüner SKIP.

Beide vollständigen Läufe enden mit der Abdeckungsbilanz aus echter
Ausführung (`test/operation-coverage.json`). Sie unterscheidet, was gegen den
synthetischen Worker und was gegen die installierte Anwendung belegt ist, und
verhindert als Ratsche, dass Abdeckung unbemerkt verschwindet oder unbemerkt
entsteht.
Daneben führt `test/operation-result-shape.json` eine wertfreie Bilanz der
tatsächlich gesehenen Top-Level-Feldnamen, JSON-Typklassen, Herkunftsmarken und
Ergebnisarten. Für ein Objektfeld erfasst sie außerdem die sicheren direkten
Schlüsselnamen und deren Typklassen, damit beispielsweise ein Screenshotobjekt
mit `path`, `w` und `h` wirklich gegen seinen Mindestvertrag geprüft wird. Das
Laufzeitprotokoll speichert keine Werte und keine tiefer verschachtelten
Inhalte. Neue Feld- oder Typvarianten stoppen den Test bis zur bewussten
Übernahme; die Schemas müssen jede belegte Variante akzeptieren.
Der statische Worker-Feldguard bleibt ergänzend bestehen, weil optionale
Fehler- und Recovery-Felder nicht in jedem deterministischen Lauf erscheinen.
Profilierte Live-Läufe verwenden ausschließlich Wegwerfkopien.

## Definition of Done (Ziel, noch nicht vollständig erreicht)

Eine Funktion gilt nur als lauffähig, wenn:

- sie im gemeinsamen API-Katalog mit Eingabe- und konkretem Ergebnisschema
  steht;
- direkte API- und MCP-Aufrufe denselben fachlichen Vertrag erfüllen;
- Abbruch, Timeout und Prozesscleanup getestet sind;
- kein sichtbares Konsolenfenster entsteht;
- Sicherheits- und Ressourcenbegrenzungen fail-closed getestet sind;
- bei UI- oder Steuerdatenbezug ein readback-orientierter Realtest oder eine
  ausdrücklich benannte Fixture-Voraussetzung existiert.

Der Gesamtstand ist erst produktiv, wenn die schnelle Testsuite, alle
verfügbaren Real-Fixture-Tests, die Skill-Validierung, Datenschutzprüfung und
der abschließende Anforderungsabgleich grün sind. Externe Reviews sind
zusätzliche Evidenz und ersetzen diese Prüfungen nicht.
