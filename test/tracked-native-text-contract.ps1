$ErrorActionPreference = 'Stop'
$repo=Split-Path -Parent $PSScriptRoot
$WorkerPath=Join-Path $repo 'powershell/sse-worker.ps1'
. (Join-Path $repo 'powershell/table-values.ps1')

# Run the production commit against deterministic native/UIA boundaries. These
# types cannot send real input or operate a desktop window.
Add-Type -TypeDefinition @'
using System;
using System.Collections.Generic;
namespace System.Windows.Automation {
  public sealed class ValueState {
    public bool IsReadOnly;
    private string value;
    public string Value {
      get {
        if(SW.NativeSent && !SW.TabSent) {
          SW.PreTabReads++;
          if(SW.PreTabReadMode==1)return null;
          if(SW.PreTabReadMode==2)throw new InvalidOperationException("synthetic pre-commit value read unavailable");
        }
        if(SW.NativeSent && !SW.TabSent && SW.ForeignDuringPreTabRead) { SW.Tick++; SW.ForeignDuringPreTabRead=false; }
        return value;
      }
      set { this.value=value; }
    }
  }
  public sealed class ValuePattern {
    public static readonly object Pattern = new object();
    public ValueState Current = new ValueState();
    public void SetValue(string value) {
      SW.Events.Add("focusless-set"); Current.Value=value;
      if(SW.UpdateNameOnSet) SW.BoundTarget.Current.Name=SW.SetNameOverrideEnabled?SW.SetName:value;
      if(SW.SetRawOverrideEnabled) Current.Value=SW.SetRaw;
    }
  }
  public sealed class SelectionState { public bool IsSelected; }
  public sealed class SelectionItemPattern {
    public static readonly object Pattern = new object();
    public SelectionState Current = new SelectionState();
    public void Select() {
      SW.SelectionCalls++; Current.IsSelected=SW.SelectionAccepted;
      if(SW.SelectMutationEnabled) SW.Value.Current.Value=SW.SelectNull?null:SW.SelectRaw;
      if(SW.SelectNameMutationEnabled) SW.BoundTarget.Current.Name=SW.SelectName;
    }
  }
  public static class ControlType {
    public static readonly CommitControlType Table=new CommitControlType { ProgrammaticName="ControlType.Table" };
    public static readonly CommitControlType DataItem=new CommitControlType { ProgrammaticName="ControlType.DataItem" };
  }
  public sealed class AutomationElement {
    public static object FocusedElement;
    public static CommitMain FromHandle(IntPtr value) { return new CommitMain(); }
  }
}
namespace SseTrackedTextFixture {
  public static class SendKeys {
    public static void SendWait(string keys) {
      SW.Events.Add(keys); SW.Tick++;
      if (keys == "{BACKSPACE}") { SW.Value.Current.Value = ""; SW.Selected=false; SW.NativeSent=true; }
      if (keys == "{TAB}") { SW.TabSent=true; if(SW.PostTabOverride) SW.Value.Current.Value=SW.PostTabNull?null:SW.PostTabValue; }
    }
  }
}
public sealed class CommitRectangle { public double X=20, Y=30, Width=80, Height=20; }
public sealed class CommitMainCurrent { public int ProcessId=100; }
public sealed class CommitMain {
  public CommitMainCurrent Current=new CommitMainCurrent();
  public void SetFocus() { SW.MainFocusCalls++; }
}
public sealed class CommitControlType { public string ProgrammaticName = "ControlType.Edit"; }
public sealed class CommitCurrent {
  public int ProcessId=99;
  public string Name="";
  public CommitRectangle BoundingRectangle = new CommitRectangle();
  public bool HasKeyboardFocus = true;
  public string AutomationId = "bound-field";
  public CommitControlType ControlType = new CommitControlType();
}
public sealed class CommitTarget {
  public CommitCurrent Current = new CommitCurrent();
  public bool TryGetCurrentPattern(object pattern, out object value) {
    value=null;
    if(ReferenceEquals(pattern,System.Windows.Automation.ValuePattern.Pattern)) { value=SW.Value; return true; }
    if(ReferenceEquals(pattern,System.Windows.Automation.SelectionItemPattern.Pattern) && SW.SelectionAvailable) {
      value=SW.Selection; return true;
    }
    return false;
  }
  public void SetFocus() {
    SW.FocusCalls++;
    if(SW.FocusMutationEnabled) SW.Value.Current.Value=SW.FocusNull?null:SW.FocusRaw;
    if(SW.FocusNameMutationEnabled) Current.Name=SW.FocusName;
    if(SW.FocusReadOnly) SW.Value.Current.IsReadOnly=true;
  }
  public int[] GetRuntimeId() { return new int[] { 7, 1 }; }
}
public sealed class CommitWalker {
  public CommitTarget GetParent(object value) {
    SW.ParentReads++;
    return ReferenceEquals(value,SW.BoundTarget)?SW.TableParent:null;
  }
}
public static class SW {
  public static bool FocusMutationEnabled=false, FocusNull=false;
  public static string FocusRaw="";
  public static bool FocusNameMutationEnabled=false, FocusReadOnly=false;
  public static string FocusName="";
  public static bool ClickMutationEnabled=false, ClickNull=false, ClickFocusAccepted=true;
  public static string ClickRaw="";
  public static bool ClickNameMutationEnabled=false;
  public static string ClickName="";
  public static bool SelectMutationEnabled=false, SelectNull=false, SelectNameMutationEnabled=false;
  public static string SelectRaw="", SelectName="";
  public static bool SelectionAvailable=true, SelectionAccepted=true, UpdateNameOnSet=false, SetRawOverrideEnabled=false;
  public static bool SetNameOverrideEnabled=false;
  public static string SetRaw="", SetName="";
  public static int SelectionCalls=0, ParentReads=0, FocusCalls=0, MainFocusCalls=0;
  public static System.Windows.Automation.SelectionItemPattern Selection=new System.Windows.Automation.SelectionItemPattern();
  public static CommitTarget TableParent;
  public static CommitTarget BoundTarget;
  public static void SetRawNull(){Value.Current.Value=null;}
  public static void SetNameNull(){BoundTarget.Current.Name=null;}
  public struct PT { public int X, Y; }
  public static System.Windows.Automation.ValuePattern Value = new System.Windows.Automation.ValuePattern();
  public static List<string> Events = new List<string>();
  public static uint Tick = 1;
  public static IntPtr Foreground = new IntPtr(7);
  public static bool Valid = true, ForeignHit = false, Selected = false, QueuedModel = false;
  public static bool CursorAccepted = true, CursorReadable = true, CursorDrift = false;
  public static int CursorX, CursorY;
  public static string Outcome = "success", LastText, Pending="";
  public static bool NativeSent=false,TabSent=false,ForeignDuringPreTabRead=false;
  public static int PreTabReads=0,PreTabReadMode=0;
  public static bool PostTabOverride=false,PostTabNull=false,InputEchoOverride=false;
  public static string PostTabValue,InputEcho;
  public static bool IsWindow(IntPtr hwnd) { return Valid; }
  public static IntPtr GetForegroundWindow() { return Foreground; }
  public static bool SetWindowPos(IntPtr window,IntPtr after,int x,int y,int width,int height,int flags) { return true; }
  public static uint GetWindowThreadProcessId(IntPtr hwnd, out int pid) { pid=hwnd.ToInt64()==7?100:200; return 1; }
  public static IntPtr WindowFromPoint(PT point) { return new IntPtr(ForeignHit?8:7); }
  public static IntPtr GetAncestor(IntPtr hwnd, uint flags) { return hwnd; }
  public static bool PostMessage(IntPtr hwnd, uint message, IntPtr wparam, IntPtr lparam) {
    Events.Add(message==0x0100?"post-tab-down":"post-tab-up"); return true;
  }
  public static bool SetCursorPos(int x, int y) {
    Events.Add("cursor"); if(CursorAccepted) { CursorX=x; CursorY=y; } return CursorAccepted;
  }
  public static bool GetCursorPos(out PT point) {
    point=new PT { X=CursorX+(CursorDrift?1:0),Y=CursorY }; return CursorReadable;
  }
  public static void mouse_event(uint flags, uint x, uint y, uint data, IntPtr extra) {
    Events.Add("mouse");
    if(flags==0x0004) {
      Tick++;
      if(ClickFocusAccepted) {
        BoundTarget.Current.HasKeyboardFocus=true;
        System.Windows.Automation.AutomationElement.FocusedElement=BoundTarget;
      }
      if(ClickMutationEnabled) Value.Current.Value=ClickNull?null:ClickRaw;
      if(ClickNameMutationEnabled) BoundTarget.Current.Name=ClickName;
    }
  }
  // The only accepted key events are the four of one Ctrl+A chord, in order and
  // without a scan code: Ctrl down, A down, A up, Ctrl up. The complete chord is
  // one own input step and selects the content of the field.
  public static int ChordStep=0;
  public static void keybd_event(byte vk, byte scan, uint flags, IntPtr extra) {
    byte[] keys={0x11,0x41,0x41,0x11}; uint[] transitions={0,0,2,2};
    if(vk!=keys[ChordStep] || scan!=0 || flags!=transitions[ChordStep]) {
      Events.Add("unexpected-key:"+vk+":"+scan+":"+flags); ChordStep=0; return;
    }
    ChordStep=(ChordStep+1)%4;
    if(ChordStep==0) { Events.Add("ctrl+a"); Tick++; Selected=true; }
  }
  public static bool SendUnicodeText(string text) {
    Events.Add("unicode"); LastText+=text; Tick++;
    if (Selected) { Value.Current.Value=""; Pending=""; Selected=false; }
    if (QueuedModel && Outcome=="success") {
      for (int i=0;i<text.Length;i++) {
        if (char.IsHighSurrogate(text[i]) && i+1<text.Length && char.IsLowSurrogate(text[i+1])) {
          Value.Current.Value+=text.Substring(i,2); i++;
        } else { Pending+=text[i]; }
      }
    } else { Value.Current.Value+=Outcome=="success"?text:text.Substring(0,1); }
    if(InputEchoOverride) Value.Current.Value=InputEcho;
    NativeSent=true;
    if (Outcome=="throw") throw new InvalidOperationException("partial native failure");
    return Outcome=="success";
  }
  public static void FlushModel() { if(!string.IsNullOrEmpty(Pending)) Value.Current.Value+=Pending; Pending=""; }
}
'@

