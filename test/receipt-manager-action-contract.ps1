# Der BelegManager bleibt ohne freie Selektoren: zwei reversible Navigationen
# sowie getrennte, gebundene Lese-, Befuell-, Import- und Loeschoperationen.
$ErrorActionPreference = 'Stop'

$root = Split-Path $PSScriptRoot -Parent
$workerPath = Join-Path $root 'powershell\sse-worker.ps1'
$catalogPath = Join-Path $root 'profiles\2025\page-objects.json'
$worker = Get-Content -LiteralPath $workerPath -Raw -Encoding UTF8
$catalog = Get-Content -LiteralPath $catalogPath -Raw -Encoding UTF8 | ConvertFrom-Json

function Assert-True([bool]$Condition, [string]$Message) {
  if (-not $Condition) { throw $Message }
}

$tokens = $null
$errors = $null
$ast = [Management.Automation.Language.Parser]::ParseFile($workerPath, [ref]$tokens, [ref]$errors)
if ($errors.Count) { throw "Worker-Parserfehler: $($errors[0].Message)" }
foreach ($functionName in @(
  'Get-SSEReceiptManagerPolicy',
  'Get-SSEReceiptManagerState',
  'Get-SSEReceiptManagerListProjection',
  'Get-SSEReceiptManagerWindowSet',
  'ConvertTo-SSEReceiptManagerInputValue',
  'ConvertTo-SSEReceiptManagerVatRate',
  'ConvertFrom-SSEReceiptManagerDisplayValue',
  'Get-SSEReceiptManagerDetailBindingFingerprint',
  'Get-SSEReceiptManagerDetailIdentityTitle',
  'Test-SSEReceiptManagerPdfHeader'
)) {
  $definitions = @($ast.FindAll({
    param($node)
    $node -is [Management.Automation.Language.FunctionDefinitionAst] -and $node.Name -eq $functionName
  }, $true))
  Assert-True ($definitions.Count -eq 1) "$functionName ist nicht eindeutig vorhanden."
  if ($functionName -in @('Get-SSEReceiptManagerState','Get-SSEReceiptManagerListProjection','ConvertTo-SSEReceiptManagerInputValue','ConvertTo-SSEReceiptManagerVatRate','ConvertFrom-SSEReceiptManagerDisplayValue','Get-SSEReceiptManagerDetailIdentityTitle','Test-SSEReceiptManagerPdfHeader')) {
    Invoke-Expression $definitions[0].Extent.Text
  }
}

$detailBindingDefinition = @($ast.FindAll({
  param($node)
  $node -is [Management.Automation.Language.FunctionDefinitionAst] -and
    $node.Name -eq 'Get-SSEReceiptManagerDetailBindingFingerprint'
}, $true))[0].Extent.Text
$bindingFieldOffsets = @('title','date','documentNumber','amount','vatRate','net','note') | ForEach-Object {
  $detailBindingDefinition.IndexOf("$_=")
}
Assert-True (-not ($bindingFieldOffsets -contains -1)) 'Der kanonische Detail-Fingerprint muss alle sieben editierbaren Werte enthalten.'
for ($bindingFieldIndex = 1; $bindingFieldIndex -lt $bindingFieldOffsets.Count; $bindingFieldIndex++) {
  Assert-True ($bindingFieldOffsets[$bindingFieldIndex] -gt $bindingFieldOffsets[$bindingFieldIndex - 1]) `
    'Die Feldreihenfolge des kanonischen Detail-Fingerprints darf nicht zwischen Qt und UIA driften.'
}
Assert-True ($detailBindingDefinition.Contains('Get-SSETextSha256 ($binding | ConvertTo-Json -Depth 4 -Compress)')) `
  'Der kanonische Detail-Fingerprint muss das geordnete UTF-8-JSON hashen.'
Assert-True (-not $worker.Contains('Get-SSEReceiptManagerDetailFingerprint $')) `
  'Transaktionale Belegbindungen duerfen nicht mehr vom backend-spezifischen Vollbaum-Fingerprint abhaengen.'
Assert-True (($worker.Split(@('Get-SSEReceiptManagerDetailBindingFingerprint'), [StringSplitOptions]::None).Count - 1) -eq 11) `
  'Alle zehn Detailbindungen muessen denselben kanonischen Fingerprint verwenden.'

# Die bisherige Eingangsklassifikation bleibt als Differentialreferenz
# eingefroren; der komplette nachfolgende Projektor stammt aus derselben
# Funktionsdefinition und kann dadurch nicht zwischen Alt und Neu driften.
$listProjectionDefinition = @($ast.FindAll({
  param($node)
  $node -is [Management.Automation.Language.FunctionDefinitionAst] -and
    $node.Name -eq 'Get-SSEReceiptManagerListProjection'
}, $true))[0].Extent.Text
$indexedClassificationStart = $listProjectionDefinition.IndexOf('  # Dieser Index gilt nur fuer den aktuellen')
$classificationEnd = $listProjectionDefinition.IndexOf('  $filterText =', $indexedClassificationStart)
Assert-True ($indexedClassificationStart -ge 0 -and $classificationEnd -gt $indexedClassificationStart) `
  'Die Beleglisten-Eingangsklassifikation ist nicht eindeutig abgrenzbar.'
$legacyListClassification = @'
  $tables = @($State.nodes | Where-Object {
    $_.type -eq 'Table' -and [string]$_.aid -and
    ([string]$_.aid).EndsWith($tableSuffix, [StringComparison]::Ordinal) -and
    [bool]$_.on -and $_.w -gt 0 -and $_.h -gt 0
  })
  if ($tables.Count -ne 1) {
    Fail "$($tables.Count) sichtbare BelegManager-Tabellen '$tableSuffix' gefunden." 'profile-contract'
  }
  $table = $tables[0]
  $countLabels = New-Object System.Collections.ArrayList
  for ($countSuffixIndex = 0; $countSuffixIndex -lt $countSuffixes.Count; $countSuffixIndex++) {
    $suffix = [string]$countSuffixes[$countSuffixIndex]
    $matches = @($State.nodes | Where-Object {
      [string]$_.aid -and ([string]$_.aid).EndsWith($suffix, [StringComparison]::Ordinal)
    })
    if ($matches.Count -gt 1 -or ($countSuffixIndex -eq 0 -and $matches.Count -ne 1)) {
      Fail "$($matches.Count) BelegManager-Zaehlerteile '$suffix' gefunden." 'profile-contract'
    }
    if ($matches.Count -eq 1) { $null = $countLabels.Add($matches[0]) }
  }
  $countText = ((@($countLabels | ForEach-Object { [string]$_.name }) -join ' ') -replace '\s+', ' ').Trim()
  $countMatch = [regex]::Match(
    $countText,
    'MEINE BELEGE\s*\((?:(?<current>\d+)\s+von\s+)?(?<total>\d+)\)',
    [Text.RegularExpressions.RegexOptions]::CultureInvariant
  )
  if (-not $countMatch.Success) {
    Fail "BelegManager-Zaehler hat ein unbekanntes Format: '$countText'." 'profile-contract'
  }
  $count = [int]$countMatch.Groups['total'].Value
  $tableAid = [string]$table.aid
  $headerNames = @($State.nodes | Where-Object {
    $_.type -in @('Header','HeaderItem') -and [string]$_.name -and
    [string]$_.aid -ceq $tableAid -and $_.w -gt 0 -and $_.h -gt 0
  } | Sort-Object x | ForEach-Object { [string]$_.name })
  $dataCells = @($State.nodes | Where-Object {
    $_.type -eq 'DataItem' -and [string]$_.aid -ceq $tableAid -and
    $_.w -gt 0 -and $_.h -gt 0 -and $_.y -ge $table.y
  })
  $rows = New-Object System.Collections.ArrayList
  $visibleGroups = @($dataCells | Group-Object y | Sort-Object { [int]$_.Name })
  $projectedCellGroups = New-Object 'System.Collections.Generic.List[object]'
  $gridProjectionError = $null
  $gridProjectionComplete = $true
  $searchNodes = @($State.nodes | Where-Object {
    $_.type -eq 'Edit' -and [string]$_.aid -and
    ([string]$_.aid).EndsWith($searchSuffix, [StringComparison]::Ordinal)
  })
'@
$legacyListDefinition = $listProjectionDefinition.Substring(0, $indexedClassificationStart) +
  $legacyListClassification + "`r`n" + $listProjectionDefinition.Substring($classificationEnd)
$legacyListDefinition = $legacyListDefinition.Replace(
  'function Get-SSEReceiptManagerListProjection(',
  'function Get-LegacySSEReceiptManagerListProjection('
)
Invoke-Expression $legacyListDefinition

$policy = $catalog.windows.receiptManager
$foregroundCatalogStart = $worker.IndexOf('$foregroundRequiredReceiptOps = @(')
$foregroundGateStart = $worker.IndexOf('$profilePolicyOperation -in $foregroundRequiredReceiptOps')
$buildGateStart = $worker.IndexOf('Assert-SSEVerifiedBuildForOperation $profilePolicyOperation $a', $foregroundGateStart)
$dispatchAufrufe = @($ast.FindAll({
  param($node)
  $node -is [Management.Automation.Language.CommandAst] -and
    $node.GetCommandName() -ceq 'Invoke-SSEWorkerOperation' -and
    $node.Extent.Text -ceq 'Invoke-SSEWorkerOperation $Op $a'
}, $true))
Assert-True ($dispatchAufrufe.Count -eq 2) 'Genau ein warmer und ein kalter aeusserer Dispatcheraufruf erwartet.'
Assert-True ($foregroundCatalogStart -ge 0) 'Der Worker besitzt keinen zentralen BelegManager-Interaktionskatalog.'
Assert-True ($foregroundGateStart -gt $foregroundCatalogStart) 'Der BelegManager-Interaktionsguard fehlt.'
Assert-True ($buildGateStart -gt $foregroundGateStart) 'Der BelegManager-Interaktionsguard muss vor der Buildaufloesung stoppen.'
Assert-True (@($dispatchAufrufe | Where-Object { $_.Extent.StartOffset -le $buildGateStart }).Count -eq 0) `
  'Der BelegManager-Interaktionsguard muss vor beiden aeusseren Dispatcheraufrufen stoppen.'
$foregroundGateEnd = $buildGateStart
Assert-True ($foregroundGateEnd -gt $foregroundGateStart) 'Der BelegManager-Interaktionsguard ist nicht eindeutig abgrenzbar.'
$foregroundGate = $worker.Substring($foregroundGateStart, $foregroundGateEnd - $foregroundGateStart)
foreach ($required in @(
  "'blocked'",
  "reason='foreground-required-operation-disabled'",
  'retryable=$false',
  "interactionRequirement='foreground-required'",
  'mutationStarted=$false',
  "resultingState='unchanged'",
  'cleanupRequired=$false',
  'physicalInputUsed=$false',
  'foregroundLeaseUsed=$false'
)) {
  Assert-True ($foregroundGate.Contains($required)) "Der globale BelegManager-Interaktionsguard enthaelt '$required' nicht."
}
Assert-True ($foregroundGate.Contains('nicht automatisch wiederholen')) 'Der Block muss automatische Wiederholung ausdruecklich ausschliessen.'

$menuClickStart = $worker.IndexOf("  'menu_click' {")
$menuClickEnd = $worker.IndexOf("  'menu_close' {", $menuClickStart)
Assert-True ($menuClickStart -ge 0 -and $menuClickEnd -gt $menuClickStart) `
  'menu_click-Operationsblock ist nicht eindeutig abgrenzbar.'
$menuClickBlock = $worker.Substring($menuClickStart, $menuClickEnd - $menuClickStart)
foreach ($required in @(
  '$receiptPolicy = Get-SSEReceiptManagerPolicy',
  '(ConvertTo-MenuLabel $match.node.name) -ceq (ConvertTo-MenuLabel $receiptPolicy.title)',
  '[int]$_.pid -eq $targetPid',
  '[string]$_.cls -match [string]$receiptPolicy.classPattern',
  '$toolMatches.Count -eq 1',
  'Start-Sleep -Milliseconds ([Math]::Min(100, $remaining))',
  'else {',
  'Start-Sleep -Milliseconds $waitMs'
)) {
  Assert-True ($menuClickBlock.Contains($required)) "menu_click fehlt der BelegManager-Wartevertrag '$required'."
}

$menuStart = $worker.IndexOf("  'menu' {")
$menuEnd = $worker.IndexOf("  'menu_click' {", $menuStart)
Assert-True ($menuStart -ge 0 -and $menuEnd -gt $menuStart) `
  'menu-Operationsblock ist nicht eindeutig abgrenzbar.'
$menuBlock = $worker.Substring($menuStart, $menuEnd - $menuStart)
$namedMenuIndex = $menuBlock.IndexOf("`$wunsch = [string](Arg `$a 'name')")
$listOnlyIndex = $menuBlock.IndexOf('if (-not $wunsch) {')
$listWalkIndex = $menuBlock.IndexOf('$t = Walk-Tree $hwnd 1200')
$openNamedCalls = @($ast.FindAll({
  param($node)
  $node -is [Management.Automation.Language.CommandAst] -and
    $node.Extent.StartOffset -ge $menuStart -and $node.Extent.EndOffset -le $menuEnd -and
    $node.Extent.Text -ceq 'Open-SSEMenuByName $hwnd $wunsch'
}, $true))
Assert-True ($openNamedCalls.Count -eq 1) 'Der benannte Menuepfad muss genau einen gebundenen Oeffnungsaufruf enthalten.'
$openNamedIndex = $openNamedCalls[0].Extent.StartOffset - $menuStart
Assert-True ($namedMenuIndex -ge 0 -and $listOnlyIndex -gt $namedMenuIndex -and $listWalkIndex -gt $listOnlyIndex) `
  'Die Menuezeilen-Ermittlung ist nicht auf den namenlosen Listenmodus begrenzt.'
Assert-True ($openNamedIndex -gt $listWalkIndex) `
  'Der benannte Menuepfad ist nicht eindeutig hinter dem optionalen Listenmodus gebunden.'
$popupInventoryIndex = $menuBlock.IndexOf("Get-SSEOpenMenuEntryMatches `$hwnd `$targetPid ''")
Assert-True ($popupInventoryIndex -gt $openNamedIndex) `
  'Das benannte Menue muss nach dem Oeffnen dieselbe Popup-Suche wie menu_click verwenden.'
Assert-True (([regex]::Matches($menuBlock, [regex]::Escape('$t = Walk-Tree $hwnd 1200'))).Count -eq 1) `
  'Der menu-Block enthaelt mehr als einen Menuezeilen-Walk.'

$workerAst = [Management.Automation.Language.Parser]::ParseInput($worker, [ref]$null, [ref]$null)
function Get-WorkerFunctionText([string]$Name) {
  $definitions = @($workerAst.FindAll({
    param($node)
    $node -is [Management.Automation.Language.FunctionDefinitionAst] -and $node.Name -ceq $Name
  }, $true))
  Assert-True ($definitions.Count -eq 1) "$Name ist nicht eindeutig vorhanden."
  $definitions[0].Extent.Text
}
# Popup-Bereitschaft und -Ende werden an genau einer Stelle beobachtet: begrenzt,
# im 50-ms-Takt, offen erst bei aufgeklapptem Menue UND sichtbarem Popup.
$popupWindows = Get-WorkerFunctionText 'Get-SSEMenuPopupWindows'
Assert-True ($popupWindows.Contains("`$_.cls -match 'PopupDropShadow|SysShadow'")) `
  'Menue-Popups werden nicht mehr ueber ihre Schattenfensterklasse erkannt.'
$popupWait = Get-WorkerFunctionText 'Wait-SSEMenuPopup'
foreach ($required in @(
  '@(Get-SSEMenuPopupWindows $TargetPid).Count',
  'if (-not $Open -and $popups -eq 0) { return $true }',
  'ExpandCollapseState]::Expanded) { return $true }',
  'Start-Sleep -Milliseconds ([Math]::Min(50, $remaining))',
  '} while ($true)'
)) {
  Assert-True ($popupWait.Contains($required)) "Wait-SSEMenuPopup fehlt der Popup-Vertrag '$required'."
}
$menuOpenBlock = Get-WorkerFunctionText 'Open-SSEMenuByName'
Assert-True ($menuOpenBlock.Contains('if (-not (Wait-SSEMenuPopup $pattern $targetPid $true 700))')) `
  'Open-SSEMenuByName wartet nicht mehr begrenzt bis zum beobachteten Popup-Zustand.'
Assert-True (-not $menuOpenBlock.Contains('Start-Sleep -Milliseconds 700')) `
  'Open-SSEMenuByName wartet weiterhin fest statt bis zum beobachteten Popup-Zustand.'

$menuCloseStart = $worker.IndexOf("  'menu_close' {")
$menuCloseEnd = $worker.IndexOf("  'receipt_manager_bulk_upsert' {", $menuCloseStart)
Assert-True ($menuCloseStart -ge 0 -and $menuCloseEnd -gt $menuCloseStart) `
  'menu_close-Operationsblock ist nicht eindeutig abgrenzbar.'
$menuCloseBlock = $worker.Substring($menuCloseStart, $menuCloseEnd - $menuCloseStart)
foreach ($required in @(
  '$before = @(Get-SSEMenuPopupWindows $targetPid)',
  '$null = Wait-SSEMenuPopup $null $targetPid $false 500',
  '$after = @(Get-SSEMenuPopupWindows $targetPid)',
  '$verified = [bool]($after.Count -eq 0)'
)) {
  Assert-True ($menuCloseBlock.Contains($required)) "menu_close fehlt der Popup-Postcondition-Vertrag '$required'."
}
Assert-True (-not $menuCloseBlock.Contains('Start-Sleep -Milliseconds 500')) `
  'menu_close wartet weiterhin fest statt bis zur beobachteten Popup-Postcondition.'

Assert-True ($policy.role -ceq 'nonmodal-tool-window') 'BelegManager hat nicht die erwartete Werkzeugfensterrolle.'
Assert-True ('Qt692QWindow' -match [string]$policy.classPattern) 'Die gemessene Qt-Klasse passt nicht zur Profilbindung.'
Assert-True ('Qt692QWindowIcon' -notmatch [string]$policy.classPattern) 'Das Hauptfenster passt faelschlich zur BelegManager-Klasse.'
Assert-True (@($policy.actions.PSObject.Properties).Count -eq 2) 'Der Profilkatalog enthaelt mehr oder weniger als zwei BelegManager-Aktionen.'
Assert-True (@($policy.actions.PSObject.Properties.Name | Sort-Object) -join ',' -ceq 'goHome,showAllReceipts') 'Die BelegManager-Aktionsliste ist nicht exakt allowlisted.'
Assert-True ($policy.actions.showAllReceipts.fromState -ceq 'start' -and $policy.actions.showAllReceipts.toState -ceq 'list') 'showAllReceipts hat keine reversible Start-zu-Liste-Bindung.'
Assert-True ($policy.actions.goHome.fromState -ceq 'list' -and $policy.actions.goHome.toState -ceq 'start') 'goHome hat keine reversible Liste-zu-Start-Bindung.'
Assert-True ($policy.actions.showAllReceipts.automationIdSuffix -ceq '.btn_alleBelegeAnzeigen') 'showAllReceipts zielt nicht auf den gemessenen Schalter.'
Assert-True ($policy.actions.goHome.automationIdSuffix -ceq '.pushButton_home') 'goHome zielt nicht auf den gemessenen Startseiten-Schalter.'
Assert-True ($policy.controls.newReceipt.automationIdSuffix -ceq '.btn_new' -and $policy.controls.newReceipt.expectedName -ceq 'Neuer Beleg') 'Neuer-Beleg-Bindung fehlt.'
Assert-True ($policy.controls.attachFile.automationIdSuffix -ceq '.panel_asset.DetailPagePreview.panel_asset') 'Dateiflaechen-Bindung fehlt.'
$deleteName = 'L' + [char]0x00F6 + 'schen'
$deleteTitle = $deleteName + ' best' + [char]0x00E4 + 'tigen'
$openTitle = [char]0x00D6 + 'ffnen'
$detailCloseName = 'Detailansicht  schlie' + [char]0x00DF + 'en'
Assert-True ($policy.controls.deleteReceipt.automationIdSuffix -ceq '.frame_toolbar.btn_delete' -and $policy.controls.deleteReceipt.expectedName -ceq $deleteName) 'Loeschschalter-Bindung fehlt.'
Assert-True ($policy.controls.detailClose.automationIdSuffix -ceq '.pushButton_detailsClose' -and $policy.controls.detailClose.expectedName -ceq $detailCloseName) 'Detailansicht-Schliessen-Bindung fehlt.'
Assert-True ($policy.deleteConfirmation.title -ceq $deleteTitle) 'Loeschdialogtitel ist nicht exakt profiliert.'
Assert-True ([string]$policy.deleteConfirmation.fingerprint -match '^[A-Fa-f0-9]{64}$') 'Loeschdialogfingerprint fehlt.'
Assert-True ($policy.importDialog.title -ceq $openTitle -and $policy.importDialog.class -ceq '#32770') 'Belegimport-Dialog ist nicht exakt profiliert.'
Assert-True ([string]$policy.importDialog.fingerprint -match '^[A-Fa-f0-9]{64}$') 'Belegimport-Dialogfingerprint fehlt.'
$editableFields = @($policy.controls.editableFields.PSObject.Properties.Name | Sort-Object)
Assert-True (($editableFields -join ',') -ceq 'amount,date,documentNumber,net,note,title,vatRate') 'Editierbare Belegfelder sind nicht exakt allowlisted.'
Assert-True ($policy.controls.editableFields.date.automationIdSuffix -ceq '.dateEdit_datum.AAVDateLineEdit') 'Datumfeld ist nicht exakt profiliert.'
Assert-True ($policy.controls.editableFields.amount.valueKind -ceq 'currency') 'Betragsfeld hat nicht den erwarteten Werttyp.'
Assert-True ($policy.controls.editableFields.net.controlType -ceq 'CheckBox') 'Nettofeld ist nicht als Checkbox gebunden.'
Assert-True ((ConvertTo-SSEReceiptManagerInputValue 'vatRate' '19' 'vat-rate') -ceq '19 %') 'USt-ComboBox erhaelt nicht den vollstaendigen Qt-Anzeigetext.'
Assert-True ((ConvertFrom-SSEReceiptManagerDisplayValue '15.01.2025' 'date') -ceq '2025-01-15') 'Belegdatum wird am API-Rand nicht kanonisch als ISO-Datum gelesen.'
Assert-True ((ConvertFrom-SSEReceiptManagerDisplayValue '19 %' 'vat-rate') -ceq '19') 'USt-Satz wird am API-Rand nicht kanonisch ohne Anzeigezeichen gelesen.'
Assert-True ((ConvertFrom-SSEReceiptManagerDisplayValue '' 'vat-rate') -ceq '0') 'Leerer Qt-USt-Satz wird am API-Rand nicht kanonisch als Nullsatz gelesen.'
Assert-True ([int]$policy.list.primaryTextColumn -eq 2) 'Primaertext-Spalte ist nicht auf den live gemessenen Grid-Index 2 profiliert.'
Assert-True ([int]$policy.list.documentNumberColumn -eq 8) 'Belegnummer-Spalte ist nicht auf den live gemessenen Grid-Index 8 profiliert.'
Assert-True ([string]$policy.list.searchAutomationIdSuffix -ceq '.widget_mainWindowInfoBar.frame_container.lineEdit_suche') 'Beleglisten-Suche ist nicht profiliert.'
Assert-True ((@($policy.importDialog.supportedExtensions) -join ',') -ceq '.pdf') 'Belegimport muss auf das live belegte PDF-Format begrenzt bleiben.'
$pdfProbe = [IO.Path]::GetTempFileName()
try {
  [IO.File]::WriteAllBytes($pdfProbe, [Text.Encoding]::ASCII.GetBytes("%PDF-1.4`n%%EOF`n"))
  Assert-True (Test-SSEReceiptManagerPdfHeader $pdfProbe) 'Ein PDF-Header wurde nicht erkannt.'
  [IO.File]::WriteAllBytes($pdfProbe, [Text.Encoding]::ASCII.GetBytes("plain text`n"))
  Assert-True (-not (Test-SSEReceiptManagerPdfHeader $pdfProbe)) 'Eine Nicht-PDF-Datei wurde als PDF akzeptiert.'
} finally {
  Remove-Item -LiteralPath $pdfProbe -Force -ErrorAction SilentlyContinue
}
Assert-True ([bool]$policy.controls.linkManagement.directToggleSupported -eq $false) 'Wirkungsloses TogglePattern darf fuer SSE 31.0.1 nicht aktiviert sein.'

