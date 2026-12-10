function Await-WinRTResult($Operation, [Type]$ResultType) {
  $method = [System.WindowsRuntimeSystemExtensions].GetMethods() | Where-Object {
    $_.Name -eq 'AsTask' -and $_.IsGenericMethod -and $_.GetParameters().Count -eq 1
  } | Select-Object -First 1
  if (-not $method) { throw 'Generische WinRT-AsTask-Bruecke nicht verfuegbar.' }
  $task = $method.MakeGenericMethod($ResultType).Invoke($null, @($Operation))
  $task.GetAwaiter().GetResult()
}

function Await-WinRTAction($Operation) {
  $method = [System.WindowsRuntimeSystemExtensions].GetMethods() | Where-Object {
    $_.Name -eq 'AsTask' -and
    -not $_.IsGenericMethod -and
    $_.GetParameters().Count -eq 1 -and
    $_.GetParameters()[0].ParameterType.FullName -eq 'Windows.Foundation.IAsyncAction'
  } | Select-Object -First 1
  if (-not $method) { throw 'WinRT-IAsyncAction-AsTask-Bruecke nicht verfuegbar.' }
  $task = $method.Invoke($null, @($Operation))
  $null = $task.GetAwaiter().GetResult()
}
