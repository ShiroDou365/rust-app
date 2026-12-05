$ErrorActionPreference = "Stop"
$env:Path = "$env:USERPROFILE\.cargo\bin;$env:Path"

Write-Host "Ejecutando pruebas unitarias de Rust..." -ForegroundColor Cyan
cargo test

Write-Host "Compilando Rust a WebAssembly..." -ForegroundColor Cyan
wasm-pack build --target web --out-dir www/pkg --no-typescript

Write-Host "¡Listo! Ejecuta 'python serve.py' para abrir QR Forge." -ForegroundColor Green
