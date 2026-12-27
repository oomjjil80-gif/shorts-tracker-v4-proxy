#!/bin/sh
# 새 버전 ZIP 생성(기존 ZIP 은 건드리지 않음): tools/make_zip.sh
set -e
cd "$(dirname "$0")/../.."
out=anim-engine/out/GlobloAni_anim_engine_v2_20261224.zip
[ -e "$out" ] && { echo "이미 있음: $out (덮어쓰지 않음)"; exit 1; }
zip -q -r "$out" anim-engine \
  -x 'anim-engine/node_modules/*' 'anim-engine/work/*' '*/__pycache__/*' '*.blend1' \
     'anim-engine/out/*.zip' 'anim-engine/out/video/*' 'anim-engine/out/review/*' 'anim-engine/out/measurements/*' 'anim-engine/out/*.png' 'anim-engine/out/*.html'
ls -l "$out"
sha256sum "$out"
