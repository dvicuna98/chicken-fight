@echo off
rem Starts the coliseum in Docker and opens the browser. Requires Docker Desktop running.
cd /d "%~dp0"
start "" http://localhost:8787/
docker compose up --build
