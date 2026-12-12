param([Parameter(Mandatory)][ValidateRange(1, 2147483647)][int]$PageNumber)

$ErrorActionPreference = 'Stop'
[Console]::OutputEncoding = New-Object Text.UTF8Encoding($false)
. (Join-Path $PSScriptRoot 'winrt-async.ps1')

# Work from the bounded file bytes already read by the API. Neither the PDF
# nor its rendered page is written to a temp file or handed to an application.
try {
  Add-Type -AssemblyName System.Runtime.WindowsRuntime
  $null = [Windows.Data.Pdf.PdfDocument, Windows.Data.Pdf, ContentType=WindowsRuntime]
  $null = [Windows.Data.Pdf.PdfPageRenderOptions, Windows.Data.Pdf, ContentType=WindowsRuntime]
  $null = [Windows.Storage.Streams.InMemoryRandomAccessStream, Windows.Storage.Streams, ContentType=WindowsRuntime]
  $null = [Windows.Graphics.Imaging.BitmapDecoder, Windows.Graphics.Imaging, ContentType=WindowsRuntime]
  $null = [Windows.Media.Ocr.OcrEngine, Windows.Foundation, ContentType=WindowsRuntime]

  $source = New-Object IO.MemoryStream
  [Console]::OpenStandardInput().CopyTo($source)
  $source.Position = 0
  $stream = [System.IO.WindowsRuntimeStreamExtensions]::AsRandomAccessStream($source)
  $document = Await-WinRTResult ([Windows.Data.Pdf.PdfDocument]::LoadFromStreamAsync($stream)) ([Windows.Data.Pdf.PdfDocument])
  $pageCount = [int]$document.PageCount
  if ($PageNumber -gt $pageCount) { [Environment]::Exit(2) }
  $engine = [Windows.Media.Ocr.OcrEngine]::TryCreateFromUserProfileLanguages()
  if (-not $engine) { [Environment]::Exit(3) }
  $page = $document.GetPage([uint32]($PageNumber - 1))
  $size = $page.Size
  $longest = [Math]::Max($size.Width, $size.Height)
  if ($size.Width -le 0 -or $size.Height -le 0 -or [double]::IsInfinity($longest) -or [double]::IsNaN($longest)) {
    throw 'Ungueltige PDF-Seitengroesse.'
  }
  $maxDimension = [Math]::Min(2400, [int][Windows.Media.Ocr.OcrEngine]::MaxImageDimension)
  $scale = [Math]::Min(3.0, $maxDimension / $longest)
  $options = New-Object Windows.Data.Pdf.PdfPageRenderOptions
  $options.DestinationWidth = [uint32][Math]::Max(1, [Math]::Floor($size.Width * $scale))
  $options.DestinationHeight = [uint32][Math]::Max(1, [Math]::Floor($size.Height * $scale))
  $rendered = New-Object Windows.Storage.Streams.InMemoryRandomAccessStream
  Await-WinRTAction ($page.RenderToStreamAsync($rendered, $options))
  $rendered.Seek(0)
  $decoder = Await-WinRTResult ([Windows.Graphics.Imaging.BitmapDecoder]::CreateAsync($rendered)) ([Windows.Graphics.Imaging.BitmapDecoder])
  $bitmap = Await-WinRTResult ($decoder.GetSoftwareBitmapAsync()) ([Windows.Graphics.Imaging.SoftwareBitmap])
  $recognized = Await-WinRTResult ($engine.RecognizeAsync($bitmap)) ([Windows.Media.Ocr.OcrResult])
  $lines = @($recognized.Lines | ForEach-Object { $_.Text })
  $result = [pscustomobject]@{
    text = $lines -join [Environment]::NewLine
    ocr = [pscustomobject]@{pageNumber=$PageNumber; pageCount=$pageCount; language=$engine.RecognizerLanguage.LanguageTag}
  }
  [Console]::Write(($result | ConvertTo-Json -Compress))
  [Console]::Out.Flush()
} catch {
  # A parser diagnostic can contain private text. Only the status crosses the pipe.
  [Environment]::Exit(1)
}
# The helper owns every WinRT object. Avoid a Windows PowerShell finalizer
# crash after delivering the completed response, as in render-pdf.ps1.
[Environment]::Exit(0)
