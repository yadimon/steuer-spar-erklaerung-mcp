# Converts only RTF bytes supplied by the API. No file path or target window is needed.
$ErrorActionPreference = 'Stop'
try {
  Add-Type -AssemblyName PresentationFramework
  $document = New-Object System.Windows.Documents.FlowDocument
  $range = New-Object System.Windows.Documents.TextRange($document.ContentStart, $document.ContentEnd)
  $inputStream = [Console]::OpenStandardInput()
  $range.Load($inputStream, [System.Windows.DataFormats]::Rtf)
  $range = New-Object System.Windows.Documents.TextRange($document.ContentStart, $document.ContentEnd)
  [Console]::OutputEncoding = New-Object Text.UTF8Encoding($false)
  [Console]::Write($range.Text)
} catch {
  # Parser errors can contain source text. The parent returns a bounded diagnostic.
  exit 1
}