function Get-SSETextSha256([string]$Text) {
  $sha = [Security.Cryptography.SHA256]::Create()
  try {
    $bytes = [Text.Encoding]::UTF8.GetBytes($Text)
    ([BitConverter]::ToString($sha.ComputeHash($bytes))).Replace('-', '')
  } finally { $sha.Dispose() }
}
function Fail([string]$Message, [string]$Kind) { throw "$Kind::$Message" }
function Walk-Tree([IntPtr]$Window, [int]$MaxNodes, [switch]$WithValues) {
  $script:ReceiptWalkWithValues = $WithValues.IsPresent
  [pscustomobject]@{
    nodes=$script:ReceiptNodes
    stats=[pscustomobject][ordered]@{ n=$script:ReceiptNodes.Count; fixture='receipt-state' }
  }
}
function ReceiptNode(
  [string]$Suffix,
  [bool]$Enabled = $true,
  [int]$X = 10,
  [int]$Y = 10,
  [int]$Width = 20,
  [int]$Height = 20,
  [string]$Name = '',
  [string]$Type = 'Button',
  $Checked = $null,
  $Selected = $null
) {
  [pscustomobject]@{
    aid="SSE_Application.BMMainWindow$Suffix"; name=$Name; type=$Type; on=$Enabled
    checked=$Checked; selected=$Selected; x=$X; y=$Y; w=$Width; h=$Height
  }
}

# Eingefrorene Referenz der bisherigen Mehrfachscan-Implementierung. Die
# gerichteten und randomisierten Differentialfaelle darunter muessen nicht nur
# den Zustand, sondern auch Fehler, Node-/Stats-Shape und exakte Fingerprint-
# Bytes beibehalten.
function Get-LegacySSEReceiptManagerState([IntPtr]$Window, $Policy, [switch]$WithValues) {
  $tree = Walk-Tree $Window 800 -WithValues:$WithValues
  $nodes = @($tree.nodes | Where-Object { $_.w -gt 0 -and $_.h -gt 0 })
  $matchedStates = New-Object System.Collections.ArrayList
  foreach ($stateProperty in @($Policy.states.PSObject.Properties)) {
    $required = @($stateProperty.Value.requiredAutomationIdSuffixes | ForEach-Object { [string]$_ })
    if (-not $required.Count) { Fail "BelegManager-Zustand '$($stateProperty.Name)' hat keine Pflichtsteuerelemente." 'profile-contract' }
    $complete = $true
    foreach ($suffix in $required) {
      $matches = @($nodes | Where-Object {
        [string]$_.aid -and ([string]$_.aid).EndsWith($suffix, [StringComparison]::Ordinal)
      })
      if ($matches.Count -ne 1 -or -not [bool]$matches[0].on) { $complete = $false; break }
    }
    if ($complete) { $null = $matchedStates.Add([string]$stateProperty.Name) }
  }
  if ($matchedStates.Count -ne 1) {
    Fail "BelegManager-Zustand ist nicht eindeutig profiliert ($($matchedStates.Count) Treffer)." 'state-unknown'
  }

  $relevantSuffixes = @(
    @($Policy.states.PSObject.Properties | ForEach-Object { @($_.Value.requiredAutomationIdSuffixes) }) +
    @($Policy.actions.PSObject.Properties | ForEach-Object { [string]$_.Value.automationIdSuffix })
  ) | ForEach-Object { [string]$_ } | Where-Object { $_ } | Select-Object -Unique
  $stableNodes = @($nodes | Where-Object {
    $aid = [string]$_.aid
    @($relevantSuffixes | Where-Object { $aid.EndsWith($_, [StringComparison]::Ordinal) }).Count -gt 0
  } | Sort-Object aid | ForEach-Object {
    [pscustomobject][ordered]@{
      aid=[string]$_.aid; name=[string]$_.name; type=[string]$_.type
      enabled=[bool]$_.on; checked=$_.checked; selected=$_.selected
      x=[int]$_.x; y=[int]$_.y; w=[int]$_.w; h=[int]$_.h
    }
  })
  $state = [string]$matchedStates[0]
  $fingerprintBody = [pscustomobject][ordered]@{
    hwnd=[int64]$Window; state=$state; nodes=$stableNodes
  }
  [pscustomobject]@{
    window=[int64]$Window
    state=$state
    fingerprint=Get-SSETextSha256 ($fingerprintBody | ConvertTo-Json -Depth 8 -Compress)
    nodes=$nodes
    stats=$tree.stats
  }
}

function Invoke-ReceiptStateOutcome(
  [string]$CommandName,
  [object[]]$Nodes,
  $StatePolicy,
  [bool]$WithValues = $false
) {
  $script:ReceiptNodes = @($Nodes)
  $script:ReceiptWalkWithValues = $false
  try {
    $result = & $CommandName ([IntPtr]5252) $StatePolicy -WithValues:$WithValues
    [pscustomobject][ordered]@{
      ok=$true
      withValues=[bool]$script:ReceiptWalkWithValues
      json=($result | ConvertTo-Json -Depth 12 -Compress)
      result=$result
    }
  } catch {
    [pscustomobject][ordered]@{
      ok=$false
      withValues=[bool]$script:ReceiptWalkWithValues
      error=[string]$_.Exception.Message
      result=$null
    }
  }
}

function Assert-ReceiptStateParity([object[]]$Nodes, $StatePolicy, [string]$CaseName, [bool]$WithValues = $false) {
  $legacy = Invoke-ReceiptStateOutcome 'Get-LegacySSEReceiptManagerState' $Nodes $StatePolicy $WithValues
  $indexed = Invoke-ReceiptStateOutcome 'Get-SSEReceiptManagerState' $Nodes $StatePolicy $WithValues
  Assert-True ($legacy.ok -eq $indexed.ok) "$CaseName hat ein abweichendes Erfolgs-/Fehlerergebnis."
  Assert-True ($legacy.withValues -eq $indexed.withValues) "$CaseName reicht WithValues abweichend an Walk-Tree weiter."
  if ($legacy.ok) {
    Assert-True ($legacy.json -ceq $indexed.json) "$CaseName veraendert Zustand, Shape oder Fingerprint."
  } else {
    Assert-True ($legacy.error -ceq $indexed.error) "$CaseName veraendert den fail-closed Fehler: '$($legacy.error)' / '$($indexed.error)'."
  }
  $indexed
}

$script:ReceiptNodes = @($policy.states.start.requiredAutomationIdSuffixes | ForEach-Object { ReceiptNode ([string]$_) })
$startState = Get-SSEReceiptManagerState ([IntPtr]5252) $policy
Assert-True ($startState.state -ceq 'start') "Startzustand wurde als '$($startState.state)' erkannt."
$script:ReceiptNodes = @($policy.states.list.requiredAutomationIdSuffixes | ForEach-Object { ReceiptNode ([string]$_) })
$listState = Get-SSEReceiptManagerState ([IntPtr]5252) $policy
Assert-True ($listState.state -ceq 'list') "Listenzustand wurde als '$($listState.state)' erkannt."
Assert-True ([int64]$listState.window -eq 5252) 'BelegManager-Zustand behaelt das exakt gelesene Fenster nicht fuer die Grid-Projektion.'

$startNodes = @($policy.states.start.requiredAutomationIdSuffixes | ForEach-Object { ReceiptNode ([string]$_) })
$listNodes = @($policy.states.list.requiredAutomationIdSuffixes | ForEach-Object { ReceiptNode ([string]$_) })
$duplicateNodes = @($startNodes) + @(ReceiptNode ([string]$policy.states.start.requiredAutomationIdSuffixes[0]))
$enabledDisabledDuplicateNodes = @($startNodes) + @(
  ReceiptNode ([string]$policy.states.start.requiredAutomationIdSuffixes[0]) $false
)
$disabledNodes = @($startNodes | ForEach-Object {
  if ([string]$_.aid -ceq [string]$startNodes[0].aid) {
    ReceiptNode ([string]$policy.states.start.requiredAutomationIdSuffixes[0]) $false
  } else { $_ }
})
$ambiguousNodes = @($startNodes) + @($listNodes)
$caseDistinctNodes = @($startNodes) + @(
  ReceiptNode ([string]$policy.states.start.requiredAutomationIdSuffixes[0]).ToUpperInvariant()
)
$hiddenAndNoiseNodes = @($startNodes) + @(
  ReceiptNode ([string]$policy.states.start.requiredAutomationIdSuffixes[0]) $true 10 10 0 20 'hidden duplicate'
  ReceiptNode '.UNRELATED' $true 40 40 20 20 'visible noise' 'Text'
)

$null = Assert-ReceiptStateParity $startNodes $policy 'start'
$null = Assert-ReceiptStateParity $listNodes $policy 'list-with-values' $true
$null = Assert-ReceiptStateParity $duplicateNodes $policy 'duplicate-required-control'
$null = Assert-ReceiptStateParity $enabledDisabledDuplicateNodes $policy 'enabled-disabled-duplicate-control'
$null = Assert-ReceiptStateParity $disabledNodes $policy 'disabled-required-control'
$null = Assert-ReceiptStateParity $ambiguousNodes $policy 'ambiguous-state'
$null = Assert-ReceiptStateParity $caseDistinctNodes $policy 'ordinal-case-distinct-control'
$hiddenOutcome = Assert-ReceiptStateParity $hiddenAndNoiseNodes $policy 'hidden-duplicate-and-visible-noise'
Assert-True ($hiddenOutcome.ok -and $hiddenOutcome.result.nodes.Count -eq 4) `
  'Nur sichtbare Knoten duerfen im Rueckgabezustand verbleiben; sichtbares Rauschen bleibt fuer Folgeprojektionen erhalten.'

# State- und Action-Suffix koennen denselben oder ueberlappende Knoten treffen.
# Der Fingerprint projiziert jeden sichtbaren Knoten dennoch exakt einmal.
$overlapPolicy = $policy | ConvertTo-Json -Depth 30 | ConvertFrom-Json
$overlapPolicy.actions | Add-Member -NotePropertyName overlappingHome -NotePropertyValue ([pscustomobject]@{
  automationIdSuffix='home'; expectedName=''; fromState='list'; toState='start'
})
$overlapNodes = @($listNodes | ForEach-Object {
  if ([string]$_.aid -like '*.pushButton_home') {
    ReceiptNode '.pushButton_home' $true 31 32 33 34 'Home' 'Button' 'On' $true
  } else { $_ }
})
$overlapOutcome = Assert-ReceiptStateParity $overlapNodes $overlapPolicy 'overlapping-suffix-dedupe'
$expectedStableNodes = @($overlapNodes | Sort-Object aid | ForEach-Object {
  [pscustomobject][ordered]@{
    aid=[string]$_.aid; name=[string]$_.name; type=[string]$_.type
    enabled=[bool]$_.on; checked=$_.checked; selected=$_.selected
    x=[int]$_.x; y=[int]$_.y; w=[int]$_.w; h=[int]$_.h
  }
})
$expectedFingerprintBody = [pscustomobject][ordered]@{ hwnd=[int64]5252; state='list'; nodes=$expectedStableNodes }
$expectedFingerprint = Get-SSETextSha256 ($expectedFingerprintBody | ConvertTo-Json -Depth 8 -Compress)
Assert-True ([string]$overlapOutcome.result.fingerprint -ceq $expectedFingerprint) `
  'Ueberlappende State-/Action-Suffixe duplizieren einen Knoten im exakten Fingerprint.'

$shuffledNodes = @($overlapNodes[2],$overlapNodes[0],$overlapNodes[1])
$shuffledOutcome = Assert-ReceiptStateParity $shuffledNodes $overlapPolicy 'shuffled-input'
Assert-True ([string]$shuffledOutcome.result.fingerprint -ceq [string]$overlapOutcome.result.fingerprint) `
  'Der Fingerprint haengt trotz eindeutiger AutomationIds von der Eingabereihenfolge ab.'

$casePolicy = [pscustomobject]@{
  states=[pscustomobject]@{
    exactCase=[pscustomobject]@{ requiredAutomationIdSuffixes=@('.CaseControl','.caseControl') }
  }
  actions=[pscustomobject]@{}
}
$casePolicyNodes = @(ReceiptNode '.CaseControl'; ReceiptNode '.caseControl')
$casePolicyOutcome = Assert-ReceiptStateParity $casePolicyNodes $casePolicy 'case-distinct-policy-suffixes'
Assert-True ($casePolicyOutcome.ok -and [string]$casePolicyOutcome.result.state -ceq 'exactCase') `
  'Case-verschiedene Ordinal-Suffixe werden im Index nicht getrennt gehalten.'

$requiredOverlapPolicy = [pscustomobject]@{
  states=[pscustomobject]@{
    overlap=[pscustomobject]@{ requiredAutomationIdSuffixes=@('.button_home','home') }
  }
  actions=[pscustomobject]@{}
}
$requiredOverlapOutcome = Assert-ReceiptStateParity `
  @(ReceiptNode '.button_home') $requiredOverlapPolicy 'overlapping-required-suffixes'
Assert-True ($requiredOverlapOutcome.ok -and [string]$requiredOverlapOutcome.result.state -ceq 'overlap') `
  'Ein Knoten darf nicht nach dem ersten passenden Required-Suffix aus der Klassifikation fallen.'

