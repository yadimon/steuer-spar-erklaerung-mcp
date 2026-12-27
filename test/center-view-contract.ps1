$ErrorActionPreference = 'Stop'
. (Join-Path $PSScriptRoot 'ast-nodes.ps1')
$tokens = $errors = $null
$worker = Join-Path (Split-Path $PSScriptRoot -Parent) 'powershell/sse-worker.ps1'
$ast = [Management.Automation.Language.Parser]::ParseFile($worker, [ref]$tokens, [ref]$errors)
if ($errors.Count) { throw $errors[0].Message }
$definitions = @(Get-TestAstNodes $ast ([Management.Automation.Language.FunctionDefinitionAst]))
$parser = @($definitions.Where({ $_.Name -ceq 'Get-SSECenterViewFromTree' }))
if ($parser.Count -ne 1) { throw 'Expected one Center tree parser.' }
Invoke-Expression $parser[0].Extent.Text

$content = 'Center.m_taxFolderContentPage'
$header = "$content.m_taxfolderContentHeader"
$page = "$content.m_itemViewLayoutStackedWidget.m_emptyStatePage"
$directory = [pscustomobject]@{ type='CheckBox'; aid="$header.m_buttonStorageDirectory"; checked=$false }
$recent = [pscustomobject]@{ type='CheckBox'; aid="$header.m_buttonStorageRecent"; checked=$true }
$group = [pscustomobject]@{ type='Group'; aid=$page }
$image = [pscustomobject]@{ type='Image'; aid="$page.m_emptyDataFolderLabel" }
$list = [pscustomobject]@{ type='List'; aid="$content.m_taxFilesView" }
$item = [pscustomobject]@{ type='ListItem'; aid=$list.aid; name='Example' }
$path = [pscustomobject]@{ type='Text'; aid="$content.m_currentDataPathLabel" }
$empty = @($directory, $recent, $group, $image)
$stats = @{ truncated=$false; depthLimited=$false; err=0; cyc=0 }

$view = Get-SSECenterViewFromTree @{ nodes=$empty; stats=$stats }
if (-not $view.valid -or $view.mode -cne 'Zuletzt verwendet' -or
    $view.caseNodes.Count -or $view.list.Count -or $view.path.Count) { throw 'Empty recent view lost.' }
$view = Get-SSECenterViewFromTree @{ nodes=@($directory, $recent, $list, $item); stats=$stats }
if ($view.mode -cne 'Zuletzt verwendet' -or $view.caseNodes.Count -ne 1) { throw 'Existing list lost.' }

function Assert-InvalidCenterView($nodes, $snapshotStats = $stats) {
  $result = Get-SSECenterViewFromTree @{ nodes=$nodes; stats=$snapshotStats } -AllowInvalid
  if ($result.valid) { throw "Ambiguous Center view accepted: $($result.diagnostic)" }
}
Assert-InvalidCenterView @($directory, $recent)
Assert-InvalidCenterView @($directory, $recent, $group)
Assert-InvalidCenterView @($directory, $recent, $image)
Assert-InvalidCenterView @($directory, $recent, $group, [pscustomobject]@{type='Image'; aid='Other.m_emptyDataFolderLabel'})
foreach ($conflict in @($group, $image, $directory, $recent, $list, $item, $path)) {
  Assert-InvalidCenterView ($empty + $conflict)
}
foreach ($field in @('truncated', 'depthLimited', 'err', 'cyc')) {
  $partial = $stats.Clone()
  $partial[$field] = 1
  Assert-InvalidCenterView $empty $partial
}
$directory.checked = $true
Assert-InvalidCenterView $empty
$recent.checked = $false
Assert-InvalidCenterView $empty
$view = Get-SSECenterViewFromTree @{ nodes=@($directory, $recent, $path, $list, $item); stats=$stats }
if ($view.mode -cne 'Verzeichnis' -or $view.caseNodes.Count -ne 1) { throw 'Directory view lost.' }
Write-Output 'Center view: verified empty history, regular lists and rejection of partial or conflicting evidence.'