$workerSource=[IO.File]::ReadAllText($workerPath).Replace('[System.Windows.Forms.SendKeys]','[SseTrackedTextFixture.SendKeys]')
if([SseTrackedTextFixture.SendKeys].FullName -cne 'SseTrackedTextFixture.SendKeys') {throw 'The commit contract did not bind its isolated input recorder.'}
$ast = [Management.Automation.Language.Parser]::ParseInput($workerSource, [ref]$null, [ref]$null)
foreach ($name in @('Commit-TrackedValue','Commit-TrackedValueFocusless','New-SSECommitResult','Send-SSETrackedLiteralText','Get-SSETrackedCharacterSubstitution','Get-SSETrackedDateParts','Test-SSETrackedValueEquivalent','Test-SSETrackedFieldValue','Test-SSETrackedCommitPrecondition','Get-SSEReceiptManagerBoundFieldObservation')) {
  $definition = @($ast.FindAll({ param($node)
    $node -is [Management.Automation.Language.FunctionDefinitionAst] -and $node.Name -ceq $name
  }, $true))
  if ($definition.Count -ne 1) { throw "Ambiguous production function: $name" }
  Invoke-Expression $definition[0].Extent.Text
}
if((Get-Command Commit-TrackedValue).ScriptBlock.ToString().Contains('[System.Windows.Forms.SendKeys]')) {throw 'A framework input endpoint escaped the synthetic commit binding.'}

function Show-SSEWindow {
  param($Hwnd)
  $script:showCalls++
  if($script:inputDuringShow){[SW]::Tick++}
  $true
}
function Get-LiveElement { param($Hwnd, $Rid, $Aid) $script:target }
function Get-SSELastInputTick { [SW]::Tick }
function Test-SSELastInputUnchanged {
  param($Expected)
  $script:guardChecks++
  ($script:failGuard -ne $script:guardChecks) -and $Expected -eq [SW]::Tick
}
function Set-SSEForegroundLeaseInputCheckpoint {
  param($Tick, $Point)
  $script:checkpoints.Add($Tick)
  $script:SSE_FOREGROUND_LEASE.lastOwnedInputTick=$Tick
}
function Complete-SSEPhysicalSection { param($Hwnd) $script:completed++ }
function Start-Sleep {
  param($Milliseconds)
  $script:sleeps.Add([int]$Milliseconds); [SW]::FlushModel()
  # Only the fixtures that run into a production focus or readback timeout
  # sleep for real. That bounds their polling without changing the production
  # clock or logic.
  if ($script:boundedPolling) { [Threading.Thread]::Sleep([int]$Milliseconds) }
}
function Get-SSEWindowClassName { param($Hwnd) 'foreign-test-window' }
function Get-SSEWindowTitleText { param($Hwnd) 'foreign-test-window' }
function Get-SSETextSha256 { param($Text) 'test-fingerprint' }

function Reset-TestState {
  [SW]::NativeSent=$false;[SW]::TabSent=$false;[SW]::ForeignDuringPreTabRead=$false
  [SW]::PreTabReads=0;[SW]::PreTabReadMode=0
  [SW]::PostTabOverride=$false;[SW]::PostTabNull=$false;[SW]::PostTabValue=$null;[SW]::InputEchoOverride=$false;[SW]::InputEcho=$null
  $script:DESKTOP_NAME = ''
  $script:SSE_TRACKED_PLAN_INPUT_CONTEXT=$null
  $script:showCalls=0;$script:inputDuringShow=$false
  [SW]::FocusMutationEnabled=$false;[SW]::FocusNull=$false;[SW]::FocusRaw=''
  [SW]::FocusNameMutationEnabled=$false;[SW]::FocusName='';[SW]::FocusReadOnly=$false
  [SW]::ClickNameMutationEnabled=$false;[SW]::ClickName=''
  [SW]::SelectMutationEnabled=$false;[SW]::SelectNull=$false;[SW]::SelectRaw=''
  [SW]::SelectNameMutationEnabled=$false;[SW]::SelectName=''
  [SW]::SelectionAvailable=$true;[SW]::SelectionAccepted=$true
  [SW]::Selection=new-object System.Windows.Automation.SelectionItemPattern
  [SW]::SelectionCalls=0;[SW]::ParentReads=0;[SW]::FocusCalls=0;[SW]::MainFocusCalls=0
  [SW]::UpdateNameOnSet=$false;[SW]::SetRawOverrideEnabled=$false;[SW]::SetRaw=''
  [SW]::SetNameOverrideEnabled=$false;[SW]::SetName=''
  $script:target = New-Object CommitTarget
  [SW]::BoundTarget=$script:target;[SW]::ClickMutationEnabled=$false;[SW]::ClickNull=$false;[SW]::ClickRaw='';[SW]::ClickFocusAccepted=$true
  [System.Windows.Automation.AutomationElement]::FocusedElement=$null
  [SW]::TableParent=New-Object CommitTarget
  [SW]::TableParent.Current.ControlType=[System.Windows.Automation.ControlType]::Table
  $script:WLK=New-Object CommitWalker;$script:boundedPolling=$false
  $script:node = [pscustomobject]@{ rid='7.1'; aid='bound-field'; x=20; y=30; w=80; h=20 }
  [SW]::Value.Current.Value = 'before'; [SW]::Value.Current.IsReadOnly = $false
  [SW]::Events.Clear(); [SW]::LastText=$null; [SW]::Tick=1
  # Receipt dispatcher fragments inherit the exact original compound lease.
  # Standalone commits still use their own explicit input baseline.
  $script:updateWatch=New-Object object
  $script:SSE_FOREGROUND_LEASE=[pscustomobject]@{watch=$script:updateWatch;lastOwnedInputTick=[uint64]1}
  [SW]::Foreground=[IntPtr]7; [SW]::Valid=$true; [SW]::ForeignHit=$false; [SW]::Outcome='success'
  [SW]::Selected=$false; [SW]::QueuedModel=$false; [SW]::Pending=''; [SW]::ChordStep=0
  [SW]::CursorAccepted=$true; [SW]::CursorReadable=$true; [SW]::CursorDrift=$false
  $script:guardChecks=0; $script:failGuard=0; $script:completed=0
  $script:sleeps = New-Object 'System.Collections.Generic.List[int]'
  $script:checkpoints = New-Object 'System.Collections.Generic.List[uint32]'
}
function Assert-True { param($Condition, $Message) if (-not $Condition) { throw $Message } }

# Every assertion below runs the actual parsed commit, with non-native types.
$rawCases=@(
 @{id='default-case';kind='';actual='test';expected='Test';nullRaw=$false;focus=$false;method='epoch-value-changed'},
 @{id='text-case';kind='text';actual='test';expected='Test';nullRaw=$false;focus=$false;method='epoch-value-changed'},
 @{id='text-space';kind='text';actual='T est';expected='Test';nullRaw=$false;focus=$false;method='epoch-value-changed'},
 @{id='text-punctuation';kind='text';actual='a,b';expected='a.b';nullRaw=$false;focus=$false;method='epoch-value-changed'},
 @{id='text-number';kind='text';actual='1.000';expected='1000';nullRaw=$false;focus=$false;method='epoch-value-changed'},
 @{id='text-null';kind='text';actual='';expected='';nullRaw=$true;focus=$false;method='epoch-value-changed'},
 @{id='expected-null';kind='text';actual='';expected='';expectedNull=$true;nullRaw=$false;focus=$false;method='epoch-value-changed'},
 @{id='focus-case';kind='text';actual='test';expected='Test';nullRaw=$false;focus=$true;method='epoch-value-changed-after-focus'},
 @{id='focus-space';kind='text';actual='T est';expected='Test';nullRaw=$false;focus=$true;method='epoch-value-changed-after-focus'},
 @{id='focus-null';kind='text';actual='';expected='';nullRaw=$true;focus=$true;method='epoch-value-changed-after-focus'},
 @{id='click-case';kind='text';actual='test';expected='Test';nullRaw=$false;point=$true;events='cursor|mouse|mouse';method='epoch-value-changed-after-focus'},
 @{id='click-space';kind='text';actual='T est';expected='Test';nullRaw=$false;point=$true;events='cursor|mouse|mouse';method='epoch-value-changed-after-focus'},
 @{id='click-null';kind='text';actual='';expected='';nullRaw=$true;point=$true;events='cursor|mouse|mouse';method='epoch-value-changed-after-focus'},
 @{id='currency-comma-dot';kind='currency';actual='1,000';expected='1.000';nullRaw=$false;method='epoch-value-changed'},
 @{id='currency-different';kind='currency';actual='13,00';expected='12,00';nullRaw=$false;method='epoch-value-changed'},
 @{id='currency-focus-magnitude';kind='currency';actual='1,000';expected='1.000';nullRaw=$false;focus=$true;method='epoch-value-changed-after-focus'},
 @{id='currency-click-magnitude';kind='currency';actual='1,000';expected='1.000';nullRaw=$false;point=$true;events='cursor|mouse|mouse';method='epoch-value-changed-after-focus'}
)
foreach($case in $rawCases){
 Reset-TestState
 [SW]::Value.Current.Value=$case.expected
 if($case.point){$script:target.Current.HasKeyboardFocus=$false;[SW]::ClickMutationEnabled=$true;[SW]::ClickRaw=$case.actual;[SW]::ClickNull=$case.nullRaw}
 elseif($case.focus){[SW]::FocusMutationEnabled=$true;[SW]::FocusRaw=$case.actual;[SW]::FocusNull=$case.nullRaw}
 else{[SW]::Value.Current.Value=$case.actual;if($case.nullRaw){[SW]::SetRawNull()}}
 $expectedArgument=$case.expected
 if($case.expectedNull){$expectedArgument=$null}
 $result=Commit-TrackedValue ([IntPtr]7) $script:node 'Synthetic New' $expectedArgument $case.kind
 Assert-True ($result.method -ceq $case.method) ('Fresh value guard did not refuse '+$case.id+'; method='+$result.method+'; events='+[SW]::Events.Count)
 Assert-True (([SW]::Events -join '|') -ceq [string]$case.events) ('Rejected raw precondition sent value input: '+$case.id)
 Assert-True ($result.interference -and -not $result.inputInterference) 'Value drift must stop without claiming foreign input.'
 Assert-True (-not $result.details.mutationStarted -and $script:completed -eq 1) 'Refused raw precondition lost cleanup or began value input.'
}
foreach($case in @(
 @{kind='currency';actual='1234,00';expected='1.234,00';requested='2345,00';focus=$false},
 @{kind='date';actual='15.07';expected='15.07.2026';requested='16.07.2026';focus=$false},
 @{kind='currency';actual='1234,00';expected='1.234,00';requested='2345,00';focus=$true},
 @{kind='date';actual='15.07';expected='15.07.2026';requested='16.07.2026';focus=$true},
 @{kind='currency';actual='1234,00';expected='1.234,00';requested='2345,00';point=$true;events='cursor|mouse|mouse|ctrl+a|unicode|{TAB}'},
 @{kind='date';actual='15.07';expected='15.07.2026';requested='16.07.2026';point=$true;events='cursor|mouse|mouse|ctrl+a|unicode|{TAB}'}
)){
 Reset-TestState;[SW]::Value.Current.Value=$case.expected
 if($case.point){$script:target.Current.HasKeyboardFocus=$false;[SW]::ClickMutationEnabled=$true;[SW]::ClickRaw=$case.actual}
 elseif($case.focus){[SW]::FocusMutationEnabled=$true;[SW]::FocusRaw=$case.actual}
 else{[SW]::Value.Current.Value=$case.actual}
 $result=Commit-TrackedValue ([IntPtr]7) $script:node $case.requested $case.expected $case.kind
 Assert-True ($result.method -ceq 'verified-keyboard-replace') 'Explicit currency/date precondition formatting was rejected.'
 $expectedEvents=$(if($case.point){$case.events}else{'ctrl+a|unicode|{TAB}'})
 Assert-True (([SW]::Events -join '|') -ceq $expectedEvents) 'Positive formatted control replayed input.'
}
Reset-TestState;[SW]::Value.Current.Value=''
$emptyCurrent=Commit-TrackedValue ([IntPtr]7) $script:node 'Synthetic New' '' 'text'
Assert-True ($emptyCurrent.method -ceq 'verified-keyboard-replace' -and ([SW]::Events -join '|') -ceq 'ctrl+a|unicode|{TAB}') 'A readable empty original value was confused with an unknown original.'
foreach($case in @(
 @{actual='Test';expected='Test';nullRaw=$false;method='focusless-process-mismatch'},
 @{actual='test';expected='Test';nullRaw=$false;method='epoch-value-changed'},
 @{actual='T est';expected='Test';nullRaw=$false;method='epoch-value-changed'},
 @{actual='';expected='';nullRaw=$true;method='epoch-value-changed'},
 @{actual='';expected='';nullRaw=$false;expectedNull=$true;method='epoch-value-changed'},
 @{actual='';expected='';business='15.07';name='15.07';type='DataItem';nullRaw=$true;method='epoch-value-changed'},
 @{actual='';expected='';business='15.07';name='15.07';type='DataItem';nullRaw=$false;method='focusless-process-mismatch'}
)){
 Reset-TestState;$script:DESKTOP_NAME='synthetic'
 $script:node|Add-Member NoteProperty type ([string]$case.type)
 $script:target.Current.Name=[string]$case.name
 [SW]::Value.Current.Value=$case.actual;if($case.nullRaw){[SW]::SetRawNull()}
 $expectedArgument=$case.expected;if($case.expectedNull){$expectedArgument=$null}
 if($case.type -ceq 'DataItem'){$expectedArgument=[pscustomobject]@{raw=$case.expected;name=$case.name;value=$case.business}}
 $result=Commit-TrackedValueFocusless ([IntPtr]7) $script:node 'Synthetic New' $expectedArgument 'text'
 Assert-True ($result.method -ceq $case.method) 'Focusless raw guard did not stop at its explicit non-native boundary.'
 Assert-True ([SW]::Events.Count -eq 0) 'Focusless raw guard emitted input.'
}
foreach($case in @(
 @{kind='text';before='Test';current='test';nullRaw=$false;method='epoch-value-changed-after-focus';events=''},
 @{kind='text';before='';current='';nullRaw=$true;method='epoch-value-changed-after-focus';events=''},
 @{kind='currency';before='1.234,00';current='1234,00';nullRaw=$false;method='verified-focusless-value-pattern-tab';events='focusless-set|post-tab-down|post-tab-up'}
)){
 Reset-TestState;$script:DESKTOP_NAME='synthetic';$script:target.Current.ProcessId=100
 $script:node|Add-Member NoteProperty type 'Edit'
 [SW]::Value.Current.Value=$case.before;[SW]::FocusMutationEnabled=$true;[SW]::FocusRaw=$case.current;[SW]::FocusNull=$case.nullRaw
 $result=Commit-TrackedValueFocusless ([IntPtr]7) $script:node 'Synthetic New' $case.before $case.kind
 Assert-True ($result.method -ceq $case.method) ('Focusless commit did not recheck after focus; method='+$result.method+'; events='+[SW]::Events.Count)
 Assert-True (([SW]::Events -join '|') -ceq $case.events) 'Focusless commit wrote an unowned value or replayed its queue.'
}
Write-Output 'Fresh commit preconditions: text/raw drift and null rejected, explicit format controls passed.'

