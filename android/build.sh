#!/bin/bash
# Builds a test app with only the Android tools: no Gradle, no libraries.
set -euo pipefail
cd "$(dirname "$0")"
SDK=${ANDROID_HOME:?}; BT=$(ls -d "$SDK"/build-tools/3[5-9]* | grep -v rc | sort -V | tail -1); JAR=$SDK/platforms/android-35/android.jar
rm -rf out; mkdir -p out/assets out/classes out/res/drawable
cp assets/* out/assets/; cp ../browser/core.js out/assets/; cp ../browser/icon.png out/res/drawable/
python3 schools.py > out/assets/schools.js
"$BT/aapt2" compile --dir out/res -o out/res.zip
"$BT/aapt2" link -I "$JAR" --manifest AndroidManifest.xml --min-sdk-version 26 --target-sdk-version 35 \
  --version-code 1 --version-name 0.1 --debug-mode -A out/assets -o out/base.apk out/res.zip
javac -Xlint:all,-options,-deprecation -source 11 -target 11 -classpath "$JAR" -d out/classes $(find src -name '*.java')
"$BT/d8" --min-api 26 --lib "$JAR" --output out $(find out/classes -name '*.class')
(cd out && zip -q base.apk classes.dex)
"$BT/zipalign" -f 4 out/base.apk out/aligned.apk
[ -f test.jks ] || keytool -genkeypair -keystore test.jks -storepass testing -alias test -keyalg RSA -keysize 2048 -validity 9000 -dname CN=test
"$BT/apksigner" sign --ks test.jks --ks-pass pass:testing --out out/syllabell-test.apk out/aligned.apk
ls -l out/syllabell-test.apk
