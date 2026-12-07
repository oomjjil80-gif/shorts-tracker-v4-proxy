// CUT coordinates are in output seconds. Source trim and offset stay in media seconds.
export function sourceCutWindow(media, start, duration) {
  const offset = Math.max(0, Number(media?.trimStart) || 0);
  const speed = Number(media?.speed);
  const rate = Number.isFinite(speed) && speed > 0 ? speed : 1;
  const trimEnd = media?.trimEnd == null ? Infinity : Number(media.trimEnd);
  const length = Math.max(0, Math.min(duration, (trimEnd - offset) / rate));
  return { start, offset, rate, end: start + length };
}

export function sourceCutFrameTime(window, time, frameSeconds) {
  const elapsed = Math.max(0, Math.min(time - window.start, window.end - window.start - frameSeconds));
  return window.offset + elapsed * window.rate;
}
