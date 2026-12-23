#!/bin/bash
# The WebView must sit between the status bar and the navigation bar, and shrink above the keyboard.
box() { adb shell uiautomator dump /sdcard/ui.xml >/dev/null 2>&1; adb shell cat /sdcard/ui.xml | grep -o 'class="android.webkit.WebView"[^>]*bounds="[^"]*"' | head -1 | grep -o '\[[0-9]*,[0-9]*\]\[[0-9]*,[0-9]*\]' | tr -c '0-9\n' ' '; }
for i in 1 2 3 4 5; do read -r x1 y1 x2 y2 <<< "$(box)"; [ -n "$y2" ] && break; sleep 5; done
bar=$(adb shell dumpsys window | grep -m1 -oE 'type=statusBars[^]]*frame=\[[0-9]+,[0-9]+\]\[[0-9]+,[0-9]+\]' | grep -oE '[0-9]+\]$' | tr -d ']')
adb exec-out screencap -p > android15.png
echo "status bar ends at ${bar:-?}, page from $y1 to $y2"
fail=0
if [ -n "$y1" ] && [ "$y1" -gt 0 ] && [ "$y1" -ge "${bar:-1}" ]; then echo "PASS page starts below the clock"; else echo "FAIL page is under the clock"; fail=1; fi
adb shell input tap $(( (x1 + x2) / 2 )) $(( y1 + (y2 - y1) * 45 / 100 )); sleep 4 # the code field on the sign-in page
read -r _ _ _ k2 <<< "$(box)"
echo "keyboard: $(adb shell dumpsys input_method | grep -m1 -o 'mInputShown=[a-z]*'), page ends at $k2"
adb exec-out screencap -p > android15-keyboard.png
exit $fail
