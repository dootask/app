#!/bin/bash
# chat-lab 场景自动跑：录屏 + 自动执行 + 取回探针 JSON 与 manifest（在连着 Android 设备的机器上执行）
#
# 用法: run-scenario.sh <场景|all> [额外 query，如 theme=dark]
# 前提: Dev 包已在前台并连上 Metro（任意页面均可）
# 环境变量: ADB（默认 adb）、ANDROID_DEVICE（默认 emulator-5554）、OUT_ROOT（默认 /tmp/chatprobe）、
#          REC_SIZE（录屏分辨率，默认 540x1200：模拟器全分辨率录屏会把帧率拖到约 5fps）
# 产物: $OUT_ROOT/<场景>[-额外参数]/{video.mp4, end.png, <场景>-<步骤>.json, <场景>-manifest.json}
# 之后把目录拿到有 ffmpeg + numpy 的机器上跑 analyze-video.py 做像素级裁决。

set -u
ADB_BIN=${ADB:-adb}
DEVICE=${ANDROID_DEVICE:-emulator-5554}
OUT_ROOT=${OUT_ROOT:-/tmp/chatprobe}
PKG=com.dootask.task.dev
ALL="first-long first-short keyboard panels panels-nokb incoming earlier history-incoming jump jump-newer image"

adb_() { "$ADB_BIN" -s "$DEVICE" "$@"; }
open_lab() { adb_ shell "am start -a android.intent.action.VIEW -d 'dootask-dev://chat-lab?$1' $PKG" >/dev/null 2>&1; }

run_one() {
  local s=$1 extra=${2:-}
  local out=$OUT_ROOT/$s${extra:+-${extra//=/-}}
  rm -rf "$out"; mkdir -p "$out"
  adb_ shell run-as $PKG rm -rf files/chat-probe
  # 先切到黑色空白页，录像里才能分清新旧画面（首屏场景）
  open_lab "s=blank"; sleep 1.5
  adb_ logcat -c
  adb_ shell "screenrecord --size ${REC_SIZE:-540x1200} --bit-rate 4000000 --time-limit 60 /sdcard/chat-lab.mp4" &
  local rec=$!
  sleep 1
  open_lab "s=$s&run=1&n=$RANDOM${extra:+&$extra}"
  local swiped="" log=""
  for _ in $(seq 1 160); do
    log=$(adb_ logcat -d -s ReactNativeJS:V | grep "chat-probe")
    # keyboard 场景的 swipe 步骤开始后在列表上向下拖，验证键盘跟手收起
    if [ "$s" = keyboard ] && [ -z "$swiped" ] && echo "$log" | grep -q "step keyboard/swipe start"; then
      adb_ shell input swipe 540 900 540 2000 600; swiped=1
    fi
    echo "$log" | grep -qE "ALL PASS|HAS FAIL" && break
    sleep 0.5
  done
  sleep 1; kill -INT $rec 2>/dev/null; sleep 2; wait $rec 2>/dev/null
  adb_ pull /sdcard/chat-lab.mp4 "$out/video.mp4" >/dev/null
  for f in $(adb_ shell run-as $PKG ls files/chat-probe); do
    adb_ exec-out run-as $PKG cat "files/chat-probe/$f" > "$out/$f"
  done
  adb_ exec-out screencap -p > "$out/end.png"
  echo "== $s${extra:+ ($extra)}"
  echo "$log" | grep -v " start$" | sed 's/.*\[chat-probe\]/[chat-probe]/' | cut -c1-600
}

if [ "$1" = all ]; then
  for s in $ALL; do run_one "$s" "${2:-}"; done
else
  run_one "$1" "${2:-}"
fi