function Initialize-DataItemFixture {
  param($Raw, $Name)
  Reset-TestState
  $script:node | Add-Member NoteProperty type 'DataItem'
  $script:target.Current.ControlType=[System.Windows.Automation.ControlType]::DataItem
  $script:target.Current.ProcessId=100
  $script:target.Current.Name=$Name
  [SW]::Value.Current.Value=$Raw
  [SW]::UpdateNameOnSet=$true
}

# A DataItem can keep an empty/opaque raw placeholder while its actual Name
# changes. Run both physical focus paths, not just the high-level mock.
foreach ($phase in @('initial','focus','point')) {
  foreach ($case in @(
    @{kind='date';raw='';name='15.07';business='15.07.2026';changed='16.07'},
    @{kind='date';raw='15.07';name='15.07.2026';business='15.07';changed='15.07';changedRaw='15.07.2027';changeRaw=$true},
    @{kind='date';raw='15.07.2026';name='15.07';business='15.07';changed='15.07.2027';changedRaw='15.07';changeRaw=$true},
    @{kind='text';raw='opaque';name='Test';business='Test';changed='test'},
    @{kind='currency';raw='1000';name='1.000,00';business='1000';changed='2.000,00'},
    @{kind='date';raw='15.07';name='15.07';business='15.07.2026';changed='15.07.2027'}
  )) {
    Initialize-DataItemFixture $case.raw $case.name
    $snapshot=[pscustomobject]@{raw=$case.raw;name=$case.name;value=$case.business}
    switch ($phase) {
      'initial' { $script:target.Current.Name=$case.changed;if($case.changeRaw){[SW]::Value.Current.Value=$case.changedRaw} }
      'focus' { [SW]::FocusNameMutationEnabled=$true;[SW]::FocusName=$case.changed;if($case.changeRaw){[SW]::FocusMutationEnabled=$true;[SW]::FocusRaw=$case.changedRaw} }
      'point' {
        $script:target.Current.HasKeyboardFocus=$false
        [SW]::ClickNameMutationEnabled=$true;[SW]::ClickName=$case.changed
        if($case.changeRaw){[SW]::ClickMutationEnabled=$true;[SW]::ClickRaw=$case.changedRaw}
      }
    }
    $result=Commit-TrackedValue ([IntPtr]7) $script:node 'Synthetic New' $snapshot $case.kind
    $expectedMethod=$(if($phase -ceq 'initial'){'epoch-value-changed'}else{'epoch-value-changed-after-focus'})
    $expectedEvents=$(if($phase -ceq 'point'){'cursor|mouse|mouse'}else{''})
    Assert-True ($result.method -ceq $expectedMethod) ('DataItem Name drift passed physical boundary: '+$phase+'/'+$case.kind)
    Assert-True (([SW]::Events -join '|') -ceq $expectedEvents) 'DataItem refusal sent value input.'
    Assert-True ($result.interference -and -not $result.inputInterference -and -not $result.details.mutationStarted) 'DataItem value drift lost its guard-only classification.'
    Assert-True ($script:completed -eq 1) 'DataItem refusal did not complete its physical section.'
  }
}

# A table cell takes ValuePattern straight into its model. The focusless
# commit binds Raw, Name and business value directly before that one write and
# leaves selection and keyboard focus alone, whatever state they are in.
foreach ($case in @(
  @{id='name';kind='currency';raw='';name='12,00';business='12,00';drift={$script:target.Current.Name='13,00'}},
  @{id='year-to-raw';kind='date';raw='15.07';name='15.07.2026';business='15.07';drift={$script:target.Current.Name='15.07';[SW]::Value.Current.Value='15.07.2027'}},
  @{id='year-to-name';kind='date';raw='15.07.2026';name='15.07';business='15.07';drift={$script:target.Current.Name='15.07.2027';[SW]::Value.Current.Value='15.07'}},
  @{id='name-with-raw';kind='currency';raw='12';name='12,00';business='12';drift={$script:target.Current.Name='13,00'}},
  @{id='null-raw';kind='currency';raw='';name='12,00';business='12,00';drift={[SW]::SetRawNull()}},
  @{id='name-year';kind='date';raw='15.07';name='15.07';business='15.07.2026';drift={$script:target.Current.Name='15.07.2027'}},
  @{id='readonly';kind='currency';raw='12';name='12,00';business='12';drift={[SW]::Value.Current.IsReadOnly=$true}}
)) {
  Initialize-DataItemFixture $case.raw $case.name
  $script:DESKTOP_NAME='synthetic'
  $snapshot=[pscustomobject]@{raw=$case.raw;name=$case.name;value=$case.business}
  & $case.drift
  $result=Commit-TrackedValueFocusless ([IntPtr]7) $script:node '24,00' $snapshot $case.kind
  Assert-True ($result.method -ceq 'epoch-value-changed') ('DataItem focusless drift passed boundary: '+$case.id+'; '+$result.method)
  Assert-True ([SW]::Events.Count -eq 0) ('DataItem refusal called SetValue or queued TAB: '+$case.id)
  Assert-True ([SW]::SelectionCalls -eq 0 -and [SW]::FocusCalls -eq 0 -and [SW]::MainFocusCalls -eq 0) ('DataItem refusal changed selection or keyboard focus: '+$case.id)
  Assert-True ($result.interference -and -not $result.inputInterference -and -not $result.details.mutationStarted) 'Focusless DataItem drift blamed foreign input.'
}

