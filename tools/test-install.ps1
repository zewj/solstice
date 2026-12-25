# Installs, updates and uninstalls Solstice against a stand-in for Spotify. Changes this user's startup entry and %APPDATA%,
# so it only runs on GitHub's machines.  -Zip <file>: that build. Without it: the published release, the way users get it.
param([string]$Zip)
$ErrorActionPreference = 'Stop'
if ($env:GITHUB_ACTIONS -ne 'true') { throw 'Only for GitHub Actions: it would change your real Solstice.' }
function Check($what, $ok) { if ($ok) { "ok   $what" } else { throw "FAIL $what" } }
function Install {
    if ($Zip) { $env:SOLSTICE_ZIP = (Resolve-Path $Zip).Path; Get-Content -Raw "$PSScriptRoot\..\install.ps1" | Invoke-Expression }
    else { $env:SOLSTICE_ZIP = ''; Invoke-RestMethod 'https://github.com/zewj/solstice/releases/latest/download/install.ps1' | Invoke-Expression }
}

$apps = "$env:APPDATA\Spotify\Apps"; $spa = "$apps\xpui.spa"; $ext = "$env:APPDATA\solstice\extensions"
Remove-Item -Recurse -Force $apps, "$env:APPDATA\solstice" -ErrorAction SilentlyContinue
$out = Install 6>&1 | Out-String
Check 'without Spotify it says what to do' ($out -match "can't find Spotify" -and -not (Test-Path $ext))

New-Item -ItemType Directory -Force $apps, "$env:TEMP\spa" | Out-Null
Set-Content "$env:TEMP\spa\index.html" '<body><script defer="defer" src="/xpui-snapshot.js"></script></body>'
Remove-Item "$env:TEMP\spa.zip" -ErrorAction SilentlyContinue
Compress-Archive "$env:TEMP\spa\index.html" "$env:TEMP\spa.zip"
Copy-Item "$env:TEMP\spa.zip" $spa
$original = (Get-FileHash $spa).Hash

$out = Install 6>&1 | Out-String; $out
Check 'install says it is done' ($out -match 'Done!')
$exe = "$env:LOCALAPPDATA\solstice\bin\solstice.exe"
$status = & $exe status | Out-String
Check 'Spotify is patched and the watcher runs' ($status -match 'watcher: running' -and $status -match 'patched, backup present')
$count = @(Get-ChildItem "$PSScriptRoot\..\plugins\*.js").Count
Check "all $count plugins are there" (@(Get-ChildItem "$ext\*").Count -eq $count)

Set-Content "$ext\karaoke.js" '// mine'
Set-Content "$ext\my-own.js" '// my own plugin'
$out = Install 6>&1 | Out-String
Check 'an update keeps an edited plugin aside' ((Get-Content (Get-ChildItem "$env:APPDATA\solstice\old-plugins\*\karaoke.js").FullName) -eq '// mine')
Check 'and installs the new one' ((Get-Item "$ext\karaoke.js").Length -gt 100)
Check "and leaves the user's own plugins alone" ((Get-Content "$ext\my-own.js") -eq '// my own plugin')

& $exe uninstall
Check 'uninstall puts Spotify back exactly' ($LASTEXITCODE -eq 0 -and (Get-FileHash $spa).Hash -eq $original)
Check 'and removes the startup entry' (-not (Get-ItemProperty 'HKCU:\Software\Microsoft\Windows\CurrentVersion\Run').Solstice)
