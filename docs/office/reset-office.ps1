$ErrorActionPreference='Stop'
if((Read-Host 'Type RESET to sign out all staff and replace the shared code') -cne 'RESET'){exit}
$b=New-Object byte[] 24
[Security.Cryptography.RandomNumberGenerator]::Create().GetBytes($b)
$code=[Convert]::ToBase64String($b).Replace('/','_').Replace('+','-')
Set-Content -LiteralPath "$PSScriptRoot\access.txt" -Value $code -Encoding ascii
Write-Host 'Updated access.txt'
