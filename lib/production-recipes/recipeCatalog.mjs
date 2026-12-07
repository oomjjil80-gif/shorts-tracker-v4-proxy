// Read-only contract shared by the browser and the backend. Saved references
// resolve by immutable version, independently of the current default selection.
const idPattern = /^[a-z0-9]+(?:[-_][a-z0-9]+)*$/;
const versionKey = (id, version) => {
  if (typeof id !== 'string' || !idPattern.test(id) || !Number.isSafeInteger(version) || version < 1) {
    throw new Error('Invalid catalog version reference');
  }
  return `${id}@${version}`;
};
const selectionKey = ({ channelKey, platform, subtype }) => {
  const parts = [channelKey, platform, subtype];
  if (parts.some((part) => typeof part !== 'string' || !idPattern.test(part))) {
    throw new Error('Invalid catalog selection');
  }
  return parts.join('/');
};
const stableJson = (value) => JSON.stringify(value, (_, item) =>
  item && typeof item === 'object' && !Array.isArray(item)
    ? Object.fromEntries(Object.keys(item).sort().map((key) => [key, item[key]]))
    : item);
const definitionHash = async (value) => {
  const digest = await globalThis.crypto.subtle.digest('SHA-256', new TextEncoder().encode(stableJson(value)));
  return Array.from(new Uint8Array(digest), (byte) => byte.toString(16).padStart(2, '0')).join('');
};
function freeze(value) {
  if (value && typeof value === 'object') {
    Object.values(value).forEach(freeze);
    Object.freeze(value);
  }
  return value;
}

function validateRoutes(recipe) {
  const routes = Object.entries(recipe.routes ?? {});
  if (!Object.hasOwn(recipe.routes ?? {}, recipe.defaultRoute) || routes.some(([id, route]) =>
    id !== 'browser-source' || route?.entry !== 'simple-v2-source' || route?.output !== 'video')) {
    throw new Error('Unsupported catalog route');
  }
}

function validateStages(stages) {
  if (!Array.isArray(stages) || stages.length !== 7) throw new Error('Expected seven catalog steps');
  const outputs = new Set();
  const requiredOutputs = new Set();
  stages.forEach(({ step, mode, output, reason, when, requires = [] }, index) => {
    if (step !== index + 1 || !Array.isArray(requires) || requires.some((dep) => !requiredOutputs.has(dep))) {
      throw new Error('Invalid catalog stage order or dependency');
    }
    if (mode === 'skip' && typeof reason === 'string' && reason.trim() && output === undefined && when === undefined) return;
    if ((mode !== 'required' || when !== undefined) && (mode !== 'conditional' || when !== 'narrationSelected')) {
      throw new Error('Unsupported catalog stage mode');
    }
    if (typeof output !== 'string' || !output.trim() || outputs.has(output)) throw new Error('Invalid catalog stage output');
    // A later unconditional stage cannot rely on an optional producer.
    outputs.add(output);
    if (mode === 'required') requiredOutputs.add(output);
  });
}

function validateLayout(layout) {
  const { canvas, zones, layers } = layout;
  if (![canvas?.w, canvas?.h].every((size) => Number.isSafeInteger(size) && size > 0) ||
      layout.fit !== 'contain' || !zones || !Array.isArray(layers) || !layers.length) {
    throw new Error('Invalid catalog layout');
  }
  for (const { x, y, w, h } of Object.values(zones)) {
    if (![x, y, w, h].every(Number.isSafeInteger) || x < 0 || y < 0 || w <= 0 || h <= 0 ||
        x + w > canvas.w || y + h > canvas.h) throw new Error('Invalid catalog layout zone');
  }
  const kinds = new Set();
  for (const { kind, zone, required } of layers) {
    if (!Object.hasOwn(zones, zone) || !['source', 'headline', 'caption', 'sticker', 'brand'].includes(kind) ||
        kinds.has(kind) || typeof required !== 'boolean') throw new Error('Invalid catalog layout layer');
    kinds.add(kind);
  }
}

export async function readProductionRecipeCatalog(json) {
  const data = freeze(JSON.parse(json));
  if (data?.schemaVersion !== 1 || !Array.isArray(data.layouts) || !Array.isArray(data.recipes) ||
      !Array.isArray(data.defaults)) throw new Error('Unsupported production recipe catalog');

  const layouts = new Map();
  const bindings = new Map();
  const defaults = new Map();
  const versions = {};
  for (const layout of data.layouts) {
    const key = versionKey(layout.id, layout.version);
    if (layouts.has(key)) throw new Error(`Duplicate layout ${key}`);
    validateLayout(layout);
    layouts.set(key, layout);
    versions[`layout/${key}`] = await definitionHash(layout);
  }
  for (const recipe of data.recipes) {
    const key = versionKey(recipe.recipeId, recipe.recipeVersion);
    if (bindings.has(key) || recipe.schemaVersion !== 1) throw new Error(`Invalid or duplicate recipe ${key}`);
    selectionKey(recipe.select);
    const layout = layouts.get(versionKey(recipe.layoutRef.id, recipe.layoutRef.version));
    if (!layout) throw new Error(`Unregistered catalog layout for ${key}`);
    validateRoutes(recipe);
    validateStages(recipe.stages);
    const bindingHash = await definitionHash({ recipe, layout });
    versions[`recipe/${key}`] = bindingHash;
    const reference = { recipeId: recipe.recipeId, recipeVersion: recipe.recipeVersion, bindingHash };
    bindings.set(key, freeze({ reference, recipe, layout }));
  }
  for (const ref of data.defaults) {
    const binding = bindings.get(versionKey(ref.recipeId, ref.recipeVersion));
    if (!binding) throw new Error('Unregistered default catalog recipe');
    const key = selectionKey(binding.recipe.select);
    if (defaults.has(key)) throw new Error(`Duplicate active catalog selection ${key}`);
    defaults.set(key, binding);
  }

  return Object.freeze({
    versions: Object.freeze(versions),
    select(selection) {
      return defaults.get(selectionKey(selection)) ?? null;
    },
    resolveSaved(reference) {
      if (reference === undefined) return { status: 'legacy' };
      let key;
      try {
        key = versionKey(reference?.recipeId, reference?.recipeVersion);
      } catch {
        return { status: 'unavailable', reason: 'invalid-reference' };
      }
      const binding = bindings.get(key);
      if (!binding) return { status: 'unavailable', reason: 'unknown-version' };
      if (reference.bindingHash !== binding.reference.bindingHash) {
        return { status: 'unavailable', reason: 'hash-mismatch' };
      }
      return { status: 'ready', binding };
    },
  });
}
