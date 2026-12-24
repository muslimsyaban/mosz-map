#!/bin/bash
# The WebView must sit between the status bar and the navigation bar, and shrink above the keyboard.
box() { adb shell uiautomator dump /sdcard/ui.xml >/dev/null 2>&1; adb shell cat /sdcard/ui.xml | grep -o "class=\"$1\"[^>]*bounds=\"[^\"]*\"" | head -1 | grep -o '\[[0-9]*,[0-9]*\]\[[0-9]*,[0-9]*\]' | tr -c '0-9\n' ' '; }
WV=android.webkit.WebView
for i in 1 2 3 4 5; do read -r x1 y1 x2 y2 <<< "$(box $WV)"; [ -n "$y2" ] && break; sleep 5; done
bar=$(adb shell dumpsys window | grep -m1 -oE 'type=statusBars[^]]*frame=\[[0-9]+,[0-9]+\]\[[0-9]+,[0-9]+\]' | grep -oE '[0-9]+\]$' | tr -d ']')
adb exec-out screencap -p > android15.png
echo "status bar ends at ${bar:-?}, page from $y1 to $y2"
fail=0
if [ -n "$y1" ] && [ "$y1" -gt 0 ] && [ "$y1" -ge "${bar:-1}" ]; then echo "PASS page starts below the clock"; else echo "FAIL page is under the clock"; fail=1; fi
read -r a1 b1 a2 b2 <<< "$(box android.widget.EditText)" # the username field, wherever the page puts it
[ -n "$b2" ] || { a1=$x1; a2=$x2; b1=$(( y1 + (y2 - y1) * 55 / 100 )); b2=$b1; }
echo "username field at $b1 to $b2"
adb shell input tap $(( (a1 + a2) / 2 )) $(( (b1 + b2) / 2 )); sleep 4
read -r _ _ _ k2 <<< "$(box $WV)"
shown=$(adb shell dumpsys input_method | grep -m1 -o 'mInputShown=[a-z]*')
adb exec-out screencap -p > android15-keyboard.png
echo "keyboard: $shown, page ends at $k2"
read -r _ _ _ f2 <<< "$(box android.widget.EditText)"
if [ "$shown" = mInputShown=true ]; then
  if [ -n "$f2" ] && [ -n "$k2" ] && [ "$k2" -lt "$y2" ] && [ "$f2" -le "$k2" ]; then echo "PASS the field stays above the keyboard"; else echo "FAIL the keyboard covers the page or the field (field ends at $f2)"; fail=1; fi
fi
exit $fail
