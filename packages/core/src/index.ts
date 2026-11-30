/** Current CLI facade. Internal models stay with their owning modules; retired
 * publication, sync and historical recovery routes are not package exports. */
export { SkillsError, fail, property } from "./model.ts"
export { Notion, NotionLive } from "./notion.ts"
export {
  Store,
  StoreLive,
  configuration,
  publicConfiguration,
  setToken,
  sha256,
} from "./store.ts"
export {
  authScope,
  libraryId,
  selectedLibraryId,
  explicitSource,
  discoverLibraries,
  setDefaultLibrary,
  catalog,
  type CatalogOptions,
} from "./catalog.ts"
export { listViews, type ViewOptions } from "./views.ts"
export { resolveCatalogReference } from "./catalog-reference.ts"
export {
  openSkill,
  readSkill,
  listSkill,
  resolveSkillRef,
  resolveReference,
  type ReadOptions,
  type ResolveReferenceOptions,
} from "./snapshot.ts"
export { prepareGraph } from "./graph-prepare.ts"
export { consume, type ConsumeOptions } from "./consumer.ts"
export { exportSkill, exportPortable, snapshotPortable, type ExportOptions } from "./export.ts"
export {
  DEFAULT_CACHE_POLICY,
  parseDuration,
  effectiveCachePolicy,
  configureCachePolicy,
  clearCache,
  cacheStatus,
  garbageCollectCache,
  type ReadPolicyOptions,
} from "./cache.ts"
export {
  defineBuiltin,
  builtinInfo,
  selectBuiltin,
  readBuiltin,
  type BuiltinSkill,
} from "./builtin.ts"

export { resolveLibrary } from "./shared-library.ts"

export {
  createLocalDistribution,
  type DistributionBinding,
  type DistributionTarget,
  type InstalledArtifact,
  type LocalView,
  type LocalViewEntry,
} from "./local-distribution.ts"
export {
  artifactLocal,
  artifactManifestKey,
  artifactFileKey,
  type LocalArtifact,
} from "./artifact-files.ts"
export {
  observeDistributionTargets,
  type DistributionObservationOptions,
} from "./target-observer.ts"
