#!/bin/sh
# 대표 프레임 모음판: tools/peek.sh <scene> <이름> <프레임,...> [해상도] [열]
set -e
cd "$(dirname "$0")/.."
PY="${PY:-python3}"
node three/render.mjs stills "scenes/v2/$1.json" "work/v2/stills_$2" --list "$3" --res "${4:-360x640}" | grep -o '"errors":\[[^]]*\]'
node tools/lists.mjs frames "$2" "$3"
"$PY" tools/contact.py "work/v2/peek_$2.png" "${5:-6}" 300 "work/v2/list_$2.json"
