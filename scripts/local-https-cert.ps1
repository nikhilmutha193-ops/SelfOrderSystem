# Makes a certificate that this PC (and phones that trust its mkcert authority) accept without a warning, and puts it
# into the Docker client container, which serves the site on https://<address>:8443.
#
# Needs mkcert (winget install FiloSottile.mkcert) and, once, `mkcert -install`. Run it again whenever the router
# gives this PC a new address:
#
#   powershell -ExecutionPolicy Bypass -File scripts\local-https-cert.ps1
#   powershell -ExecutionPolicy Bypass -File scripts\local-https-cert.ps1 -Names 192.168.31.194,192.168.31.193
#
# The certificate files are kept in %LOCALAPPDATA%\selforder-local-tls, outside the project, so they are never
# committed. Never share mkcert's rootCA-key.pem; only rootCA.pem goes onto a phone.
param(
  # Addresses and names the certificate is for. Defaults to this PC's private IPv4 addresses.
  [string[]]$Names
)
$ErrorActionPreference = "Stop"

$mkcert = (Get-Command mkcert -ErrorAction SilentlyContinue).Source
if (-not $mkcert) {
  $mkcert = Get-ChildItem "$env:LOCALAPPDATA\Microsoft\WinGet\Packages" -Recurse -Filter "mkcert*.exe" -ErrorAction SilentlyContinue |
    Select-Object -First 1 -ExpandProperty FullName
}
if (-not $mkcert) { throw "mkcert is not installed. Run: winget install FiloSottile.mkcert, then mkcert -install" }

# With -File, "a,b" arrives as one string: split it.
$Names = @($Names | ForEach-Object { $_ -split '[,\s]+' } | Where-Object { $_ })
if ($Names.Count -eq 0) {
  $Names = Get-NetIPAddress -AddressFamily IPv4 |
    Where-Object { $_.IPAddress -match '^(192\.168\.|10\.)' -and $_.InterfaceAlias -notmatch 'vEthernet|WSL|Docker|Loopback' } |
    Select-Object -ExpandProperty IPAddress
}
$all = @($Names) + @("localhost", "127.0.0.1") | Select-Object -Unique
Write-Host "Certificate for: $($all -join ', ')"

$dir = Join-Path $env:LOCALAPPDATA "selforder-local-tls"
New-Item -ItemType Directory -Force $dir | Out-Null
$cert = Join-Path $dir "cert.pem"
$key = Join-Path $dir "key.pem"
& $mkcert -cert-file $cert -key-file $key @all
if ($LASTEXITCODE -ne 0) { throw "mkcert failed" }

$root = Split-Path $PSScriptRoot -Parent
Push-Location $root
try {
  docker compose cp $cert client:/etc/nginx/tls/cert.pem
  docker compose cp $key client:/etc/nginx/tls/key.pem
  docker compose restart client | Out-Null
  Start-Sleep -Seconds 4
  docker compose exec -T client openssl x509 -in /etc/nginx/tls/cert.pem -noout -issuer -ext subjectAltName
} finally {
  Pop-Location
}

$caroot = & $mkcert -CAROOT
Write-Host ""
Write-Host "Done. Open https://$($Names | Select-Object -First 1):8443 - no warning on this PC."
Write-Host "For a phone, copy this file to it and install it as a CA certificate:"
Write-Host "  $caroot\rootCA.pem"
Write-Host "(never copy rootCA-key.pem)"
