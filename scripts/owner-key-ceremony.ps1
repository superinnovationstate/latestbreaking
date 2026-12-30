<#
.SYNOPSIS
  HUMAN ONLY. Runs the owner key ceremony with two FIDO2 security keys (R3.0 / R3.10 / SIG-03).
#>
[CmdletBinding()]
param(
  [Parameter(Mandatory = $true)] [string]$EditorId,
  [Parameter(Mandatory = $true)] [string]$EditorEmail,
  [string]$KeyDir = "$HOME\.ssh"
)

$ErrorActionPreference = "Stop"
Push-Location (Join-Path $PSScriptRoot "..")
try {
  node scripts/owner-key-ceremony.ts --editor-id $EditorId --email $EditorEmail --key-dir $KeyDir
  # $ErrorActionPreference does not stop on a failing program in Windows PowerShell 5.1.
  if ($LASTEXITCODE -ne 0) { throw "Ceremony failed with exit code $LASTEXITCODE" }
} finally {
  Pop-Location
}
