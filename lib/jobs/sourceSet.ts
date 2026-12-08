import type { RecipeRef } from './recipeRef.js'

export const SOURCE_SET_PREFIX = 'source-set-inputs/'
export const SOURCE_SET_RECIPE = 'source_explainer_auto'
export type SourceSetInput = {
  schema: 'source-set-input/1'
  workspaceId: string
  sourceAssetIds: string[]
  sha256BySource: Record<string, string>
  recipeRef: RecipeRef
}

export function validSourceSet(ids: unknown, primary: string): ids is string[] {
  return Array.isArray(ids) && ids.length >= 2 && ids.length <= 4 && ids[0] === primary &&
    new Set(ids).size === ids.length && ids.every(id => typeof id === 'string' && /^src_[A-Za-z0-9_]{8,120}$/.test(id))
}
