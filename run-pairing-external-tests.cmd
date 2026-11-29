@echo off
setlocal
cd /d "%~dp0"
if "%BG_TEST_FIREBASE_PROJECT_ID%"=="" (
  echo Set BG_TEST_FIREBASE_PROJECT_ID to a dedicated Firebase test project.
  exit /b 2
)
if not "%BG_TEST_FIREBASE_PROJECT_ID%"=="%FIREBASE_PROJECT_ID%" (
  echo FIREBASE_PROJECT_ID must match BG_TEST_FIREBASE_PROJECT_ID.
  exit /b 2
)
if not "%BG_EXTERNAL_FIRESTORE_ACK%"=="DEDICATED_TEST_PROJECT" (
  echo Set BG_EXTERNAL_FIRESTORE_ACK=DEDICATED_TEST_PROJECT after reviewing the project.
  exit /b 2
)
node --test tests\external\pairing-firestore.test.mjs
if errorlevel 1 exit /b %ERRORLEVEL%
echo Firestore transaction checks passed on the dedicated Firebase test project.
if "%~1"=="--hardware" (
  node tests\external\pairing-hardware.mjs
  if errorlevel 1 exit /b %ERRORLEVEL%
) else (
  echo To add operator-assisted real GPIO and LTE acceptance, run this command with --hardware and dedicated test-device settings.
)
echo Verify negative TLS, secure storage, power-cycle persistence and the native scanner separately.
exit /b 0
