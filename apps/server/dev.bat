@echo off
rem Launcher: load .env from this folder, then start the backend.
rem Run from a cmd window in server\, or double-click this file.
rem NOTE: no pipe chars in echo lines - cmd treats | as a pipe operator.
cd /d "%~dp0"

if exist .env (
  for /f "usebackq eol=# tokens=1,* delims==" %%a in (".env") do (
    if not "%%a"=="" set "%%a=%%b"
  )
)

if "%TODOIST_JWT_SECRET%"=="" (
  echo [error] TODOIST_JWT_SECRET is not set. Edit .env first.
  pause
  exit /b 1
)

echo [dev] db=%TODOIST_DB%  port=%PORT%  origin=%TODOIST_ALLOWED_ORIGIN%  admin=%TODOIST_ADMIN_EMAIL%
cargo run
pause
