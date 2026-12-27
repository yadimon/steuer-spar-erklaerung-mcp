# FindAll normally calls back into PowerShell once for every node, including
# inside nested script blocks. Run only the type test in the CLR, then apply
# the contract's original PowerShell predicates to the much smaller result.
function Get-TestAstNodes {
  param(
    [Parameter(Mandatory)][Management.Automation.Language.Ast]$Ast,
    [Parameter(Mandatory)][type]$NodeType
  )
  $node = [Linq.Expressions.Expression]::Parameter([Management.Automation.Language.Ast], 'node')
  $isType = [Linq.Expressions.Expression]::TypeIs($node, $NodeType)
  $predicate = [Linq.Expressions.Expression]::Lambda(
    [Func[Management.Automation.Language.Ast,bool]], $isType, [Linq.Expressions.ParameterExpression[]]@($node)
  ).Compile()
  $Ast.FindAll($predicate, $true)
}
