#!/bin/bash
# Installs the app on a fresh pretend phone and uses it on Moodle's public practice school.
set -uo pipefail
cd "$(dirname "$0")"; PATH=$ANDROID_HOME/platform-tools:$PATH; P=io.github.glinnt.syllabell; mkdir -p shots
# The practice school has to be reachable first. If it isn't, say which side is broken and stop.
S=school.moodledemo.net
finds() { adb shell "ping -c1 -W1 $1 2>&1; true" | grep -q '^PING'; }
ready() { for i in $(seq "$1"); do finds $S && echo "internet: ready ($2)" && return 0; sleep 1; done; return 1; }
if ! ready 30 "as it came"; then
  echo "internet: GitHub's machine finds it at: $(getent ahostsv4 $S | awk '{print $1}' | sort -u | xargs)"
  echo "internet: GitHub's machine opens it: $(curl -s -m 15 -o /dev/null -w '%{http_code}' https://$S/login/index.php)"
  for h in google.com github.com moodle.org $S; do finds $h && echo "internet: phone finds $h" || echo "internet: phone can't find $h"; done
  adb shell "ping -c1 -W2 10.0.2.3; ping -c1 -W2 10.0.2.2; getprop | grep -i dns; ip route" 2>&1 | sed 's/^/internet: /' | head -20
  adb shell svc wifi disable; adb shell svc data enable; ready 20 "on mobile data" || {
    adb shell svc wifi enable; ready 30 "after turning Wi-Fi off and on" || { echo "internet: gave up, the app was not tested"; exit 1; }; }
fi
adb install -r out/syllabell-test.apk
adb logcat -c; adb shell am start -W -n $P/.MainActivity; sleep 8
PID=$(adb shell pidof $P); adb forward tcp:9222 localabstract:webview_devtools_remote_$PID
node phone-test.mjs; OK=$?
adb logcat -d -s AndroidRuntime:E Syllabell:W chromium:I | grep -v variations_seed | tail -12
exit $OK