$multiFingerprintNodes = @($startNodes) + @(
  ReceiptNode '.left.pushButton_home' $true 51 52 53 54 'Home left'
  ReceiptNode '.right.pushButton_home' $false 61 62 63 64 'Home right'
)
$null = Assert-ReceiptStateParity $multiFingerprintNodes $policy 'multiple-action-fingerprint-nodes'

$emptyRequiredPolicy = [pscustomobject]@{
  states=[pscustomobject]@{ empty=[pscustomobject]@{ requiredAutomationIdSuffixes=[object[]]@() } }
  actions=[pscustomobject]@{}
}
$null = Assert-ReceiptStateParity $startNodes $emptyRequiredPolicy 'empty-required-array'
$emptySuffixPolicy = [pscustomobject]@{
  states=[pscustomobject]@{ emptySuffix=[pscustomobject]@{ requiredAutomationIdSuffixes=@('') } }
  actions=[pscustomobject]@{}
}
$emptySuffixOutcome = Assert-ReceiptStateParity @(ReceiptNode '.anything') $emptySuffixPolicy 'empty-required-suffix'
Assert-True ($emptySuffixOutcome.ok -and [string]$emptySuffixOutcome.result.state -ceq 'emptySuffix') `
  'Der historische leere Required-Suffix wurde unbeabsichtigt gehaertet.'

# Der Guard misst das beobachtbare Arbeitsvolumen, ohne die konkrete
# Indeximplementierung festzuschreiben: jedes aid darf fuer Klassifikation und
# die kleine stabile Fingerprint-Projektion nur linear gelesen werden.
$readCountNodes = New-Object System.Collections.ArrayList
$readCountPlainNodes = New-Object System.Collections.ArrayList
$readCountSuffixes = New-Object System.Collections.ArrayList
foreach ($suffix in @($policy.states.start.requiredAutomationIdSuffixes)) { $null = $readCountSuffixes.Add([string]$suffix) }
for ($noiseIndex = 0; $noiseIndex -lt 100; $noiseIndex++) { $null = $readCountSuffixes.Add(".linear_noise_$noiseIndex") }
foreach ($suffix in $readCountSuffixes) {
  $plainNode = ReceiptNode ([string]$suffix)
  $null = $readCountPlainNodes.Add($plainNode)
  $countedNode = [pscustomobject]@{
    aidValue=[string]$plainNode.aid; name=''; type='Button'; on=$true
    checked=$null; selected=$null; x=10; y=10; w=20; h=20
  }
  $countedNode | Add-Member -MemberType ScriptProperty -Name aid -Value {
    $script:ReceiptAidReads++
    [string]$this.aidValue
  }
  $null = $readCountNodes.Add($countedNode)
}
$legacyLinear = Invoke-ReceiptStateOutcome `
  'Get-LegacySSEReceiptManagerState' ([object[]]$readCountPlainNodes) $policy
$script:ReceiptNodes = [object[]]$readCountNodes
$script:ReceiptAidReads = 0
$indexedLinear = Get-SSEReceiptManagerState ([IntPtr]5252) $policy
$indexedAidReads = [int]$script:ReceiptAidReads
Assert-True ($legacyLinear.ok -and [string]$indexedLinear.state -ceq [string]$legacyLinear.result.state -and
  [string]$indexedLinear.fingerprint -ceq [string]$legacyLinear.result.fingerprint) `
  'Der lineare Zugriffsguard veraendert Zustand oder Fingerprint.'
Assert-True ($indexedAidReads -le (2 * $readCountNodes.Count)) `
  "Get-SSEReceiptManagerState liest aid nicht linear ($indexedAidReads Zugriffe fuer $($readCountNodes.Count) Knoten)."
Assert-True ($indexedLinear.nodes.Count -eq $readCountNodes.Count -and
  [object]::ReferenceEquals($indexedLinear.nodes[0], $readCountNodes[0])) `
  'Der lineare Zugriffsguard veraendert Node-Shape oder Traversalidentitaet.'

$random = [Random]::new(20260901)
for ($caseIndex = 0; $caseIndex -lt 32; $caseIndex++) {
  $fixtureNodes = New-Object System.Collections.ArrayList
  $base = $(if (($caseIndex % 2) -eq 0) { $startNodes } else { $listNodes })
  foreach ($node in $base) { $null = $fixtureNodes.Add($node) }
  for ($noiseIndex = 0; $noiseIndex -lt $random.Next(4,28); $noiseIndex++) {
    $noiseSuffix = ".noise_$caseIndex`_$noiseIndex"
    if (($noiseIndex % 9) -eq 0) { $noiseSuffix += ([string]$base[0].aid).ToUpperInvariant() }
    $null = $fixtureNodes.Add((ReceiptNode $noiseSuffix ([bool]($noiseIndex % 3)) `
      ($random.Next(-20,500)) ($random.Next(-20,500)) ($random.Next(0,50)) ($random.Next(0,50)) `
      "noise-$noiseIndex" $(if (($noiseIndex % 2) -eq 0) { 'Text' } else { 'Button' })))
  }
  switch ($caseIndex % 6) {
    2 { $null = $fixtureNodes.Add((ReceiptNode ([string]$(if (($caseIndex % 2) -eq 0) {
          $policy.states.start.requiredAutomationIdSuffixes[0]
        } else { $policy.states.list.requiredAutomationIdSuffixes[0]
        })))) }
    3 {
      $disabledAid = [string]$base[0].aid
      for ($nodeIndex = 0; $nodeIndex -lt $fixtureNodes.Count; $nodeIndex++) {
        if ([string]$fixtureNodes[$nodeIndex].aid -ceq $disabledAid) {
          $original = $fixtureNodes[$nodeIndex]
          $fixtureNodes[$nodeIndex] = [pscustomobject]@{
            aid=[string]$original.aid; name=[string]$original.name; type=[string]$original.type; on=$false
            checked=$original.checked; selected=$original.selected
            x=[int]$original.x; y=[int]$original.y; w=[int]$original.w; h=[int]$original.h
          }
          break
        }
      }
    }
    4 {
      $other = $(if (($caseIndex % 2) -eq 0) { $listNodes } else { $startNodes })
      foreach ($node in $other) { $null = $fixtureNodes.Add($node) }
    }
    5 { $fixtureNodes.RemoveAt(0) }
  }
  for ($left = $fixtureNodes.Count - 1; $left -gt 0; $left--) {
    $right = $random.Next(0, $left + 1)
    $swap = $fixtureNodes[$left]; $fixtureNodes[$left] = $fixtureNodes[$right]; $fixtureNodes[$right] = $swap
  }
  $null = Assert-ReceiptStateParity ([object[]]$fixtureNodes) $policy "random-$caseIndex" ([bool]($caseIndex % 3))
}

if ($env:SSE_RECEIPT_STATE_BENCHMARK -eq '1') {
  $benchmarkNodes = New-Object System.Collections.ArrayList
  foreach ($node in $listNodes) { $null = $benchmarkNodes.Add($node) }
  for ($nodeIndex = $benchmarkNodes.Count; $nodeIndex -lt 800; $nodeIndex++) {
    $null = $benchmarkNodes.Add((ReceiptNode ".benchmark_noise_$nodeIndex" $true `
      ($nodeIndex % 1600) ([Math]::Floor($nodeIndex / 20)) 20 20 "noise-$nodeIndex" 'Text'))
  }
  $script:ReceiptNodes = [object[]]$benchmarkNodes
  $benchmarkCommands = @('Get-LegacySSEReceiptManagerState','Get-SSEReceiptManagerState')
  $benchmarkSamples = New-Object 'System.Collections.Generic.Dictionary[string,object]' ([StringComparer]::Ordinal)
  foreach ($commandName in $benchmarkCommands) {
    $benchmarkSamples.Add($commandName, (New-Object System.Collections.ArrayList))
    for ($warmup = 0; $warmup -lt 3; $warmup++) { $null = & $commandName ([IntPtr]5252) $policy }
  }
  for ($sampleIndex = 0; $sampleIndex -lt 31; $sampleIndex++) {
    $sampleCommands = $(if (($sampleIndex % 2) -eq 0) {
      $benchmarkCommands
    } else {
      @($benchmarkCommands[1],$benchmarkCommands[0])
    })
    foreach ($commandName in $sampleCommands) {
      $watch = [Diagnostics.Stopwatch]::StartNew()
      $null = & $commandName ([IntPtr]5252) $policy
      $watch.Stop()
      $null = ([Collections.ArrayList]$benchmarkSamples[$commandName]).Add($watch.Elapsed.TotalMilliseconds)
    }
  }
  foreach ($commandName in $benchmarkCommands) {
    $samples = [Collections.ArrayList]$benchmarkSamples[$commandName]
    $ordered = @($samples | Sort-Object)
    $p50 = $ordered[[int]([Math]::Ceiling($ordered.Count * 0.50) - 1)]
    $p95 = $ordered[[int]([Math]::Ceiling($ordered.Count * 0.95) - 1)]
    Write-Output ("RECEIPT_STATE_BENCH {0} p50={1:N3}ms p95={2:N3}ms n={3}" -f `
      $commandName,$p50,$p95,$ordered.Count)
  }
}

$tableAid = 'SSE_Application.BMMainWindow.BMMainWindow.frame.stackedWidget.page_mainTable.tableWidget_mainTabel'
$listState.nodes = @(
  [pscustomobject]@{ aid=$tableAid; name=''; type='Table'; rid='table'; on=$true; x=80; y=233; w=900; h=400 },
  [pscustomobject]@{ aid='SSE_Application.BMMainWindow.BMMainWindow.frame.stackedWidget.page_mainTable.widget_mainWindowInfoBar.frame_container.label_infoText1'; name='MEINE BELEGE (1)'; type='Text'; rid='count'; on=$true; x=60; y=130; w=200; h=30 },
  [pscustomobject]@{ aid='SSE_Application.BMMainWindow.BMMainWindow.frame.stackedWidget.page_mainTable.widget_mainWindowInfoBar.frame_container.label_infoText2'; name=''; type='Text'; rid='count2'; on=$true; x=-1; y=-1; w=0; h=0 },
  [pscustomobject]@{ aid='SSE_Application.BMMainWindow.BMMainWindow.frame.stackedWidget.page_mainTable.widget_mainWindowInfoBar.frame_container.label_infoText3'; name=''; type='Text'; rid='count3'; on=$true; x=-1; y=-1; w=0; h=0 },
  [pscustomobject]@{ aid=$tableAid; name='Bezeichnung'; type='HeaderItem'; rid='head'; on=$true; x=100; y=233; w=300; h=30 },
  [pscustomobject]@{ aid=$tableAid; name='Neuer Beleg*'; type='DataItem'; rid='row-a'; on=$true; selected=$true; x=158; y=273; w=300; h=30 },
  [pscustomobject]@{ aid=$tableAid; name='0'; type='DataItem'; rid='row-b'; on=$true; selected=$null; x=539; y=273; w=83; h=30 }
)
# This fixture tests the supplied tree only; the live Grid boundary is
# exercised separately below with an explicit native-pattern recorder.
$listState.window=0
$projection = Get-SSEReceiptManagerListProjection $listState $policy
Assert-True ($projection.count -eq 1 -and $projection.rows.Count -eq 1 -and $projection.rowsComplete) 'BelegManager-Liste wurde nicht vollstaendig projiziert.'
Assert-True ($projection.draftCount -eq 1 -and $projection.rows[0].draft) 'Leerer Belegentwurf wurde nicht markiert.'
Assert-True ((Get-SSEReceiptManagerDetailIdentityTitle $projection.rows[0] $policy) -ceq 'Neuer Beleg') 'Profilierter Draft-Marker wurde fuer die Detailidentitaet nicht exakt entfernt.'
Assert-True ([string]$projection.rows[0].rowRid -ceq 'row-a') 'Zeilenbindung verwendet nicht die erste sichtbare Zelle.'
Assert-True ([string]$projection.rows[0].rowFingerprint -match '^[A-Fa-f0-9]{64}$') 'Zeilenfingerprint fehlt.'
Assert-True ([string]$projection.rows[0].contentFingerprint -match '^[A-Fa-f0-9]{64}$') 'Stabiler Inhaltsfingerprint fehlt.'

function New-ReceiptListFixture($ListPolicy, [int]$NodeCount = 800, [int]$RowCount = 30) {
  $fixtureNodes = New-Object System.Collections.ArrayList
  $fixtureTableAid = "SSE_Application.BMMainWindow$([string]$ListPolicy.list.tableAutomationIdSuffix)"
  $null = $fixtureNodes.Add([pscustomobject]@{
    aid=$fixtureTableAid; name=''; type='Table'; rid='table'; on=$true; val=''
    checked=$null; selected=$null; toggleState=$null; x=80; y=233; w=900; h=600
  })
  for ($suffixIndex = 0; $suffixIndex -lt @($ListPolicy.list.countLabelAutomationIdSuffixes).Count; $suffixIndex++) {
    $null = $fixtureNodes.Add([pscustomobject]@{
      aid="SSE_Application.BMMainWindow$([string]$ListPolicy.list.countLabelAutomationIdSuffixes[$suffixIndex])"
      name=$(if ($suffixIndex -eq 0) { "MEINE BELEGE ($RowCount)" } else { '' })
      type='Text'; rid="count-$suffixIndex"; on=$true; val=''
      checked=$null; selected=$null; toggleState=$null; x=60; y=(130 + $suffixIndex); w=200; h=30
    })
  }
  $null = $fixtureNodes.Add([pscustomobject]@{
    aid="SSE_Application.BMMainWindow$([string]$ListPolicy.list.searchAutomationIdSuffix)"
    name=''; type='Edit'; rid='search'; on=$true; val=''
    checked=$null; selected=$null; toggleState=$null; x=500; y=130; w=220; h=30
  })
  for ($columnIndex = 0; $columnIndex -lt 9; $columnIndex++) {
    $null = $fixtureNodes.Add([pscustomobject]@{
      aid=$fixtureTableAid; name="Header $columnIndex"; type='HeaderItem'; rid="header-$columnIndex"; on=$true; val=''
      checked=$null; selected=$null; toggleState=$null; x=(100 + 70 * $columnIndex); y=233; w=70; h=30
    })
  }
  for ($rowIndex = 0; $rowIndex -lt $RowCount; $rowIndex++) {
    for ($columnIndex = 0; $columnIndex -lt 9; $columnIndex++) {
      $cellName = $(if ($columnIndex -eq 2) { "Beleg $rowIndex" } elseif ($columnIndex -eq 8) { "R-$rowIndex" } else { '' })
      $null = $fixtureNodes.Add([pscustomobject]@{
        aid=$fixtureTableAid; name=$cellName; type='DataItem'; rid="row-$rowIndex-cell-$columnIndex"; on=$true; val=''
        checked=$null; selected=$(if ($rowIndex -eq 0 -and $columnIndex -eq 2) { $true } else { $null })
        toggleState=$null; x=(100 + 70 * $columnIndex); y=(270 + 30 * $rowIndex); w=70; h=30
      })
    }
  }
  for ($noiseIndex = $fixtureNodes.Count; $noiseIndex -lt $NodeCount; $noiseIndex++) {
    $noiseType = @('Text','Button','Edit','HeaderItem','DataItem')[$noiseIndex % 5]
    $null = $fixtureNodes.Add([pscustomobject]@{
      aid="SSE_Application.Noise.noise_$noiseIndex"; name="noise-$noiseIndex"; type=$noiseType
      rid="noise-$noiseIndex"; on=[bool]($noiseIndex % 3); val='noise'
      checked=$null; selected=$null; toggleState=$null
      x=($noiseIndex % 1200); y=(2000 + $noiseIndex); w=20; h=20
    })
  }
  [pscustomobject]@{ state='list'; window=0; nodes=[object[]]$fixtureNodes; stats=[pscustomobject]@{ n=$fixtureNodes.Count } }
}

function Invoke-ReceiptListOutcome([string]$CommandName, $FixtureState, $ListPolicy) {
  try {
    $result = & $CommandName $FixtureState $ListPolicy
    [pscustomobject]@{ ok=$true; json=($result | ConvertTo-Json -Depth 12 -Compress); result=$result; error=$null }
  } catch {
    [pscustomobject]@{ ok=$false; json=$null; result=$null; error=[string]$_.Exception.Message }
  }
}

function Assert-ReceiptListParity($FixtureState, $ListPolicy, [string]$CaseName) {
  $legacy = Invoke-ReceiptListOutcome 'Get-LegacySSEReceiptManagerListProjection' $FixtureState $ListPolicy
  $indexed = Invoke-ReceiptListOutcome 'Get-SSEReceiptManagerListProjection' $FixtureState $ListPolicy
  Assert-True ($legacy.ok -eq $indexed.ok) "$CaseName hat ein abweichendes Erfolgs-/Fehlerergebnis."
  if ($legacy.ok) {
    Assert-True ($legacy.json -ceq $indexed.json) "$CaseName veraendert Projektion oder Fingerprint."
  } else {
    Assert-True ($legacy.error -ceq $indexed.error) "$CaseName veraendert den fail-closed Fehler."
  }
  $indexed
}

$listFixture0 = New-ReceiptListFixture $policy 24 0
$listFixture1 = New-ReceiptListFixture $policy 40 1
$listFixture30 = New-ReceiptListFixture $policy 800 30
$null = Assert-ReceiptListParity $listFixture0 $policy 'zero-row-list'
$listFixture1Outcome = Assert-ReceiptListParity $listFixture1 $policy 'one-row-list'
$null = Assert-ReceiptListParity $listFixture30 $policy 'thirty-row-list'
Assert-True ($listFixture1Outcome.ok -and $listFixture1Outcome.result.rowsComplete -and
  $listFixture1Outcome.result.rows.Count -eq 1) 'Die kleine Beleglistenprojektion ist unvollstaendig.'

$countSuffixesForTest = @($policy.list.countLabelAutomationIdSuffixes | ForEach-Object { [string]$_ })
$countNodes = @($listFixture1.nodes | Where-Object {
  $aid = [string]$_.aid
  @($countSuffixesForTest | Where-Object { $aid.EndsWith($_, [StringComparison]::Ordinal) }).Count
})
$countNodes[0].name = 'MEINE'
$countNodes[1].name = 'BELEGE'
$countNodes[2].name = '(1)'
$nonCountNodes = @($listFixture1.nodes | Where-Object { $_ -notin $countNodes })
$reorderedCountState = [pscustomobject]@{
  state='list'; window=0
  nodes=@($countNodes[2],$countNodes[0],$countNodes[1]) + $nonCountNodes
  stats=$listFixture1.stats
}
$reorderedOutcome = Assert-ReceiptListParity $reorderedCountState $policy 'count-profile-order'
Assert-True ($reorderedOutcome.json -ceq $listFixture1Outcome.json) `
  'Belegzaehler werden in Traversal- statt Profilreihenfolge zusammengesetzt.'

$duplicateCountState = [pscustomobject]@{
  state='list'; window=0; stats=$listFixture1.stats
  nodes=@($listFixture1.nodes) + @([pscustomobject]@{
    aid=[string]$countNodes[0].aid; name='hidden disabled duplicate'; type='Pane'; rid='count-duplicate'
    on=$false; val=''; checked=$null; selected=$null; toggleState=$null; x=0; y=0; w=0; h=0
  })
}
$duplicateCountOutcome = Assert-ReceiptListParity $duplicateCountState $policy 'count-cardinality-without-geometry-gate'
Assert-True (-not $duplicateCountOutcome.ok) 'Ein verborgenes/deaktiviertes Zaehlerduplikat wurde nicht fail-closed erkannt.'

$caseCountPolicy = $policy | ConvertTo-Json -Depth 30 | ConvertFrom-Json
$caseCountPolicy.list.countLabelAutomationIdSuffixes = @('.countPart','.COUNTPART','.countPart')
$caseCountState = New-ReceiptListFixture $caseCountPolicy 40 1
$caseCountState.nodes = @($caseCountState.nodes | Where-Object {
  [string]$_.aid -cne 'SSE_Application.BMMainWindow.countPart' -or [string]$_.rid -ceq 'count-0'
})
$caseCountOutcome = Assert-ReceiptListParity $caseCountState $caseCountPolicy 'overlapping-case-distinct-count-suffixes'
Assert-True ($caseCountOutcome.ok) 'Case-verschiedene oder doppelte Zaehler-Suffixe wurden vermischt.'

$classificationDecoys = @(
  [pscustomobject]@{ aid=([string]$listFixture1.nodes[0].aid); name='disabled'; type='Table'; rid='disabled-table'; on=$false; val=''; x=0; y=0; w=20; h=20 },
  [pscustomobject]@{ aid=([string]$listFixture1.nodes[0].aid); name='hidden'; type='Table'; rid='hidden-table'; on=$true; val=''; x=0; y=0; w=0; h=20 },
  [pscustomobject]@{ aid=([string]$listFixture1.nodes[0].aid).ToUpperInvariant(); name='foreign header'; type='HeaderItem'; rid='foreign-header'; on=$true; val=''; x=1; y=233; w=20; h=20 },
  [pscustomobject]@{ aid=([string]$listFixture1.nodes[0].aid).ToUpperInvariant(); name='foreign data'; type='DataItem'; rid='foreign-data'; on=$true; val=''; x=1; y=270; w=20; h=20 },
  [pscustomobject]@{ aid=([string]$listFixture1.nodes[0].aid); name='above table'; type='DataItem'; rid='above-table'; on=$true; val=''; x=1; y=232; w=20; h=20 }
)
$decoyState = [pscustomobject]@{
  state='list'; window=0; stats=$listFixture1.stats; nodes=@($listFixture1.nodes) + $classificationDecoys
}
$decoyOutcome = Assert-ReceiptListParity $decoyState $policy 'table-header-data-gates'
Assert-True ($decoyOutcome.json -ceq $listFixture1Outcome.json) `
  'Tabellen-, Header-, DataItem- oder Y-Grenzen veraendern die Projektion.'

$caseTypeState = $listFixture1 | ConvertTo-Json -Depth 12 | ConvertFrom-Json
foreach ($node in @($caseTypeState.nodes)) {
  if ([string]$node.type -in @('Table','HeaderItem','DataItem','Edit')) {
    $node.type = ([string]$node.type).ToLowerInvariant()
  }
}
$null = Assert-ReceiptListParity $caseTypeState $policy 'case-insensitive-control-types'

$random = [Random]::new(31001)
for ($shuffleIndex = 0; $shuffleIndex -lt 8; $shuffleIndex++) {
  $nodes = New-Object System.Collections.ArrayList
  foreach ($node in $listFixture1.nodes) { $null = $nodes.Add($node) }
  for ($left = $nodes.Count - 1; $left -gt 0; $left--) {
    $right = $random.Next(0, $left + 1)
    $swap = $nodes[$left]; $nodes[$left] = $nodes[$right]; $nodes[$right] = $swap
  }
  $shuffledState = [pscustomobject]@{ state='list'; window=0; nodes=[object[]]$nodes; stats=$listFixture1.stats }
  $shuffledOutcome = Assert-ReceiptListParity $shuffledState $policy "list-shuffle-$shuffleIndex"
  Assert-True ($shuffledOutcome.json -ceq $listFixture1Outcome.json) `
    "Eindeutige Listenprojektion driftet nach Shuffle $shuffleIndex."
}

# ScriptProperty-Zugriffe begrenzen das beobachtbare Node-Property-Arbeitsvolumen,
# ohne eine konkrete Collection- oder Indeximplementierung festzuschreiben.
$countedListNodes = New-Object System.Collections.ArrayList
foreach ($node in $listFixture30.nodes) {
  $counted = [pscustomobject]@{ aidValue=[string]$node.aid }
  foreach ($property in @($node.PSObject.Properties | Where-Object { $_.Name -cne 'aid' })) {
    $counted | Add-Member -NotePropertyName $property.Name -NotePropertyValue $property.Value
  }
  $counted | Add-Member -MemberType ScriptProperty -Name aid -Value {
    $script:ReceiptListAidReads++
    [string]$this.aidValue
  }
  $null = $countedListNodes.Add($counted)
}
$countedListState = [pscustomobject]@{
  state='list'; window=0; nodes=[object[]]$countedListNodes; stats=$listFixture30.stats
}
$legacyList30 = Invoke-ReceiptListOutcome 'Get-LegacySSEReceiptManagerListProjection' $listFixture30 $policy
$script:ReceiptListAidReads = 0
$indexedCounted30 = Get-SSEReceiptManagerListProjection $countedListState $policy
$indexedListAidReads = [int]$script:ReceiptListAidReads
Assert-True ($legacyList30.ok -and
  (($indexedCounted30 | ConvertTo-Json -Depth 12 -Compress) -ceq $legacyList30.json)) `
  'Der lineare Listen-Zugriffsguard veraendert Projektion oder Fingerprint.'
Assert-True ($indexedListAidReads -le (2 * $countedListNodes.Count)) `
  "Beleglisten-Klassifikation liest aid nicht linear ($indexedListAidReads Zugriffe fuer $($countedListNodes.Count) Knoten)."

if ($env:SSE_RECEIPT_LIST_BENCHMARK -eq '1') {
  $benchmarkListState = New-ReceiptListFixture $policy 800 30
  $benchmarkCommands = @(
    'Get-LegacySSEReceiptManagerListProjection',
    'Get-SSEReceiptManagerListProjection'
  )
  $benchmarkSamples = New-Object 'System.Collections.Generic.Dictionary[string,object]' ([StringComparer]::Ordinal)
  foreach ($commandName in $benchmarkCommands) {
    $benchmarkSamples.Add($commandName, (New-Object System.Collections.ArrayList))
    for ($warmup = 0; $warmup -lt 3; $warmup++) {
      $null = & $commandName $benchmarkListState $policy
    }
  }
  for ($sampleIndex = 0; $sampleIndex -lt 31; $sampleIndex++) {
    $sampleCommands = $(if (($sampleIndex % 2) -eq 0) {
      $benchmarkCommands
    } else { @($benchmarkCommands[1],$benchmarkCommands[0]) })
    foreach ($commandName in $sampleCommands) {
      $watch = [Diagnostics.Stopwatch]::StartNew()
      $null = & $commandName $benchmarkListState $policy
      $watch.Stop()
      $null = ([Collections.ArrayList]$benchmarkSamples[$commandName]).Add($watch.Elapsed.TotalMilliseconds)
    }
  }
  foreach ($commandName in $benchmarkCommands) {
    $ordered = @(([Collections.ArrayList]$benchmarkSamples[$commandName]) | Sort-Object)
    $p50 = $ordered[[int]([Math]::Ceiling($ordered.Count * 0.50) - 1)]
    $p95 = $ordered[[int]([Math]::Ceiling($ordered.Count * 0.95) - 1)]
    Write-Output ("RECEIPT_LIST_BENCH {0} p50={1:N3}ms p95={2:N3}ms n={3}" -f `
      $commandName,$p50,$p95,$ordered.Count)
  }
}

