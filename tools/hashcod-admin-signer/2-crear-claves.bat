@echo off
cd /d "%~dp0"
where py >nul 2>nul && (py hashcod_admin_signer.py keygen) || (python hashcod_admin_signer.py keygen)
echo.
if exist publica.txt (
  echo ----- Contenido de publica.txt: copialo en Railway como HASHCOD_ADMIN_PUBKEY_B64 -----
  type publica.txt
  echo ---------------------------------------------------------------------------------------
  start "" notepad publica.txt
)
pause
