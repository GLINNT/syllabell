#!/bin/bash
# Builds the test app and signs it.
set -euo pipefail
cd "$(dirname "$0")"
SDK=${ANDROID_HOME:?}; BT=$(ls -d "$SDK"/build-tools/3[5-9]* | grep -v rc | sort -V | tail -1)
rm -rf out; mkdir -p out/assets
cp assets/* out/assets/; cp ../browser/core.js out/assets/;
python3 schools.py > out/assets/schools.js
# Two copies: the public app, and with -Pai one that also has Google's on-phone summaries (see ai/).
gradle --no-daemon -q assembleDebug; cp out/gradle/outputs/apk/debug/*.apk out/plain.apk
gradle --no-daemon -q -Pai clean assembleDebug; cp out/gradle/outputs/apk/debug/*.apk out/ai.apk
# The real key is a secret, so copies built by anyone else get a throwaway key.
export KEY_PASS=${KEY_PASS:-testing}
if [ -n "${KEY_FILE:-}" ]; then KEY=$(mktemp); trap 'rm -f "$KEY"' EXIT; base64 -d <<< "$KEY_FILE" > "$KEY"
else KEY=test.jks; [ -f $KEY ] || keytool -genkeypair -keystore $KEY -storepass testing -alias test -keyalg RSA -keysize 2048 -validity 9000 -dname CN=test; fi
sign() { "$BT/apksigner" sign --ks "$KEY" --ks-pass env:KEY_PASS --out "$2" "$1"; "$BT/apksigner" verify --print-certs "$2" | grep SHA-256; ls -l "$2"; }
sign out/plain.apk out/syllabell-test.apk; sign out/ai.apk out/syllabell-ai.apk
# The public app must not carry any Google library.
N=$(unzip -p out/syllabell-test.apk 'classes*.dex' | grep -ac 'com/google' || true); A=$(unzip -p out/syllabell-ai.apk 'classes*.dex' | grep -ac 'com/google' || true)
echo "Google library mentions: public $N, personal $A"; [ "$N" = 0 ] && [ "$A" != 0 ]