$projectionStart = $worker.IndexOf('function Get-SSEReceiptManagerListProjection(')
$projectionEnd = $worker.IndexOf('function Resolve-SSEReceiptManagerVisibleRowTarget(', $projectionStart)
Assert-True ($projectionStart -ge 0 -and $projectionEnd -gt $projectionStart) 'BelegManager-Listenprojektion ist nicht eindeutig abgrenzbar.'
$projectionBlock = $worker.Substring($projectionStart, $projectionEnd - $projectionStart)
foreach ($required in @(
  '[Windows.Automation.GridPattern]::Pattern',
  '$gridRowCount -eq $count',
  '$filterText.Length -gt 0',
  '$projectionExpectedCount = $gridRowCount',
  '$grid.GetItem($gridRow, $gridColumn)',
  '$gridProjectionComplete'
)) {
  Assert-True ($projectionBlock.Contains($required)) "BelegManager-Listenprojektion enthaelt den Virtualisierungs-Guard '$required' nicht."
}
foreach ($forbidden in @('SetScrollPercent(', 'ScrollIntoView(', 'Click-VerifiedPoint')) {
  Assert-True (-not $projectionBlock.Contains($forbidden)) "BelegManager-Gridprojektion ist nicht rein lesend: '$forbidden'."
}

$listReadStart = $worker.IndexOf("  'receipt_manager_list' {")
$listReadEnd = $worker.IndexOf("  'receipt_manager_read' {", $listReadStart)
Assert-True ($listReadStart -ge 0 -and $listReadEnd -gt $listReadStart) 'receipt_manager_list-Operationsblock ist nicht eindeutig abgrenzbar.'
$listReadBlock = $worker.Substring($listReadStart, $listReadEnd - $listReadStart)
foreach ($required in @('Get-SSEReceiptManagerListProjection','rowsComplete','physicalInputUsed=$false')) {
  Assert-True ($listReadBlock.Contains($required)) "receipt_manager_list enthaelt den Guard '$required' nicht."
}
foreach ($forbidden in @('Click-VerifiedPoint','SendKeys','Invoke-DialogButtonInfo')) {
  Assert-True (-not $listReadBlock.Contains($forbidden)) "receipt_manager_list ist nicht rein lesend: '$forbidden'."
}

$receiptReadStart = $listReadEnd
$receiptReadEnd = $worker.IndexOf("  'receipt_manager_update' {", $receiptReadStart)
Assert-True ($receiptReadStart -ge 0 -and $receiptReadEnd -gt $receiptReadStart) 'receipt_manager_read-Operationsblock ist nicht eindeutig abgrenzbar.'
$receiptReadBlock = $worker.Substring($receiptReadStart, $receiptReadEnd - $receiptReadStart)
Assert-True ($receiptReadBlock.Contains('Get-SSEReceiptManagerState $toolHwnd $policy -WithValues')) 'receipt_manager_read muss sichtbare Detailwerte und ReadOnly-Zustaende mit ValuePattern lesen.'
Assert-True ($receiptReadBlock.Contains('$expectedSemanticRows')) 'receipt_manager_read muss nach dem Schliessen Runtime-ID-Drift ueber fachliche Zeilenfingerprints tolerieren.'
Assert-True ($receiptReadBlock.Contains('| Sort-Object')) 'receipt_manager_read muss eine reine Qt-Neusortierung als inhaltlich unveraendertes Multiset behandeln.'
Assert-True ($receiptReadBlock.Contains('$semanticRowAfterMatches.Count -eq 1')) 'receipt_manager_read muss die Zielzeile nach einer Qt-Neusortierung ueber die exakte fachliche Identitaet rebound binden.'
Assert-True ($receiptReadBlock.Contains('$detailIdentityMatchesTarget')) 'receipt_manager_read darf Detailwerte nur fuer exakt denselben Titel und dieselbe Belegnummer bestaetigen.'
Assert-True ($receiptReadBlock.Contains('-not [string]$rowBefore.documentNumber')) 'Eine im Grid nachweislich nicht exponierte Belegnummer darf die exakte Titel-/Zeilenbindung nicht kuenstlich stale machen.'
Assert-True ($receiptReadBlock.Contains('Resolve-SSEReceiptManagerVisibleRowTarget')) 'receipt_manager_read muss virtualisierte Offscreen-Belege vor dem Klick sicher sichtbar binden.'
Assert-True ($receiptReadBlock.Contains("method='already-open-detail'")) 'receipt_manager_read muss eine exakt gebundene bereits offene Detailansicht ohne erneuten Zeilenklick lesen.'
$freshRead = $receiptReadBlock.IndexOf('$detailState = Get-SSEReceiptManagerState $toolHwnd $policy -WithValues')
$listGuard = $receiptReadBlock.IndexOf('[string]$detailList.listFingerprint -cne $expectedListFingerprint')
$rowBinding = $receiptReadBlock.IndexOf('$toolHwnd $detailState $detailList $rows[0] $policy')
Assert-True ($freshRead -ge 0 -and $freshRead -lt $listGuard -and $listGuard -lt $rowBinding) 'Der letzte vollstaendige Snapshot muss vor jeder Zeilenbindung den Listenfingerprint erneut bestaetigen.'

$updateStart = $receiptReadEnd
$updateEnd = $worker.IndexOf("  'receipt_manager_import' {", $updateStart)
Assert-True ($updateStart -ge 0 -and $updateEnd -gt $updateStart) 'receipt_manager_update-Operationsblock ist nicht eindeutig abgrenzbar.'
$updateBlock = $worker.Substring($updateStart, $updateEnd - $updateStart)
Assert-True ($updateBlock.Contains("[string]`$transaction.name -ceq 'vatRate'")) 'USt-Feld muss eine eigene typisierte Auswahl verwenden.'
Assert-True ($updateBlock.Contains('Set-SSEReceiptManagerVatRateSelection')) 'USt-Feld muss ueber die profilierte ComboBox-Option statt freien Text gesetzt werden.'
Assert-True ($updateBlock.Contains("Resolve-SSEReceiptManagerEditableFieldNode `$vatState `$policy 'vatRate'")) 'USt-Feld muss vor der Auswahl aus einem frischen Zustandsbaum aufgeloest werden.'

$visibleRowStart = $worker.IndexOf('function Resolve-SSEReceiptManagerVisibleRowTarget(')
$visibleRowEnd = $worker.IndexOf('function Get-SSEReceiptManagerDetailProjection(', $visibleRowStart)
Assert-True ($visibleRowStart -ge 0 -and $visibleRowEnd -gt $visibleRowStart) 'Offscreen-Belegbindung ist nicht eindeutig abgrenzbar.'
$visibleRowBlock = $worker.Substring($visibleRowStart, $visibleRowEnd - $visibleRowStart)
foreach ($required in @(
  '[Windows.Automation.GridPattern]::Pattern',
  '[Windows.Automation.ScrollItemPattern]::Pattern',
  '[Windows.Automation.SelectionItemPattern]::Pattern',
  '[Windows.Automation.SelectionPattern]::Pattern',
  'Current.IsSelected',
  '$postClickSelectionObject',
  'Current.CanSelectMultiple',
  '$preparationClickBinding = Click-VerifiedPoint',
  'detailOpened=$true',
  '$projectedSelectedRows.Count -ne 1',
  '$AE::FromPoint',
  '[SW]::WindowFromPoint($point)',
  '[SW]::mouse_event(0x0800',
  'Get-SSEPointObstruction $ToolHwnd',
  '$expectedRowsJson',
  '$expectedTargetCellsJson',
  'Get-LiveElement $ToolHwnd ([string]$Row.rowRid)',
  'Get-SSEReceiptManagerStableCellNames',
  'Test-SSEPointElementWithinExactReceiptTitle',
  '([string]$rowNow[0].rowRid)',
  "`$scrollMethod = 'verified-wheel'"
)) {
  Assert-True ($visibleRowBlock.Contains($required)) "Offscreen-Belegbindung fehlt der Guard '$required'."
}

foreach ($required in @(
  "Arg `$a 'acknowledgeUpdate'",
  'rowFingerprint',
  'expectedListFingerprint',
  'expectedDetailFingerprint',
  'Resolve-SSEReceiptManagerEditableFieldNode',
  'Get-SSEReceiptManagerBoundFieldObservation',
  'Wait-SSEReceiptManagerLiveFieldValue',
  'Commit-TrackedValue',
  'Click-VerifiedPoint',
  'Close-SSEReceiptManagerDetailView',
  'Get-SSEReceiptManagerDetailIdentityTitle',
  '$titleIdentityMatchCount -eq 1',
  '-not $documentNumberCellIndices.Count',
  'rollbackEntries',
  'offeneBedingungen=@($openConditions)',
  'otherRowsUnchanged',
  'dirtyStateUnchanged'
)) {
  Assert-True ($updateBlock.Contains($required)) "receipt_manager_update enthaelt den Guard '$required' nicht."
}
foreach ($forbidden in @("Arg `$a 'name'", "Arg `$a 'aid'", "Arg `$a 'rid'", "Arg `$a 'x'", "Arg `$a 'y'")) {
  Assert-True (-not $updateBlock.Contains($forbidden)) "receipt_manager_update akzeptiert den freien Selektor '$forbidden'."
}
$missingGridNumberFallback = $updateBlock.IndexOf(
  'if ([bool]$finalList.rowsComplete -and $titleIdentityMatchCount -eq 1 -and')
Assert-True ($missingGridNumberFallback -ge 0) 'Titelgebundener Listen-Rebind fehlt.'
$identityBudgetCheck = $updateBlock.IndexOf(
  'if (-not $detailClose -or $remainingIdentity -le 0) { break }', $missingGridNumberFallback)
Assert-True ($identityBudgetCheck -gt $missingGridNumberFallback) 'Gebundenes monotones Zeitbudget muss vor dem Repoll geprueft werden.'
$identityRepoll = $updateBlock.IndexOf(
  '$finalState = Get-SSEReceiptManagerState $toolHwnd $policy', $identityBudgetCheck)
