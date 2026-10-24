$env:TAURI_SIGNING_PRIVATE_KEY = Get-Content -Raw "C:\Users\kaust\.krida\krida-updater.key"
# An empty value deletes the variable in PowerShell, and tauri then waits for a typed password. CI takes it as empty.
$env:CI = 'true'
Set-Location "C:\Users\kaust\.t3\worktrees\krida\t3-d220bf28\desktop"
foreach ($v in '0.1.3','0.1.4') {
  npx tauri build --config "C:\Users\kaust\AppData\Local\Temp\krida-update-test\conf-$v.json" *> "C:\Users\kaust\AppData\Local\Temp\krida-update-test\build-$v.log"
  if ($LASTEXITCODE -ne 0) { "build $v failed" | Out-File "C:\Users\kaust\AppData\Local\Temp\krida-update-test\done.txt"; exit 1 }
  New-Item -ItemType Directory -Force "C:\Users\kaust\AppData\Local\Temp\krida-update-test\$v" | Out-Null
  Copy-Item "C:\Users\kaust\.t3\worktrees\krida\t3-d220bf28\desktop\src-tauri\target\release\bundle\nsis\*" "C:\Users\kaust\AppData\Local\Temp\krida-update-test\$v\" -Force
}
"built" | Out-File "C:\Users\kaust\AppData\Local\Temp\krida-update-test\done.txt"
