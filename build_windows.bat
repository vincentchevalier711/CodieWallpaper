@echo off
rem On Windows: builds the Windows installer into dist\ (needs Node.js 22.12+).
cd /d "%~dp0"
call npm ci || exit /b 1
call npm run dist -- --win || exit /b 1