foreach ($state in @(
  @{id='nothing-focused-or-selectable';arrange={$script:target.Current.HasKeyboardFocus=$false;[SW]::TableParent.Current.HasKeyboardFocus=$false;[SW]::SelectionAvailable=$false}},
  @{id='selection-refused';arrange={$script:target.Current.HasKeyboardFocus=$false;[SW]::SelectionAccepted=$false}},
  @{id='cell-focused';arrange={$script:target.Current.HasKeyboardFocus=$true}}
)) {
  foreach ($case in @(
    @{kind='currency';raw='1234';name='1.234,00';business='1234';formatted='1234,00';requested='2345,00'},
    @{kind='currency';raw='';name='12,00';business='12';formatted='12,00';requested='24,00'},
    @{kind='currency';raw='0';name='0,00';business='0';formatted='0,000';requested='1,00'},
    @{kind='currency';raw='';name='';business='';formatted='';requested='1,00'},
    @{kind='date';raw='';name='';business='';formatted='';requested='16.07.2026'},
    @{kind='date';raw='15.07';name='15.07';business='15.07';formatted='15.07.2027';requested='16.07.2027'},
    @{kind='currency';raw='3';name='3,00 EUR';business='3';formatted='3,00 EUR';requested='4,00'}
  )) {
    Initialize-DataItemFixture $case.raw $case.name
    $script:DESKTOP_NAME='synthetic'
    $snapshot=[pscustomobject]@{raw=$case.raw;name=$case.name;value=$case.business}
    $script:target.Current.Name=$case.formatted
    & $state.arrange
    $result=Commit-TrackedValueFocusless ([IntPtr]7) $script:node $case.requested $snapshot $case.kind
    Assert-True ($result.method -ceq 'verified-focusless-value-pattern' -and $result.details.strategy -ceq 'value-pattern') ('DataItem positive focusless control failed: '+$state.id+'/'+$case.kind+'; '+$result.method)
    Assert-True (([SW]::Events -join '|') -ceq 'focusless-set') ('DataItem write was skipped, replayed or followed by a queued key: '+$state.id)
    Assert-True ([SW]::SelectionCalls -eq 0 -and [SW]::FocusCalls -eq 0 -and [SW]::MainFocusCalls -eq 0 -and [SW]::ParentReads -eq 0) ('DataItem write changed or inspected selection and keyboard focus: '+$state.id)
    Assert-True ($result.details.foregroundLeaseUsed -eq $false -and $result.details.physicalInputUsed -eq $false -and -not $result.interference) 'DataItem write lost its declared input boundary.'
    Assert-True ([SW]::Value.Current.Value -ceq $case.requested -and $script:target.Current.Name -ceq $case.requested -and $result.details.observedValue -ceq $case.requested) 'Positive DataItem model did not retain the requested value.'
  }
}

# The model may format what it took. The commit accepts the equal amount and
# reports the text it read back, not the text it sent.
Initialize-DataItemFixture '12' '12,00'
$script:DESKTOP_NAME='synthetic';[SW]::SetNameOverrideEnabled=$true;[SW]::SetName='24,00'
$snapshot=[pscustomobject]@{raw='12';name='12,00';value='12'}
$result=Commit-TrackedValueFocusless ([IntPtr]7) $script:node '24' $snapshot 'currency'
Assert-True ($result.method -ceq 'verified-focusless-value-pattern' -and $result.details.observedValue -ceq '24,00') ('A formatted cell readback was not reported as read: '+$result.method+'/'+$result.details.observedValue)
Assert-True (([SW]::Events -join '|') -ceq 'focusless-set') 'A formatted cell readback repeated the write or queued a key.'

# A model that keeps its displayed value refuted the write. The commit reports
# that once; it neither repeats the write nor falls back to a key or to focus.
Initialize-DataItemFixture '12' '12,00'
$script:DESKTOP_NAME='synthetic';[SW]::UpdateNameOnSet=$false;$script:boundedPolling=$true
$snapshot=[pscustomobject]@{raw='12';name='12,00';value='12'}
$result=Commit-TrackedValueFocusless ([IntPtr]7) $script:node '24,00' $snapshot 'currency'
Assert-True ($result.method -ceq 'focusless-write-readback-mismatch' -and $result.details.requested -ceq '24,00' -and $result.details.observedValue -ceq '12,00') ('An unconfirmed DataItem write was not reported as such: '+$result.method)
Assert-True (([SW]::Events -join '|') -ceq 'focusless-set') 'An unconfirmed DataItem write was repeated or followed by a queued key.'
Assert-True ([SW]::SelectionCalls -eq 0 -and [SW]::FocusCalls -eq 0 -and [SW]::MainFocusCalls -eq 0 -and -not $result.interference) 'An unconfirmed DataItem write changed focus or blamed an interference.'

# Every other field still needs proven focus on exactly that field: its queued
# Tab commit goes to whatever Qt has focused.
Reset-TestState;$script:DESKTOP_NAME='synthetic';$script:boundedPolling=$true
$script:node|Add-Member NoteProperty type 'Edit';$script:target.Current.ProcessId=100
$script:target.Current.HasKeyboardFocus=$false
$result=Commit-TrackedValueFocusless ([IntPtr]7) $script:node 'Synthetic New' 'before' 'text'
Assert-True ($result.method -ceq 'focus-mismatch' -and [SW]::Events.Count -eq 0) ('An unfocused Edit allowed SetValue or a queued key: '+$result.method)
Assert-True ([SW]::FocusCalls -eq 1 -and [SW]::MainFocusCalls -eq 1 -and [SW]::SelectionCalls -eq 0) 'The Edit focus proof was skipped or changed a selection.'

foreach ($case in @(
  @{kind='currency';raw='0';name='0,00';business='0,00';requested='1,00'},
  @{kind='currency';raw='';name='';business='';requested='1,00'},
  @{kind='date';raw='';name='';business='';requested='16.07.2026'},
  @{kind='currency';raw='3';name='3,00 EUR';business='3';requested='4,00'}
)) {
  Initialize-DataItemFixture $case.raw $case.name
  $snapshot=[pscustomobject]@{raw=$case.raw;name=$case.name;value=$case.business}
  $result=Commit-TrackedValue ([IntPtr]7) $script:node $case.requested $snapshot $case.kind
  Assert-True ($result.method -ceq 'verified-keyboard-replace' -and ([SW]::Events -join '|') -ceq 'ctrl+a|unicode|{TAB}') 'Physical DataItem empty/zero/suffix positive control failed or replayed.'
}

foreach ($case in @(
  @{kind='currency';raw='0,00';name='0,00';business='0';formatted=''},
  @{kind='currency';raw='';name='';business='';formatted='0,00'}
)) {
  $snapshot=[pscustomobject]@{raw=$case.raw;name=$case.name;value=$case.business}
  Initialize-DataItemFixture $case.raw $case.name
  [SW]::FocusMutationEnabled=$true;[SW]::FocusRaw=$case.formatted
  [SW]::FocusNameMutationEnabled=$true;[SW]::FocusName=$case.formatted
  $result=Commit-TrackedValue ([IntPtr]7) $script:node '1,00' $snapshot $case.kind
  Assert-True ($result.method -ceq 'epoch-value-changed-after-focus' -and [SW]::Events.Count -eq 0) 'Empty and zero became interchangeable at the physical commit boundary.'
  Initialize-DataItemFixture $case.formatted $case.formatted
  $script:DESKTOP_NAME='synthetic'
  $result=Commit-TrackedValueFocusless ([IntPtr]7) $script:node '1,00' $snapshot $case.kind
  Assert-True ($result.method -ceq 'epoch-value-changed' -and [SW]::Events.Count -eq 0) 'Empty and zero became interchangeable at the focusless cell boundary.'
}
Initialize-DataItemFixture '12' '12,00'
$snapshot=[pscustomobject]@{raw='12';name='12,00';value='12'}
[SW]::FocusReadOnly=$true
$result=Commit-TrackedValue ([IntPtr]7) $script:node '24,00' $snapshot 'currency'
Assert-True ($result.method -ceq 'epoch-value-changed-after-focus' -and [SW]::Events.Count -eq 0) 'Readonly drift after focus allowed a value write.'
Write-Output 'DataItem commits: fresh Name/raw/business guards passed; the focusless cell write needs no selection, focus or queued key.'

$unicode = -join [char[]]@(0x00e4,0x00d6,0x00df,0x20ac,0x0395,0x03bb,0x03bb,0x0423,0x043a,0x0440,0xd83d,0xde80)
foreach ($text in @('literal +^%~(){}[]', '15.01.2025', '12,34')) {
  Reset-TestState
  $result = Commit-TrackedValue ([IntPtr]7) $script:node $text 'before'
  Assert-True ($result.method -ceq 'verified-keyboard-replace') "Commit failed: $text"
  Assert-True ([SW]::LastText -ceq $text -and [SW]::Value.Current.Value -ceq $text) 'Literal text changed in transport.'
  Assert-True (([SW]::Events -join '|') -ceq 'ctrl+a|unicode|{TAB}') 'Input was replayed or committed out of order.'
  Assert-True ($result.details.mutationStarted -and $result.details.settledEarly) 'Fresh readback or mutation state missing.'
  Assert-True ($script:completed -eq 1 -and $script:checkpoints.Count -ge 3) 'Physical section/checkpoint ownership changed.'
  Assert-True (($script:sleeps -join ',') -ceq '60,40,60,50') 'Existing guard/settle waits changed.'
}

foreach ($text in @($unicode, ('prefix ' + $unicode + ' suffix'))) {
  Reset-TestState; [SW]::QueuedModel=$true
  $result = Commit-TrackedValue ([IntPtr]7) $script:node $text 'before'
  Assert-True ($result.method -ceq 'verified-keyboard-replace' -and $result.details.settledEarly) 'Queued Unicode input did not settle.'
  Assert-True ([SW]::LastText -ceq $text -and [SW]::Value.Current.Value -ceq $text) 'A synchronous surrogate overtook its queued prefix.'
  Assert-True ([SW]::Events[0] -ceq 'ctrl+a' -and [SW]::Events[[SW]::Events.Count-1] -ceq '{TAB}') 'Unicode input was committed out of order.'
}

Reset-TestState
$result = Commit-TrackedValue ([IntPtr]7) $script:node '' 'before'
Assert-True ($result.method -ceq 'verified-keyboard-replace' -and [SW]::Value.Current.Value -ceq '') 'Empty text was not deleted and committed.'
Assert-True (([SW]::Events -join '|') -ceq 'ctrl+a|{BACKSPACE}|{TAB}') 'Empty text must not invoke Unicode transport.'

foreach ($outcome in @('incomplete','throw')) {
  Reset-TestState; [SW]::Outcome=$outcome
  $result = Commit-TrackedValue ([IntPtr]7) $script:node 'requested' 'before'
  $expected = $(if ($outcome -ceq 'throw') { 'failed' } else { 'native-input-incomplete' })
  Assert-True ($result.method -ceq $expected -and $result.details.mutationStarted) 'Partial native input was hidden.'
  Assert-True ([SW]::Value.Current.Value -ceq 'r') 'Partial failure fixture did not mutate.'
  Assert-True (([SW]::Events -join '|') -ceq 'ctrl+a|unicode') 'Unknown native input must not be replayed or followed by TAB.'
  Assert-True ($script:completed -eq 1) 'Failed native transport left its physical section open.'
}

