$ErrorActionPreference = 'Stop'
. (Join-Path $PSScriptRoot 'ast-nodes.ps1')

# Repeated names and nested scopes must remain visible to the uniqueness checks.
$tree = {
  function Example { function Nested {} }
  function example {}
  function Example {}
  $script:state = { function Nested {} }
}.Ast
$scopes = @($tree, $tree.EndBlock.Statements[0].Body, { function Example {} }.Ast, { 1 }.Ast)
foreach ($scope in $scopes) {
  $expected = @($scope.FindAll({
    param($node)
    $node -is [Management.Automation.Language.FunctionDefinitionAst]
  }, $true))
  $actual = @(Get-TestAstNodes $scope ([Management.Automation.Language.FunctionDefinitionAst]))
  if ($actual.Count -ne $expected.Count) { throw 'Declaration count changed.' }
  for ($i = 0; $i -lt $expected.Count; ++$i) {
    if (-not [object]::ReferenceEquals($actual[$i], $expected[$i])) { throw 'AST identity or traversal order changed.' }
  }
}
$functions = @(Get-TestAstNodes $tree ([Management.Automation.Language.FunctionDefinitionAst]))
if ($functions.Where({ $_.Name -ceq 'Example' }).Count -ne 2 -or
    $functions.Where({ $_.Name -eq 'Example' }).Count -ne 3 -or
    $functions.Where({ $_.Name -ceq 'Nested' }).Count -ne 2 -or
    $functions.Where({ $_.Name -ceq 'Missing' }).Count -ne 0) { throw 'Name selection changed.' }
$assignments = @(Get-TestAstNodes $tree ([Management.Automation.Language.AssignmentStatementAst]))
if ($assignments.Count -ne 1 -or $assignments[0].Left.Extent.Text -cne '$script:state') { throw 'Incorrect assignment.' }
