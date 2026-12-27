# Der Inhaltsbereich muss sagen, ob seine linke Grenze gemessen oder geraten ist.
#
# Get-ContentBounds ueberspringt links die Navigationsspalte. Findet es keinen
# Baum, faellt es auf 28 % der Fensterbreite zurueck - eine Schaetzung, die
# genau dann greift, wenn es gar nichts zu ueberspringen gibt. Eine
# eingeklappte Navigationsspalte liefert einen Tree der Breite 0; die
# Beschriftungsspalte liegt dann links der geratenen Grenze und fiel aus der
# Seitenlesung heraus. Ergebnis war eine Seite mit lauter unbeschrifteten
# Feldern und danach 'bad-target' bei jedem Zugriff ueber die Beschriftung.
# navErkannt macht diesen Unterschied sichtbar.
$ErrorActionPreference = 'Stop'

$root = Split-Path $PSScriptRoot -Parent
$workerPath = Join-Path $root 'powershell\sse-worker.ps1'

$tokens = $null
$errors = $null
$ast = [Management.Automation.Language.Parser]::ParseFile($workerPath, [ref]$tokens, [ref]$errors)
if ($errors.Count) { throw "Worker-Parserfehler: $($errors[0].Message)" }

. (Join-Path $PSScriptRoot 'ast-nodes.ps1')
$workerFunctions = @(Get-TestAstNodes $ast ([Management.Automation.Language.FunctionDefinitionAst]))
foreach ($name in @('Get-ContentBounds', 'Get-CaptionMinX', 'Get-SSEPageFieldLabel')) {
  $definition = @($workerFunctions.Where({ $_.Name -eq $name }))
  if ($definition.Count -ne 1) { throw "Funktion $name ist nicht eindeutig vorhanden." }
  Invoke-Expression $definition[0].Extent.Text
}

# Synthetisches Fenster von 1086 Pixeln Breite ab x = -8.
# Daraus folgt der Rueckfall minX = 296 und maxX = 850.
Add-Type @'
public class SW {
  public struct RC { public int L; public int T; public int R; public int B; }
  public static bool GetWindowRect(System.IntPtr h, ref RC r) {
    r.L = -8; r.T = 36; r.R = 1078; r.B = 721; return true;
  }
}
'@

function Assert-True([bool]$Condition, [string]$Message) {
  if (-not $Condition) { throw $Message }
}
function Baum([int]$X, [int]$W) { [pscustomobject]@{ type = 'Tree'; name = ''; x = $X; w = $W; h = 400 } }
function Marke([string]$Name, [int]$X) { [pscustomobject]@{ type = 'Text'; name = $Name; x = $X; w = 120; h = 20 } }
function Baumlos($nodes) { [pscustomobject]@{ nodes = @($nodes) } }

$null_ = [IntPtr]::Zero

# Ohne Navigationsbaum ist die Grenze geraten.
$ohne = Get-ContentBounds (Baumlos @()) $null_
Assert-True (-not $ohne.navErkannt) 'Ohne Navigationsbaum wurde die geratene Grenze als gemessen ausgegeben.'
Assert-True ($ohne.minX -eq 296) "Der Anteilsrueckfall ergab minX = $($ohne.minX) statt 296."
Assert-True ($ohne.winX -eq -8) "winX war $($ohne.winX) statt -8."

# Eine eingeklappte Navigationsspalte ist kein erkannter Baum.
$eingeklappt = Get-ContentBounds (Baumlos @((Baum -1 0))) $null_
Assert-True (-not $eingeklappt.navErkannt) 'Ein Tree der Breite 0 wurde als erkannte Navigationsspalte gewertet.'
Assert-True ($eingeklappt.minX -eq 296) 'Ein Tree der Breite 0 verschob die linke Grenze.'

