#!/usr/bin/env bash
# Blender 렌더 일괄 실행.  PY=<bpy 가 설치된 python> bash tools/run_blender.sh
set -euo pipefail
P="$(cd "$(dirname "$0")/.." && pwd)"; W="$P/work"; OUT="$P/out/video"; PY="${PY:-python3}"
mkdir -p "$W" "$OUT"
for n in compare compare_edit story; do node "$P/engine/bake.mjs" "$P/scenes/$n.json" "$W/$n.baked.json"; done

render() { "$PY" -I "$P/blender/render.py" "$W/$1.baked.json" "$W/$2" --samples "$3" --stats "$W/stats_$4.json" "${@:5}" >/dev/null; }
encode() { # <frames_dir> <out.mp4>
  local t0; t0=$(date +%s.%N)
  ffmpeg -y -v error -framerate 24 -i "$W/$1/f_%04d.png" -c:v libx264 -preset medium -crf 18 -pix_fmt yuv420p -movflags +faststart "$OUT/$2"
  echo "{\"file\":\"$2\",\"encodeSeconds\":$(echo "$(date +%s.%N) - $t0" | bc)}" > "$W/encode_${2%.mp4}.json"
}

# 1) 비교 영상 360x640 전체
render compare b_compare 16 b_compare
encode b_compare compare_blender_360p.mp4
# 2) 부분 수정: 기존 프레임을 복사해 두고 해시가 바뀐 프레임만 다시 그린다
mkdir -p "$W/b_edit"; cp "$W"/b_compare/f_*.png "$W/b_compare/manifest.json" "$W/b_edit/"
render compare_edit b_edit 16 b_edit
encode b_edit compare_blender_360p_edit.mp4
# 3) 재사용 프레임이 새로 그린 것과 같은지 표본 검사용
render compare_edit b_determinism 16 b_determinism --frames 30,190,239
# 4) 콘텐츠 영상 720x1280
render story b_story 16 b_story
encode b_story story_noob_gubby_720p.mp4
echo DONE