foreach ($guard in @(1,2,3,4)) {
  Reset-TestState; $script:failGuard=$guard
  $result = Commit-TrackedValue ([IntPtr]7) $script:node 'requested' 'before'
  Assert-True ($result.interference -and -not [SW]::Events.Contains('unicode')) 'A failed input guard allowed native text.'
  Assert-True ($script:completed -eq 1) 'Failed guard left its physical section open.'
}
foreach ($guard in @(5,6)) {
  Reset-TestState; $script:failGuard=$guard
  $result = Commit-TrackedValue ([IntPtr]7) $script:node 'requested' 'before'
  Assert-True ($result.interference -and $result.details.mutationStarted) 'Interference after input lost mutation uncertainty.'
  Assert-True (@([SW]::Events | Where-Object { $_ -ceq 'unicode' }).Count -eq 1) 'Interference replayed text.'
}

foreach ($precondition in @('readonly','changed-value','moved','stale','foreign-hit','wrong-focus','hidden')) {
  Reset-TestState
  switch ($precondition) {
    'readonly' { [SW]::Value.Current.IsReadOnly=$true }
    'changed-value' { [SW]::Value.Current.Value='other' }
    'moved' { $script:target.Current.BoundingRectangle.X=50 }
    'stale' { [SW]::Valid=$false }
    'foreign-hit' { [SW]::ForeignHit=$true }
    'wrong-focus' { $script:target.Current.HasKeyboardFocus=$false;[SW]::ClickFocusAccepted=$false }
    'hidden' { $script:DESKTOP_NAME='hidden' }
  }
  $result = Commit-TrackedValue ([IntPtr]7) $script:node 'requested' 'before'
  Assert-True ($result.method -cne 'verified-keyboard-replace' -and -not [SW]::Events.Contains('unicode')) "Unsafe native input: $precondition"
}
foreach ($failure in @('denied','unreadable','drift')) {
  Reset-TestState; $script:target.Current.HasKeyboardFocus=$false
  [SW]::CursorAccepted=($failure -cne 'denied')
  [SW]::CursorReadable=($failure -cne 'unreadable')
  [SW]::CursorDrift=($failure -ceq 'drift')
  $result = Commit-TrackedValue ([IntPtr]7) $script:node 'requested' 'before'
  Assert-True ($result.method -ceq 'interference-cursor-position' -and $result.interference) "Unverified cursor was accepted: $failure"
  Assert-True (-not $result.details.mutationStarted -and [SW]::Value.Current.Value -ceq 'before') 'Cursor failure hid or began a field mutation.'
  Assert-True (-not [SW]::Events.Contains('mouse') -and -not [SW]::Events.Contains('unicode')) 'Cursor failure dispatched physical input.'
  Assert-True ($script:completed -eq 1) 'Cursor failure left its physical section open.'
}
# Exercise the real receipt failure/rollback blocks, including a transport that
# wrote only a prefix. No rollback may replace an unknown or interfered value.
$failedCommit = @($ast.FindAll({ param($node)
  $node -is [Management.Automation.Language.IfStatementAst] -and
  $node.Clauses[0].Item1.Extent.Text.Contains('[string]$commit.method') -and
  $node.Extent.Text.Contains('Feldcommit meldete')
}, $true))
$rollback = @($ast.FindAll({ param($node)
  $node -is [Management.Automation.Language.IfStatementAst] -and
  $node.Extent.Text.StartsWith('if ($failedField)') -and
  $node.Extent.Text.Contains('cleanupRequired')
}, $true))
Assert-True ($failedCommit.Count -eq 1 -and $rollback.Count -eq 1) 'Receipt rollback production blocks are ambiguous.'
function Get-SSEReceiptManagerLiveEditableField { param($Hwnd, $Binding) $Binding }
function Get-SSEReceiptManagerFieldValue { param($Resolved) [SW]::Value.Current.Value }
function Test-SSEReceiptManagerFieldValue { param($Actual, $Expected, $Kind) [string]$Actual -ceq [string]$Expected }
function Wait-SSEReceiptManagerLiveFieldValue {
  param($Hwnd, $Resolved, $Expected, $Kind, $WaitMs)
  [pscustomobject]@{ ok=([SW]::Value.Current.Value -ceq [string]$Expected);resolved=$Resolved }
}
function Emit { param($Result) $script:emitted=$Result; throw 'receipt-test-emitted' }

foreach ($scenario in @(
  @{ value='r'; interference=$false; cleanup=$true; writes=0 },
  @{ value='external'; interference=$false; cleanup=$true; writes=0 },
  @{ value='before'; interference=$false; cleanup=$false; writes=0 },
  @{ value='requested'; interference=$false; cleanup=$false; writes=1 },
  @{ value='requested'; interference=$true; cleanup=$true; writes=0 }
  @{ value='requested'; interference=$false; cleanup=$true; writes=0; leaseLost=$true }
  @{ value='before'; interference=$false; cleanup=$true; writes=0; leaseLost=$true }
)) {
  Reset-TestState; [SW]::Value.Current.Value=$scenario.value
  if($scenario.leaseLost){$script:SSE_FOREGROUND_LEASE.watch=New-Object object}
  $transactions = @([pscustomobject]@{
    name='title'; kind='text'; before='before'; requested='requested'; changed=$false
    binding=[pscustomobject]@{ node=$script:node }
  })
  $failedField=$null; $failedReason=$null; $uncertainFieldMutation=$false; $failedInputGuard=$false
  $commit = [pscustomobject]@{
    method='native-input-incomplete'; interference=$scenario.interference
    details=[pscustomobject]@{ mutationStarted=$true }
  }
  foreach ($transaction in $transactions) {
    Invoke-Expression $failedCommit[0].Extent.Text
    throw 'Failed native commit did not stop the field transaction.'
  }
  Assert-True ($failedField -ceq 'title' -and $uncertainFieldMutation) 'Failed field was omitted from rollback accounting.'
  $toolHwnd=[IntPtr]7; $mainHwnd=[IntPtr]7; $targetPid=100; $waitMs=3500
  $valuesBefore=[ordered]@{ title='before' }; $requestedValues=[ordered]@{ title='requested' }
  $changedFields=@(); $script:emitted=$null
  try { Invoke-Expression $rollback[0].Extent.Text } catch {
    if ($_.Exception.Message -cne 'receipt-test-emitted') { throw }
  }
  Assert-True ($script:emitted -and -not $script:emitted.verified) 'Partial transport emitted success.'
  Assert-True ($script:emitted.cleanupRequired -eq $scenario.cleanup) 'Partial input cleanup status is inaccurate.'
  Assert-True ($script:emitted.rollback.fields.Count -eq 1) 'Failed field was not independently accounted for.'
  Assert-True (@([SW]::Events | Where-Object { $_ -ceq 'unicode' }).Count -eq $scenario.writes) 'Unsafe rollback wrote an unknown/interfered field.'
}
$receiptForward=@($ast.FindAll({param($node)
 $node -is [Management.Automation.Language.AssignmentStatementAst] -and
 $node.Left.Extent.Text -ceq '$commit' -and
 $node.Right.Extent.Text.StartsWith('Commit-TrackedValue $toolHwnd $resolved.node')
},$true))
Assert-True ($receiptForward.Count -eq 1) 'Actual receipt forward commit assignment is ambiguous.'
foreach($case in @(
 @{kind='currency';before='1.234,00';formatted='1234,00';requested='2345,00'},
 @{kind='date';before='15.07.2026';formatted='15.07';requested='16.07.2026'}
)){
 Reset-TestState;[SW]::Value.Current.Value=$case.before
 [SW]::FocusMutationEnabled=$true;[SW]::FocusRaw=$case.formatted
 $toolHwnd=[IntPtr]7;$resolved=[pscustomobject]@{node=$script:node}
 $transaction=[pscustomobject]@{before=$case.before;requested=$case.requested;kind=$case.kind};$currentValue=$case.before
 Invoke-Expression $receiptForward[0].Extent.Text
 Assert-True ($commit.method -ceq 'verified-keyboard-replace' -and [SW]::Value.Current.Value -ceq $case.requested) 'Receipt forward commit lost its explicit format contract.'
 Assert-True (([SW]::Events -join '|') -ceq 'ctrl+a|unicode|{TAB}') 'Receipt forward format control replayed input.'
}
Reset-TestState;[SW]::Value.Current.Value='2000,00'
[SW]::FocusMutationEnabled=$true;[SW]::FocusRaw='2.000,00'
$transactions=@([pscustomobject]@{name='amount';kind='currency';before='1.234,00';requested='2000,00';changed=$false;binding=[pscustomobject]@{node=$script:node}})
$failedField=$null;$failedReason=$null;$uncertainFieldMutation=$false;$failedInputGuard=$false
$commit=[pscustomobject]@{method='native-input-incomplete';interference=$false;details=[pscustomobject]@{mutationStarted=$true}}
foreach($transaction in $transactions){Invoke-Expression $failedCommit[0].Extent.Text;throw 'Failure block did not stop the receipt transaction.'}
$toolHwnd=[IntPtr]7;$mainHwnd=[IntPtr]7;$targetPid=100;$waitMs=3500
$valuesBefore=[ordered]@{amount='1.234,00'};$requestedValues=[ordered]@{amount='2000,00'}
$changedFields=@();$script:emitted=$null
try{Invoke-Expression $rollback[0].Extent.Text}catch{if($_.Exception.Message -cne 'receipt-test-emitted'){throw}}
Assert-True ($script:emitted.rollback.fields.Count -eq 1 -and $script:emitted.rollback.fields[0].ok -and -not $script:emitted.cleanupRequired) 'Receipt rollback lost its explicit currency contract.'
Assert-True ([SW]::Value.Current.Value -ceq '1.234,00' -and ([SW]::Events -join '|') -ceq 'ctrl+a|unicode|{TAB}') 'Receipt formatted rollback did not restore once.'

