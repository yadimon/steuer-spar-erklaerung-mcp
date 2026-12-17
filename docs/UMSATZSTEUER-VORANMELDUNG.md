# Umsatzsteuer-Voranmeldung sicher vorbereiten

Dieses Projekt kann eine Umsatzsteuer-Voranmeldung (UStVA) in
SteuerSparErklärung lesen und im eindeutig geöffneten, zuvor gesicherten Fall
vorbereiten.
Das Produktprofil 2025 unterstützt dabei neben 2025 ausdrücklich den vom
Hersteller vorgesehenen Folgejahr-Fall `*.GewErfass2026`; andere 2026er
Fallarten bleiben gesperrt. Es speichert nur nach einem getrennten,
hashgebundenen Auftrag und übermittelt niemals an das Finanzamt.

## Fachliche Grenze

Der Voranmeldungszeitraum darf nicht aus dem im Auftrag genannten Zeitraumnamen
erraten werden. Nach
[§ 18 UStG](https://www.gesetze-im-internet.de/ustg_1980/__18.html)
hängt die monatliche oder vierteljährliche Abgabe unter anderem von der Steuer
des Vorjahres und Sonderfällen ab. Ein genannter Monat oder ein genanntes
Quartal ist deshalb kein Grund, die Frequenz in die eine oder andere Richtung
zu wechseln. Eine vorhandene, belegte Programmeinstellung wird beibehalten, bis
gegenteilige Primärunterlagen vorliegen.

Für Feldbezeichnungen und das 2026er Formular ist das
[BMF-Schreiben zu den Vordrucken im Umsatzsteuer-Voranmeldungs- und
Vorauszahlungsverfahren 2026](https://www.bundesfinanzministerium.de/Content/DE/Downloads/BMF_Schreiben/Steuerarten/Umsatzsteuer/2025-12-29-vordruckmuster-USt-voranmeldung-2026.pdf?__blob=publicationFile&v=7)
die maßgebliche technische Referenz. Dieses Open-Source-Projekt ersetzt keine
Steuerberatung.

## Sicherer Ablauf

1. Zieljahr, Fallart, Fallhash und vorhandenen Übermittlungsstatus read-only
   feststellen.
2. Alle freigegebenen Ein- und Ausgangsrechnungen des Zeitraums inventarisieren.
   Sie sind die führende Quelle für Betrag, Leistungsbezug, Aussteller und
   ausgewiesene Umsatzsteuer. Zahlungsstatus und Zahlungsdatum bleiben davon
   getrennte Merkmale. Fehlt der Zahlungsabgleich, lautet der Status
   `vorläufig - Zahlungsabgleich ausstehend`; insbesondere EÜR- und
   Istversteuerungs-Zeitpunkte gelten dann noch nicht als abschließend geprüft.
3. Für Änderungen den eindeutig geöffneten Fall binden und seinen aktuellen
   Disk-Hash einmal als bytegleiche Sicherung nach `backups:` schreiben. Eine
   Arbeitskopie entsteht nur auf ausdrücklichen Wunsch.
   Auch ein ausschließlich gelesener `*.GewErfass2026`-Fall kann beim Öffnen
   der automatisch erzeugten UStVA-Seite von SSE als `ungespeichert` markiert
   werden. Dieser UI-Status ist deshalb kein Beweis für einen API-Schreibzugriff:
   Zustand unmittelbar vor `ustva_read` festhalten, die Lesung darf ihn nicht
   weiter verändern und wird ohne ausdrücklichen Auftrag weder gespeichert
   noch geschlossen.
4. Belegte Einnahmen und Ausgaben zuerst in den fachlich passenden Tabellen der
   Gewinn-Erfassung erfassen. Deutsche Vorsteuer, EU-/Drittlands-§13b,
   korrekturbedürftig ausgewiesene ausländische Umsatzsteuer und nicht
   steuerbare EU-Ausgangsleistungen getrennt behandeln. Jede Zeile sowie
   Seiten-, Einnahmen-/Ausgaben- und Vorsteuer-Summen zurücklesen. Eine Position
   aus einem bereits übermittelten Zeitraum nicht still in den aktuellen
   Zeitraum verschieben, sondern als möglichen Berichtigungsfall dokumentieren.
   Kostenart und Umsatzsteuerbehandlung getrennt beurteilen: Eine Rechnung
   gehört wirtschaftlich in eine gewöhnliche Kostenart und kann bei einem
   ausländischen Anbieter zugleich eine sonstige Leistung nach § 13b UStG sein.
   Bietet die fachlich passende Buchungsseite keine §13b-Erfassung, die
   Rechnung einmal auf der Seite erfassen, die § 13b abbildet, und die
   Leistungsart nach dem Anbietersitz als EU- oder Drittlandsleistung wählen.
   Nicht zusätzlich auf der Kostenseite buchen, weil das den Aufwand doppelt
   erfassen würde. Rechnungen mit deutscher Umsatzsteuer bleiben in der
   fachlich passenden Kostenzeile. Beispiel: In der SSE-Version 2025 hat
   `EDV-Kosten` keine §13b-Unterseite, ein Software-Abo eines ausländischen
   Anbieters gehört dort unter `Fremdleistungen -> Rechnungen nach § 13b UStG`.
   Welche Seiten und Unterseiten es wirklich gibt, aus dem geöffneten Fall
   lesen.
   Periodenwirksam sind in der Gewinn-Erfassung nur Einnahmen-Positionen
   (`Erlöse` → „Position erfassen“) und die Kostenarten; die jahresbezogene
   Tabelle „Weitere Erlöse zu 19%“ erscheint nicht in der UStVA. Eine Tabelle
   nimmt über `table_add` höchstens sechs Zeilen auf, danach eine weitere
   Position anlegen. Summenlabels der Vorsteuerseite tragen den gewählten
   Zeitraum im Namen und sind dann gefiltert; sie vor jeder Tabellenmutation
   frisch aus `read_page` übernehmen.
   Für die anfängliche Bestandskarte kurze `collect`-/`sse_collect`-Segmente mit
   dem linearen `Weiter`-Pfad verwenden. Nur erkannte lange Tabellen zusätzlich
   mit `table_read`/`sse_table_read` vollständig lesen. Die globale Suche ist
   ein Rücksprungmechanismus, kein Vollständigkeitsnachweis. Wenn Qt eine
   sichtbare Seite, Tabellenzuordnung oder Auswahl nicht strukturiert
   liefert, zusätzlich `screenshot`/`sse_screenshot` in eine neue
   Ergebnisreferenz schreiben und das Layout visuell prüfen. Das Bild ergänzt
   den Feld-, Tabellen- und Summen-Readback, ersetzt ihn aber nicht.
5. Erst danach die UStVA-Seite öffnen und mit `ustva_read` beziehungsweise
   `sse_ustva_read` den automatisch erzeugten Ausgangszustand lesen und gegen
   das Rechnungsinventar abgleichen.
6. Frequenz und Monat/Quartal bei Bedarf mit einzelnen
   `ustva_select_period`-Aufrufen ändern. Jeder Aufruf verlangt Vorwert,
   Fallreferenz, SHA-256 und möglichst PID/HWND.
7. Kennzeichen mit `ustva_set_flag` und katalogisierte Beträge mit
   `ustva_change_value` nur als begründeten Fallback ändern. Für § 13b und
   Vorsteuer zuerst die gebundenen Detailbereiche `reverse_charge`
   beziehungsweise `input_tax` öffnen. EU- und Drittlandsleistungen sowie
   normale und §13b-Vorsteuer bleiben getrennt. Berechnete Buchungswerte haben
   Vorrang; manuelle Summen dürfen eine unvollständige Gewinn-Erfassung nicht
   verdecken.
8. UStVA vollständig zurücklesen, gegen Belege und das amtliche Feldschema
   prüfen und einen Ergebnisbericht schreiben.
9. Nicht senden. Ein eventuelles Speichern ist ein eigener, ausdrücklich
   freigegebener API-Aufruf; ELSTER bleibt technisch blockiert.

## API und MCP

Die HTTP-API führt die fünf Operationen aus. MCP reicht die Aufträge an die
API weiter.

| API | MCP | Wirkung |
| --- | --- | --- |
| `ustva_read` | `sse_ustva_read` | strukturierter, read-only UStVA-Snapshot |
| `ustva_select_period` | `sse_ustva_select_period` | Frequenz, Monat oder Quartal auswählen und prüfen |
| `ustva_set_flag` | `sse_ustva_set_flag` | genau ein Kennzeichen setzen und prüfen |
| `ustva_change_value` | `sse_ustva_change_value` | katalogisiertes Betragsfeld mit Readback ändern |
| `ustva_open_section` | `sse_ustva_open_section` | eindeutigen Unterbereich öffnen |

Die API nimmt semantische Schlüssel wie `month` + `july` oder `quarter` + `q3`
entgegen und übersetzt sie erst lokal in die deutsche Oberfläche. Absolute
Pfade gelangen nicht in den MCP-Vertrag.

### Seite und Fall binden

Nach `ustva_read` den Wert aus `page` als `expectedPage` an die nächste
Operation übergeben. So entfällt die zusätzliche Lesung zur Ermittlung der
Überschrift. Die API prüft die Seitenart und unmittelbar vor der Aktion die
tatsächlich offene Seite. Bei manuellen Übersichtsfeldern liest sie zusätzlich
das Kennzeichen „Beträge manuell erfassen“. Es muss aktiv sein.

Für Zeitraum, Kennzeichen und Beträge sind `expectedCaseRef` und
`expectedCaseHash` der zuvor gesicherten Falldatei erforderlich. Die Navigation
mit `ustva_open_section` beginnt auf der Übersicht und prüft die Zielseite.
Bei mehreren offenen Fenstern das gewünschte Hauptfenster mit `hwnd` angeben.

### Direkter Qt-Zugriff

Mit dem optionalen [Qt-Backend](NATIVE-QT.md) laufen alle fünf Operationen
direkt in der gebundenen SSE-Sitzung, ohne Maus- oder Tastatureingaben.
Für die strukturierte Lesung muss die Hilfespalte mit dem Prüferbereich
sichtbar sein. Auf der Übersicht bedeutet `transmission.blockedByApi`, dass
die API nicht senden kann. Ob bereits eine Meldung abgegeben wurde, muss
separat geprüft werden.

Bei gekürztem Fenstertitel prüft die API den sichtbaren Pfad einschließlich
Dateinamen, den Startpfad oder den aktuellen Dateipfad aus Qt oder dem
Datenmodell von SSE und den angegebenen Datei-Hash. Wenn SSE keinen
aktuellen Dateipfad bereitstellt,
kann ein Wechsel per „Speichern unter“ in einen gleichnamigen Fall mit
identisch gekürztem Titel unerkannt bleiben. In diesem Fall die Zieldatei
in einer eigenen Instanz erneut öffnen und das Fenster frisch binden.

- `ustva_select_period` prüft die gewählte Modellzeile und den angezeigten Text
  bei geschlossenem Dropdown. Nach einem Frequenzwechsel mit `ustva_read` den
  neuen Vorwert für Monat oder Quartal ermitteln.
- `ustva_set_flag` verlangt für `value` und `expectedAfter` denselben
  Wahrheitswert. Ein bereits passendes Kennzeichen bleibt unverändert.
- `ustva_change_value` verlangt Vor- und Nachwert im exakten Anzeigeformat.
  `value` und `expectedAfter` müssen denselben Betrag in deutscher Schreibweise
  bezeichnen. Bei `special_advance_payment` prüft die API zusätzlich die
  Auswirkung auf Zahllast oder Erstattung.
- Bei Kennzeichen und Beträgen prüft die API außerdem, dass der Zeitraum
  unverändert bleibt und SSE eine Änderung als ungespeichert ausweist.
  Manuell erfasste Beträge können in mehreren Zeiträumen erscheinen. Für
  diese Felder sind `manualInputConfirmed=true` und
  `acknowledgeSharedManualAmounts=true` erforderlich.
- `ustva_open_section` betätigt die über ihre AutomationId gebundene
  Schaltfläche und liest die Überschrift der Zielseite zurück.

Bei `outcomeUnknown=true` kann die Aktion bereits erfolgt sein. Die API
wiederholt sie nicht über den Worker. Zuerst die aktuelle Seite und den
Zustand des Falls neu lesen, dann über weitere Schritte entscheiden.

### Folgejahr prüfen

1. `product_info` lesen und `supportedCaseYears.einurvor` auf `2026` prüfen;
2. die `*.GewErfass2026`-Referenz mit `launch` und `mode=einurvor` öffnen;
3. die Seite `Umsatzsteuer-Voranmeldungen 2026` gebunden ansteuern;
4. `ustva_read` ausführen und `taxYear=2026`, `pageKind=overview`, Zeitraum,
   Beträge sowie den Übermittlungs-Guard prüfen.

Der opt-in Live-Nachweis `npm run test:live-ustva-next-year` führt genau diesen
Weg über MCP und HTTP-API auf einer bereitgestellten Wegwerfkopie aus.
Er wechselt die Zeiträume, liest die Werte zurück und stellt die ursprüngliche
Auswahl wieder her. Er schließt ohne Speichern, prüft SHA-256 vor/nach und
behandelt eine verbleibende SSE-Instanz als Fehler.

## Bewusste Stopps

- Falljahr, Fallart oder Produktprofil ist nicht ausdrücklich unterstützt; im
  Profil 2025 ist die einzige Folgejahr-Ausnahme `*.GewErfass2026`.
- Der gewünschte Zeitraum ist bereits übermittelt und es gibt keinen
  ausdrücklichen Auftrag für eine Berichtigung.
- Meldefrequenz oder Beleglage ist unklar.
- Das Rechnungsinventar ist unvollständig oder die automatisch erzeugte UStVA
  lässt sich nicht auf die zuvor zurückgelesenen Buchungen zurückführen.
- Fehlende Sicherung des gebundenen Arbeitsfalls, Hashabweichung, falsche Seite,
  unbekannter Dialog, fremde Nutzereingabe oder fehlgeschlagener Readback.
- Ein Schritt würde ELSTER, Senden, Abschließen oder eine andere Übermittlung
  auslösen.
