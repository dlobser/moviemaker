@echo off
REM Starts this copy of MovieMaker with the keys and recent projects of the main
REM folder, three levels up. Stops a copy that is already running first: both use
REM the same ports, and the launcher would otherwise just open the old one.
if exist "%~dp0..\..\..\config.json" set "MM_CONFIG=%~dp0..\..\..\config.json"
call "%~dp0stop.bat"
call "%~dp0start.bat"