# The real receipt loop routes vatRate separately in BOTH directions. Its
# catalog kind must never enter the typed text/currency/date transport.
$receiptLoop=@($ast.FindAll({param($node)
 $node -is [Management.Automation.Language.ForEachStatementAst] -and
 $node.Variable.Extent.Text -ceq '$transaction' -and
 $node.Body.Extent.Text.Contains('$vatState = Get-SSEReceiptManagerState') -and
 $node.Body.Extent.Text.Contains('$commit = Commit-TrackedValue')
},$true))
Assert-True ($receiptLoop.Count -eq 1) 'Actual receipt forward loop is ambiguous.'
function Get-SSEReceiptManagerState {param($Hwnd,$Policy,[switch]$WithValues,[switch]$ReturnFailure) [pscustomobject]@{}}
function Resolve-SSEReceiptManagerEditableFieldNode {param($State,$Policy,$Field,[switch]$ReturnFailure) $script:vatBinding}
function Set-SSEReceiptManagerVatRateSelection {
 param($Hwnd,$ProcessId,$State,$Policy,$Resolved,$ExpectedCurrent,$Wanted,$WaitMs)
 Assert-True ([SW]::Value.Current.Value -ceq $ExpectedCurrent) 'Typed VAT branch lost its current-value binding.'
 $script:vatSelections.Add(([string]$ExpectedCurrent+' -> '+[string]$Wanted))
 [SW]::Value.Current.Value=$Wanted
 [pscustomobject]@{ok=$true;method='synthetic-typed-vat-selection';mutationStarted=$true}
}
Reset-TestState;[SW]::Value.Current.Value='19 %'
$script:vatBinding=[pscustomobject]@{node=$script:node}
$script:vatSelections=New-Object 'System.Collections.Generic.List[string]'
$transactions=@([pscustomobject]@{name='vatRate';kind='vat-rate';before='19 %';requested='7 %';changed=$false;binding=$script:vatBinding})
$toolHwnd=[IntPtr]7;$mainHwnd=[IntPtr]7;$targetPid=100;$waitMs=3500;$policy=[pscustomobject]@{}
$changedFields=New-Object Collections.ArrayList
$failedField=$null;$failedReason=$null;$uncertainFieldMutation=$false;$failedInputGuard=$false
Invoke-Expression $receiptLoop[0].Extent.Text
Assert-True (-not $failedField -and $transactions[0].changed -and [SW]::Value.Current.Value -ceq '7 %') 'Actual receipt VAT forward branch entered the generic commit.'
$failedField='vatRate';$failedReason='Synthetic rollback request';$uncertainFieldMutation=$false;$failedInputGuard=$false
$valuesBefore=[ordered]@{vatRate='19 %'};$requestedValues=[ordered]@{vatRate='7 %'};$script:emitted=$null
try{Invoke-Expression $rollback[0].Extent.Text}catch{if($_.Exception.Message -cne 'receipt-test-emitted'){throw}}
Assert-True ($script:emitted.rollback.ok -and [SW]::Value.Current.Value -ceq '19 %') 'Actual receipt VAT reverse branch entered the generic commit.'
Assert-True (($script:vatSelections -join '|') -ceq '19 % -> 7 %|7 % -> 19 %' -and [SW]::Events.Count -eq 0) 'VAT routing sent text input or replayed selection.'

$searchCapture=@($ast.FindAll({param($node)
 $node -is [Management.Automation.Language.AssignmentStatementAst] -and $node.Left.Extent.Text -ceq '$currentSearchText'
},$true))
$searchCommitCall=@($ast.FindAll({param($node)
 $node -is [Management.Automation.Language.AssignmentStatementAst] -and $node.Left.Extent.Text -ceq '$searchCommit'
},$true))
Assert-True ($searchCapture.Count -eq 1 -and $searchCommitCall.Count -eq 1) 'Actual receipt-search capture or commit is ambiguous.'
Reset-TestState;[SW]::SetRawNull()
$searchValueObject=[SW]::Value;$modeBefore=[pscustomobject]@{hwnd=[IntPtr]7};$searchNodes=@($script:node);$Text='Synthetic Search'
Invoke-Expression $searchCapture[0].Extent.Text
Invoke-Expression $searchCommitCall[0].Extent.Text
Assert-True ($null -eq $currentSearchText -and $searchCommit.method -ceq 'epoch-value-changed' -and [SW]::Events.Count -eq 0) 'Receipt search converted unknown raw into an editable empty value.'
Reset-TestState;[SW]::Value.Current.Value=''
$searchValueObject=[SW]::Value;$searchNodes=@($script:node)
Invoke-Expression $searchCapture[0].Extent.Text
Invoke-Expression $searchCommitCall[0].Extent.Text
Assert-True ($currentSearchText -ceq '' -and $searchCommit.method -ceq 'verified-keyboard-replace' -and ([SW]::Events -join '|') -ceq 'ctrl+a|unicode|{TAB}') 'Receipt search refused a readable empty current value or replayed input.'

foreach($commitName in @('Commit-TrackedValue','Commit-TrackedValueFocusless')){
 Reset-TestState;$script:node|Add-Member NoteProperty type 'Edit';$script:target.Current.ProcessId=100
 $script:target.Current.Name='15.07.2025';[SW]::Value.Current.Value='15.07.2026'
 $snapshot=[pscustomobject]@{raw='15.07.2026';name='15.07.2025';value='15.07.2026'}
 if($commitName -ceq 'Commit-TrackedValueFocusless'){$script:DESKTOP_NAME='synthetic'}
 $result=& $commitName ([IntPtr]7) $script:node '16.07.2026' $snapshot 'date'
 $expectedMethod=$(if($commitName -ceq 'Commit-TrackedValue'){'verified-keyboard-replace'}else{'verified-focusless-value-pattern-tab'})
 $expectedEvents=$(if($commitName -ceq 'Commit-TrackedValue'){'ctrl+a|unicode|{TAB}'}else{'focusless-set|post-tab-down|post-tab-up'})
 Assert-True ($result.method -ceq $expectedMethod -and ([SW]::Events -join '|') -ceq $expectedEvents) 'A date-like Edit label became a business-year precondition.'
}
Reset-TestState;$script:node|Add-Member NoteProperty type 'Edit'
$strictSnapshot=[pscustomobject]@{raw='before';value='before'}
$strictProof=& {Set-StrictMode -Version Latest;Test-SSETrackedCommitPrecondition $script:target ([SW]::Value) $script:node $strictSnapshot 'text'}
Assert-True $strictProof 'An Edit snapshot without optional Name failed under strict mode.'