# Eine ausgeklappte Navigationsspalte misst die Grenze.
$aufgeklappt = Get-ContentBounds (Baumlos @((Baum 0 250))) $null_
Assert-True ([bool]$aufgeklappt.navErkannt) 'Eine ausgeklappte Navigationsspalte wurde nicht erkannt.'
Assert-True ($aufgeklappt.minX -eq 255) "Die gemessene Grenze war $($aufgeklappt.minX) statt 255."

# Die Hilfespalte begrenzt weiterhin nach rechts, unabhaengig vom Baum.
$mitHilfe = Get-ContentBounds (Baumlos @((Marke 'Steuertipps' 800))) $null_
Assert-True ($mitHilfe.maxX -eq 790) "Die Hilfespalte begrenzte auf $($mitHilfe.maxX) statt 790."
Assert-True (-not $mitHilfe.navErkannt) 'Eine Hilfespalte darf die linke Grenze nicht als gemessen ausweisen.'

# Die Einfuehrungsansicht hat keine der bisherigen Hilfsueberschriften.
# Ihr echter Container ist breiter als der geratene rechte Anteil.
$library=[pscustomobject]@{type='Group';name='';aid='Fixture.centralWidget.SearchSplitter.TopLevelHSplitter.LibraryFrameSSE';x=720;y=50;w=358;h=600;on=$true}
$central=[pscustomobject]@{type='Group';name='';aid='Fixture.centralWidget';x=-8;y=36;w=1086;h=685;on=$true}
function HelpTree($Nodes){[pscustomobject]@{nodes=@($central)+@($Nodes)}}
$introduction=Get-ContentBounds (HelpTree @($library,(Marke 'Einführung' 730),(Marke 'Steuertipps' 950))) $null_
Assert-True ($introduction.maxX -eq 710) 'Der eindeutig gebundene Hilfecontainer wurde durch eine Breitenannahme oder Textmarke ersetzt.'
$library.on=$false
$disabledLibrary=Get-ContentBounds (HelpTree @($library)) $null_
Assert-True ($disabledLibrary.maxX -eq 710) 'Eine deaktivierte sichtbare Hilfespalte verlor ihre Inhaltsgrenze.'
$library.on=$true
$library.x=-1;$library.w=0;$library.h=0
$closedLibrary=Get-ContentBounds (HelpTree @($library)) $null_
Assert-True ($closedLibrary.maxX -eq 850) 'Ein geschlossener Hilfecontainer veraenderte die bestehende Projektion ohne sichtbare Hilfespalte.'
$library.x=720;$library.w=358;$library.h=600
$duplicateRefused=$false
try{$null=Get-ContentBounds (HelpTree @($library,$library)) $null_}catch{$duplicateRefused=$true}
Assert-True $duplicateRefused 'Mehrere passende Hilfecontainer wurden durch eine geratene Grenze verdeckt.'
$library.x=100
$wideWithoutNavigation=Get-ContentBounds (HelpTree @($library)) $null_
Assert-True ($wideWithoutNavigation.minX -eq -8 -and $wideWithoutNavigation.maxX -eq 90) 'Eine breite Hilfespalte ohne Navigationsbaum erzeugte einen invertierten geratenen Inhaltsbereich.'
$misplacedRefused=$false
try{$null=Get-ContentBounds (HelpTree @((Baum 0 250),$library)) $null_}catch{$misplacedRefused=$true}
Assert-True $misplacedRefused 'Ein Hilfecontainer links vom gebundenen Inhalt wurde akzeptiert.'
$library.x=720;$library.w=500;$overflowRefused=$false
try{$null=Get-ContentBounds (HelpTree @($library)) $null_}catch{$overflowRefused=$true}
Assert-True $overflowRefused 'Ein Hilfecontainer ausserhalb des gebundenen Fensters wurde akzeptiert.'
$library.w=358;$library.type='Button';$wrongTypeRefused=$false
try{$null=Get-ContentBounds (HelpTree @($library)) $null_}catch{$wrongTypeRefused=$true}
Assert-True $wrongTypeRefused 'Die Hilfeidentitaet eines falschen Steuerelementtyps wurde akzeptiert.'
$library.type='Group';$library.on=$null
$noEnabledValue=Get-ContentBounds (HelpTree @($library)) $null_
Assert-True ($noEnabledValue.maxX -eq 710) 'Der Aktivierungszustand wurde als Geometrie- oder Sichtbarkeitsbeweis verwendet.'
$missingClientRefused=$false
try{$null=Get-ContentBounds (Baumlos @($library)) $null_}catch{$missingClientRefused=$true}
Assert-True $missingClientRefused 'Eine sichtbare Hilfespalte ohne gebundenen Client wurde akzeptiert.'
$duplicateClientRefused=$false
try{$null=Get-ContentBounds (HelpTree @($central,$library)) $null_}catch{$duplicateClientRefused=$true}
Assert-True $duplicateClientRefused 'Ein mehrdeutiger Client wurde zur Hilfespaltenbindung verwendet.'
# Synthetic UIA coordinates at a different scale from the stubbed Win32 rect.
$central.x=-12;$central.w=1629;$library.x=1200;$library.w=400
$scaled=Get-ContentBounds (HelpTree @($library)) $null_
Assert-True ($scaled.maxX -eq 1190) 'Physische UIA-Kanten wurden gegen eine anders skalierte Win32-Grenze verworfen.'