Assert-True ($missingGridNumberFallback -ge 0 -and
  $identityBudgetCheck -gt $missingGridNumberFallback -and $identityRepoll -gt $identityBudgetCheck) `
  'Eine vollstaendige, eindeutig titelgebundene Liste ohne exponierte Belegnummer muss vor Deadline und Vollbaum-Repoll rebound werden.'
$updateOnlyEnd = $worker.IndexOf("  'receipt_manager_classification_options' {", $updateStart)
$updateOnlyBlock = $worker.Substring($updateStart, $updateOnlyEnd - $updateStart)
Assert-True (
  ($updateOnlyBlock.Split(@('Get-SSEReceiptManagerState $toolHwnd $policy -WithValues'), [StringSplitOptions]::None).Count - 1) -eq 5
) 'receipt_manager_update darf Vollbaum-Readbacks nur fuer Ausgangsbindung, typisierte USt-Auswahl/Rollback, Detailbindung und Abschlusszustand verwenden.'

$start = $worker.IndexOf("  'receipt_manager_action' {")
$end = $worker.IndexOf("  'ui_state' {", $start)
Assert-True ($start -ge 0 -and $end -gt $start) 'receipt_manager_action-Operationsblock ist nicht eindeutig abgrenzbar.'
$block = $worker.Substring($start, $end - $start)
foreach ($required in @(
  'Resolve-SSEMainWindowDescriptor',
  "Resolve-SSEToolWindowHandle 'receiptManager'",
  'Get-SSEReceiptManagerState',
  'Get-DialogInventory',
  'Test-Versand',
  'Get-LiveElement $toolHwnd $freshMatches[0].rid',
  'Click-VerifiedPoint $toolHwnd $freshTarget $inputTick -RequireForeground',
  'windowSetUnchanged',
  'dirtyStateUnchanged',
  "kind='postcondition-failed'",
  'keine Wiederholung'
)) {
  Assert-True ($block.Contains($required)) "receipt_manager_action enthaelt den Guard '$required' nicht."
}
foreach ($forbidden in @("Arg `$a 'name'", "Arg `$a 'aid'", "Arg `$a 'rid'", "Arg `$a 'x'", "Arg `$a 'y'")) {
  Assert-True (-not $block.Contains($forbidden)) "receipt_manager_action akzeptiert den freien Selektor '$forbidden'."
}

$importStart = $worker.IndexOf("  'receipt_manager_import' {")
$deleteStart = $worker.IndexOf("  'receipt_manager_delete' {", $importStart)
Assert-True ($importStart -ge 0 -and $deleteStart -gt $importStart) 'Import- und Loeschoperation sind nicht eindeutig angeordnet.'
$importBlock = $worker.Substring($importStart, $deleteStart - $importStart)
foreach ($required in @(
  "Arg `$a 'acknowledgeImport'",
  'expectedListFingerprint',
  'expectedCountBefore',
  'supportedExtensions',
  'Test-SSEReceiptManagerPdfHeader',
  "'unsupported-format'",
  'draftCount',
  'Get-SSEWindowRegionPixelFingerprint',
  'Invoke-SSEReceiptManagerOpenFileDialog',
  'sourceHashStable',
  'previewChanged',
  'cleanupRequired=$true',
  'NICHT wiederholen'
)) {
  Assert-True ($importBlock.Contains($required)) "receipt_manager_import enthaelt den Guard '$required' nicht."
}
Assert-True ($importBlock.IndexOf('supportedExtensions') -lt $importBlock.IndexOf('Resolve-SSEMainWindowDescriptor')) 'Nicht unterstuetzte Belegformate muessen vor jeder UI-Bindung abgewiesen werden.'
foreach ($forbidden in @("Arg `$a 'name'", "Arg `$a 'aid'", "Arg `$a 'rid'", "Arg `$a 'x'", "Arg `$a 'y'")) {
  Assert-True (-not $importBlock.Contains($forbidden)) "receipt_manager_import akzeptiert den freien Selektor '$forbidden'."
}
Assert-True (-not $importBlock.Contains('$oldRowIds')) 'Belegimport darf neue Entwuerfe nicht ueber fluechtige UIA-Runtime-IDs erkennen.'
Assert-True ($importBlock.Contains('$createdRows = @($createdList.rows | Where-Object { [bool]$_.draft })')) 'Belegimport muss den nach der entwurfsfreien Vorbedingung eindeutigen neuen Entwurf binden.'
Assert-True ($importBlock.Contains('$afterCreatedRows = @($listAfter.rows | Where-Object { [bool]$_.draft })')) 'Belegimport muss den Entwurf nach der Dateiauswahl erneut semantisch binden.'
Assert-True ($importBlock.Contains('$oldContentFingerprints | Sort-Object | ConvertTo-Json -Compress')) 'Belegimport muss bestehende Inhalte als exaktes Multiset statt in fluechtiger visueller Reihenfolge vergleichen.'

$classificationToggleStart = $worker.IndexOf('function Get-SSEReceiptManagerClassificationToggleElement(')
$classificationToggleEnd = $worker.IndexOf('function Close-SSEReceiptManagerClassificationDialog(', $classificationToggleStart)
Assert-True ($classificationToggleStart -ge 0 -and $classificationToggleEnd -gt $classificationToggleStart) 'Kategorien-Toggle-Bindung ist nicht eindeutig abgrenzbar.'
$classificationToggleBlock = $worker.Substring($classificationToggleStart, $classificationToggleEnd - $classificationToggleStart)
foreach ($required in @(
  'ScrollItemPattern',
  'ScrollPattern',
  '$outsideTable',
  '$cellY -ge ([double]$tableRect.Y + [double]$tableRect.Height)',
  '[SW]::WindowFromPoint($point)',
  '[SW]::mouse_event(0x0800',
  'ist verdeckt; die Auswahltabelle wurde nicht gerollt'
)) {
  Assert-True ($classificationToggleBlock.Contains($required)) "Kategorien-Toggle fehlt der Sichtbarkeits-/Scroll-Guard '$required'."
}

Assert-True (@($policy.linkValueTransferDialog.fingerprints).Count -eq 3) 'Die drei live gemessenen Belegwerte-Dialogvarianten fehlen im Profil.'
Assert-True (-not @($policy.linkValueTransferDialog.fingerprints | Where-Object {
  [string]$_ -notmatch '^[A-Fa-f0-9]{64}$'
}).Count) 'Belegwerte-Dialogvarianten enthalten keinen gueltigen Fingerprintvertrag.'
Assert-True ($worker.Contains('[string]$descriptor.fingerprint -cnotin $acceptedTransferFingerprints')) 'Link-Operation akzeptiert die profilierten Belegwerte-Dialogvarianten nicht fail-closed.'
$linkStart = $worker.IndexOf("  'receipt_manager_link' {")
$linkEnd = $worker.IndexOf("  'receipt_manager_import' {", $linkStart)
Assert-True ($linkStart -ge 0 -and $linkEnd -gt $linkStart) 'Link-Operation ist nicht eindeutig abgrenzbar.'
$linkBlock = $worker.Substring($linkStart, $linkEnd - $linkStart)
foreach ($required in @(
  '$linkItems.Count -gt 20',
  'expectedDocumentNumber',
  '$projectionsBefore.Add',
  '$setListSearch',
  '$cancelStagedMode',
  '[Windows.Automation.ValuePattern]::Pattern',
  'Commit-TrackedValue $modeBefore.hwnd $searchNodes[0]',
  'Get-SSEReceiptManagerState $modeBefore.hwnd $policy -WithValues',
  'Vollstaendige Belegliste kehrte nach dem Batch nicht exakt',
  '[Windows.Automation.InvokePattern]::Pattern',
  "method='invoke-pattern'",
  'Select-Object -Unique',
  'foreach ($itemIndex in $changes)',
  '[Windows.Automation.ScrollItemPattern]::Pattern',
  '[Windows.Automation.ScrollPattern]::Pattern',
  'SetScrollPercent(',
  'ScrollIntoView()',
  "[Windows.Forms.SendKeys]::SendWait('^{HOME}')",
  "'{PGDN}'",
  "'{PGUP}'",
  '[Windows.Automation.SelectionItemPattern]::Pattern',
  '$selectedTogglePoint',
  '$focusCandidates',
  'fuer den begrenzten Tastatur-Fokus',
  '$previousExpectedCount',
  '$actualStartText',
  "gelesen '`$actualStartText'",
  '$retryClick = Click-VerifiedPoint',
  '$projectionBefore = & $readMode $stagedMode $item',
  '$applyClick = & $closeMode',
  '$projectionsAfter.Add',
  "'ambiguous'",
  'changedCount=$changes.Count'
)) {
  Assert-True ($linkBlock.Contains($required)) "receipt_manager_link enthaelt den Batch-Guard '$required' nicht."
}
Assert-True (-not $linkBlock.Contains("Arg `$a 'force'")) 'Mehrdeutige Belegtitel duerfen nicht mit force umgangen werden.'
Assert-True (($linkBlock.Split(@('$applyClick = & $closeMode'), [StringSplitOptions]::None).Count - 1) -eq 1) 'Batch-Link darf nur einmal Uebernehmen ausloesen.'
Assert-True (($linkBlock.Split(@('$modeAfter = & $openMode'), [StringSplitOptions]::None).Count - 1) -eq 1) 'Batch-Link darf nur einen Persistenz-Readback-Zyklus oeffnen.'
$dialogImportStart = $worker.IndexOf('function Invoke-SSEReceiptManagerOpenFileDialog(')
$dialogImportEnd = $worker.IndexOf('function Resolve-SSEPageObject(', $dialogImportStart)
Assert-True ($dialogImportStart -ge 0 -and $dialogImportEnd -gt $dialogImportStart) 'Gebundener Belegimport-Dialogweg ist nicht eindeutig abgrenzbar.'
$dialogImportBlock = $worker.Substring($dialogImportStart, $dialogImportEnd - $dialogImportStart)
Assert-True ($dialogImportBlock.Contains('Resolve-SSEDialogFieldHandle $dialogHwnd $field')) 'Belegimport muss das native Dateiname-Control binden.'
Assert-True ($dialogImportBlock.Contains("Set-SSEDialogFieldText `$dialogHwnd `$fieldHandle `$field `$Path 'Dateiname-Feld'")) 'Belegimport muss den gemeinsamen Unicode- und Readback-gesicherten Dialogfeldweg verwenden.'
Assert-True ($dialogImportBlock.Contains('dialogProfileFingerprintMatched=$profileFingerprintMatched')) 'Belegimport muss generische Windows-Dialogdrift im Readback ausweisen.'
Assert-True (-not $dialogImportBlock.Contains("Fail 'Belegimport-Dialog stimmt nicht mit dem gemessenen Fingerprint ueberein")) 'Ordnerabhaengige Windows-Dialogdrift darf einen strukturell exakt gebundenen Import nicht technisch sperren.'
Assert-True ($dialogImportBlock.Contains('TryGetCurrentPattern([Windows.Automation.InvokePattern]::Pattern')) 'Der native Oeffnen-Schalter muss vor dem physischen Fallback per InvokePattern bedient werden.'
Assert-True ($dialogImportBlock.Contains('[SW]::GetDlgItem($dialogHwnd, 1)')) 'Der native Oeffnen-Fallback muss exakt an Control-ID 1 gebunden sein.'
Assert-True ($dialogImportBlock.Contains('0x00F5')) 'Der geometrisch und textuell verifizierte native Oeffnen-Fallback muss BM_CLICK verwenden.'
Assert-True (-not $dialogImportBlock.Contains('Click-VerifiedPoint $dialogHwnd $openButtons[0]')) 'Der Windows-Hit-Test darf den nativen Oeffnen-Schalter nicht erneut gegen das darunterliegende Qt-Fenster verwerfen.'
Assert-True (-not $dialogImportBlock.Contains("SendKeys]::SendWait('^a')") -and -not $dialogImportBlock.Contains('keybd_event(0x41')) 'Belegimport darf Ctrl+A nicht zum Leeren des nativen Dateiname-Felds verwenden.'
Assert-True (-not $dialogImportBlock.Contains('ConvertTo-SendKeysLiteral $Path')) 'Belegimport darf den Dateipfad nicht vom aktiven Tastaturlayout abhaengig eingeben.'

$readStart = $worker.IndexOf("  'receipt_manager_read' {")
$updateStart = $worker.IndexOf("  'receipt_manager_update' {", $readStart)
Assert-True ($readStart -ge 0 -and $updateStart -gt $readStart) 'Beleglesung ist nicht eindeutig abgrenzbar.'
$readBlock = $worker.Substring($readStart, $updateStart - $readStart)
Assert-True ($readBlock.Contains('row=$semanticRowAfterMatches[0]')) 'Beleglesung muss die semantisch reboundene post-selection Zeilenbindung zurueckgeben.'
Assert-True ($readBlock.Contains('$policy.controls.detailClose')) 'Beleglesung muss die Detailansicht ueber den profilierten Schalter wieder schliessen.'
Assert-True ($readBlock.Contains('[bool]$listAfter.rowsComplete')) 'Beleglesung muss vor dem Rueckgabebinding die vollstaendige Tabellenprojektion wiederherstellen.'
Assert-True ($readBlock.Contains('($actualSemanticRows | ConvertTo-Json -Compress) -ceq')) 'Beleglesung muss nach dem Schliessen der Details das fachliche Listen-Multiset beweisen.'
Assert-True ($readBlock.Contains('$semanticRowAfterMatches.Count -eq 1')) 'Beleglesung muss nach dem Schliessen weiterhin exakt dieselbe fachliche Zielzeile binden.'
Assert-True ($readBlock.Contains('offeneBedingungen=@($openConditions)')) 'Beleglesung muss gerissene Sammelpostconditions einzeln und wertfrei diagnostizieren.'

$actionStart = $worker.IndexOf("  'receipt_manager_action' {", $deleteStart)
Assert-True ($deleteStart -ge 0 -and $actionStart -gt $deleteStart) 'Loeschoperation ist nicht eindeutig abgrenzbar.'
$deleteBlock = $worker.Substring($deleteStart, $actionStart - $deleteStart)
foreach ($required in @(
  "Arg `$a 'acknowledgeDelete'",
  'rowFingerprint',
  'expectedListFingerprint',
  'expectedCountBefore',
  'deleteConfirmation.fingerprint',
  'Invoke-DialogButtonInfo',
  'remainingRowsUnchanged',
  'Resolve-SSEReceiptManagerVisibleRowTarget',
  '$visibleTarget.detailOpened',
  'NICHT wiederholen'
)) {
  Assert-True ($deleteBlock.Contains($required)) "receipt_manager_delete enthaelt den Guard '$required' nicht."
}
foreach ($forbidden in @("Arg `$a 'name'", "Arg `$a 'aid'", "Arg `$a 'x'", "Arg `$a 'y'")) {
  Assert-True (-not $deleteBlock.Contains($forbidden)) "receipt_manager_delete akzeptiert den freien Selektor '$forbidden'."
}

Write-Output 'BelegManager: focusless Liste aktiv; neun historische Vordergrundpfade vor Dispatcher und UI blockiert.'

