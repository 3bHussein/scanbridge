<#
.SYNOPSIS
  Installs the ScanBridge agent for the current user and starts it at every logon.

.DESCRIPTION
  Copies scanbridge-agent.exe to %LOCALAPPDATA%\Programs\ScanBridge and registers a
  scheduled task that runs it in the user's own session (WIA/TWAIN drivers need it).
  No administrator rights are required.

.EXAMPLE
  powershell -ExecutionPolicy Bypass -File install-windows.ps1 -Exe .\scanbridge-agent.exe
  powershell -ExecutionPolicy Bypass -File install-windows.ps1 -Uninstall
#>
param(
    [string]$Exe = (Join-Path $PSScriptRoot 'scanbridge-agent.exe'),
    [switch]$Uninstall
)
$ErrorActionPreference = 'Stop'
$TaskName = 'ScanBridge Agent'
$Target = Join-Path $env:LOCALAPPDATA 'Programs\ScanBridge'

if ($Uninstall) {
    Unregister-ScheduledTask -TaskName $TaskName -Confirm:$false -ErrorAction SilentlyContinue
    Get-Process scanbridge-agent -ErrorAction SilentlyContinue | Stop-Process -Force
    Remove-Item $Target -Recurse -Force -ErrorAction SilentlyContinue
    Write-Host 'ScanBridge agent removed.'
    return
}

if (-not (Test-Path $Exe)) { throw "scanbridge-agent.exe not found at $Exe" }
New-Item -ItemType Directory -Force $Target | Out-Null
Copy-Item $Exe (Join-Path $Target 'scanbridge-agent.exe') -Force

$action = New-ScheduledTaskAction -Execute (Join-Path $Target 'scanbridge-agent.exe') -Argument 'start'
$trigger = New-ScheduledTaskTrigger -AtLogOn -User $env:USERNAME
$settings = New-ScheduledTaskSettingsSet -AllowStartIfOnBatteries -DontStopIfGoingOnBatteries -ExecutionTimeLimit ([TimeSpan]::Zero) -RestartCount 3 -RestartInterval (New-TimeSpan -Minutes 1)
$principal = New-ScheduledTaskPrincipal -UserId $env:USERNAME -LogonType Interactive -RunLevel Limited
Register-ScheduledTask -TaskName $TaskName -Action $action -Trigger $trigger -Settings $settings -Principal $principal -Force | Out-Null
Start-ScheduledTask -TaskName $TaskName

Write-Host "ScanBridge agent installed to $Target and started. It will start automatically at logon."
Write-Host 'Pairing codes appear as Windows notifications.'
