#!/bin/bash
# Installs the app on a fresh pretend phone and uses it on Moodle's public practice school.
set -uo pipefail
cd "$(dirname "$0")"; PATH=$ANDROID_HOME/platform-tools:$PATH; P=io.github.glinnt.syllabell; mkdir -p shots
adb install -r out/syllabell-test.apk
adb logcat -c; adb shell am start -W -n $P/.MainActivity; sleep 8
PID=$(adb shell pidof $P); adb forward tcp:9222 localabstract:webview_devtools_remote_$PID
node phone-test.mjs; OK=$?
adb logcat -d -s AndroidRuntime:E chromium:I | grep -v variations_seed | tail -12
exit $OK
