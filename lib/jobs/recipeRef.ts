// A client may pin the catalog recipe version it selected (G05). The server only VERIFIES the pin against its own byte-verified
// catalog copy and the existing Profile/Recipe registry; it adds no behaviour. Without a pin nothing changes (legacy requests).
// Runs before any blob write, quote or Job row, so a held or mismatching selection costs nothing.
import { readSyncedProductionRecipes } from '../production-recipes/readCatalog.mjs'
import { recipeFor } from './recipes.js'

type Catalog = { resolveSaved(ref: unknown): { status: string; reason?: string; binding?: { recipe: { defaultRoute: string; routes: Record<string, any> } } } }
export type RecipeRef = Readonly<{ recipeId: string; recipeVersion: number; bindingHash: string }>

let catalogOnce: Promise<Catalog> | null = null
const loadCatalog = (): Promise<Catalog> => (catalogOnce ??= readSyncedProductionRecipes().then((r: { catalog: Catalog }) => r.catalog, (e: unknown) => { catalogOnce = null; throw e }))

/** Returns a reason string when the pin must be refused, or null when it is a valid server-job selection for exactly this request. */
export async function recipeRefError(ref: unknown, profile: string, recipe: unknown, load: () => Promise<Catalog> = loadCatalog): Promise<string | null> {
  if (!ref || typeof ref !== 'object' || Array.isArray(ref)) return 'recipeRef must be an object'
  const r = ref as Record<string, unknown>
  const keys = Object.keys(r).sort().join(',')
  if (keys !== 'bindingHash,recipeId,recipeVersion') return 'recipeRef must be {recipeId, recipeVersion, bindingHash}'
  let catalog: Catalog
  try { catalog = await load() } catch { return 'production recipe catalog is unavailable' }
  const saved = catalog.resolveSaved({ recipeId: r.recipeId, recipeVersion: r.recipeVersion, bindingHash: r.bindingHash })
  if (saved.status !== 'ready' || !saved.binding) return `recipeRef is not a registered version (${saved.reason ?? saved.status})`
  const route = saved.binding.recipe.routes['server-job']
  if (!route || saved.binding.recipe.defaultRoute !== 'server-job') return 'recipeRef is not a server-job route'
  if (route.profile !== profile) return `recipeRef route runs profile ${String(route.profile)}, not ${profile}`
  if (typeof recipe !== 'string' || route.recipe !== recipe) return `recipeRef route runs recipe ${String(route.recipe)}, not ${String(recipe)}`
  const binding = recipeFor(route.recipe)
  if (!binding || !binding.enforced || !binding.profiles.includes(profile)) return `recipeRef recipe ${String(route.recipe)} is not an enforced recipe for ${profile}`
  return null
}
