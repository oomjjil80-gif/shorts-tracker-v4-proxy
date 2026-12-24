#!/bin/sh
# 최종 영상 2편 + 1080x1920 대표 1편. 바뀌지 않은 프레임은 work/v2/cache_* 에서 재사용한다.
set -e
cd "$(dirname "$0")/.."
mkdir -p out/v2/videos out/v2/measurements
for v in video_a video_b; do
  node three/render.mjs frames "scenes/v2/$v.json" "out/v2/videos/${v}_720x1280.mp4" --res 720x1280 --ss 1.5 \
    --cache "work/v2/cache_720_$v" --stats "out/v2/measurements/final_${v}_720.json"
done
node three/render.mjs frames scenes/v2/video_a.json out/v2/videos/video_a_1080x1920.mp4 --res 1080x1920 \
  --cache work/v2/cache_1080_video_a --stats out/v2/measurements/final_video_a_1080.json
