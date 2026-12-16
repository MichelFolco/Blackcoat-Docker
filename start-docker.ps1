# Asks for anything missing in .env (first run only), then starts the containers.
$ErrorActionPreference = 'Stop'
Add-Type -AssemblyName System.Windows.Forms
$envFile = Join-Path $PSScriptRoot '.env'
$lines = @()
if (Test-Path $envFile) { $lines = @(Get-Content $envFile -Encoding UTF8) }

function Has($key) { [bool]($lines -match "^$key=.+") }
function Set-Value($key, $value) {
    $script:lines = @($script:lines | Where-Object { $_ -notmatch "^$key=" }) + "$key=$value"
    [IO.File]::WriteAllLines($envFile, [string[]]$script:lines)
}

$folders = [ordered]@{ MUSIC_FOLDER = 'music library'; DOWNLOAD_FOLDER = 'downloads'; BACKUP_FOLDER = 'backup' }
foreach ($key in $folders.Keys) {
    if (Has $key) { continue }
    $dialog = New-Object System.Windows.Forms.FolderBrowserDialog
    $dialog.Description = "Choose your $($folders[$key]) folder"
    if ($dialog.ShowDialog() -ne 'OK') { Write-Host 'Setup cancelled.'; exit 1 }
    Set-Value $key ($dialog.SelectedPath -replace '\\', '/')
}
if (-not (Has 'POSTGRES_USER')) { Set-Value 'POSTGRES_USER' 'audiomuse' }
foreach ($key in 'POSTGRES_PASSWORD', 'NAVIDROME_ADMIN_PASSWORD') {
    if (-not (Has $key)) { Set-Value $key ([guid]::NewGuid().ToString('N')) }
}

Set-Location $PSScriptRoot
docker compose up -d --build
if ($LASTEXITCODE -ne 0) { Write-Host 'Docker failed. Check that Docker Desktop is running.'; exit 1 }
Start-Process 'http://localhost:8006'