# Die Beschriftungssuche folgt der gemessenen Grenze und weicht der geratenen
# nach links aus - sonst faellt die Beschriftungsspalte heraus.
Assert-True ((Get-CaptionMinX $aufgeklappt) -eq 255) 'Bei gemessener Grenze suchte die Beschriftung nicht ab der Navigationskante.'
Assert-True ((Get-CaptionMinX $eingeklappt) -eq -8) 'Bei eingeklappter Navigation suchte die Beschriftung erst ab der geratenen Grenze.'
Assert-True ((Get-CaptionMinX $ohne) -eq -8) 'Ohne Navigationsbaum suchte die Beschriftung erst ab der geratenen Grenze.'
# Die gemessene Grenze bleibt bindend: Navigationseintraege sind keine
# Beschriftungen und duerfen nie in die Suche geraten.
Assert-True ((Get-CaptionMinX $aufgeklappt) -gt $aufgeklappt.winX) 'Eine erkannte Navigationsspalte wurde in die Beschriftungssuche einbezogen.'

# A strict form scope already measured its edges. Neither window fractions,
# a navigation node nor a help caption may replace that evidence.
$scoped=[pscustomobject]@{nodes=@((Baum 0 250),(Marke 'Steuertipps' 800));contentBounds=[pscustomobject]@{minX=-31;maxX=[long]1765}}
$scopedResult=Get-ContentBounds $scoped $null_
Assert-True ($scopedResult.minX -eq -31 -and $scopedResult.maxX -eq 1765) 'Gebundene Formulargrenzen wurden durch globale Geometrieschaetzungen ersetzt.'
foreach($invalidBounds in @(
  $null,
  [pscustomobject]@{minX=0},
  [pscustomobject]@{minX=10;maxX=10},
  [pscustomobject]@{minX=11;maxX=10},
  [pscustomobject]@{minX='0';maxX=100},
  [pscustomobject]@{minX=[double]::NaN;maxX=100},
  [pscustomobject]@{minX=0;maxX=[double]::PositiveInfinity},
  [pscustomobject]@{minX=0;maxX=([long][int]::MaxValue+1)}
)) {
  $refused=$false
  try {$null=Get-ContentBounds ([pscustomobject]@{nodes=@();contentBounds=$invalidBounds}) $null_} catch {$refused=$true}
  Assert-True $refused 'Ungueltige scopedBounds erhielten einen geratenen Inhaltsbereich.'
}

