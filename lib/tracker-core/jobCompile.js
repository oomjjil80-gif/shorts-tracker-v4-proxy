// Job COMPILE contract (P0-2). Pure and shared verbatim with the server Worker (see
// tools/tracker-core.manifest.json): the frontend and the Worker MUST produce the same
// manifestHash for the same JobPlan.
//
// JobPlan (stored as plan revision N in private Blob, never inside the Episode):
//   { schema: "job-plan/1", profile: "source_shorts", sourceAssetId,
//     variantPlan: { profile?, beats[], effectCaptions?, headline?, events?, callouts?,
//                    timeDomain?, plansTimeDomain? } }
// SourceAsset (from the Source Registry): { sourceAssetId, blobPath, sha256, duration, ... }

import { newEpisode } from "./model.js";
import { ensureSimpleProductionV2 } from "./simpleProductionV2.js";
import { compileRenderManifest } from "./renderManifest.js";

export const JOB_PLAN_SCHEMA = "job-plan/1";
export const VIRTUAL_EPISODE_ID = "virtual_source_episode";
export const JOB_PROFILES = Object.freeze(["source_shorts"]);

// Stable identity of every source the manifest depends on. Signed playback URLs are never identity.
export function sourceIdentityFromManifest(manifest) {
  const seen = new Map();
  for (const cut of manifest.payload.cuts || []) {
    const sv = cut?.sourceVideo;
    if (!sv) continue;
    const key = `${sv.sourceAssetId || ""}|${sv.blobPath || ""}`;
    if (!seen.has(key)) seen.set(key, { sourceAssetId: sv.sourceAssetId || null, blobPath: sv.blobPath || null, sha256: sv.sha256 || null });
  }
  return [...seen.values()];
}

export function buildVirtualSourceEpisode({ jobId, profile = "source_shorts", sourceAsset, extraSources = [] }) {
  if (!JOB_PROFILES.includes(profile)) throw new Error(`알 수 없는 Job profile: ${profile}`);
  if (!jobId) throw new Error("jobId가 필요합니다.");
  if (!sourceAsset?.sourceAssetId) throw new Error("sourceAsset.sourceAssetId가 필요합니다.");
  const ep = newEpisode("general_issue", "cut");
  ep.id = String(jobId);
  ep.contentFormat = "shorts";
  ep.channelKey = "unassigned";
  ep.title = "";
  ep.date = "";
  ensureSimpleProductionV2(ep);
  const s = ep.simpleProductionV2;
  const media = {
    sourceAssetId: sourceAsset.sourceAssetId,
    blobPath: sourceAsset.blobPath || "",
    duration: Number(sourceAsset.duration) > 0 ? Number(sourceAsset.duration) : undefined,
    ...(sourceAsset.sha256 ? { sha256: String(sourceAsset.sha256) } : {}),
    ...(sourceAsset.width ? { width: sourceAsset.width } : {}),
    ...(sourceAsset.height ? { height: sourceAsset.height } : {}),
  };
  s.sourceFirst = true;
  s.sourceAssetId = media.sourceAssetId;
  s.sourceMedia = media;
  // 06: more registered sources (the primary stays sourceAssetId). Absent for every single-source plan, so its manifest is unchanged.
  if (extraSources.length) {
    s.sourceMediaById = { [media.sourceAssetId]: { ...media } };
    for (const extra of extraSources) {
      if (!extra?.sourceAssetId) throw new Error("sourceAsset.sourceAssetId가 필요합니다.");
      s.sourceMediaById[extra.sourceAssetId] = {
        sourceAssetId: extra.sourceAssetId, blobPath: extra.blobPath || "",
        duration: Number(extra.duration) > 0 ? Number(extra.duration) : undefined,
        ...(extra.sha256 ? { sha256: String(extra.sha256) } : {}),
        ...(extra.width ? { width: extra.width } : {}), ...(extra.height ? { height: extra.height } : {}),
      };
    }
  }
  ep.sourceFirstPlan = { version: 3, analysisStatus: "ready", sourceAssetId: media.sourceAssetId, sourceMedia: { ...media }, beats: [] };
  return ep;
}

// -> RenderManifest (frozen) + identity list. Throws on an invalid plan.
// 06: plan.sourceAssetIds (optional, primary first) names every source a multi-source plan uses; `sourceAssets` must be exactly those
// registered assets and every beat's sourceAssetId must be one of them. Without it the plan is the legacy single-source plan.
export function compileJobPlan({ jobId, plan, sourceAsset, sourceAssets = null, assetManifestResult = { manifest: [] } }) {
  if (plan?.schema !== JOB_PLAN_SCHEMA) throw new Error(`지원하지 않는 plan schema: ${plan?.schema}`);
  if (plan.sourceAssetId !== sourceAsset?.sourceAssetId) throw new Error("plan.sourceAssetId와 sourceAsset이 일치하지 않습니다.");
  let extraSources = [];
  if (plan.sourceAssetIds !== undefined) {
    const ids = plan.sourceAssetIds;
    if (!Array.isArray(ids) || ids.length < 2 || new Set(ids).size !== ids.length || ids[0] !== plan.sourceAssetId) throw new Error("plan.sourceAssetIds가 올바르지 않습니다.");
    const byId = new Map((sourceAssets || []).map((a) => [a?.sourceAssetId, a]));
    if (byId.size !== ids.length || ids.some((id) => !byId.has(id))) throw new Error("plan.sourceAssetIds와 sourceAssets가 일치하지 않습니다.");
    for (const beat of plan.variantPlan?.beats || []) {
      if (beat?.sourceAssetId !== undefined && !ids.includes(beat.sourceAssetId)) throw new Error("beat의 원본이 plan.sourceAssetIds에 없습니다.");
    }
    extraSources = ids.slice(1).map((id) => byId.get(id));
  } else if ((plan.variantPlan?.beats || []).some((beat) => beat?.sourceAssetId !== undefined && beat.sourceAssetId !== plan.sourceAssetId)) {
    throw new Error("단일 원본 plan의 beat가 다른 원본을 가리킵니다.");
  }
  const episode = buildVirtualSourceEpisode({ jobId, profile: plan.profile, sourceAsset, extraSources });
  // The manifest is a render spec, not a job record: the episode id is constant so the same plan + source
  // yields the same manifestHash in every job (lets renders be cached/deduplicated by hash).
  const manifest = compileRenderManifest({ episode, assetManifestResult, variantPlan: { ...plan.variantPlan, episodeId: VIRTUAL_EPISODE_ID } });
  return { manifest, identity: sourceIdentityFromManifest(manifest) };
}
