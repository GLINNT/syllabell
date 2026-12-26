#!/bin/bash
# Installs the app on a fresh pretend phone and uses it on Moodle's public practice school.
set -uo pipefail
cd "$(dirname "$0")"; PATH=$ANDROID_HOME/platform-tools:$PATH; P=io.github.glinnt.syllabell; mkdir -p shots
# The pretend Wi-Fi sometimes has no internet, so use its mobile data.
adb shell svc data enable; adb shell svc wifi disable
for i in $(seq 30); do adb shell "ping -c1 -W1 school.moodledemo.net 2>&1; true" | grep -q '^PING' && echo "internet: ready after $i tries" && break; sleep 1; done
adb shell dumpsys connectivity | grep -oE 'DnsAddresses: \[[^]]*\]|(NOT_)?VALIDATED' | sort | uniq -c | head -5 | sed 's/^/internet: /'
adb install -r out/syllabell-test.apk
adb logcat -c; adb shell am start -W -n $P/.MainActivity; sleep 8
PID=$(adb shell pidof $P); adb forward tcp:9222 localabstract:webview_devtools_remote_$PID
node phone-test.mjs; OK=$?
adb logcat -d -s AndroidRuntime:E chromium:I | grep -v variations_seed | tail -12
exit $OK
