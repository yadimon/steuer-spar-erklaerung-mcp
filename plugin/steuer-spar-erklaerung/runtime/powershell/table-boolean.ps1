# Typed checkbox writes in a freshly rebound table cell. Never write booleans
# through ValuePattern: Qt can acknowledge that text without changing its flag.
function Throw-SSETableBooleanError([string]$Message, [string]$Kind) {
  $error=[InvalidOperationException]::new($Message)
  $error.Data['kind']=$Kind
  throw $error
}

function Test-SSETableBooleanGeometry($Live, $Cell) {
  if (-not $Live) { return $false }
  try {
    $current=$Live.Current;$bounds=$current.BoundingRectangle
    [bool]($current.IsEnabled -and $bounds.Width -gt 0 -and $bounds.Height -gt 0 -and
      [Math]::Abs($bounds.X-$Cell.x) -le 3 -and [Math]::Abs($bounds.Y-$Cell.y) -le 3 -and
      [Math]::Abs($bounds.Width-$Cell.w) -le 3 -and [Math]::Abs($bounds.Height-$Cell.h) -le 3)
  } catch { $false }
}

function Get-SSETableBooleanBeforeClickError($Window, $Cell, [string]$Before) {
  $live=Get-LiveElement $Window $Cell.rid $Cell.aid
  if (-not $live -or ($live.GetRuntimeId() -join '.') -cne $Cell.rid -or
      [string]$live.Current.AutomationId -cne $Cell.aid) { return 'Checkbox-Zelle ist nicht mehr eindeutig gebunden.' }
  if (-not (Test-SSETableBooleanGeometry $live $Cell)) {
    return 'Frisch gebundene Checkbox-Geometrie stimmt nicht mehr.'
  }
  $pattern=$null
  if (-not $live.TryGetCurrentPattern([System.Windows.Automation.TogglePattern]::Pattern,[ref]$pattern)) {
    return 'Checkbox-Zelle bietet kein frisches TogglePattern.'
  }
  $value=$(switch (Read-SSEToggleState $pattern) {'On' {'true'} 'Off' {'false'} default {$null}})
  if ($null -eq $value) { return 'Checkbox-Zustand ist nicht eindeutig lesbar.' }
  if ($value -cne $Before) { return 'Checkbox-Zustand aenderte sich vor dem Klick.' }
  $null
}

function Test-SSETableBooleanBeforeClick($Window, $Binding, $X, $Y) {
  $null -eq (Get-SSETableBooleanBeforeClickError $Window $Binding.cell $Binding.before)
}

# A provider can report different coordinates after entering the physical DPI
# context. Carry the proven identity, then read its rectangle in that context.
function Get-SSETableBooleanPhysicalCell([IntPtr]$Hwnd, $Cell) {
  try {
    $live=Get-LiveElement $Hwnd $Cell.rid $Cell.aid
    if (-not $live -or -not $live.Current.IsEnabled -or ($live.GetRuntimeId() -join '.') -cne $Cell.rid -or
        [string]$live.Current.AutomationId -cne $Cell.aid) { return $null }
    $bounds=$live.Current.BoundingRectangle
    if ($bounds.IsEmpty -or $bounds.Width -le 0 -or $bounds.Height -le 0) { return $null }
    $physical=$Cell.PSObject.Copy()
    $physical.x=[int]$bounds.X;$physical.y=[int]$bounds.Y
    $physical.w=[int]$bounds.Width;$physical.h=[int]$bounds.Height
    if (Test-SSETableBooleanGeometry $live $physical) { return $physical }
  } catch { $null }
}

