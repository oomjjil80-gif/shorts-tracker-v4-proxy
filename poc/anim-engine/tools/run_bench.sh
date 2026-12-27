#!/usr/bin/env bash
# 대표 2초(4~6초) 고화질 + Three.js 측정.  PY=<bpy python> bash tools/run_bench.sh
set -euo pipefail
P="$(cd "$(dirname "$0")/.." && pwd)"; W="$P/work"; OUT="$P/out/video"; PY="${PY:-python3}"
cd "$P"
for n in compare story actions; do node engine/bake.mjs "scenes/$n.json" "$W/$n.baked.json"; done
render() { "$PY" -I blender/render.py "$W/$1.baked.json" "$W/$2" --samples 16 --stats "$W/stats_$3.json" "${@:4}" >/dev/null; }
encode() { # <frames_dir> <start> <out.mp4>
  local t0; t0=$(date +%s.%N)
  ffmpeg -y -v error -framerate 24 -start_number "$2" -i "$W/$1/f_%04d.png" -c:v libx264 -preset medium -crf 18 -pix_fmt yuv420p -movflags +faststart "$OUT/$3"
  echo "{\"file\":\"$3\",\"encodeSeconds\":$(echo "$(date +%s.%N) - $t0" | bc)}" > "$W/encode_${3%.mp4}.json"
}
render story b_story b_story_fix
encode b_story 0 story_noob_gubby_720p.mp4
for r in 720x1280 1080x1920; do
  render compare "b_$r" "b_$r" --res "$r" --frames 96-143
  encode "b_$r" 96 "compare_blender_${r%x*}p_2s.mp4"
done
node three/render.mjs frames scenes/compare.json "$OUT/compare_three_360p.mp4" --stats "$W/stats_t_360.json"
node three/render.mjs realtime scenes/compare.json "$OUT/compare_three_360p_realtime.webm" --stats "$W/stats_t_rt360.json"
node three/render.mjs frames scenes/compare_edit.json "$OUT/compare_three_360p_edit_part.mp4" --frames 108-153 --stats "$W/stats_t_edit.json"
node three/render.mjs frames scenes/compare.json "$OUT/compare_three_720p_2s.mp4" --res 720x1280 --frames 96-143 --stats "$W/stats_t_720.json"
node three/render.mjs frames scenes/compare.json "$OUT/compare_three_1080p_2s.mp4" --res 1080x1920 --frames 96-143 --stats "$W/stats_t_1080.json"
node three/render.mjs realtime scenes/story.json "$OUT/story_three_720p_realtime.webm" --stats "$W/stats_t_rt720.json"
node three/render.mjs frames scenes/story.json "$OUT/story_three_720p.mp4" --stats "$W/stats_t_story.json"
node three/render.mjs frames scenes/actions.json "$OUT/action_check_three.mp4" --stats "$W/stats_t_actions.json"
node three/preview.mjs scenes/story.json out/preview_story.html
"$PY" -I blender/validate.py "$W/actions.baked.json" "$W/actions.valid.json" >/dev/null
for n in compare story; do "$PY" -I blender/validate.py "$W/$n.baked.json" "$W/$n.valid.json" >/dev/null; done
echo BENCH_DONE