# Inject one non-native input marker at the real literal helper boundary.
# Rebind only the call seam; both commit and literal bodies remain production
# code. A marker without any own send must never become a new checkpoint.
$inputGuardDefinition=@($ast.FindAll({param($node)
 $node -is [Management.Automation.Language.FunctionDefinitionAst] -and $node.Name -ceq 'Test-SSELastInputUnchanged'
},$true))
Assert-True ($inputGuardDefinition.Count -eq 1) 'Actual input guard is ambiguous.'
Invoke-Expression $inputGuardDefinition[0].Extent.Text
function Get-SSELastInputTick { [uint64][SW]::Tick }
$literalDefinition=@($ast.FindAll({param($node)
 $node -is [Management.Automation.Language.FunctionDefinitionAst] -and $node.Name -ceq 'Send-SSETrackedLiteralText'
},$true))
Assert-True ($literalDefinition.Count -eq 1) 'Actual literal helper is ambiguous.'
Invoke-Expression ($literalDefinition[0].Extent.Text.Replace('function Send-SSETrackedLiteralText(','function Invoke-ActualTrackedLiteralText('))
function Send-SSETrackedLiteralText($Hwnd,$Target,$ValuePattern,$Value,$InputBefore,$Point,$InputCheckpoint){
 if($script:literalBoundaryPhase -ceq 'entry'){[SW]::Tick=$script:literalBoundaryTick;$script:literalMarkers++}
 $result=Invoke-ActualTrackedLiteralText $Hwnd $Target $ValuePattern $Value $InputBefore $Point $InputCheckpoint
 if($script:literalBoundaryPhase -ceq 'exit'){[SW]::Tick=$script:literalBoundaryTick;$script:literalMarkers++}
 $result
}
foreach($case in @(
 @{phase='entry';tick=100;method='interference-during-native-input';events='ctrl+a';mutated=$false;raw='before'},
 @{phase='entry';tick=0;method='interference-during-native-input';events='ctrl+a';mutated=$false;raw='before'},
 @{phase='exit';tick=100;method='interference-after-value';events='ctrl+a|unicode';mutated=$true;raw='Synthetic New'},
 @{phase='exit';tick=0;method='interference-after-value';events='ctrl+a|unicode';mutated=$true;raw='Synthetic New'}
)){
 Reset-TestState;$script:literalBoundaryPhase=$case.phase;$script:literalBoundaryTick=[uint32]$case.tick;$script:literalMarkers=0
 $result=Commit-TrackedValue ([IntPtr]7) $script:node 'Synthetic New' 'before' 'text'
 Assert-True ($result.method -ceq $case.method -and $result.inputInterference -and $result.interference) ('A pure helper-boundary input change was absorbed: '+$case.phase)
 Assert-True ($result.details.mutationStarted -eq $case.mutated -and [SW]::Value.Current.Value -ceq $case.raw) 'Input-boundary stop lost the observed mutation state.'
 Assert-True (([SW]::Events -join '|') -ceq $case.events -and $script:literalMarkers -eq 1) 'Input-boundary stop replayed input or queued TAB.'
 Assert-True (-not $script:checkpoints.Contains([uint32]$case.tick)) 'Foreign input became an owned foreground lease checkpoint.'
 Assert-True ($script:completed -eq 1) 'Input-boundary stop left its physical section open.'
}
Reset-TestState;$script:literalBoundaryPhase='exit';$script:literalBoundaryTick=[uint32]100;$script:literalMarkers=0;[SW]::QueuedModel=$true
$chunkedText='prefix '+$unicode+' suffix'
$result=Commit-TrackedValue ([IntPtr]7) $script:node $chunkedText 'before' 'text'
Assert-True ($result.method -ceq 'interference-after-value' -and $result.inputInterference -and $result.interference -and $result.details.mutationStarted) 'Queued Unicode exit interference did not stop before TAB.'
Assert-True (([SW]::Events -join '|') -ceq 'ctrl+a|unicode|unicode|unicode' -and [SW]::LastText -ceq $chunkedText -and [SW]::Value.Current.Value -ceq $chunkedText) 'Queued Unicode exit lost or replayed a chunk, or sent TAB.'
Assert-True ($script:checkpoints[$script:checkpoints.Count-1] -eq 5 -and -not $script:checkpoints.Contains([uint32]100) -and $script:literalMarkers -eq 1 -and $script:completed -eq 1) 'Queued Unicode exit lost its last own checkpoint or physical-section completion.'
Reset-TestState;[SW]::Tick=0
Assert-True ((Test-SSELastInputUnchanged ([uint64]0)) -and -not (Test-SSELastInputUnchanged $null)) 'Actual input guard confused a readable zero with an absent checkpoint.'
Reset-TestState;$script:literalBoundaryPhase='none';$script:literalMarkers=0;[SW]::Tick=[uint32]::MaxValue
$result=Commit-TrackedValue ([IntPtr]7) $script:node 'Synthetic New' 'before' 'text'
Assert-True ($result.method -ceq 'verified-keyboard-replace' -and ([SW]::Events -join '|') -ceq 'ctrl+a|unicode|{TAB}') 'A readable zero checkpoint after DWORD wraparound was treated as absent.'
Assert-True ($script:checkpoints[0] -eq 0 -and $script:literalMarkers -eq 0) 'Wraparound control did not actually use an unperturbed zero checkpoint.'
foreach($inherited in @(0,17)){
 Reset-TestState;$script:literalBoundaryPhase='none'
 $context=[pscustomobject]@{checkpoint=$inherited};$script:SSE_TRACKED_PLAN_INPUT_CONTEXT=$context
 $result=Commit-TrackedValue ([IntPtr]7) $script:node 'Synthetic New' 'before' 'text' $inherited
 Assert-True ($result.method -ceq 'interference-inherited-input' -and $result.inputInterference) 'A foreign epoch before focus was adopted by the commit.'
 Assert-True ([SW]::Events.Count -eq 0 -and $script:showCalls -eq 0 -and $script:completed -eq 0 -and $context.checkpoint -eq $inherited) 'An inherited-epoch refusal touched the physical section or advanced ownership.'
}
Reset-TestState;$script:literalBoundaryPhase='none'
$context=[pscustomobject]@{checkpoint=$null};$script:SSE_TRACKED_PLAN_INPUT_CONTEXT=$context
$result=Commit-TrackedValue ([IntPtr]7) $script:node 'Synthetic New' 'before' 'text' $null
Assert-True ($result.method -ceq 'interference-inherited-input' -and $script:showCalls -eq 0 -and [SW]::Events.Count -eq 0 -and $null -eq $context.checkpoint) 'An absent inherited plan checkpoint fell back to a fresh readable tick.'
Reset-TestState;$script:literalBoundaryPhase='none';$script:inputDuringShow=$true
$context=[pscustomobject]@{checkpoint=1};$script:SSE_TRACKED_PLAN_INPUT_CONTEXT=$context
$result=Commit-TrackedValue ([IntPtr]7) $script:node 'Synthetic New' 'before' 'text' 1
Assert-True ($result.method -ceq 'interference-before-focus' -and [SW]::Events.Count -eq 0 -and $script:completed -eq 1 -and $context.checkpoint -eq 1) 'An input change during foreground acquisition became a fresh baseline.'
foreach($initial in @([uint32]0,[uint32]4294967293)){
 Reset-TestState;$script:literalBoundaryPhase='none';[SW]::Tick=$initial
 $context=[pscustomobject]@{checkpoint=$initial};$script:SSE_TRACKED_PLAN_INPUT_CONTEXT=$context
 $result=Commit-TrackedValue ([IntPtr]7) $script:node 'Synthetic New' 'before' 'text' $initial
 Assert-True ($result.method -ceq 'verified-keyboard-replace' -and $context.checkpoint -eq $result.inputAfter -and $result.inputBefore -eq $initial) 'A verified own commit did not transfer its actual checkpoint to the parent.'
 Assert-True (([SW]::Events -join '|') -ceq 'ctrl+a|unicode|{TAB}') 'Parent continuity changed or replayed ordinary input.'
}
Assert-True ($context.checkpoint -eq 0) 'The parent test did not exercise a verified final DWORD zero.'
Reset-TestState;$script:literalBoundaryPhase='none';[SW]::Outcome='partial'
$context=[pscustomobject]@{checkpoint=1};$script:SSE_TRACKED_PLAN_INPUT_CONTEXT=$context
$result=Commit-TrackedValue ([IntPtr]7) $script:node 'Synthetic New' 'before' 'text' 1
Assert-True ($result.method -cne 'verified-keyboard-replace' -and $context.checkpoint -eq 1) 'An unverified partial commit advanced parent ownership.'
# Standalone reverse commits pass the inherited mark as an argument, without
# a plan context. Exercise that distinct production branch directly.
foreach($case in @(
 @{expected=0;actual=0;duringShow=$false;method='verified-keyboard-replace';events='ctrl+a|unicode|{TAB}';shows=1;completed=1;after=3},
 @{expected=17;actual=17;duringShow=$false;method='verified-keyboard-replace';events='ctrl+a|unicode|{TAB}';shows=1;completed=1;after=20},
 @{expected=[uint32]4294967293;actual=[uint32]4294967293;duringShow=$false;method='verified-keyboard-replace';events='ctrl+a|unicode|{TAB}';shows=1;completed=1;after=0},
 @{expected=0;actual=1;duringShow=$false;method='interference-inherited-input';events='';shows=0;completed=0;after=1},
 @{expected=17;actual=18;duringShow=$false;method='interference-inherited-input';events='';shows=0;completed=0;after=18},
 @{expected=[uint32]4294967295;actual=0;duringShow=$false;method='interference-inherited-input';events='';shows=0;completed=0;after=0},
 @{expected=0;actual=0;duringShow=$true;method='interference-before-focus';events='';shows=1;completed=1;after=1},
 @{expected=17;actual=17;duringShow=$true;method='interference-before-focus';events='';shows=1;completed=1;after=18}
)){
 Reset-TestState;$script:literalBoundaryPhase='none';[SW]::Tick=$case.actual;$script:inputDuringShow=$case.duringShow
 $result=Commit-TrackedValue ([IntPtr]7) $script:node 'Synthetic New' 'before' 'text' $case.expected
 Assert-True ($result.method -ceq $case.method -and $result.inputBefore -eq $case.expected -and $result.inputAfter -eq $case.after) 'Standalone reverse input lost its exact inherited checkpoint or stop phase.'
 Assert-True (([SW]::Events -join '|') -ceq $case.events -and $script:showCalls -eq $case.shows -and $script:completed -eq $case.completed) 'Standalone reverse input replayed keys, raised after lost ownership or lost physical cleanup.'
 Assert-True ($null -eq $script:SSE_TRACKED_PLAN_INPUT_CONTEXT) 'Standalone reverse input created or retained a plan context.'
}
# Observe real pre-/post-TAB definitions, not an echo of the input argument.
# This pattern explains a failed commit without asserting ownership of its
# substituted value or changing the accepted input/rollback contracts.
$westernProbe=-join [char[]]@(0x41,0x00e4,0x00d6,0x00df,0x20ac,0x2122,0x5a)
$greekProbe=[string][char]0x03bb
$supplementaryProbe=-join [char[]]@(0xd83d,0xde80)
foreach($case in @(
 @{id='unchanged-western';requested=$westernProbe;observed=$westernProbe;count=0;proof=$true},
 @{id='bmp-substitution';requested=('A'+$greekProbe+'Z');observed='A?Z';count=1;proof=$true},
 @{id='surrogate-substitution';requested=('A'+$supplementaryProbe+'Z');observed='A??Z';count=2;proof=$true},
 @{id='original-question-mark';requested=('A?'+$greekProbe+'Z');observed='A??Z';count=1;proof=$true},
 @{id='changed-length';requested=('A'+$greekProbe+'Z');observed='A?';count=0;proof=$true},
 @{id='different-suffix';requested=('A'+$greekProbe+'Z');observed='A?!';count=0;proof=$true},
 @{id='ascii-change';requested='AxZ';observed='A?Z';count=0;proof=$null},
 @{id='ascii-change-with-unicode';requested=('A'+$greekProbe+'Z');observed=('?'+$greekProbe+'Z');count=0;proof=$true},
 @{id='unproven-pre-tab';requested=('A'+$greekProbe+'Z');observed='A?Z';count=0;proof=$false;echo='Unproven'},
 @{id='canonical-equivalence-is-not-exact';requested=('A'+[char]0x212b+'Z');observed='A?Z';count=0;proof=$false;echo=('A'+[char]0x00c5+'Z')},
 @{id='pre-tab-null';requested=('A'+$greekProbe+'Z');observed='A?Z';count=0;proof=$null;preReadMode=1},
 @{id='pre-tab-throws';requested=('A'+$greekProbe+'Z');observed='A?Z';count=0;proof=$null;preReadMode=2}
)){
 Reset-TestState;$script:literalBoundaryPhase='none'
 $script:node|Add-Member NoteProperty type 'Edit'
 [SW]::PostTabOverride=$true;[SW]::PostTabValue=$case.observed
 if($case.ContainsKey('echo')){[SW]::InputEchoOverride=$true;[SW]::InputEcho=$case.echo}
 if($case.ContainsKey('preReadMode')){[SW]::PreTabReadMode=$case.preReadMode}
 $result=Commit-TrackedValue ([IntPtr]7) $script:node $case.requested 'before' 'text'
 Assert-True ($result.method -ceq 'verified-keyboard-replace' -and $result.details.textBeforeCommitVerified -eq $case.proof) ('Commit diagnosis lost its actual pre-TAB read or changed input acceptance: '+$case.id)
 Assert-True ($result.details.observedValue -ceq $case.observed) 'Commit diagnosis replaced the actual model observation.'
 Assert-True ((@([SW]::Events|Where-Object {$_ -ceq '{TAB}'})).Count -eq 1 -and [SW]::LastText -ceq $case.requested -and $script:completed -eq 1) 'Commit diagnosis replayed input or omitted physical cleanup.'
 Assert-True (($null -ne $result.details.characterSubstitution) -eq ($case.count -gt 0)) ('Unproven or unrelated model change was classified as character substitution: '+$case.id)
 if($case.count -gt 0){
  Assert-True ($result.details.characterSubstitution.changedUtf16Units -eq $case.count -and $result.details.characterSubstitution.stage -ceq 'after-tab' -and -not $result.details.characterSubstitution.confirmsOwnership -and -not $result.details.characterSubstitution.retryable) 'Character diagnosis changed ownership/retry semantics or lost surrogate-unit precision.'
 }
}
Reset-TestState;$script:literalBoundaryPhase='none'
$script:node|Add-Member NoteProperty type 'Edit'
[SW]::PostTabOverride=$true;[SW]::PostTabNull=$true
$nullModel=Commit-TrackedValue ([IntPtr]7) $script:node '' 'before' 'text'
Assert-True ($nullModel.method -ceq 'verified-keyboard-replace' -and $null -eq $nullModel.details.textBeforeCommitVerified -and $null -eq $nullModel.details.observedValue -and -not $nullModel.details.settledEarly -and $null -eq $nullModel.details.characterSubstitution) 'An unreadable post-TAB value became a verified empty model observation.'
Reset-TestState;$script:literalBoundaryPhase='none'
$script:node|Add-Member NoteProperty type 'Edit'
[SW]::ForeignDuringPreTabRead=$true
$readInterference=Commit-TrackedValue ([IntPtr]7) $script:node ('A'+$greekProbe+'Z') 'before' 'text'
Assert-True ($readInterference.method -ceq 'interference-before-commit' -and $readInterference.inputInterference -and $readInterference.details.mutationStarted -and ([SW]::Events -join '|') -ceq 'ctrl+a|unicode' -and $script:completed -eq 1) 'Input during the diagnostic read was absorbed or followed by TAB.'
Reset-TestState;$script:literalBoundaryPhase='none'
$script:node|Add-Member NoteProperty type 'Edit'
[SW]::ForeignDuringPreTabRead=$true
$asciiControl=Commit-TrackedValue ([IntPtr]7) $script:node 'Synthetic New' 'before' 'text'
Assert-True ($asciiControl.method -ceq 'verified-keyboard-replace' -and [SW]::PreTabReads -eq 0 -and [SW]::ForeignDuringPreTabRead -and $null -eq $asciiControl.details.textBeforeCommitVerified -and ([SW]::Events -join '|') -ceq 'ctrl+a|unicode|{TAB}') 'ASCII input acquired a diagnostic provider read or new interference behavior.'
Initialize-DataItemFixture 'before' 'before';$script:literalBoundaryPhase='none'
[SW]::ForeignDuringPreTabRead=$true
$dataItemControl=Commit-TrackedValue ([IntPtr]7) $script:node ('A'+$greekProbe+'Z') ([pscustomobject]@{raw='before';name='before';value='before'}) 'text'
Assert-True ($dataItemControl.method -ceq 'verified-keyboard-replace' -and [SW]::PreTabReads -eq 0 -and [SW]::ForeignDuringPreTabRead -and $null -eq $dataItemControl.details.textBeforeCommitVerified -and (@([SW]::Events|Where-Object {$_ -ceq '{TAB}'})).Count -eq 1) 'DataItem input acquired the new Edit-only diagnostic read or lost its supported commit path.'
Write-Output 'Tracked commit diagnosis: actual pre-TAB proof, non-owning substitution evidence, null preservation and input-during-read stop passed.'
Write-Output 'Tracked native text: literal transport, readback, guards, partial failures and receipt rollback passed.'