# Menue-Lesungen duerfen nie mit einer stillen Teilliste erfolgreich enden.
# Die echten Funktionen laufen hier mit getrennten Wurzel-/Popup-Beobachtungen.
Add-Type -AssemblyName UIAutomationClient, UIAutomationTypes
Invoke-Expression (Get-WorkerFunctionText 'Read-SSEOpenMenuEntries')
Invoke-Expression (Get-WorkerFunctionText 'Read-SSEMenuTree')
function Fail { param($message,$kind) throw $kind }
function Test-Versand { param($name) $name -ceq 'ELSTER' }
function Test-SSEDestructiveAction { param($name) $false }
function ConvertTo-MenuLabel { param($name) $name }
function Get-SSEMenuPopupWindows {
  param($targetPid)
  if ($script:menuPopupVisible) { [pscustomobject]@{hwnd=22;cls='Popup'} }
}
function Walk-Tree {
  param($window,$maxNodes,$maxDepth)
  if ([int64]$window -eq 11) { return $script:menuRoot }
  if ($script:menuMode -ceq 'read-failed') { throw 'Unreadable popup' }
  [pscustomobject]@{
    stats=[pscustomobject]@{truncated=($script:menuMode -ceq 'popup-truncated');err=0}
    nodes=$(if ($script:menuMode -ceq 'empty') { @() } else {
      @([pscustomobject]@{type='MenuItem';name='Sichern';rid='save';on=$true})
    })
  }
}
$script:menuPattern = [pscustomobject]@{expands=0;collapses=0}
$script:menuPattern | Add-Member ScriptMethod Expand { $this.expands++; $script:menuPopupVisible=$true }
$script:menuPattern | Add-Member ScriptMethod Collapse { $this.collapses++; $script:menuPopupVisible=$false }
$script:menuElement = [pscustomobject]@{}
$script:menuElement | Add-Member ScriptMethod TryGetCurrentPattern {param($key,$pattern) $pattern.Value=$script:menuPattern; $true}
function Get-LiveElement { param($window,$rid) $script:menuElement }
function Wait-SSEMenuPopup {
  param($pattern,$targetPid,$opened,$timeoutMs)
  if ($opened) { return $script:menuMode -cne 'open-unconfirmed' }
  $script:menuMode -cne 'close-unconfirmed'
}
$script:menuRoot = [pscustomobject]@{
  stats=[pscustomobject]@{truncated=$false;err=0}
  nodes=@(
    [pscustomobject]@{type='MenuBar';name='';p=-1;x=0}
    [pscustomobject]@{type='MenuItem';name='Datei';p=0;x=1;rid='file'}
    [pscustomobject]@{type='MenuItem';name='ELSTER';p=0;x=2;rid='elster'}
  )
}
$script:menuMode='complete'; $script:menuPopupVisible=$false
$completeMenus = @(Read-SSEMenuTree ([IntPtr]11) 42)
Assert-True ($completeMenus.Count -eq 2 -and $completeMenus[0].anzahl -eq 1 -and
  $completeMenus[1].gesperrt -and $script:menuPattern.expands -eq 1 -and $script:menuPattern.collapses -eq 1) `
  'Vollstaendiges Menue oder gesperrter Uebermittlungsweg wurde falsch gelesen.'
foreach ($case in @(
  [pscustomobject]@{mode='open-unconfirmed';opens=1}
  [pscustomobject]@{mode='read-failed';opens=1}
  [pscustomobject]@{mode='popup-truncated';opens=1}
  [pscustomobject]@{mode='empty';opens=1}
  [pscustomobject]@{mode='close-unconfirmed';opens=1}
  [pscustomobject]@{mode='root-truncated';opens=0}
)) {
  $mode=$case.mode
  $script:menuMode=$mode; $script:menuPopupVisible=$false
  $script:menuPattern.expands=0; $script:menuPattern.collapses=0
  $script:menuRoot.stats.truncated=$mode -ceq 'root-truncated'
  $failed=$false
  try { $null = Read-SSEMenuTree ([IntPtr]11) 42 } catch { $failed=$true }
  Assert-True $failed "Unvollstaendige Menue-Beobachtung '$mode' lieferte Erfolg."
  $expectedOpens = $case.opens
  Assert-True ($script:menuPattern.expands -eq $expectedOpens -and $script:menuPattern.collapses -eq $expectedOpens -and
    -not $script:menuPopupVisible) "Menue '$mode' wurde im Fehlerfall nicht genau einmal geschlossen."
}
Write-Output 'Menue: nur vollstaendige Lesung, bestaetigtes Oeffnen und Zuklappen im Fehlerfall - bestanden'

# Bedingter Import: echte Dialog- und vollstaendige Nachbeobachtung.
function Assert-ImportWait([bool]$Condition, [string]$Message) {
  if (-not $Condition) { throw $Message }
}
Add-Type -TypeDefinition @'
namespace ReceiptImportWaitContract {
 public sealed class Clock {
  public static long Now;
  public static readonly System.Collections.Generic.List<int> Sleeps = new System.Collections.Generic.List<int>();
  private long started;
  public static Clock StartNew() { return new Clock { started = Now }; }
  public long ElapsedMilliseconds { get { return Now - started; } }
  public static void Sleep(int milliseconds) { Sleeps.Add(milliseconds); Now += milliseconds; }
  public static void Reset() { Now = 0; Sleeps.Clear(); }
 }
 public static class WindowSystem {
  public static bool[] Observations;
  public static int Reads;
  public static long LastHandle;
  public static bool Fail;
  public static int ReadDelay;
  public static int CloseAt = -1;
  public static bool IsWindow(System.IntPtr handle) {
   LastHandle = handle.ToInt64();
   if (Fail) throw new System.InvalidOperationException("Unreadable window");
   Clock.Now += ReadDelay;
   int index = Reads++;
   if (CloseAt >= 0) return Clock.Now < CloseAt;
   return Observations[System.Math.Min(index, Observations.Length - 1)];
  }
 }
}
'@
$definition = @($ast.FindAll({ param($node)
  $node -is [Management.Automation.Language.FunctionDefinitionAst] -and
  $node.Name -ceq 'Wait-SSEReceiptImportDialogClosed'
}, $true))
Assert-ImportWait ($definition.Count -eq 1) 'Import dialog wait must be uniquely defined.'
# Nur Uhr, Schlafen und native Fensterabfrage ersetzen; der echte Warteablauf
# bleibt erhalten und haengt nicht von der Auslastung des Testrechners ab.
$dialogWait = $definition[0].Extent.Text
Assert-ImportWait ([regex]::Matches($dialogWait, [regex]::Escape('[Diagnostics.Stopwatch]::StartNew()')).Count -eq 1) 'Dialog wait clock boundary changed.'
Assert-ImportWait ([regex]::Matches($dialogWait, 'Start-Sleep -Milliseconds').Count -eq 1) 'Dialog wait sleep boundary changed.'
function Wait-ReceiptImportClock([int]$Milliseconds) {
  [ReceiptImportWaitContract.Clock]::Sleep($Milliseconds)
}
$dialogWait = $dialogWait.Replace('[SW]', '[ReceiptImportWaitContract.WindowSystem]').
  Replace('[Diagnostics.Stopwatch]', '[ReceiptImportWaitContract.Clock]').
  Replace('Start-Sleep -Milliseconds', 'Wait-ReceiptImportClock -Milliseconds')
Invoke-Expression $dialogWait
foreach ($case in @(
  [pscustomobject]@{ values=@($false); expected=$true; reads=1; delay=0; budget=150; elapsed=0; sleeps='' }
  [pscustomobject]@{ values=@($true,$true,$false); expected=$true; reads=3; delay=0; budget=150; elapsed=100; sleeps='50,50' }
  [pscustomobject]@{ values=@($true); expected=$false; reads=4; delay=0; budget=150; elapsed=150; sleeps='50,50,50' }
  [pscustomobject]@{ values=@($true,$true,$false); expected=$false; reads=1; delay=151; budget=150; elapsed=151; sleeps='' }
  [pscustomobject]@{ values=@($false); expected=$true; reads=1; delay=0; budget=0; elapsed=0; sleeps='' }
  [pscustomobject]@{ values=@($true); expected=$false; reads=1; delay=0; budget=0; elapsed=0; sleeps='' }
)) {
  [ReceiptImportWaitContract.Clock]::Reset()
  [ReceiptImportWaitContract.WindowSystem]::Observations = [bool[]]$case.values
  [ReceiptImportWaitContract.WindowSystem]::Reads = 0
  [ReceiptImportWaitContract.WindowSystem]::ReadDelay = $case.delay
  $result = Wait-SSEReceiptImportDialogClosed ([IntPtr]4711) $case.budget
  Assert-ImportWait ($result -eq $case.expected) 'Wrong dialog close result.'
  Assert-ImportWait ([ReceiptImportWaitContract.WindowSystem]::LastHandle -eq 4711) 'Dialog wait lost its bound HWND.'
  Assert-ImportWait ([ReceiptImportWaitContract.WindowSystem]::Reads -eq $case.reads) 'Dialog wait observed the wrong number of windows.'
  Assert-ImportWait ([ReceiptImportWaitContract.Clock]::Now -eq $case.elapsed) 'Dialog wait lost or extended its deadline.'
  Assert-ImportWait (([ReceiptImportWaitContract.Clock]::Sleeps -join ',') -ceq $case.sleeps) 'Dialog wait did not use its remaining sleep budget.'
}
[ReceiptImportWaitContract.WindowSystem]::ReadDelay = 0
[ReceiptImportWaitContract.WindowSystem]::Fail = $true
$threw = $false
try { $null = Wait-SSEReceiptImportDialogClosed ([IntPtr]4711) 150 } catch { $threw = $true }
Assert-ImportWait $threw 'An unreadable dialog was treated as closed.'

$loops = @($ast.FindAll({ param($node)
  $node -is [Management.Automation.Language.DoWhileStatementAst] -and
  $node.Extent.Text.Contains('$previewChanged -and [bool]$listAfter.rowsComplete')
}, $true))
Assert-ImportWait ($loops.Count -eq 1) 'The complete import proof must be a single observation loop.'
$loop = $loops[0].Extent.Text
Assert-ImportWait (-not ($loop -match 'Click-VerifiedPoint|\.Invoke\(|Invoke-SSEReceiptManagerOpenFileDialog')) 'Import must not be retriggered while observing readiness.'
$start = $worker.IndexOf('    $settleBudget = [Math]::Max(0, $waitMs + 700 - $selection.dialogWaitMs)')
Assert-ImportWait ($start -ge 0 -and $start -lt $loops[0].Extent.StartOffset) 'Import must preserve the remaining combined wait budget.'
$observation = [scriptblock]::Create($worker.Substring($start, $loops[0].Extent.EndOffset - $start))
function New-ImportObservation([string]$Failure = '') {
  $rows = @([pscustomobject]@{draft=$true;contentFingerprint='NEW'}, [pscustomobject]@{draft=$false;contentFingerprint='OLD'})
  $item = [pscustomobject]@{
    nodes=@([pscustomobject]@{aid='control.attach';on=$true;x=1;y=1;w=100;h=100})
    list=[pscustomobject]@{rowsComplete=$true;count=2;rows=$rows}
    preview='AFTER';hash='HASH';blocking=$false;window='WINDOWS';dirty=$false
  }
  switch ($Failure) {
    'preview' { $item.preview = 'BEFORE' }
    'incomplete-list' { $item.list.rowsComplete = $false }
    'count' { $item.list.count = 1 }
    'draft' { $item.list.rows[0].draft = $false }
    'existing-row' { $item.list.rows[1].contentFingerprint = 'CHANGED' }
    'source-hash' { $item.hash = 'CHANGED' }
    'dialog' { $item.blocking = $true }
    'window-set' { $item.window = 'CHANGED' }
    'dirty-unknown' { $item.dirty = $null }
    'dirty-changed' { $item.dirty = $true }
  }
  $item
}
function Get-SSEReceiptManagerState {
  $script:currentObservation = $script:sequence[[Math]::Min($script:observationReads++, $script:sequence.Count - 1)]
  $script:currentObservation
}
function Get-SSEReceiptManagerListProjection { $script:currentObservation.list }
function Get-SSEReceiptManagerDetailProjection { @() }
function Get-SSEReceiptManagerDetailBindingFingerprint { 'DETAIL' }
function Get-SSEWindowRegionPixelFingerprint { $script:currentObservation.preview }
function Get-Sha256 { $script:currentObservation.hash }
function Get-DialogInventory {
  if ($script:currentObservation.blocking) { [pscustomobject]@{kind='native-dialog'} }
}
function Get-SSEReceiptManagerWindowSet { [pscustomobject]@{fingerprint=$script:currentObservation.window} }
function Get-DirtyStateFast { $script:currentObservation.dirty }
$selection = [pscustomobject]@{verified=$true;dialogClosed=$true;dialogWaitMs=500}
$waitMs = 500
$policy = [pscustomobject]@{controls=[pscustomobject]@{attachFile=[pscustomobject]@{automationIdSuffix='.attach'}}}
$toolHwnd = [IntPtr]4711; $mainHwnd = [IntPtr]4712; $targetPid = 42
$previewFingerprintBefore = 'BEFORE'; $path = 'bound.pdf'; $expectedHash = 'HASH'
$oldContentFingerprints = @('OLD'); $expectedCountBefore = 1
$windowSetBefore = [pscustomobject]@{fingerprint='WINDOWS'}; $dirtyBefore = $false
$script:sequence = @((New-ImportObservation 'preview'), (New-ImportObservation 'dialog'), (New-ImportObservation))
$script:observationReads = 0
. $observation
Assert-ImportWait ($verified -and $script:observationReads -ge 4) 'Import needs repeated complete proof after delayed readiness.'
foreach ($lateFailure in @('dialog','dirty-unknown','dirty-changed','count','existing-row')) {
  $script:sequence = @((New-ImportObservation), (New-ImportObservation $lateFailure))
  $script:observationReads = 0
  . $observation
  Assert-ImportWait (-not $verified -and $script:observationReads -gt 1) "A late '$lateFailure' change was hidden by the first complete proof."
}
foreach ($failure in @('preview','incomplete-list','count','draft','existing-row','source-hash','dialog','window-set','dirty-unknown')) {
  $script:sequence = @((New-ImportObservation $failure)); $script:observationReads = 0
  $watch = [Diagnostics.Stopwatch]::StartNew()
  . $observation
  Assert-ImportWait (-not $verified -and $watch.ElapsedMilliseconds -ge 700) "Import accepted incomplete '$failure' evidence or shortened its remaining wait."
}
Write-Output 'Receipt import waits: pinned dialog, full proof, retained deadline and no repeated action - passed'

# Ein Zustand kann erst waehrend der letzten Schlafstrecke eintreten. Auch
# die Fristgrenze braucht eine Beobachtung, bevor sie als Fehler gilt.
[ReceiptImportWaitContract.WindowSystem]::Fail = $false
[ReceiptImportWaitContract.Clock]::Reset()
[ReceiptImportWaitContract.WindowSystem]::Reads = 0
[ReceiptImportWaitContract.WindowSystem]::CloseAt = 110
$boundaryClosed = Wait-SSEReceiptImportDialogClosed ([IntPtr]4711) 125
Assert-ImportWait $boundaryClosed 'Die letzte Dialog-Beobachtung an der Fristgrenze fehlt.'
Assert-ImportWait ([ReceiptImportWaitContract.Clock]::Now -eq 125 -and
  [ReceiptImportWaitContract.WindowSystem]::Reads -eq 4 -and
  ([ReceiptImportWaitContract.Clock]::Sleeps -join ',') -ceq '50,50,25') 'Die letzte Dialog-Beobachtung hat ihr Restbudget nicht eingehalten.'
[ReceiptImportWaitContract.WindowSystem]::CloseAt = -1
$script:proofBoundaryWatch = [Diagnostics.Stopwatch]::StartNew()
function Get-SSEReceiptManagerState {
  if ($script:proofBoundaryWatch.ElapsedMilliseconds -ge 190) {
    $script:currentObservation = New-ImportObservation
  } else { $script:currentObservation = New-ImportObservation 'preview' }
  $script:currentObservation
}
. $observation
Assert-ImportWait ($verified -and $script:proofBoundaryWatch.ElapsedMilliseconds -ge 390) `
  'Ein rechtzeitig stabiler vollstaendiger Import-Nachweis wurde uebersehen.'

# Ein erster vollstaendiger Read kurz vor Ablauf beweist noch keine Ruhephase.
$script:proofBoundaryWatch = [Diagnostics.Stopwatch]::StartNew()
function Get-SSEReceiptManagerState {
  if ($script:proofBoundaryWatch.ElapsedMilliseconds -ge 690) {
    $script:currentObservation = New-ImportObservation
  } else { $script:currentObservation = New-ImportObservation 'preview' }
  $script:currentObservation
}
. $observation
Assert-ImportWait (-not $verified) 'Ein erstmalig vollstaendiger Read an der Fristgrenze wurde ohne Ruhephase akzeptiert.'

# Offene Menueeintraege brauchen vollstaendige Popup-Nachweise.
$definition=@($ast.FindAll({param($node)
  $node -is [Management.Automation.Language.FunctionDefinitionAst] -and $node.Name -ceq 'Get-SSEOpenMenuEntryMatches'
},$true))[0]
Invoke-Expression $definition.Extent.Text
function Fail {param($message,$kind) throw $kind}
function ConvertTo-MenuLabel {param($name) ($name -replace '&','').Trim()}
$script:popups=@([pscustomobject]@{hwnd=22;cls='SysShadow'},[pscustomobject]@{hwnd=21;cls='QtPopupDropShadow'})
function Get-SSEMenuPopupWindows {param($targetPid) $script:popups}
function Get-Windows {throw 'Main-window traversal is forbidden in an opened-menu lookup'}
function Walk-Tree {
 param($window,$maxNodes,$maxDepth)
 $null=$script:walked.Add([int64]$window)
 if($script:mode -ceq 'throw' -and [int64]$window -eq 22){throw 'Unreadable popup'}
 if($script:mode -ceq 'missing-tree' -and [int64]$window -eq 22){return $null}
 [pscustomobject]@{
  stats=$(if($script:mode -ceq 'missing-stats' -and [int64]$window -eq 22){$null}else{[pscustomobject]@{truncated=($script:mode -ceq 'truncated' -and [int64]$window -eq 22);err=$(if($script:mode -ceq 'error'){1}else{0})}})
  nodes=@([pscustomobject]@{type='MenuItem';name='&Sichern';rid=$(if($script:mode -ceq 'ambiguous'){[string][int64]$window}else{'7.1'})})
 }
}
$script:mode='complete'; $script:walked=[Collections.ArrayList]::new()
$matches=@(Get-SSEOpenMenuEntryMatches ([IntPtr]11) 42 'Sichern')
if($matches.Count -ne 1 -or $matches[0].hwnd.ToInt64() -ne 21 -or ($script:walked -join ',') -cne '21,22'){throw 'Popup ordering or shadow deduplication changed'}
$script:mode='ambiguous'
if(@(Get-SSEOpenMenuEntryMatches ([IntPtr]11) 42 'Sichern').Count -ne 2){throw 'Distinct popup entries were falsely unique'}
foreach($mode in @('truncated','error','throw','missing-tree','missing-stats')) {
 $script:mode=$mode; $failed=$false
 try{$null=Get-SSEOpenMenuEntryMatches ([IntPtr]11) 42 'Sichern'}catch{$failed=$_.Exception.Message -in @('snapshot-truncated','snapshot-failed')}
 if(-not $failed){throw "Incomplete popup '$mode' returned a usable partial match"}
}
$script:popups=@(); $script:walked.Clear()
if(@(Get-SSEOpenMenuEntryMatches ([IntPtr]11) 42 'Sichern').Count -ne 0 -or $script:walked.Count){throw 'A closed menu triggered a root search'}
Write-Output 'Menu lookup: popup scope, complete evidence, uniqueness and shadow deduplication - passed'

