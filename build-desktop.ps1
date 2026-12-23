Write-Host "=== Exclusive Mirror Pro Desktop Builder ===" -ForegroundColor Cyan
Write-Host "Installing root dependencies & building frontend/backend..." -ForegroundColor Yellow
npm install
npm run build

Write-Host "Entering desktop folder & installing electron packager..." -ForegroundColor Yellow
Set-Location desktop
npm install

Write-Host "Building Windows 64-bit installer (.exe)..." -ForegroundColor Green
npm run dist:win

Write-Host "Build complete! Check desktop/release/ folder for your installer." -ForegroundColor Green
Read-Host -Prompt "Press Enter to exit"