# Kuenstliche ueberlappende Formulargruppen: nur die eigene Caption benennt
# das Feld. Koordinaten und Werte sind unabhaengig von einem lokalen Lauf.
function CaptionNode($Aid, $Name, $X, $Y, $W, $Parent) {
  [pscustomobject]@{aid=$Aid;name=$Name;type='Text';x=$X;y=$Y;w=$W;h=30;p=$Parent}
}
foreach ($offset in @(0,-2000)) {
  $settlement = [pscustomobject]@{aid='Fixture.Settlement.Wert';x=(710+$offset);y=100;w=100;h=30;p=10}
  $reduction = [pscustomobject]@{aid='Fixture.Reduction.Wert';x=(810+$offset);y=90;w=100;h=30;p=20}
  $own = CaptionNode 'Fixture.Settlement.Caption' 'Umsatzsteuerzahllast' (100+$offset) 100 600 10
  $other = CaptionNode 'Fixture.Reduction.Caption' 'Minderung der Bemessungsgrundlage' (300+$offset) 90 500 20
  foreach ($order in @(@($own,$other),@($other,$own))) {
    Assert-True ((Get-SSEPageFieldLabel $settlement $order) -ceq 'Umsatzsteuerzahllast') 'Eine fremde ueberlappende Caption verdraengte die strukturell gebundene Zahllast.'
    Assert-True ((Get-SSEPageFieldLabel $reduction $order) -ceq 'Minderung der Bemessungsgrundlage') 'Die Nachbargruppe verlor ihre eigene Beschriftung.'
  }
  Assert-True ((Get-SSEPageFieldLabel $settlement @($own,$own,$other)) -ceq '') 'Doppelte Caption-Identitaet fiel auf einen fremden Text zurueck.'
  $own.p=99
  Assert-True ((Get-SSEPageFieldLabel $settlement @($own,$other)) -ceq '') 'Widerspruechliche Eltern wurden als Beschriftungsbindung akzeptiert.'
  $own.p=10
  $own.w=611
  Assert-True ((Get-SSEPageFieldLabel $settlement @($own,$other)) -ceq 'Umsatzsteuerzahllast') 'Gerundete ueberlappende Kanten verdraengten die eindeutige Geschwisterbindung.'
  $own.w=600
  $own.y=130
  Assert-True ((Get-SSEPageFieldLabel $settlement @($own,$other)) -ceq '') 'Eine Caption ausserhalb der Feldzeile erhielt einen geometrischen Ersatz.'
  $own.y=100
  $settlement.aid=''
  Assert-True ((Get-SSEPageFieldLabel $settlement @($own,$other)) -ceq 'Umsatzsteuerzahllast') 'Geometrie akzeptierte eine ueber das Feld reichende Fremdbeschriftung.'
  $tie = CaptionNode '' 'Mehrdeutig' (200+$offset) 100 500 30
  Assert-True ((Get-SSEPageFieldLabel $settlement @($own,$tie)) -ceq '') 'Gleiche rechte Kanten wurden ueber die Knotenreihenfolge entschieden.'
  Assert-True ((Get-SSEPageFieldLabel $settlement @()) -ceq '') 'Ein Feld ohne Caption erhielt eine erfundene Beschriftung.'
}
$workerText = [IO.File]::ReadAllText($workerPath)
Assert-True ($workerText.Contains('$label = Get-SSEPageFieldLabel $f $texte')) 'Die page-Operation verwendet die gepruefte Caption-Zuordnung nicht.'
Assert-True ($workerText.Contains('$lab = Get-SSEPageFieldLabel $f $texte')) 'Die schrittweise Seitenerfassung verwendet eine abweichende Caption-Zuordnung.'

Write-Output 'Inhaltsbereich und Feldbeschriftung: gemessene Grenzen, eindeutige Caption-Bindung und ueberlappende Nachbargruppen geprueft.'
