@echo off
rem Levanta el coliseo en Docker y abre el navegador. Requiere Docker Desktop en marcha.
cd /d "%~dp0"
start "" http://localhost:8787/
docker compose up --build
