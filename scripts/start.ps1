# Starts everything DocuMind AI needs on this computer. Run start-documind.bat, or:
#   powershell -ExecutionPolicy Bypass -File scripts\start.ps1 [-Check] [-NoBrowser]
param([switch]$Check, [switch]$NoBrowser)
$ErrorActionPreference = 'Stop'
Set-Location -LiteralPath (Split-Path -Parent $PSScriptRoot)

function Stop-WithHelp([string]$Message) { Write-Host "  [x] $Message" -ForegroundColor Red; exit 1 }
function Write-Ok([string]$Message) { Write-Host "  [ok] $Message" -ForegroundColor Green }
function Test-Port([int]$Port) { [bool](Get-NetTCPConnection -State Listen -LocalPort $Port -ErrorAction SilentlyContinue) }
function Get-OllamaModels {
  try { return @((Invoke-RestMethod 'http://127.0.0.1:11434/api/tags' -TimeoutSec 3).models | ForEach-Object { $_.name }) } catch { return $null }
}

Write-Host 'DocuMind AI'

if (-not (Get-Command node -ErrorAction SilentlyContinue)) { Stop-WithHelp 'Node.js is missing. Install version 22 or later: winget install OpenJS.NodeJS.LTS' }
if ([int](node -p 'process.versions.node.split(String.fromCharCode(46))[0]') -lt 22) { Stop-WithHelp 'Node.js 22 or later is needed.' }
Write-Ok 'Node.js'

if (-not (Test-Path '.env')) { Stop-WithHelp 'There is no .env file. Copy .env.example to .env and add your Supabase settings.' }
Write-Ok '.env'

if (-not (Test-Path 'node_modules')) {
  if ($Check) { Stop-WithHelp 'Packages are missing. Run: npm install' }
  npm.cmd install
  if ($LASTEXITCODE) { Stop-WithHelp 'npm install failed.' }
}
Write-Ok 'Packages'

if (-not (Test-Path '.qdrant\qdrant.exe')) {
  if ($Check) { Stop-WithHelp 'Qdrant is missing. Run: npm run setup:qdrant' }
  npm.cmd run setup:qdrant
  if ($LASTEXITCODE) { Stop-WithHelp 'Qdrant could not be downloaded.' }
}
Write-Ok 'Qdrant'

$models = Get-OllamaModels
if ($null -eq $models) {
  $ollama = (Get-Command ollama -ErrorAction SilentlyContinue).Source
  if (-not $ollama) { $ollama = Join-Path $env:LOCALAPPDATA 'Programs\Ollama\ollama.exe' }
  if (-not (Test-Path $ollama)) { Stop-WithHelp 'Ollama is missing. Run: winget install Ollama.Ollama' }
  if ($Check) { Stop-WithHelp 'Ollama is not running.' }
  $env:OLLAMA_HOST = '127.0.0.1:11434' # this computer only
  Start-Process -FilePath $ollama -ArgumentList 'serve' -WindowStyle Hidden
  for ($i = 0; $i -lt 30 -and $null -eq $models; $i++) { Start-Sleep 1; $models = Get-OllamaModels }
  if ($null -eq $models) { Stop-WithHelp 'Ollama did not start.' }
}
foreach ($model in 'qwen2.5:1.5b', 'nomic-embed-text') {
  if (-not ($models | Where-Object { $_ -eq $model -or $_ -eq "${model}:latest" })) { Stop-WithHelp "A model is missing. Run: ollama pull $model" }
}
Write-Ok 'Ollama and models'

$web = Test-Port 5175
$api = Test-Port 8787
if ($web -and $api) {
  Write-Ok 'Already running at http://localhost:5175'
  if (-not $Check -and -not $NoBrowser) { Start-Process 'http://localhost:5175' }
  exit 0
}
if ($web) { Stop-WithHelp 'Port 5175 is used by another program.' }
if ($api) { Stop-WithHelp 'Port 8787 is used by another program.' }
if ($Check) { Write-Ok 'Ready to start'; exit 0 }

if (-not $NoBrowser) {
  # Opens the page once the web app answers, while npm keeps this window.
  $wait = 'for ($i = 0; $i -lt 60; $i++) { try { Invoke-WebRequest http://localhost:5175 -UseBasicParsing | Out-Null; Start-Process http://localhost:5175; break } catch { Start-Sleep 1 } }'
  Start-Process powershell -WindowStyle Hidden -ArgumentList '-NoProfile', '-Command', $wait
}
Write-Host '  Starting. Keep this window open; press Ctrl+C to stop.'
npm.cmd run dev
