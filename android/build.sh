#!/bin/bash
# Builds a test app with only the Android tools: no Gradle, no libraries.
set -euo pipefail
cd "$(dirname "$0")"
SDK=${ANDROID_HOME:?}; BT=$(ls -d "$SDK"/build-tools/3[5-9]* | grep -v rc | sort -V | tail -1); JAR=$SDK/platforms/android-35/android.jar
rm -rf out; mkdir -p out/assets out/classes
cp assets/* out/assets/; cp ../browser/core.js out/assets/;
python3 schools.py > out/assets/schools.js
"$BT/aapt2" compile --dir res -o out/res.zip
"$BT/aapt2" link -I "$JAR" --manifest AndroidManifest.xml --min-sdk-version 26 --target-sdk-version 35 \
  --version-code "${BUILD_NUMBER:-1}" --version-name "0.1.${BUILD_NUMBER:-1}" --debug-mode -A out/assets --java out/gen -o out/base.apk out/res.zip
javac -Xlint:all,-options,-deprecation -source 11 -target 11 -classpath "$JAR" -d out/classes $(find src out/gen -name '*.java')
"$BT/d8" --min-api 26 --lib "$JAR" --output out $(find out/classes -name '*.class')
(cd out && zip -q base.apk classes.dex)
"$BT/zipalign" -f 4 out/base.apk out/aligned.apk
# The real key is a secret, so copies built by anyone else get a throwaway key.
export KEY_PASS=${KEY_PASS:-testing}
if [ -n "${KEY_FILE:-}" ]; then KEY=$(mktemp); trap 'rm -f "$KEY"' EXIT; base64 -d <<< "$KEY_FILE" > "$KEY"
else KEY=test.jks; [ -f $KEY ] || keytool -genkeypair -keystore $KEY -storepass testing -alias test -keyalg RSA -keysize 2048 -validity 9000 -dname CN=test; fi
"$BT/apksigner" sign --ks "$KEY" --ks-pass env:KEY_PASS --out out/syllabell-test.apk out/aligned.apk
"$BT/apksigner" verify --print-certs out/syllabell-test.apk | grep SHA-256; ls -l out/syllabell-test.apk