# A missing expansion pattern must fail before any mutation or popup wait.
$definition=@($ast.FindAll({param($node)
  $node -is [Management.Automation.Language.FunctionDefinitionAst] -and $node.Name -ceq 'Open-SSEMenuByName'
},$true))[0]
Invoke-Expression $definition.Extent.Text
$script:menuPatternRequests=New-Object System.Collections.ArrayList
$script:unsupportedMenu=[pscustomobject]@{}
$script:unsupportedMenu|Add-Member ScriptMethod GetCurrentPattern {
  param($pattern)
  $null=$script:menuPatternRequests.Add($pattern)
  throw 'No expansion pattern'
}
function Walk-Tree {
  [pscustomobject]@{nodes=@(
    [pscustomobject]@{i=0;p=-1;type='MenuBar';name='Menu'}
    [pscustomobject]@{i=1;p=0;type='MenuItem';name='Datei';rid='77';x=0}
  )}
}
function Get-LiveElement { $script:unsupportedMenu }
function Wait-SSEMenuPopup {throw 'An unsupported menu reached the popup wait'}
$failed=$false
try{$null=Open-SSEMenuByName ([IntPtr]11) 'Datei'}catch{$failed=$_.Exception.Message -ceq 'pattern-failed'}
Assert-True $failed 'An unobservable menu expansion did not fail before acting.'
Assert-True ($script:menuPatternRequests.Count -eq 1 -and
  $script:menuPatternRequests[0] -eq [System.Windows.Automation.ExpandCollapsePattern]::Pattern) `
  'An unsupported expansion invoked a different mutation pattern.'
Write-Output 'Menu expansion: unsupported patterns rejected before mutation - passed'

# Read the production value helpers, not the earlier transaction/UI boundaries.
. (Join-Path $root 'powershell/table-values.ps1')
foreach ($receiptValueName in @('ConvertTo-SSEReceiptManagerVatRate','ConvertFrom-SSEReceiptManagerDisplayValue',
  'Get-SSEReceiptManagerFieldValue','Test-SSEReceiptManagerFieldValue','Get-SSEReceiptManagerEditableValues',
  'Get-SSEReceiptManagerDetailBindingFingerprint','Get-SSETextSha256','Get-SSETrackedDateParts','Test-SSETrackedValueEquivalent')) {
  $receiptValueDefinitions = @($ast.FindAll({param($node)
    $node -is [Management.Automation.Language.FunctionDefinitionAst] -and $node.Name -ceq $receiptValueName
  }, $true))
  Assert-True ($receiptValueDefinitions.Count -eq 1) 'Actual receipt value helper is not unique.'
  Invoke-Expression $receiptValueDefinitions[0].Extent.Text
}
function New-ReceiptValueFixture {
  $valuePolicy = $catalog.windows.receiptManager
  $rawValues = @{title='Synthetic receipt';date='01.01.2025';documentNumber='DOC-1';amount='12,34';vatRate='19 %';note='Original note'}
  $nodes = @($valuePolicy.controls.editableFields.PSObject.Properties | ForEach-Object {
    [pscustomobject]@{rid=('synthetic.'+$_.Name);aid=('synthetic'+$_.Value.automationIdSuffix);type=$_.Value.controlType;
      w=80;h=20;on=$true;val=$rawValues[$_.Name];name='Synthetic label';checked=$false}
  })
  [pscustomobject]@{policy=$valuePolicy;state=[pscustomobject]@{nodes=$nodes}}
}
function ReceiptValueNode($Fixture, [string]$Field) {
  @($Fixture.state.nodes | Where-Object { $_.aid.EndsWith($Fixture.policy.controls.editableFields.$Field.automationIdSuffix) })[0]
}
$readable = New-ReceiptValueFixture
$readableValues = Get-SSEReceiptManagerEditableValues $readable.state $readable.policy
Assert-True ($readableValues.complete -and $readableValues.values.vatRate -ceq '19' -and
  $readableValues.values.net -is [bool] -and -not $readableValues.values.net) 'Readable values changed type or meaning.'
Assert-True ((Get-SSEReceiptManagerDetailBindingFingerprint $readable.state $readable.policy) -ceq
  '57BC14D1E559B85E45F34FD6B09D39B44A08C52C3EA8D9DE4213560D193DD1CA') 'Known readable fingerprint changed.'
foreach ($field in @('title','date','documentNumber','amount','vatRate','note')) {
  $fixture = New-ReceiptValueFixture; $node = ReceiptValueNode $fixture $field; $node.val=$null
  $resolved = [pscustomobject]@{node=$node;policy=$fixture.policy.controls.editableFields.$field}
  Assert-True ($null -eq (Get-SSEReceiptManagerFieldValue $resolved)) 'A missing raw field became its label.'
  $aggregate = Get-SSEReceiptManagerEditableValues $fixture.state $fixture.policy
  Assert-True (-not $aggregate.complete -and $null -eq $aggregate.values) 'Unknown field produced complete values.'
  Assert-True ($null -eq (Get-SSEReceiptManagerDetailBindingFingerprint $fixture.state $fixture.policy)) 'Unknown field produced a binding.'
}
foreach ($raw in @($null,'unbestimmt','false','true',0,1)) {
  $fixture = New-ReceiptValueFixture; (ReceiptValueNode $fixture 'net').checked=$raw
  $aggregate = Get-SSEReceiptManagerEditableValues $fixture.state $fixture.policy
  Assert-True (-not $aggregate.complete -and $null -eq $aggregate.values) 'Unknown checkbox became a Boolean.'
  Assert-True ($null -eq (Get-SSEReceiptManagerDetailBindingFingerprint $fixture.state $fixture.policy)) 'Unknown checkbox produced a binding.'
}
foreach ($checked in @($false,$true)) {
  $fixture = New-ReceiptValueFixture; (ReceiptValueNode $fixture 'net').checked=$checked
  (ReceiptValueNode $fixture 'note').val=''
  $aggregate = Get-SSEReceiptManagerEditableValues $fixture.state $fixture.policy
  Assert-True ($aggregate.complete -and $aggregate.values.net -is [bool] -and $aggregate.values.net -eq $checked -and
    $aggregate.values.note -ceq '') 'A readable Boolean or empty text was rejected.'
}
foreach ($rate in @(@{raw='';value='0'},@{raw='0';value='0'},@{raw='0 %';value='0'},
  @{raw='7';value='7'},@{raw='7 %';value='7'},@{raw='19';value='19'},@{raw='19 %';value='19'},
  @{raw='19,00 %';value='19'},@{raw=' 7.000 % ';value='7'},
  @{raw=([string][char]0x0085+'19 %'+[char]0xFEFF);value='19'},
  @{raw=([string][char]0x00A0+'7'+[char]0x202F+'%');value='7'})) {
  $fixture = New-ReceiptValueFixture; (ReceiptValueNode $fixture 'vatRate').val=$rate.raw
  $aggregate = Get-SSEReceiptManagerEditableValues $fixture.state $fixture.policy
  Assert-True ($aggregate.complete -and $aggregate.values.vatRate -ceq $rate.value) 'Readable supported VAT formatting was lost.'
  Assert-True (Test-SSEReceiptManagerFieldValue $rate.raw $rate.value 'vat-rate') 'Readable VAT values no longer compare canonically.'
}
foreach ($raw in @($null,'Synthetic label','%','1 9','1900','19,7','10','  ',0,$false)) {
  $fixture = New-ReceiptValueFixture; (ReceiptValueNode $fixture 'vatRate').val=$raw
  $aggregate = Get-SSEReceiptManagerEditableValues $fixture.state $fixture.policy
  Assert-True ($null -eq (ConvertFrom-SSEReceiptManagerDisplayValue $raw 'vat-rate')) 'Unproven VAT became a rate.'
  Assert-True (-not $aggregate.complete -and $null -eq $aggregate.values) 'Unproven VAT produced complete values.'
  Assert-True (-not (Test-SSEReceiptManagerFieldValue $raw $raw 'vat-rate')) 'Two unreadable VAT values proved equality.'
}
foreach ($kind in @('text','date','currency','vat-rate','boolean')) {
  Assert-True (-not (Test-SSEReceiptManagerFieldValue $null '' $kind)) 'Null actual value proved equality.'
  Assert-True (-not (Test-SSEReceiptManagerFieldValue '' $null $kind)) 'Null expected value proved equality.'
  Assert-True ($null -eq (ConvertFrom-SSEReceiptManagerDisplayValue $null $kind)) 'Null display value became readable.'
}
Assert-True (Test-SSEReceiptManagerFieldValue '' '' 'text') 'Readable empty text became unknown.'
Assert-True (Test-SSEReceiptManagerFieldValue $false $false 'boolean') 'A readable false Boolean was rejected.'
Assert-True (-not (Test-SSEReceiptManagerFieldValue $false 'false' 'boolean')) 'Text was treated as a Boolean.'
Assert-True (Test-SSEReceiptManagerFieldValue '1.234,00' '1234' 'currency') 'Currency formatting contract changed.'
Assert-True (Test-SSEReceiptManagerFieldValue '15.01.2025' '15.01' 'date') 'Date formatting contract changed.'
foreach ($roundTrip in @(
  @{field='note';input='';raw='';kind='text'},
  @{field='documentNumber';input='';raw='';kind='text'},
  @{field='net';input=$false;raw=$false;kind='boolean'},
  @{field='net';input=$true;raw=$true;kind='boolean'},
  @{field='vatRate';input='0';raw='';kind='vat-rate'},
  @{field='vatRate';input='7';raw='7,00 %';kind='vat-rate'},
  @{field='vatRate';input='19';raw='19 %';kind='vat-rate'},
  @{field='amount';input='12.34';raw='12,34';kind='currency'},
  @{field='date';input='2025-01-01';raw='01.01.2025';kind='date'}
)) {
  $requested=ConvertTo-SSEReceiptManagerInputValue $roundTrip.field $roundTrip.input $roundTrip.kind
  Assert-True (Test-SSEReceiptManagerFieldValue $roundTrip.raw $requested $roundTrip.kind) 'Actual input conversion no longer matches its readable product representation.'
}
Write-Output 'Receipt values: actual readers, input round-trips, unknowns, readable-empty zero, typed Booleans and stable fingerprint passed.'

# A stricter reader must not hide input that already cleared the VAT field.
foreach ($vatHelperName in @('New-SSECommitResult','Get-SSEReceiptManagerBoundFieldObservation','Set-SSEReceiptManagerVatRateSelection')) {
  $vatHelpers = @($ast.FindAll({param($node)
    $node -is [Management.Automation.Language.FunctionDefinitionAst] -and $node.Name -ceq $vatHelperName
  }, $true))
  Assert-True ($vatHelpers.Count -eq 1) 'Actual VAT helper is not unique.'
  Invoke-Expression $vatHelpers[0].Extent.Text
}
function Commit-TrackedValue {
  param($Window,$Node,$Value,$Expected)
  $script:receiptCommitCalls++
  $script:receiptCommitEvidence
}
function Get-SSEReceiptManagerLiveEditableField($Window,$Binding) { $Binding }
function Wait-SSEReceiptManagerLiveFieldValue {
  param($Window,$Binding,$Expected,$Kind,$TimeoutMs)
  $script:receiptReadbackCalls++
  Assert-True ($null -ne $script:receiptReadbackEvidence) 'A refused commit reached readback.'
  $script:receiptReadbackEvidence
}
$vatFixture = New-ReceiptValueFixture
$vatBinding = [pscustomobject]@{node=(ReceiptValueNode $vatFixture 'vatRate');policy=$vatFixture.policy.controls.editableFields.vatRate}
foreach ($evidence in @(
  @{method='interference-after-value';mutation=$true;interference=$true},
  @{method='precondition-changed';mutation=$false;interference=$false}
)) {
  $script:receiptCommitCalls=0; $script:receiptReadbackCalls=0; $script:receiptReadbackEvidence=$null
  $script:receiptCommitEvidence=New-SSECommitResult $evidence.method 1 2 ([pscustomobject]@{mutationStarted=$evidence.mutation})
  $result=Set-SSEReceiptManagerVatRateSelection ([IntPtr]7) 100 $vatFixture.state $vatFixture.policy $vatBinding '19 %' '0 %' 1
  Assert-True (-not $result.ok -and $result.mutationStarted -eq $evidence.mutation -and
    $result.interference -eq $evidence.interference -and $result.inputInterference -eq $evidence.interference) 'Clear refusal lost actual commit evidence.'
  Assert-True ($script:receiptCommitCalls -eq 1 -and $script:receiptReadbackCalls -eq 0) 'A refused clear was repeated or read as success.'
}
foreach ($evidence in @(
  @{raw=$null;ok=$false;after=$null},@{raw='%';ok=$false;after=$null},
  @{raw='19 %';ok=$false;after='19'},@{raw='';ok=$true;after='0'}
)) {
  $script:receiptCommitCalls=0; $script:receiptReadbackCalls=0
  $script:receiptCommitEvidence=New-SSECommitResult 'verified-keyboard-replace' 1 2 ([pscustomobject]@{mutationStarted=$true})
  $script:receiptReadbackEvidence=[pscustomobject]@{ok=$evidence.ok;value=$evidence.raw}
  $result=Set-SSEReceiptManagerVatRateSelection ([IntPtr]7) 100 $vatFixture.state $vatFixture.policy $vatBinding '19 %' '0 %' 1
  Assert-True ($result.ok -eq $evidence.ok -and $result.mutationStarted -eq $true -and
    $result.after -ceq $evidence.after) 'Completed clear hid a mutation or invented a zero after-value.'
  Assert-True ($script:receiptCommitCalls -eq 1 -and $script:receiptReadbackCalls -eq 1) 'Clear did not keep exactly one commit/readback.'
}
foreach ($expected in @($null,'%')) {
  $script:receiptCommitCalls=0
  $result=Set-SSEReceiptManagerVatRateSelection ([IntPtr]7) 100 $vatFixture.state $vatFixture.policy $vatBinding $expected '0 %' 1
  Assert-True (-not $result.ok -and -not $result.mutationStarted -and $script:receiptCommitCalls -eq 0) 'An unproven expected rate authorized a clear/no-op.'
}
$vatDefinition=@($ast.FindAll({param($node)
  $node -is [Management.Automation.Language.FunctionDefinitionAst] -and $node.Name -ceq 'Set-SSEReceiptManagerVatRateSelection'
},$true))[0]
$normalizer=@($vatDefinition.FindAll({param($node)
  $node -is [Management.Automation.Language.AssignmentStatementAst] -and $node.Left.Extent.Text -ceq '$normalizeRate'
},$true))
$rateAssignments=@($vatDefinition.FindAll({param($node)
  $node -is [Management.Automation.Language.AssignmentStatementAst] -and $node.Left.Extent.Text -ceq '$afterRate' -and
    $node.Right.Extent.Text -match '\$(selectionReadback|physicalReadback|lateReadback)\.value'
},$true))
$okAssignment=@($vatDefinition.FindAll({param($node)
  $node -is [Management.Automation.Language.AssignmentStatementAst] -and $node.Left.Extent.Text -ceq '$ok'
},$true))
Assert-True ($normalizer.Count -eq 1 -and $rateAssignments.Count -eq 3 -and $okAssignment.Count -eq 1) 'Actual selection result boundaries are ambiguous.'
Invoke-Expression $normalizer[0].Extent.Text
# Execute the actual post-selection assignments/result with synthetic provider failure evidence.
foreach ($raw in @($null,'%')) {
  $selectionReadback=[pscustomobject]@{value=$raw};$physicalReadback=$selectionReadback;$lateReadback=$selectionReadback
  $selectionError='Synthetic selection failure';$selected=$false;$physicalCommit=$null
  $expectedRate='0';$wantedRate='19';$commitMethod='expand+selection-item';$options=@();$taxOptionDiagnostics=@()
  foreach ($assignment in $rateAssignments) {
    Invoke-Expression $assignment.Extent.Text
    Assert-True ($null -eq $afterRate) 'An unknown selection readback became a known zero.'
    Invoke-Expression $okAssignment[0].Extent.Text
    $selectionResult=Invoke-Expression $vatDefinition.Body.EndBlock.Statements[-1].Extent.Text
    Assert-True (-not $selectionResult.ok -and $null -eq $selectionResult.after -and $selectionResult.mutationStarted) 'Selection failure hid an uncertain mutation.'
  }
}
$vatFailure=@($ast.FindAll({param($node)
  $node -is [Management.Automation.Language.IfStatementAst] -and $node.Extent.Text.StartsWith('if (-not $vatCommit.ok)')
},$true))
Assert-True ($vatFailure.Count -eq 1) 'Actual VAT caller failure boundary is ambiguous.'
$script:receiptCommitEvidence=New-SSECommitResult 'interference-after-value' 1 2 ([pscustomobject]@{mutationStarted=$true})
$vatCommit=Set-SSEReceiptManagerVatRateSelection ([IntPtr]7) 100 $vatFixture.state $vatFixture.policy $vatBinding '19 %' '0 %' 1
$failedField=$null;$failedReason=$null;$uncertainFieldMutation=$false;$failedInputGuard=$false
Invoke-Expression ('foreach ($transaction in @([pscustomobject]@{name="vatRate"})) {'+$vatFailure[0].Extent.Text+'; throw "Failed VAT did not stop the actual forward loop"}')
Assert-True ($failedField -ceq 'vatRate' -and $uncertainFieldMutation -and $failedInputGuard) 'Actual VAT caller lost partial input or interference.'
$trackedCommit=@($ast.FindAll({param($node)
  $node -is [Management.Automation.Language.FunctionDefinitionAst] -and $node.Name -ceq 'Commit-TrackedValue'
},$true))
Assert-True ($trackedCommit.Count -eq 1) 'Actual clear input producer is ambiguous.'
$backspace=@($trackedCommit[0].FindAll({param($node)
  $node -is [Management.Automation.Language.InvokeMemberExpressionAst] -and $node.Extent.Text -ceq "[System.Windows.Forms.SendKeys]::SendWait('{BACKSPACE}')"
},$true))
Assert-True ($backspace.Count -eq 1) 'Actual clear mutation boundary is missing.'
$postClearResults=@($trackedCommit[0].FindAll({param($node)
  $node -is [Management.Automation.Language.CommandAst] -and $node.GetCommandName() -ceq 'New-SSECommitResult' -and
    $node.Extent.StartOffset -gt $backspace[0].Extent.EndOffset
}.GetNewClosure(),$true))
Assert-True ($postClearResults.Count -ge 3) 'Actual post-clear failure/result coverage is empty.'
$settleDetails=@($trackedCommit[0].FindAll({param($node)
  $node -is [Management.Automation.Language.AssignmentStatementAst] -and $node.Left.Extent.Text -ceq '$settleDetails'
},$true))
Assert-True ($settleDetails.Count -eq 1 -and $settleDetails[0].Extent.Text -match 'mutationStarted=\$mutationStarted') 'Successful input producer lost its typed mutation evidence.'
foreach ($producer in $postClearResults) {
  $details=$producer.CommandElements[-1].Extent.Text
  Assert-True ($details -ceq '$settleDetails' -or $details -match 'mutationStarted=\$mutationStarted') 'A real post-clear result omitted its mutation evidence.'
}
Write-Output 'VAT result dependency: actual clears, nonzero result construction and caller preserve unknown/mutation/interference evidence.'


# Invoke the actual helpers with inert Windows boundaries. Every case checks
# the same projection; successful opening must perform no cleanup/diagnostics.
Add-Type -TypeDefinition @'
namespace MenuOpenDiagnosticContract {
 public static class Windows {
  public static int ForegroundReads;
  public static int TargetPid=42;
  public static System.IntPtr Foreground=new System.IntPtr(11);
  public static System.IntPtr GetForegroundWindow(){ForegroundReads++;return Foreground;}
  public static uint GetWindowThreadProcessId(System.IntPtr window,out int pid){
   if(window.ToInt64()!=11)throw new System.InvalidOperationException("Foreign test window");pid=TargetPid;return 1;
  }
 }
}
'@
foreach($name in @('Get-SSEMenuPopupWindows','Get-SSEMenuOpenObservation','Open-SSEMenuByName')){
  $text=Get-WorkerFunctionText $name
  Invoke-Expression ($text.Replace('[SW]::','[MenuOpenDiagnosticContract.Windows]::'))
}
function Get-Windows {
  $script:menuDiagWindowReads++
  $script:menuDiagCase.mainWindows
  [pscustomobject]@{pid=99;hwnd=99;cls='QtTestPopupDropShadow'}
  $script:menuDiagPopups
}
function Walk-Tree {
  [pscustomobject]@{nodes=@(
    [pscustomobject]@{i=0;p=-1;type='MenuBar';name='Menu'},
    [pscustomobject]@{i=1;p=0;type='MenuItem';name='Extras';rid='menu';x=0;on=$true})}
}
function Get-LiveElement {$script:menuDiagElement}
function Fail {param($message,$kind,$details)
  $script:menuDiagFailure=[pscustomobject]@{message=$message;kind=$kind;details=$details};throw 'MenuDiagnosticFailure'
}
function Wait-SSEMenuPopup {param($pattern,$targetPid,$opened,$timeoutMs)
  $null=$script:menuDiagWaits.Add($timeoutMs)
  Assert-True ($targetPid -eq $script:menuDiagCase.pid) 'Popup wait lost its exact process binding.'
  $read=@{
    'True'={Assert-True ($timeoutMs -eq 700) 'Open budget changed.';$script:menuDiagCase.opened}
    'False'={Assert-True ($timeoutMs -eq 500 -and $null -eq $pattern) 'Cleanup lost its bounded popup-only readback.';& $script:menuDiagCase.closeRead}
  }
  & $read[[string]$opened]
}
function Assert-MenuNumericEvidence($value){
  Assert-True ($null -ne $value -and $value -is [pscustomobject]) 'Missing menu evidence.'
  foreach($p in $value.PSObject.Properties){
    $leaf=@($p.Value.PSObject.Properties | Where-Object {$_.MemberType -eq 'NoteProperty'})
    Assert-True ($p.Value -is [bool] -or $p.Value -is [int] -or $p.Value -is [long] -or
      ($p.Value -is [pscustomobject] -and $leaf.Count -gt 0)) 'Menu evidence contains text, null or an unexpected value.'
    @($p.Value | Where-Object {$_ -is [pscustomobject]}) | ForEach-Object {Assert-MenuNumericEvidence $_}
  }
}
$main=[pscustomobject]@{pid=42;hwnd=11;cls='QtTestWindowIcon'}
$popup=[pscustomobject]@{pid=42;hwnd=12;cls='QtTestPopupDropShadow'}
$collapsed={[pscustomobject]@{ExpandCollapseState=[System.Windows.Automation.ExpandCollapseState]::Collapsed}}
$noPopups={$script:menuDiagPopups=@()}
$closedRead={$true}
$flagNames=@('cleanupRequired','outcomeUnknown','reconciliationRequired')
$failureFlags=@('cleanupRequired=True','outcomeUnknown=True','reconciliationRequired=True')
$evidenceByCase=@{}
$cases=@(
  @{name='success';pid=42;mainWindows=@($main);opened=$true;expand={$script:menuDiagPopups=@($popup)};collapse=$noPopups;state=$collapsed;closeRead=$closedRead;
    expected=@($false,1,0,'700',0,0,$null,$null,$null,$null,$null,$null,@())},
  @{name='closed';pid=42;mainWindows=@($main);opened=$false;expand=$noPopups;collapse=$noPopups;state=$collapsed;closeRead=$closedRead;
    expected=@($true,1,1,'700,500',2,4,'postcondition-failed',"Menue 'Extras' wurde nicht als offen bestaetigt.",$false,$true,$true,$true,@())},
  @{name='survives';pid=42;mainWindows=@($main);opened=$false;expand={$script:menuDiagPopups=@($popup)};collapse={$script:menuDiagPopups=@($popup)};state=$collapsed;closeRead={$false};
    expected=@($true,1,1,'700,500',2,4,'postcondition-failed',"Menue 'Extras' wurde nicht als offen bestaetigt.",$false,$false,$true,$true,$failureFlags)},
  @{name='collapse-throws';pid=42;mainWindows=@($main);opened=$false;expand=$noPopups;collapse={throw 'Synthetic collapse failure'};state=$collapsed;closeRead=$closedRead;
    expected=@($true,1,1,'700,500',2,4,'postcondition-failed',"Menue 'Extras' wurde nicht als offen bestaetigt.",$false,$false,$true,$true,$failureFlags)},
  @{name='cleanup-read-throws';pid=42;mainWindows=@($main);opened=$false;expand=$noPopups;collapse=$noPopups;state=$collapsed;closeRead={throw 'Synthetic cleanup enumeration failure'};
    expected=@($true,1,1,'700,500',2,4,'postcondition-failed',"Menue 'Extras' wurde nicht als offen bestaetigt.",$false,$false,$true,$true,$failureFlags)},
  @{name='state-unreadable';pid=42;mainWindows=@($main);opened=$false;expand=$noPopups;collapse=$noPopups;state={throw 'Synthetic unreadable state'};closeRead=$closedRead;
    expected=@($true,1,1,'700,500',2,4,'postcondition-failed',"Menue 'Extras' wurde nicht als offen bestaetigt.",$false,$false,$true,$true,$failureFlags)},
  @{name='reopened-after-close';pid=42;mainWindows=@($main);opened=$false;expand=$noPopups;collapse={$script:menuDiagPopups=@($popup)};state=$collapsed;closeRead=$closedRead;
    expected=@($true,1,1,'700,500',2,4,'postcondition-failed',"Menue 'Extras' wurde nicht als offen bestaetigt.",$false,$false,$true,$true,$failureFlags)},
  @{name='other-own-popup';pid=42;mainWindows=@($main,[pscustomobject]@{pid=42;hwnd=13;cls='QtTestPopup'});opened=$false;expand=$noPopups;collapse=$noPopups;state=$collapsed;closeRead=$closedRead;
    expected=@($true,1,1,'700,500',2,4,'postcondition-failed',"Menue 'Extras' wurde nicht als offen bestaetigt.",$false,$false,$true,$true,$failureFlags)},
  @{name='still-expanded';pid=42;mainWindows=@($main);opened=$false;expand=$noPopups;collapse=$noPopups;state={[pscustomobject]@{ExpandCollapseState=[System.Windows.Automation.ExpandCollapseState]::Expanded}};closeRead=$closedRead;
    expected=@($true,1,1,'700,500',2,4,'postcondition-failed',"Menue 'Extras' wurde nicht als offen bestaetigt.",$false,$false,$true,$true,$failureFlags)},
  @{name='pid-zero';pid=0;mainWindows=@($main);opened=$false;expand=$noPopups;collapse=$noPopups;state=$collapsed;closeRead=$closedRead;
    expected=@($true,1,1,'700,500',2,4,'postcondition-failed',"Menue 'Extras' wurde nicht als offen bestaetigt.",$false,$false,$false,$false,$failureFlags)},
  @{name='main-unlisted';pid=42;mainWindows=@();opened=$false;expand=$noPopups;collapse=$noPopups;state=$collapsed;closeRead=$closedRead;
    expected=@($true,1,1,'700,500',2,4,'postcondition-failed',"Menue 'Extras' wurde nicht als offen bestaetigt.",$false,$false,$false,$false,$failureFlags)},
  @{name='main-ambiguous';pid=42;mainWindows=@($main,$main);opened=$false;expand=$noPopups;collapse=$noPopups;state=$collapsed;closeRead=$closedRead;
    expected=@($true,1,1,'700,500',2,4,'postcondition-failed',"Menue 'Extras' wurde nicht als offen bestaetigt.",$false,$false,$false,$false,$failureFlags)}
)
foreach($case in $cases){
  $script:menuDiagCase=$case;$script:menuDiagPopups=@();$script:menuDiagFailure=$null
  $script:menuDiagWaits=New-Object Collections.ArrayList
  $script:menuDiagWindowReads=0
  [MenuOpenDiagnosticContract.Windows]::ForegroundReads=0
  [MenuOpenDiagnosticContract.Windows]::TargetPid=$case.pid
  $script:menuDiagPattern=[pscustomobject]@{expands=0;collapses=0}
  $script:menuDiagPattern|Add-Member ScriptProperty Current {& $script:menuDiagCase.state}
  $script:menuDiagPattern|Add-Member ScriptMethod Expand {$this.expands++;& $script:menuDiagCase.expand}
  $script:menuDiagPattern|Add-Member ScriptMethod Collapse {$this.collapses++;& $script:menuDiagCase.collapse}
  $script:menuDiagElement=[pscustomobject]@{Current=[pscustomobject]@{IsEnabled=$true;HasKeyboardFocus=$true;IsOffscreen=$false}}
  $script:menuDiagElement|Add-Member ScriptMethod GetCurrentPattern {param($p) $script:menuDiagPattern}
  $raised=$false
  try{$null=Open-SSEMenuByName ([IntPtr]11) 'Extras'}catch{$raised=$_.Exception.Message -ceq 'MenuDiagnosticFailure'}
  $details=$script:menuDiagFailure.details;$evidence=$details.mutationState.menuOpenEvidence
  $actual=@($raised,$script:menuDiagPattern.expands,$script:menuDiagPattern.collapses,
    ($script:menuDiagWaits -join ','),[MenuOpenDiagnosticContract.Windows]::ForegroundReads,
    $script:menuDiagWindowReads,$script:menuDiagFailure.kind,$script:menuDiagFailure.message,
    $details.retryable,$evidence.cleanupVerified,$evidence.beforeCleanup.mainListed,$evidence.afterCleanup.mainListed,
    @($details.PSObject.Properties | Where-Object {$_.Name -in $flagNames} | ForEach-Object {"$($_.Name)=$($_.Value)"}))
  Assert-True (($actual|ConvertTo-Json -Depth 6 -Compress) -ceq ($case.expected|ConvertTo-Json -Depth 6 -Compress)) "Menu diagnostic case '$($case.name)' changed its action counts, error or cleanup evidence."
  Assert-True (@($details.PSObject.Properties | Where-Object {$_.Name -eq 'mutationStarted'}).Count -eq 0) 'A menu helper asserted its compound caller mutation state.'
  $evidenceByCase[$case.name]=$evidence
}
foreach($failureCase in @('closed','survives','collapse-throws','cleanup-read-throws','state-unreadable',
  'reopened-after-close','other-own-popup','still-expanded','pid-zero','main-unlisted','main-ambiguous')){
  Assert-MenuNumericEvidence $evidenceByCase[$failureCase]
}
Write-Output 'Menu failed opening: exact action counts, listed identity, checked cleanup and value-free diagnostics passed.'
Assert-True ($evidenceByCase.closed.beforeCleanup.menuEnabled -and $evidenceByCase.closed.beforeCleanup.menuFocused -and
  -not $evidenceByCase.closed.beforeCleanup.menuOffscreen) 'Failed menu opening lost the passive action-state observations.'
Assert-True ($evidenceByCase.closed.expandMs -ge 0) 'Failed menu opening lost its bounded Expand duration.'
$brokenMenu=[pscustomobject]@{Current=[pscustomobject]@{IsEnabled=$true;HasKeyboardFocus=$null;IsOffscreen=$false}}
$partial=Get-SSEMenuOpenObservation $script:menuDiagPattern ([IntPtr]11) 42 $brokenMenu
Assert-True ($partial.observationIncomplete -and $null -eq $partial.menuEnabled) 'A stale menu getter produced misleading booleans.'
Assert-MenuNumericEvidence $partial

Invoke-Expression ((Get-WorkerFunctionText 'Enter-SSEPopupForeground').Replace('[SW]::','[MenuOpenDiagnosticContract.Windows]::'))
function Get-SSELastInputTick {$script:menuForegroundTick}
function Test-SSELastInputUnchanged($tick){$null -ne $tick -and $tick -eq $script:menuForegroundTick}
function Show-SSEWindow($window){
 $script:menuForegroundShows++
 if(-not $script:menuForegroundLost){[MenuOpenDiagnosticContract.Windows]::Foreground=$window}
 if($script:menuForegroundInput){$script:menuForegroundTick++}
 $script:menuForegroundAllowed
}
function Set-SSEForegroundLeaseInputCheckpoint {param($tick,$Point,[string]$Context) $script:menuForegroundCheckpoints++;$script:menuStoredEpoch=$tick}
function Hide-SSETopmost {param($Window) $script:menuForegroundHides++}
foreach($case in @(
 @{name='background';tick=10;allowed=$true;lost=$false;input=$false;kind=$null;shows=1;checkpoints=1},
 @{name='no-epoch';tick=$null;allowed=$true;lost=$false;input=$false;kind='interference';shows=0;checkpoints=0},
 @{name='activation-refused';tick=10;allowed=$false;lost=$false;input=$false;kind='foreground-failed';shows=1;checkpoints=1},
 @{name='foreground-lost';tick=10;allowed=$true;lost=$true;input=$false;kind='foreground-failed';shows=1;checkpoints=1},
 @{name='foreign-input';tick=10;allowed=$true;lost=$false;input=$true;kind='interference';shows=1;checkpoints=1}
)){
 $script:menuForegroundTick=$case.tick;$script:menuForegroundAllowed=$case.allowed
 $script:menuForegroundLost=$case.lost;$script:menuForegroundInput=$case.input
 $script:menuForegroundShows=0;$script:menuForegroundCheckpoints=0;$script:menuDiagFailure=$null;$script:menuStoredEpoch=$null
 $script:menuForegroundHides=0
 [MenuOpenDiagnosticContract.Windows]::Foreground=[IntPtr]99
 try{Enter-SSEPopupForeground ([IntPtr]11)}catch{Assert-True ($_.Exception.Message -ceq 'MenuDiagnosticFailure') 'Unexpected menu foreground failure.'}
 Assert-True ($script:menuDiagFailure.kind -ceq $case.kind -and $script:menuForegroundShows -eq $case.shows -and
  $script:menuForegroundCheckpoints -eq $case.checkpoints -and $script:menuStoredEpoch -ceq $case.tick) ('Menu activation lost its no-retry or input epoch contract: '+$case.name)
 Assert-True ($script:menuForegroundHides -eq [int]($null -eq $case.kind)) 'Successful popup activation retained TOPMOST or failed activation performed extra cleanup.'
}
$script:menuForegroundTick=10;$script:menuForegroundCheckpoints=0;$script:menuStoredEpoch=$null
function Show-SSEWindow { $script:menuForegroundTick++;throw 'Synthetic activation error' }
$activationError=$null
try{Enter-SSEPopupForeground ([IntPtr]11)}catch{$activationError=$_.Exception.Message}
Assert-True ($activationError -ceq 'Synthetic activation error' -and $script:menuStoredEpoch -eq 10 -and
 $script:menuForegroundCheckpoints -eq 1) 'Activation exception lost the original failure or input epoch.'
Write-Output 'Menu foreground: exact activation, inherited input epoch, refused activation and no retry passed.'

# Opening receipt details changes the viewport column set, not the underlying
# Grid. Keep the real projector and replace only the native pattern boundary.
Add-Type -TypeDefinition @'
using System;
namespace ReceiptGridShapeContract {
 public class Rect {public double X,Y,Width=80,Height=20;}
 public class CellInfo {public string Name;public Rect BoundingRectangle;}
 public class Cell {
  int column;public CellInfo Current;
  public Cell(int col,string name){column=col;Current=new CellInfo{Name=name,BoundingRectangle=new Rect{X=100+100*col,Y=300}};}
  public string[] GetRuntimeId(){return new string[]{"42","51","0",column.ToString()};}
  public bool TryGetCurrentPattern(object pattern,out object result){result=null;return false;}
 }
 public class GridInfo {public int RowCount=1,ColumnCount=9;}
 public class GridPattern {
  public static object Pattern=new object();public GridInfo Current=new GridInfo();
  public string[] Values=new string[]{"","","Synthetic invoice","15.01.2025","12,34","","","","SYN-1"};
  public int[] Ids=new int[]{0,1,2,3,4,5,6,7,8};
  public string Title {get{return Values[2];}set{Values[2]=value;}}
  public void ClearName(int column){Values[column]=null;}
  public Cell GetItem(int row,int column){return new Cell(Ids[column],Values[column]);}
 }
 public class SelectionItemPattern {public static object Pattern=new object();}
 public class TogglePattern {public static object Pattern=new object();}
}
'@
$gridCode=(Get-WorkerFunctionText 'Get-SSEReceiptManagerListProjection').Replace('Get-SSEReceiptManagerListProjection','Get-SSEReceiptGridShapeProjection')
foreach($type in @('GridPattern','SelectionItemPattern','TogglePattern')){$gridCode=$gridCode.Replace('[Windows.Automation.'+$type+']','[ReceiptGridShapeContract.'+$type+']')}
Invoke-Expression $gridCode
$script:shapeGrid=New-Object ReceiptGridShapeContract.GridPattern;$script:shapeGridAvailable=$true
$script:shapeTable=[pscustomobject]@{}
$script:shapeTable|Add-Member ScriptMethod TryGetCurrentPattern {param($pattern,[ref]$result)$result.Value=$script:shapeGrid;return $script:shapeGridAvailable}
function Get-LiveElement { $script:shapeTable }
$script:UIAElementCache=@{}
$policy=(Get-Content -LiteralPath $catalogPath -Raw -Encoding UTF8|ConvertFrom-Json).windows.receiptManager
function New-GridShapeState([int[]]$Columns,[int]$Count=1){
 $aid='SSE_Application.BMMainWindow'+[string]$policy.list.tableAutomationIdSuffix
 $nodes=@(
  [pscustomobject]@{type='Table';aid=$aid;rid='shape-table';on=$true;x=80;y=233;w=900;h=400},
  [pscustomobject]@{type='Text';aid=('SSE_Application.BMMainWindow'+$policy.list.countLabelAutomationIdSuffixes[0]);name=('MEINE BELEGE ('+$Count+')')}
 )
 foreach($name in @('Bezeichnung','Datum','Betrag')){$nodes+=@([pscustomobject]@{type='HeaderItem';aid=$aid;name=$name;x=(100+$nodes.Count*100);y=233;w=100;h=20})}
 foreach($column in $Columns){
  $cell=$script:shapeGrid.GetItem(0,$column)
  $nodes+=@([pscustomobject]@{type='DataItem';aid=$aid;rid=($cell.GetRuntimeId() -join '.');name=$cell.Current.Name;selected=$false;toggleState=$null;x=(100+$column*100);y=300;w=80;h=20})
 }
 [pscustomobject]@{state='list';window=51;nodes=$nodes}
}
$wideState=New-GridShapeState @(0,1,2,3,4,5,6)
$narrowState=New-GridShapeState @(0,1,2,3)
$wide=Get-SSEReceiptGridShapeProjection $wideState $policy
$narrow=Get-SSEReceiptGridShapeProjection $narrowState $policy
Assert-True ($wide.rowsComplete -and $narrow.rowsComplete -and $wide.listFingerprint -ceq $narrow.listFingerprint -and
 $wide.rows[0].rowFingerprint -ceq $narrow.rows[0].rowFingerprint) 'Receipt bindings changed solely because opening details cropped the visible columns.'
Assert-True ($wide.rows[0].cells.Count -eq 9 -and $narrow.rows[0].documentNumber -ceq 'SYN-1') 'Complete Grid columns or the hidden profiled document number were lost.'
$script:shapeGrid.Values[0]='Hidden metadata*'
$leadingMetadata=Get-SSEReceiptGridShapeProjection $narrowState $policy
Assert-True ($leadingMetadata.rowsComplete -and $leadingMetadata.rows[0].primaryText -ceq 'Synthetic invoice' -and
 $leadingMetadata.rows[0].rowRid -ceq $wide.rows[0].rowRid -and -not $leadingMetadata.rows[0].draft) `
 'A leading hidden metadata cell replaced the profiled receipt identity or draft state.'
