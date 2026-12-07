export function readSyncedProductionRecipes(): Promise<{ frontendCommit: string; catalog: { resolveSaved(reference: unknown): { status: string; reason?: string; binding?: any } } }>
