@echo off
rem Builds the portable release: tests, web build, Windows ZIP into release-3.2.0
cd /d "%~dp0.."
set OUT=%TEMP%\OptionMorphingPro-build-3.2.0
echo Building Option Morphing Pro 3.2.0 ... > release-build.log
call npm install >> release-build.log 2>&1
call npm run build >> release-build.log 2>&1
if errorlevel 1 goto failed
rem Packaging goes to a temporary folder outside the project: a file being
rem scanned or watched inside the project folder made the final rename fail
rem (EPERM). Up to three attempts, then the result is copied back.
set attempt=0
:pack
set /a attempt+=1
if exist "%OUT%" rmdir /s /q "%OUT%"
echo --- packaging, attempt %attempt% into %OUT% >> release-build.log
call npx electron-builder --win zip --config.directories.output="%OUT%" >> release-build.log 2>&1
if not errorlevel 1 goto collect
if %attempt% GEQ 3 goto failed
echo Packaging failed, retrying in 15 s ...
timeout /t 15 /nobreak > nul
goto pack
:collect
if exist release-3.2.0 rmdir /s /q release-3.2.0
mkdir release-3.2.0
copy /y "%OUT%\*.zip" release-3.2.0\ >> release-build.log 2>&1
if errorlevel 1 goto failed
echo BUILD OK >> release-build.log
echo BUILD OK - release-3.2.0\OptionMorphingPro-3.2.0-x64.zip
goto end
:failed
echo BUILD FAILED >> release-build.log
echo BUILD FAILED - see release-build.log
:end
pause