# SendKeys maps a letter through the active keyboard layout, so under a layout
# without that letter a chord arrives as a character. The runtime scripts hand
# SendKeys named keys only; a letter chord goes out as virtual keys.
$letterChords=@(Get-ChildItem -LiteralPath (Join-Path $repo 'powershell') -Filter '*.ps1' -File|ForEach-Object {
 $runtimeScript=$_
 $runtimeAst=[Management.Automation.Language.Parser]::ParseFile($runtimeScript.FullName,[ref]$null,[ref]$null)
 $chordArguments=@($runtimeAst.FindAll({param($n)$n -is [Management.Automation.Language.InvokeMemberExpressionAst] -and
  $n.Member.Extent.Text -ceq 'SendWait'},$true)|ForEach-Object {$_.Arguments}|Where-Object {
  $_ -is [Management.Automation.Language.StringConstantExpressionAst] -and $_.Value -cmatch '[\^+%]\(?[A-Za-z]'})
 $chordConstants=@($runtimeAst.FindAll({param($n)$n -is [Management.Automation.Language.StringConstantExpressionAst] -and
  $n.Value -cmatch '^[\^+%]+[A-Za-z]$'},$true))
 @($chordArguments)+@($chordConstants)|ForEach-Object {$runtimeScript.Name+':'+$_.Extent.StartLineNumber}
}|Sort-Object -Unique)
Assert-True ($letterChords.Count -eq 0) ('A letter chord goes through the keyboard layout: '+($letterChords -join ', '))
Write-Output 'Keyboard chords: the runtime scripts hand SendKeys named keys only.'

# Execute the receipt dispatcher's actual scope acquisition and forward loop
# with a real text commit and real foreground lifetime; only native boundaries
# and field observations are modeled. Keep these helper overrides local.
& {
 foreach($name in @('Enter-SSEForegroundLease','Exit-SSEForegroundLease','Show-SSEWindow','Hide-SSETopmost',
  'Complete-SSEPhysicalSection','Get-SSEInputEpochEvidence')){
  $def=@($ast.FindAll({param($n)$n -is [Management.Automation.Language.FunctionDefinitionAst] -and $n.Name -ceq $name}.GetNewClosure(),$true))
  Assert-True ($def.Count -eq 1) 'Actual compound lifetime helper ambiguous.'
  Invoke-Expression $def[0].Extent.Text
 }
 $leaseInit=@($ast.FindAll({param($n)$n -is [Management.Automation.Language.AssignmentStatementAst] -and
  $n.Left.Extent.Text -ceq '$script:SSE_FOREGROUND_LEASE'},$true))
 $updateClause=@($ast.FindAll({param($n)$n -is [Management.Automation.Language.SwitchStatementAst] -and
  @($n.Clauses|Where-Object {$_.Item1.Extent.Text -ceq "'receipt_manager_update'"}).Count -eq 1},$true))
 Assert-True ($leaseInit.Count -eq 1 -and $updateClause.Count -eq 1) 'Actual receipt scope source ambiguous.'
 $items=@(@($updateClause[0].Clauses|Where-Object {$_.Item1.Extent.Text -ceq "'receipt_manager_update'"})[0].Item2.Statements)
 $begin=@(0..($items.Count-1)|Where-Object {$items[$_].Extent.Text.StartsWith('$updateLease=')})
 $end=@(0..($items.Count-1)|Where-Object {$items[$_].Extent.Text.StartsWith('$script:SSE_FOREGROUND_SCOPE_WATCH=')})
 Assert-True ($begin.Count -eq 1 -and $end.Count -eq 1) 'Actual receipt scope statement range ambiguous.'
 $scope=[scriptblock]::Create((@($items[$begin[0]..$end[0]]|ForEach-Object {$_.Extent.Text}) -join "`n"))
 function Set-SSEForegroundWindowCore($Window,[switch]$Topmost){[SW]::Foreground=$Window;$true}
 function Test-SSEWindowIsLockScreen {$false}
 function Fail {param($Message,$Kind='error',$Details=$null) $script:scopeFailure=$Kind;throw 'receipt-scope-stopped'}
 function Get-SSEReceiptManagerFieldValue {
  param($Binding)
  if($script:rollbackObservationDrift){$script:rollbackObservationDrift=$false;[SW]::Tick++}
  [SW]::Value.Current.Value
 }
 function Reset-CompoundFixture {
  Reset-TestState
  Invoke-Expression $leaseInit[0].Extent.Text
  $script:SSE_FOREGROUND_SCOPE_WATCH=$null
  $null=Enter-SSEForegroundLease ([IntPtr]7);Hide-SSETopmost ([IntPtr]7)
  $script:scopeFailure=$null
  $script:rollbackObservationDrift=$false
 }
 foreach($problem in @('missing-watch','wrong-process','changed-epoch','wrong-foreground')){
  Reset-CompoundFixture
  $toolHwnd=[IntPtr]7;$targetPid=100
  switch($problem){
   'missing-watch'{$script:SSE_FOREGROUND_LEASE.watch=$null}
   'wrong-process'{$targetPid=101}
   'changed-epoch'{[SW]::Tick++}
   'wrong-foreground'{[SW]::Foreground=[IntPtr]8}
  }
  try{. $scope}catch{Assert-True ($_.Exception.Message -ceq 'receipt-scope-stopped') 'Unexpected compound precondition failure.'}
  Assert-True ($script:scopeFailure -ceq 'interference' -and [SW]::Events.Count -eq 0) ('Unsafe receipt scope acquisition: '+$problem)
  Exit-SSEForegroundLease -Force -Reason 'emit'
 }
 foreach($contextFault in @('watch','epoch','rollback-observation','positive-rollback')){
 Reset-CompoundFixture
 $toolHwnd=[IntPtr]7;$targetPid=100;$waitMs=1
 . $scope
 $originalWatch=$updateWatch
 $script:node|Add-Member NoteProperty type 'Edit' -Force
 $transactions=@([pscustomobject]@{name='title';kind='text';before='before';requested='requested';changed=$false;
  binding=[pscustomobject]@{name='title';node=$script:node}})
 $changedFields=New-Object Collections.ArrayList
 $failedField=$null;$failedReason=$null;$uncertainFieldMutation=$false;$failedInputGuard=$false
 Invoke-Expression $receiptLoop[0].Extent.Text
 Assert-True (-not $failedField -and $transactions[0].changed -and [SW]::Value.Current.Value -ceq 'requested' -and
  [Object]::ReferenceEquals($originalWatch,$script:SSE_FOREGROUND_LEASE.watch) -and
  $script:SSE_FOREGROUND_LEASE.depth -eq 1 -and $script:SSE_FOREGROUND_LEASE.releases -eq 0) 'Real receipt text commit lost the actual dispatcher scope.'
 # The next actual loop must stop before observing or committing another field
 # after the original watch is replaced. Its actual rollback also sends no input.
 $priorInputs=[SW]::Events.Count
 if($contextFault -in @('rollback-observation','positive-rollback')){
  $failedField='title';$failedReason='Synthetic rollback trigger';$failedInputGuard=$false
  $script:rollbackObservationDrift=($contextFault -ceq 'rollback-observation')
 }else{
  if($contextFault -ceq 'watch'){$script:SSE_FOREGROUND_LEASE.watch=New-Object object}else{[SW]::Tick++}
  Invoke-Expression $receiptLoop[0].Extent.Text
  Assert-True ($failedInputGuard -and [SW]::Events.Count -eq $priorInputs) 'Lost original watch or epoch allowed another forward commit.'
 }
 $mainHwnd=[IntPtr]7;$valuesBefore=[ordered]@{title='before'};$requestedValues=[ordered]@{title='requested'}
 try{Invoke-Expression $rollback[0].Extent.Text}catch{Assert-True ($_.Exception.Message -ceq 'receipt-test-emitted') 'Unexpected compound rollback failure.'}
 Assert-True (-not $script:rollbackObservationDrift) 'Rollback drift fixture never observed the field.'
 if($contextFault -ceq 'positive-rollback'){
  Assert-True (-not $script:emitted.cleanupRequired -and $script:emitted.rollback.ok -and
   [SW]::Value.Current.Value -ceq 'before' -and
   @([SW]::Events|Where-Object {$_ -ceq 'unicode'}).Count -eq 2) 'Real-helper rollback did not restore exactly once.'
 }else{
  Assert-True ($script:emitted.cleanupRequired -and [SW]::Events.Count -eq $priorInputs) 'Lost original watch authorized an inverse commit.'
 }
 # Restore only the test watch for inert final release; no production rebaseline.
 $script:SSE_FOREGROUND_LEASE.watch=$originalWatch
 Exit-SSEForegroundLease -Force -Reason 'emit'
 }
}
Write-Output 'Receipt dispatcher: actual scope preconditions, real text commit, original-watch loss and no inverse replay passed.'
