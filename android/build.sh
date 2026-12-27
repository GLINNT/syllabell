#!/bin/bash
# Builds the test app and signs it.
set -euo pipefail
cd "$(dirname "$0")"
SDK=${ANDROID_HOME:?}; BT=$(ls -d "$SDK"/build-tools/3[5-9]* | grep -v rc | sort -V | tail -1)
rm -rf out; mkdir -p out/assets
cp assets/* out/assets/; cp ../browser/core.js out/assets/;
python3 schools.py > out/assets/schools.js
gradle --no-daemon -q assembleDebug
cp out/gradle/outputs/apk/debug/*.apk out/aligned.apk
# The real key is a secret, so copies built by anyone else get a throwaway key.
export KEY_PASS=${KEY_PASS:-testing}
if [ -n "${KEY_FILE:-}" ]; then KEY=$(mktemp); trap 'rm -f "$KEY"' EXIT; base64 -d <<< "$KEY_FILE" > "$KEY"
else KEY=test.jks; [ -f $KEY ] || keytool -genkeypair -keystore $KEY -storepass testing -alias test -keyalg RSA -keysize 2048 -validity 9000 -dname CN=test; fi
"$BT/apksigner" sign --ks "$KEY" --ks-pass env:KEY_PASS --out out/syllabell-test.apk out/aligned.apk
"$BT/apksigner" verify --print-certs out/syllabell-test.apk | grep SHA-256; ls -l out/syllabell-test.apk