$script:shapeGrid.Values[0]=''
$script:shapeGrid.Title='Changed invoice'
$changed=Get-SSEReceiptGridShapeProjection $narrowState $policy
Assert-True ($changed.listFingerprint -cne $wide.listFingerprint) 'A real model change was hidden by viewport normalization.'
$script:shapeGrid.Title='Synthetic invoice';$script:shapeGrid.ClearName(8)
$unknownName=Get-SSEReceiptGridShapeProjection $wideState $policy
Assert-True (-not $unknownName.rowsComplete) 'An unreadable Grid name was silently converted into an empty value.'
$script:shapeGrid.Values[8]='SYN-1';$script:shapeGrid.Ids[8]=1
$duplicateId=Get-SSEReceiptGridShapeProjection $wideState $policy
Assert-True (-not $duplicateId.rowsComplete) 'A Grid repeating a cell identity claimed a complete inventory.'
$script:shapeGrid.Ids[8]=8;$script:shapeGrid.Current.RowCount=2
$drifted=Get-SSEReceiptGridShapeProjection $wideState $policy
Assert-True (-not $drifted.rowsComplete) 'A live Grid/count-label mismatch claimed a complete receipt inventory.'
$script:shapeGrid.Current.RowCount=1;$script:shapeGridAvailable=$false
$unavailable=Get-SSEReceiptGridShapeProjection $wideState $policy
Assert-True (-not $unavailable.rowsComplete) 'An unavailable bound Grid fell back to a claimed complete viewport.'
$script:shapeGridAvailable=$true;$script:shapeGrid.Current.RowCount=0
$empty=Get-SSEReceiptGridShapeProjection (New-GridShapeState @() 0) $policy
Assert-True ($empty.rowsComplete -and $empty.count -eq 0 -and $empty.rows.Count -eq 0) 'A proved empty Grid was not complete.'
Write-Output 'Receipt Grid: layout-independent fingerprints, hidden document number, real drift, unavailable model and proved empty inventory passed.'
. (Join-Path $PSScriptRoot 'menu-click-contract.ps1')
