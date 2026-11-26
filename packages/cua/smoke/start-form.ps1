# Starts form.ps1 in its own process for `pnpm --filter @e2e-dev/cua smoke:attach`:
# the attach target drives that window instead of launching one.
$form = Join-Path $PSScriptRoot 'form.ps1'
$process = Start-Process -FilePath 'powershell.exe' -ArgumentList '-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', $form -PassThru
Start-Sleep -Seconds 2
Write-Output "started powershell $($process.Id)"