function Get-SSETableBooleanPointBinding([IntPtr]$Hwnd, $Cell) {
  $px=[int]($Cell.x+$Cell.w/2);$py=[int]($Cell.y+$Cell.h/2)
  if (-not (Get-SSEPointObstruction $Hwnd $px $py).isBoundTarget) {
    return [pscustomobject]@{ok=$false;kind='obstructed';error='Checkbox-Punkt ist vom gebundenen Fenster verdeckt.'}
  }
  try {
    $point=$script:AE::FromPoint((New-Object Windows.Point($px,$py)))
    if (-not $point) { return [pscustomobject]@{ok=$false;kind='stale';error='Checkbox-Punkt lieferte kein frisches UIA-Element.'} }
    for ($level=0; $level -lt 8 -and $point; $level++) {
      if (($point.GetRuntimeId() -join '.') -ceq [string]$Cell.rid) {
        return [pscustomobject]@{ok=$true}
      }
      $point=$WLK.GetParent($point)
    }
  } catch { return [pscustomobject]@{ok=$false;kind='stale';error='Checkbox-Punkt ist nicht mehr frisch lesbar.'} }
  # Qt may expose the partly clipped tail row with IsOffscreen=false. A
  # positive rectangle alone cannot prove that its centre is clickable.
  [pscustomobject]@{ok=$false;kind='offscreen';error='Checkbox-Mittelpunkt ist nicht in der gebundenen Zelle sichtbar.'}
}

function Get-SSETableBooleanWriteSupport([IntPtr]$Hwnd, $Cell, [string]$Before, [string]$Wanted, $InputState) {
  if ($Before -ceq $Wanted) { return [pscustomobject]@{ok=$true} }
  if ($script:DESKTOP_NAME -or -not $InputState.guard -or $null -eq $InputState.tick -or
      -not (Test-SSELastInputUnchanged $InputState.tick) -or [SW]::GetForegroundWindow() -ne $Hwnd -or
      $Cell.w -le 0 -or $Cell.h -le 0) {
    return [pscustomobject]@{ok=$false;kind='foreground-required';error='Checkbox-Aenderung braucht eine gebundene sichtbare Vordergrundsitzung.'}
  }
  $beforeError=Get-SSETableBooleanBeforeClickError $Hwnd $Cell $Before
  if ($beforeError) {
    return [pscustomobject]@{ok=$false;kind='precondition-failed';error=$beforeError}
  }
  $previous=[SW]::EnterPhysicalDpiContext()
  if ($previous -eq [IntPtr]::Zero) { return [pscustomobject]@{ok=$false;kind='unsupported';error='Physischer Checkbox-Klick ist nicht verfuegbar.'} }
  try {
    $physical=Get-SSETableBooleanPhysicalCell $Hwnd $Cell
    if (-not $physical) {
      return [pscustomobject]@{ok=$false;kind='precondition-failed';error='Physische Checkbox-Geometrie ist nicht frisch gebunden.'}
    }
    $physicalError=Get-SSETableBooleanBeforeClickError $Hwnd $physical $Before
    if ($physicalError) {
      return [pscustomobject]@{ok=$false;kind='precondition-failed';error=$physicalError}
    }
    $point=Get-SSETableBooleanPointBinding $Hwnd $physical
  }
  finally { if (-not [SW]::RestoreDpiContext($previous)) { throw 'Checkbox-DPI-Vorpruefung konnte den Kontext nicht wiederherstellen.' } }
  if (-not $point.ok) { return $point }
  if (-not (Test-SSELastInputUnchanged $InputState.tick) -or [SW]::GetForegroundWindow() -ne $Hwnd) {
    return [pscustomobject]@{ok=$false;kind='interference';error='Fokus oder Eingabe-Epoche aenderte sich bei der Checkbox-Vorpruefung.'}
  }
  [pscustomobject]@{ok=$true;physicalCell=$physical}
}

