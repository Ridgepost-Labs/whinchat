[CmdletBinding()]
param(
  [string]$Destination = (Split-Path -Parent $PSScriptRoot)
)

Set-StrictMode -Version Latest
$ErrorActionPreference = 'Stop'
$ProgressPreference = 'SilentlyContinue'

# Exact official download addresses used for Whinchat 1.0.0.
$WhisperUrl = 'https://github.com/ggml-org/whisper.cpp/releases/download/b5907/whisper-bin-x64.zip'
$WhisperSha = 'ecca07b277d943e9b9f4712856a144b857271a6b333104e511e1988e80db582b'
$WhisperSize = 9168428

$ModelUrl = 'https://huggingface.co/ggerganov/whisper.cpp/resolve/5359861c739e955e79d9a303bcbc70fb988958b1/ggml-small.en.bin'
$ModelSha = 'c6138d6d58ecc8322097e0f987c32f1be8bb0a18532a3f88f734d1bbf9c41e5d'
$ModelSize = 487614201

# Version-pinned Microsoft Visual C++ Redistributable 14.44.35211.0 (x64).
$VcUrl = 'https://download.visualstudio.microsoft.com/download/pr/1148fd1b-b5d2-4c67-89b2-7db5ebe2ec17/CC0FF0EB1DC3F5188AE6300FAEF32BF5BEEBA4BDD6E8E445A9184072096B713B/VC_redist.x64.exe'
$VcSha = 'cc0ff0eb1dc3f5188ae6300faef32bf5beeba4bdd6e8e445a9184072096b713b'
$VcSize = 25635768

$RuntimeFiles = [ordered]@{
  'msvcp140.dll' = @{ CabName = 'msvcp140.dll_amd64'; Size = 557728; Sha = '0f885b509a685d2bbfa652fed26b5fb31d88fbdab0a978c641d1c7b8aa460aa9' }
  'vcruntime140.dll' = @{ CabName = 'vcruntime140.dll_amd64'; Size = 124544; Sha = 'd5e4d9a3e835fa679450145d6a7d94e36573a509317111904d9b3712c30d9066' }
  'vcruntime140_1.dll' = @{ CabName = 'vcruntime140_1.dll_amd64'; Size = 49792; Sha = '1f2d41c4aa5db0bc33ebf7b66d72943a817d7ce6cbe880502a9403823633093f' }
  'vcomp140.dll' = @{ CabName = 'vcomp140.dll_amd64'; Size = 193152; Sha = '55aba23cdcd6484fbb06f4155b8ca75adfce7a881f10afd0c49457165e677164' }
}

function Assert-OfficialFile {
  param([string]$Path, [long]$Size, [string]$Sha, [string]$Label)
  $item = Get-Item -LiteralPath $Path
  if ($item.Length -ne $Size) {
    throw "$Label size mismatch: expected $Size bytes, got $($item.Length)."
  }
  $actual = (Get-FileHash -LiteralPath $Path -Algorithm SHA256).Hash.ToLowerInvariant()
  if ($actual -ne $Sha.ToLowerInvariant()) {
    throw "$Label SHA-256 mismatch: expected $Sha, got $actual."
  }
}

function Assert-MicrosoftSignature {
  param([string]$Path, [string]$Label)
  $sig = Get-AuthenticodeSignature -LiteralPath $Path
  if ($sig.Status -ne 'Valid' -or -not $sig.SignerCertificate -or $sig.SignerCertificate.Subject -notmatch 'Microsoft Corporation') {
    throw "$Label does not have a valid Microsoft signature (status: $($sig.Status))."
  }
}

$root = [IO.Path]::GetFullPath($Destination)
$whisperDir = Join-Path $root 'bin\whisper'
$modelDir = Join-Path $root 'models'
New-Item -ItemType Directory -Force -Path $whisperDir, $modelDir | Out-Null

$temp = Join-Path ([IO.Path]::GetTempPath()) ('whinchat-speech-' + [guid]::NewGuid().ToString('N'))
New-Item -ItemType Directory -Force -Path $temp | Out-Null

