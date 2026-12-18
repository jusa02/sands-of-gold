@echo off
cd /d "%~dp0"
echo Updating Sands of Gold...
git fetch origin
git reset --hard origin/main
echo Starting Sands of Gold...
start "" "%~dp0SandsOfGold.exe"