function Invoke-SSETableBooleanWrite([IntPtr]$Hwnd, $Cell, [string]$ExpectedBefore,
    [string]$Wanted, $InputState, $ProvedPhysicalCell=$null) {
  if ($ExpectedBefore -cnotin @('true','false') -or $Wanted -cnotin @('true','false')) {
    Throw-SSETableBooleanError 'Checkbox braucht eindeutige boolesche Vor-/Nachwerte.' 'bad-args'
  }
  $live=Get-LiveElement $Hwnd $Cell.rid $Cell.aid
  $pattern=$null
  if (-not $live -or -not $live.TryGetCurrentPattern([System.Windows.Automation.TogglePattern]::Pattern,[ref]$pattern)) {
    Throw-SSETableBooleanError 'Checkbox-Zelle ist nicht mehr typisiert gebunden.' 'precondition-failed'
  }
  $state=Read-SSEToggleState $pattern
  $before=$(switch ($state) {'On' {'true'} 'Off' {'false'} default {$null}})
  if ($null -eq $before -or $before -cne $ExpectedBefore) {
    Throw-SSETableBooleanError 'Checkbox-Zustand aenderte sich vor dem Schreiben.' 'precondition-failed'
  }
  if ($ProvedPhysicalCell -and ($ProvedPhysicalCell.rid -cne $Cell.rid -or $ProvedPhysicalCell.aid -cne $Cell.aid)) {
    Throw-SSETableBooleanError 'Physische Checkbox-Bindung gehoert zu einer anderen Zelle.' 'precondition-failed'
  }
  if (-not $ProvedPhysicalCell -and -not (Test-SSETableBooleanGeometry $live $Cell)) {
    Throw-SSETableBooleanError 'Frisch gebundene Checkbox-Geometrie stimmt nicht mehr.' 'precondition-failed'
  }
  if ($before -ceq $Wanted) { return [pscustomobject]@{before=$before;after=$before;method='noop-already-target';mutationAttempted=$false} }
  if ($script:DESKTOP_NAME) { Throw-SSETableBooleanError 'Tabellen-Checkbox braucht den sichtbaren Desktop.' 'hidden-desktop' }
  if (-not $InputState.guard -or $null -eq $InputState.tick -or -not (Test-SSELastInputUnchanged $InputState.tick) -or
      [SW]::GetForegroundWindow() -ne $Hwnd) {
    Throw-SSETableBooleanError 'Fokus oder Eingabe-Epoche ging vor dem Checkbox-Klick verloren.' 'interference'
  }
  $previous=[SW]::EnterPhysicalDpiContext()
  if ($previous -eq [IntPtr]::Zero) { Throw-SSETableBooleanError 'Physischer Checkbox-Klick ist nicht verfuegbar.' 'unsupported' }
  try {
    # One guarded click is the primary write for the supported Qt table.
    # TogglePattern is used as evidence; Toggle() is not a reliable write here.
    $physical=$(if ($ProvedPhysicalCell) { $ProvedPhysicalCell } else { Get-SSETableBooleanPhysicalCell $Hwnd $Cell })
    if (-not $physical) {
      Throw-SSETableBooleanError 'Physische Checkbox-Geometrie ist nicht frisch gebunden.' 'precondition-failed'
    }
    $click=Click-VerifiedPoint $Hwnd $physical $InputState.tick -RequireForeground -ForegroundAttempts 1 `
      -ExpectedRuntimeId ([string]$Cell.rid) -ThrowOnFailure `
      -BeforeClickCheck {param($window,$binding,$x,$y) Test-SSETableBooleanBeforeClick $window $binding $x $y} `
      -BeforeClickBinding ([pscustomobject]@{cell=$physical;before=$ExpectedBefore})
    $InputState.tick=$click.inputTickAfterClick
    if ($null -eq $InputState.tick) { Throw-SSETableBooleanError 'Eigene Checkbox-Eingabe-Epoche ist nicht lesbar.' 'interference' }
    for ($attempt=1; $attempt -le 3; $attempt++) {
      if (-not (Test-SSELastInputUnchanged $InputState.tick) -or [SW]::GetForegroundWindow() -ne $Hwnd) {
        Throw-SSETableBooleanError 'Fremde Eingabe oder Fokusverlust nach dem Checkbox-Klick.' 'interference'
      }
      if ($null -eq (Get-SSETableBooleanBeforeClickError $Hwnd $physical $Wanted)) {
        return [pscustomobject]@{before=$before;after=$Wanted;method='verified-cell-click';mutationAttempted=$true}
      }
      if ($attempt -lt 3) { Start-Sleep -Milliseconds 100 }
    }
    Throw-SSETableBooleanError 'Checkbox-Nachwert ist nicht bestaetigt; kein zweiter Klick.' 'postcondition-failed'
  } finally {
    if (-not [SW]::RestoreDpiContext($previous)) { throw 'Checkbox-DPI-Kontext konnte nicht wiederhergestellt werden.' }
  }
}
