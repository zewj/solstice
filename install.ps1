# Installs or updates Solstice:  irm https://github.com/zewj/solstice/releases/latest/download/install.ps1 | iex
# Downloads the latest release, copies the plugins, and patches the Spotify app. No admin rights needed.
& {
    $ErrorActionPreference = 'Stop'
    $ProgressPreference = 'SilentlyContinue' # the progress bar makes Windows PowerShell's downloads many times slower
    [Net.ServicePointManager]::SecurityProtocol = [Net.ServicePointManager]::SecurityProtocol -bor [Net.SecurityProtocolType]::Tls12

    if (-not (Test-Path "$env:APPDATA\Spotify\Apps\xpui.spa")) {
        Write-Host "`nSolstice can't find Spotify." -ForegroundColor Yellow
        Write-Host "1. If you have Spotify from the Microsoft Store, uninstall it. That version doesn't work."
        Write-Host "2. Get Spotify from https://www.spotify.com/download/windows/ and open it once."
        Write-Host "3. Run this command again.`n"
        return
    }

    $tmp = Join-Path ([IO.Path]::GetTempPath()) "solstice-$([guid]::NewGuid())"
    New-Item -ItemType Directory $tmp | Out-Null
    try {
        Write-Host "`nDownloading Solstice..."
        $zip = "$tmp\solstice.zip"
        if ($env:SOLSTICE_ZIP) { Copy-Item $env:SOLSTICE_ZIP $zip } # a local build, for testing
        else { Invoke-WebRequest -UseBasicParsing 'https://github.com/zewj/solstice/releases/latest/download/solstice-windows.zip' -OutFile $zip }
        Expand-Archive $zip "$tmp\files"

        # A plugin you edited (or an older version of it) is kept in old-plugins.
        $ext = "$env:APPDATA\solstice\extensions"
        $old = "$env:APPDATA\solstice\old-plugins\$(Get-Date -Format 'yyyy-MM-dd_HH-mm-ss')"
        New-Item -ItemType Directory -Force $ext | Out-Null
        foreach ($new in Get-ChildItem "$tmp\files\plugins\*.js") {
            $have = "$ext\$($new.Name)"
            if (Test-Path $have) {
                if ((Get-FileHash $have).Hash -eq (Get-FileHash $new.FullName).Hash) { continue }
                New-Item -ItemType Directory -Force $old | Out-Null
                Copy-Item $have $old
            }
            Copy-Item $new.FullName $have
        }

        Write-Host 'Adding it to Spotify...'
        & "$tmp\files\solstice.exe" install
        if ($LASTEXITCODE -ne 0) { throw 'Solstice could not be installed. The line above says why.' }

        Write-Host "`nDone! Now restart Spotify completely:" -ForegroundColor Green
        Write-Host '1. Right-click the Spotify icon next to the clock and click Quit. Closing the window is not enough.'
        Write-Host '2. Open Spotify again and click the puzzle piece next to Home.'
        if (Test-Path $old) { Write-Host "`nYour previous versions of changed plugins are in $old" }
        Write-Host ''
    } catch {
        Write-Host "`nThat didn't work: $($_.Exception.Message)" -ForegroundColor Red
        Write-Host "Try again. If it keeps failing, paste this message at https://github.com/zewj/solstice/issues`n"
    } finally {
        Remove-Item -Recurse -Force $tmp -ErrorAction SilentlyContinue
    }
}