try {
  $zip = Join-Path $temp 'whisper-bin-x64.zip'
  Invoke-WebRequest -Uri $WhisperUrl -OutFile $zip -UseBasicParsing
  Assert-OfficialFile -Path $zip -Size $WhisperSize -Sha $WhisperSha -Label 'whisper.cpp zip'

  $unzip = Join-Path $temp 'whisper'
  Expand-Archive -LiteralPath $zip -DestinationPath $unzip -Force
  $release = Join-Path $unzip 'Release'
  if (-not (Test-Path -LiteralPath $release)) { throw 'whisper.cpp zip has no Release folder.' }

  $needed = @('whisper-server.exe', 'whisper.dll', 'ggml.dll', 'ggml-base.dll')
  foreach ($name in $needed) {
    $source = Join-Path $release $name
    if (-not (Test-Path -LiteralPath $source)) { throw "whisper.cpp zip is missing $name." }
    Copy-Item -LiteralPath $source -Destination (Join-Path $whisperDir $name) -Force
  }
  $cpuFiles = @(Get-ChildItem -LiteralPath $release -Filter 'ggml-cpu-*.dll' -File | Sort-Object Name)
  if ($cpuFiles.Count -ne 9) { throw "expected 9 ggml-cpu backends, found $($cpuFiles.Count)." }
  foreach ($file in $cpuFiles) {
    Copy-Item -LiteralPath $file.FullName -Destination (Join-Path $whisperDir $file.Name) -Force
  }

  $model = Join-Path $temp 'ggml-small.en.bin'
  Invoke-WebRequest -Uri $ModelUrl -OutFile $model -UseBasicParsing
  Assert-OfficialFile -Path $model -Size $ModelSize -Sha $ModelSha -Label 'speech model'
  Copy-Item -LiteralPath $model -Destination (Join-Path $modelDir 'ggml-small.en.bin') -Force

  $vc = Join-Path $temp 'VC_redist.x64.exe'
  Invoke-WebRequest -Uri $VcUrl -OutFile $vc -UseBasicParsing
  Assert-OfficialFile -Path $vc -Size $VcSize -Sha $VcSha -Label 'Microsoft VC++ redistributable'
  Assert-MicrosoftSignature -Path $vc -Label 'Microsoft VC++ redistributable'

  $bytes = [IO.File]::ReadAllBytes($vc)
  $latin = [Text.Encoding]::GetEncoding(28591).GetString($bytes)
  $pos = 0
  $bestOffset = -1
  $bestSize = 0
  while (($pos = $latin.IndexOf('MSCF', $pos, [StringComparison]::Ordinal)) -ge 0) {
    if ($pos + 12 -le $bytes.Length) {
      $size = [BitConverter]::ToUInt32($bytes, $pos + 8)
      if ($size -gt $bestSize -and ($pos + $size) -le $bytes.Length) {
        $bestOffset = $pos
        $bestSize = $size
      }
    }
    $pos += 4
  }
  if ($bestOffset -lt 0 -or $bestSize -lt 1000000) { throw 'embedded Microsoft cabinet was not found.' }

  $outerCab = Join-Path $temp 'vc-outer.cab'
  $cabBytes = New-Object byte[] $bestSize
  [Array]::Copy($bytes, $bestOffset, $cabBytes, 0, [int]$bestSize)
  [IO.File]::WriteAllBytes($outerCab, $cabBytes)

  $cabsDir = Join-Path $temp 'vc-cabs'
  New-Item -ItemType Directory -Force -Path $cabsDir | Out-Null
  & expand.exe -F:a12 $outerCab $cabsDir | Out-Null
  if ($LASTEXITCODE -ne 0) { throw 'could not extract the amd64 Microsoft runtime cabinet.' }
  $amdCab = Join-Path $cabsDir 'a12'
  if (-not (Test-Path -LiteralPath $amdCab)) { throw 'amd64 Microsoft runtime cabinet is missing.' }

  $amdDir = Join-Path $temp 'vc-amd64'
  New-Item -ItemType Directory -Force -Path $amdDir | Out-Null
  foreach ($name in $RuntimeFiles.Keys) {
    $info = $RuntimeFiles[$name]
    & expand.exe "-F:$($info.CabName)" $amdCab $amdDir | Out-Null
    if ($LASTEXITCODE -ne 0) { throw "could not extract $($info.CabName) from the Microsoft runtime cabinet." }
    $source = Join-Path $amdDir $info.CabName
    Assert-OfficialFile -Path $source -Size $info.Size -Sha $info.Sha -Label $name
    Assert-MicrosoftSignature -Path $source -Label $name
    Copy-Item -LiteralPath $source -Destination (Join-Path $whisperDir $name) -Force
  }

  Write-Host "Speech files installed under $root"
  Write-Host "  whisper files: whisper-server.exe, whisper.dll, ggml.dll, ggml-base.dll, 9 ggml-cpu-*.dll, 4 Microsoft runtime DLLs"
  Write-Host "  model: ggml-small.en.bin"
} finally {
  if (Test-Path -LiteralPath $temp) {
    Remove-Item -LiteralPath $temp -Recurse -Force -ErrorAction SilentlyContinue
  }
}