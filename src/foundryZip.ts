import JSZip from "jszip";
import { isFoundryVTTData } from "./vttGuards.ts";
import {
  extractFoldersFromAdventureLevelDB,
  extractFoldersFromLevelDB,
  extractScenesFromAdventureLevelDB,
  extractScenesFromLevelDB,
} from "./leveldb.ts";
import { getFoundryBackgroundShift } from "./foundryScenePlan.ts";
import {
  classifyFoundryTileOverlay,
  FOUNDRY_FOREGROUND_OVERLAY,
  type FoundryOverlay,
} from "./foundryOverhead.ts";
import {
  getFoundryDocumentLevelIds,
  getFoundryInitialLevel,
  getFoundryLegacyBackgroundPaths,
  getFoundryLevelBackgroundPath,
  getFoundryLevelBackgroundShift,
  getFoundrySceneLevels,
} from "./foundryLevels.ts";
import type { FoundryVTTData, FoundryVTTTile } from "./vttTypes";

export type FoundrySceneData = FoundryVTTData & {
  _id?: string;
  name?: string;
  img?: string;
  thumb?: string;
  folder?: string | null;
  sort?: number;
  tiles?: Array<
    | string
    | {
        _id?: string;
        img?: string;
        texture?: {
          src?: string;
        };
      }
  >;
  background?: {
    src?: string;
    offsetX?: number;
    offsetY?: number;
    scaleX?: number;
    scaleY?: number;
    rotation?: number;
  };
};

export type FoundryZipScene = {
  name: string;
  data: FoundrySceneData;
  fileSource: string;
};

export type FoundryFolderMeta = {
  _id: string;
  name: string;
  folder: string | null;
  sort?: number;
  type?: string;
};

export type FoundryZipExtractionResult = {
  scenes: FoundryZipScene[];
  folders: FoundryFolderMeta[];
};

export type FoundrySceneMapSource = {
  id: string;
  kind: "background" | "foreground" | "tile";
  /** Set for images Foundry draws above tokens (foreground, roofs, canopies). */
  overlay?: FoundryOverlay;
  sourceIndex: number;
  path: string;
  placement?: {
    x?: number;
    y?: number;
    rotation?: number;
    scaleX?: number;
    scaleY?: number;
    targetWidth?: number;
    targetHeight?: number;
    z?: number;
    sort?: number;
    elevation?: number;
    orderIndex?: number;
    zIndex?: number;
  };
};

const extractTileSourcePath = (tile: unknown): string | null => {
  if (!tile || typeof tile !== "object") return null;
  const candidate = tile as {
    img?: unknown;
    texture?: { src?: unknown };
  };
  if (typeof candidate.img === "string" && candidate.img.trim().length > 0) {
    return candidate.img;
  }
  const textureSrc = candidate.texture?.src;
  if (typeof textureSrc === "string" && textureSrc.trim().length > 0) {
    return textureSrc;
  }
  return null;
};

const isVisibleTile = (tile: FoundryVTTTile | string): tile is FoundryVTTTile =>
  !!tile &&
  typeof tile === "object" &&
  tile.hidden !== true &&
  !(typeof tile.alpha === "number" && tile.alpha <= 0);

export type FoundryMapSourceOptions = {
  /** Foreground and overhead tiles; on by default. */
  includeOverlays?: boolean;
};

const getForegroundPaths = (scene: FoundrySceneData): string[] => [
  scene.foreground ?? "",
  ...getFoundrySceneLevels(scene).map((level) => level.foreground?.src ?? ""),
];

export const getFoundrySceneMapImagePaths = (
  scene: FoundrySceneData,
  { includeOverlays = true }: FoundryMapSourceOptions = {},
): string[] => {
  const collectUniquePaths = (values: Array<string | null | undefined>) => {
    const seen = new Set<string>();
    const result: string[] = [];
    for (const value of values) {
      if (!value) continue;
      const normalized = value.trim();
      if (!normalized || seen.has(normalized)) continue;
      seen.add(normalized);
      result.push(normalized);
    }
    return result;
  };

  const primaryPaths = collectUniquePaths([
    ...getFoundryLegacyBackgroundPaths(scene),
    ...getFoundrySceneLevels(scene).map(getFoundryLevelBackgroundPath),
  ]);
  const tilePaths: Array<string | null> = [];
  const overlayPaths: Array<string | null> = includeOverlays ? getForegroundPaths(scene) : [];
  if (Array.isArray(scene.tiles)) {
    for (const tile of scene.tiles) {
      if (!isVisibleTile(tile)) continue;
      if (!classifyFoundryTileOverlay(scene, tile)) tilePaths.push(extractTileSourcePath(tile));
      else if (includeOverlays) overlayPaths.push(extractTileSourcePath(tile));
    }
  }
  return collectUniquePaths([...primaryPaths, ...tilePaths, ...overlayPaths]);
};

export const getFoundrySceneMapSources = (
  scene: FoundrySceneData,
  { includeOverlays = true }: FoundryMapSourceOptions = {},
): FoundrySceneMapSource[] => {
  const toFiniteOrUndefined = (value: unknown): number | undefined =>
    typeof value === "number" && Number.isFinite(value) ? value : undefined;
  const normalizePath = (path: string | null | undefined): string | null => {
    if (!path) return null;
    const normalized = path.trim();
    return normalized.length > 0 ? normalized : null;
  };

  const sources: FoundrySceneMapSource[] = [];
  const seen = new Set<string>();
  const addSource = (source: FoundrySceneMapSource) => {
    const placement = source.placement;
    const dedupeKey = [
      source.kind === "tile"
        ? getFoundryDocumentLevelIds(scene.tiles?.[source.sourceIndex]).sort().join(",")
        : source.id.startsWith("level:")
          ? source.id
          : "",
      source.path,
      toFiniteOrUndefined(placement?.x) ?? "none",
      toFiniteOrUndefined(placement?.y) ?? "none",
      toFiniteOrUndefined(placement?.rotation) ?? "none",
      toFiniteOrUndefined(placement?.scaleX) ?? "none",
      toFiniteOrUndefined(placement?.scaleY) ?? "none",
      toFiniteOrUndefined(placement?.targetWidth) ?? "none",
      toFiniteOrUndefined(placement?.targetHeight) ?? "none",
      toFiniteOrUndefined(placement?.z) ?? "none",
      toFiniteOrUndefined(placement?.sort) ?? "none",
      toFiniteOrUndefined(placement?.elevation) ?? "none",
      toFiniteOrUndefined(placement?.zIndex) ?? "none",
      toFiniteOrUndefined(placement?.orderIndex) ?? "none",
    ].join("|");
    if (seen.has(dedupeKey)) return;
    seen.add(dedupeKey);
    sources.push(source);
  };

  const background = scene.background;
  const backgroundShift = getFoundryBackgroundShift(scene);
  // Tiles and walls use full scene coordinates, which include Foundry's
  // padding around the background. Place the background in the same frame.
  const gridSize =
    typeof scene.grid === "object"
      ? toFiniteOrUndefined(scene.grid?.size) || 100
      : toFiniteOrUndefined(Number(scene.grid)) || 100;
  const padding = toFiniteOrUndefined(scene.padding) ?? 0;
  const sceneWidth = toFiniteOrUndefined(scene.width) ?? 0;
  const sceneHeight = toFiniteOrUndefined(scene.height) ?? 0;
  const padX = Math.ceil((sceneWidth * padding) / gridSize) * gridSize;
  const padY = Math.ceil((sceneHeight * padding) / gridSize) * gridSize;
  const initialLevel = getFoundryInitialLevel(scene);
  for (const path of getFoundryLegacyBackgroundPaths(scene)) {
    addSource({
      id: `background:${path}`,
      kind: "background",
      sourceIndex: -1,
      path,
      placement: {
        x: padX + backgroundShift.x,
        y: padY + backgroundShift.y,
        rotation: toFiniteOrUndefined(background?.rotation),
        scaleX: toFiniteOrUndefined(background?.scaleX),
        scaleY: toFiniteOrUndefined(background?.scaleY),
        elevation: toFiniteOrUndefined(initialLevel?.elevation?.bottom),
      },
    });
  }

  // Foreground images share their background's frame and sit above tokens.
  const overlays: FoundrySceneMapSource[] = [];
  const foregroundPath = normalizePath(scene.foreground);
  if (includeOverlays && foregroundPath) {
    overlays.push({
      id: `foreground:${foregroundPath}`,
      kind: "foreground",
      overlay: FOUNDRY_FOREGROUND_OVERLAY,
      sourceIndex: -1,
      path: foregroundPath,
      placement: {
        x: padX + backgroundShift.x,
        y: padY + backgroundShift.y,
        rotation: toFiniteOrUndefined(background?.rotation),
        elevation: toFiniteOrUndefined(scene.foregroundElevation),
      },
    });
  }

  for (const level of getFoundrySceneLevels(scene)) {
    const shift = getFoundryLevelBackgroundShift(scene, level);
    const placement = {
      x: padX + shift.x,
      y: padY + shift.y,
      rotation: toFiniteOrUndefined(level.textures?.rotation),
      scaleX: toFiniteOrUndefined(level.textures?.scaleX),
      scaleY: toFiniteOrUndefined(level.textures?.scaleY),
      elevation: toFiniteOrUndefined(level.elevation?.bottom),
    };
    const path = normalizePath(getFoundryLevelBackgroundPath(level));
    if (path) {
      addSource({
        id: `level:${level._id}`,
        kind: "background",
        sourceIndex: -1,
        path,
        placement,
      });
    }
    const levelForegroundPath = normalizePath(level.foreground?.src);
    if (includeOverlays && levelForegroundPath) {
      overlays.push({
        id: `level-foreground:${level._id}`,
        kind: "foreground",
        overlay: FOUNDRY_FOREGROUND_OVERLAY,
        sourceIndex: -1,
        path: levelForegroundPath,
        placement: {
          ...placement,
          elevation: toFiniteOrUndefined(level.elevation?.top) ?? placement.elevation,
        },
      });
    }
  }

  // Maps first, so walls are measured from a map rather than a roof.
  const withOverlays = () => {
    overlays.forEach(addSource);
    return sources;
  };
  if (!Array.isArray(scene.tiles)) return withOverlays();

  for (let tileIndex = 0; tileIndex < scene.tiles.length; tileIndex++) {
    const tile = scene.tiles[tileIndex];
    if (!isVisibleTile(tile)) continue;
    const path = normalizePath(extractTileSourcePath(tile));
    if (!path) continue;
    const overlay = classifyFoundryTileOverlay(scene, tile as FoundryVTTTile) ?? undefined;
    if (overlay && !includeOverlays) continue;

    const placementSource = tile as {
      _id?: unknown;
      x?: unknown;
      y?: unknown;
      z?: unknown;
      sort?: unknown;
      elevation?: unknown;
      width?: unknown;
      height?: unknown;
      rotation?: unknown;
      texture?: {
        scaleX?: unknown;
        scaleY?: unknown;
      };
    };
    const tileSource: FoundrySceneMapSource = {
      id:
        typeof placementSource._id === "string" && placementSource._id.trim()
          ? placementSource._id.trim()
          : `tile:${tileIndex}:${path}`,
      kind: "tile",
      overlay,
      sourceIndex: tileIndex,
      path,
      placement: {
        x: toFiniteOrUndefined(placementSource.x),
        y: toFiniteOrUndefined(placementSource.y),
        z: toFiniteOrUndefined(placementSource.z),
        sort: toFiniteOrUndefined(placementSource.sort),
        elevation: toFiniteOrUndefined(placementSource.elevation),
        orderIndex: tileIndex,
        zIndex: toFiniteOrUndefined(placementSource.z) ?? toFiniteOrUndefined(placementSource.sort),
        targetWidth: toFiniteOrUndefined(placementSource.width),
        targetHeight: toFiniteOrUndefined(placementSource.height),
        rotation: toFiniteOrUndefined(placementSource.rotation),
        scaleX: toFiniteOrUndefined(placementSource.texture?.scaleX),
        scaleY: toFiniteOrUndefined(placementSource.texture?.scaleY),
      },
    };
    if (overlay) overlays.push(tileSource);
    else addSource(tileSource);
  }

  return withOverlays();
};

const normalizeZipPath = (path: string): string =>
  path.replace(/\\/g, "/").replace(/^\.\//, "").replace(/^\//, "").replace(/\/+/g, "/");

// SSTables (`000123.ldb`) and write-ahead logs (`000124.log`). Packs that were
// never compacted keep their newest documents only in the log.
const isLevelDbDataPath = (path: string): boolean => /(^|\/)\d+\.(ldb|log)$/i.test(path);

// Accepts a whole JSON file (one document or an array, e.g. foundryvtt-cli
// `_source` output) or NeDB (`.db`, one document per line, v10 and older).
const parseJsonDocs = (content: string, deletedIds?: Set<string>): unknown[] => {
  try {
    const parsed: unknown = JSON.parse(content);
    if (deletedIds && (parsed as { $$deleted?: unknown } | null)?.$$deleted) {
      const id = (parsed as { _id?: unknown })._id;
      if (typeof id === "string") deletedIds.add(id);
      return [];
    }
    return Array.isArray(parsed) ? parsed : [parsed];
  } catch {
    // Not a single JSON value; fall through to JSON lines.
  }

  // NeDB appends a new line for every update and `{"$$deleted":true}` for
  // deletions, so the last line for an _id wins.
  const docsById = new Map<string, unknown>();
  const docsWithoutId: unknown[] = [];
  const deletedInFile = new Set<string>();
  for (const line of content.split("\n")) {
    const trimmed = line.trim();
    if (!trimmed) continue;
    let doc: unknown;
    try {
      doc = JSON.parse(trimmed);
    } catch {
      continue;
    }
    const id = (doc as { _id?: unknown } | null)?._id;
    if (typeof id !== "string") {
      docsWithoutId.push(doc);
    } else if ((doc as { $$deleted?: unknown }).$$deleted) {
      docsById.delete(id);
      deletedInFile.add(id);
    } else {
      deletedInFile.delete(id);
      docsById.delete(id);
      docsById.set(id, doc);
    }
  }
  for (const id of deletedInFile) deletedIds?.add(id);
  return [...docsById.values(), ...docsWithoutId];
};

// foundryvtt-cli and Compendium Exporter can write YAML instead of JSON. The
// parser is loaded only when a ZIP has YAML files.
const parseYamlDocs = async (content: string): Promise<unknown[]> => {
  try {
    const { parseAllDocuments } = await import("yaml");
    return parseAllDocuments(content).flatMap((doc) => {
      if (!("toJS" in doc) || doc.errors.length > 0) return [];
      const value: unknown = doc.toJS();
      return Array.isArray(value) ? value : [value];
    });
  } catch {
    return [];
  }
};

const isFolderDoc = (doc: unknown, path: string): boolean => {
  if (!doc || typeof doc !== "object") return false;
  const key = (doc as { _key?: unknown })._key;
  if (typeof key === "string") return key.startsWith("!folders!");
  return path.includes("folder") && !isFoundryVTTData(doc);
};

const loadLdbBuffers = async (zip: JSZip, ldbPaths: string[]): Promise<ArrayBuffer[]> =>
  Promise.all(
    ldbPaths
      .map((path) => zip.file(path))
      .filter((file): file is JSZip.JSZipObject => !!file)
      .map((file) => file.async("arraybuffer")),
  );

type PackType = "Scene" | "Adventure" | "Folder";
type PackDeletions = { scenes: Set<string>; adventures: Set<string> };

const addFoundrySceneCandidate = (
  scenes: FoundryZipScene[],
  seenSceneIds: Set<string>,
  candidate: unknown,
  fileSource: string,
) => {
  if (!isFoundryVTTData(candidate)) return;
  const scene = candidate as FoundrySceneData;
  const sceneName =
    typeof scene.name === "string" && scene.name.trim().length > 0 ? scene.name : "Unnamed Scene";
  const sceneId = typeof scene._id === "string" && scene._id.trim().length > 0 ? scene._id : null;

  if (sceneId && seenSceneIds.has(sceneId)) return;
  if (sceneId) seenSceneIds.add(sceneId);

  scenes.push({
    name: sceneName,
    data: scene,
    fileSource,
  });
};

const normalizeFoundryFolderCandidate = (candidate: unknown): FoundryFolderMeta | null => {
  if (!candidate || typeof candidate !== "object") return null;
  const raw = candidate as {
    _id?: unknown;
    name?: unknown;
    folder?: unknown;
    sort?: unknown;
    type?: unknown;
  };
  if (typeof raw._id !== "string" || raw._id.trim().length === 0) {
    return null;
  }

  const normalizeString = (value: unknown): string | null =>
    typeof value === "string" && value.trim().length > 0 ? value.trim() : null;
  const id = raw._id.trim();
  const parentFolderId = normalizeString(raw.folder);
  const folderSort =
    typeof raw.sort === "number" && Number.isFinite(raw.sort) ? raw.sort : undefined;
  const folderType = normalizeString(raw.type) ?? undefined;

  return {
    _id: id,
    name: normalizeString(raw.name) ?? "Untitled Folder",
    folder: parentFolderId && parentFolderId !== id ? parentFolderId : null,
    sort: folderSort,
    type: folderType,
  };
};

const addFoundryFolderCandidate = (
  folders: FoundryFolderMeta[],
  seenFolderIds: Set<string>,
  candidate: unknown,
) => {
  const folder = normalizeFoundryFolderCandidate(candidate);
  if (!folder) return;
  if (seenFolderIds.has(folder._id)) return;
  seenFolderIds.add(folder._id);
  folders.push(folder);
};

const addScenesFromDocs = (
  scenes: FoundryZipScene[],
  seenSceneIds: Set<string>,
  folders: FoundryFolderMeta[],
  seenFolderIds: Set<string>,
  docs: unknown[],
  fileSource: string,
  sourceType?: PackType,
  deletions?: PackDeletions,
) => {
  const addScenesFromAdventureDocument = (candidate: unknown) => {
    if (!candidate || typeof candidate !== "object") return;
    const adventure = candidate as { _id?: string; scenes?: unknown[]; folders?: unknown[] };
    if (adventure._id && deletions?.adventures.has(adventure._id)) return;
    if (!Array.isArray(adventure.scenes)) return;

    for (const adventureScene of adventure.scenes) {
      addFoundrySceneCandidate(scenes, seenSceneIds, adventureScene, fileSource);
    }
    // Adventures carry the folders their scenes were built from.
    if (Array.isArray(adventure.folders)) {
      addFoldersFromDocs(folders, seenFolderIds, adventure.folders);
    }
  };

  const isAdventureSource = sourceType === "Adventure";
  for (const doc of docs) {
    if (isAdventureSource) {
      addScenesFromAdventureDocument(doc);
    } else {
      const id = (doc as { _id?: unknown } | null)?._id;
      if (typeof id !== "string" || !deletions?.scenes.has(id)) {
        addFoundrySceneCandidate(scenes, seenSceneIds, doc, fileSource);
      }
      addScenesFromAdventureDocument(doc);
    }
  }
};

const addFoldersFromDocs = (
  folders: FoundryFolderMeta[],
  seenFolderIds: Set<string>,
  docs: unknown[],
) => {
  for (const doc of docs) {
    addFoundryFolderCandidate(folders, seenFolderIds, doc);
  }
};

const addScenesFromLdbBuffers = (
  scenes: FoundryZipScene[],
  seenSceneIds: Set<string>,
  folders: FoundryFolderMeta[],
  seenFolderIds: Set<string>,
  ldbBuffers: ArrayBuffer[],
  fileSource: string,
  deletedSceneIds: Set<string>,
  deletedAdventureIds: Set<string>,
  sourceType?: PackType,
) => {
  for (const folder of extractFoldersFromLevelDB(ldbBuffers)) {
    addFoundryFolderCandidate(folders, seenFolderIds, folder);
  }
  if (sourceType !== "Scene") {
    for (const folder of extractFoldersFromAdventureLevelDB(ldbBuffers)) {
      addFoundryFolderCandidate(folders, seenFolderIds, folder);
    }
  }

  if (sourceType === "Adventure") {
    for (const scene of extractScenesFromAdventureLevelDB(ldbBuffers, deletedAdventureIds)) {
      addFoundrySceneCandidate(scenes, seenSceneIds, scene, fileSource);
    }
    return;
  }
  if (sourceType === "Scene") {
    for (const scene of extractScenesFromLevelDB(ldbBuffers, deletedSceneIds)) {
      addFoundrySceneCandidate(scenes, seenSceneIds, scene, fileSource);
    }
    return;
  }
  for (const scene of extractScenesFromLevelDB(ldbBuffers, deletedSceneIds)) {
    addFoundrySceneCandidate(scenes, seenSceneIds, scene, fileSource);
  }
  for (const scene of extractScenesFromAdventureLevelDB(ldbBuffers, deletedAdventureIds)) {
    addFoundrySceneCandidate(scenes, seenSceneIds, scene, fileSource);
  }
};

type ModulePackLike = {
  type?: string;
  // Foundry v9 and older
  entity?: string;
  path?: string;
};

const MANIFEST_NAMES = ["module.json", "system.json", "world.json"];

const findManifestFile = (zip: JSZip): JSZip.JSZipObject | null => {
  for (const name of MANIFEST_NAMES) {
    const file = zip.file(name);
    if (file) return file;
  }
  // Prefer the shallowest manifest, so a bundled dependency doesn't win.
  const nested = Object.keys(zip.files)
    .filter((path) => MANIFEST_NAMES.some((name) => path.endsWith(`/${name}`)))
    .sort((a, b) => a.split("/").length - b.split("/").length);
  return nested.length > 0 ? zip.file(nested[0]) : null;
};

export async function extractScenesFromFoundryZip(
  zip: JSZip,
  fileSource: string,
): Promise<FoundryZipExtractionResult> {
  const manifestFile = findManifestFile(zip);
  let moduleJson: { packs?: ModulePackLike[] } | null = null;
  if (manifestFile) {
    try {
      moduleJson = JSON.parse(await manifestFile.async("string"));
    } catch {
      // A broken manifest still leaves the pack files to scan below.
    }
  }

  const scenes: FoundryZipScene[] = [];
  const seenSceneIds = new Set<string>();
  const folders: FoundryFolderMeta[] = [];
  const seenFolderIds = new Set<string>();

  const deletionsByPack = new Map<string, PackDeletions>();
  const handledFiles = new Set<string>();
  const manifestRoot = manifestFile
    ? normalizeZipPath(manifestFile.name).split("/").slice(0, -1).join("/")
    : "";
  const paths = Object.keys(zip.files).filter((path) => {
    const normalized = normalizeZipPath(path);
    return !zip.files[path].dir && (!manifestRoot || normalized.startsWith(`${manifestRoot}/`));
  });
  const packRoot = manifestRoot ? `${manifestRoot.toLowerCase()}/` : "";
  const declaredPackKeys = new Set<string>();
  const sourcePackKey = (path: string) =>
    packRoot +
    normalizeZipPath(path)
      .toLowerCase()
      .slice(packRoot.length)
      .replace(/^(?:src\/)?packs\/_source\//, "packs/")
      .replace(/^src\/packs\//, "packs/")
      .replace(/\.(db|json|ya?ml)$/, "");
  const getPackDeletions = (key: string) => {
    const deletions = deletionsByPack.get(key) ?? {
      scenes: new Set<string>(),
      adventures: new Set<string>(),
    };
    deletionsByPack.set(key, deletions);
    return deletions;
  };
  const findSourcePackDeletions = (path: string) => {
    // A fallback may be a whole-pack file or a directory of source documents.
    let pack = sourcePackKey(path);
    while (pack.length > packRoot.length) {
      const deletions = deletionsByPack.get(pack);
      if (deletions || declaredPackKeys.has(pack)) return deletions;
      const divider = pack.lastIndexOf("/");
      if (divider < 0) break;
      pack = pack.slice(0, divider);
    }
    return undefined;
  };
  // A database's tables and logs share a directory. Sequence numbers
  // are only comparable within that database.
  const databases = new Map<string, string[]>();
  for (const path of paths) {
    const normalized = normalizeZipPath(path);
    if (!isLevelDbDataPath(normalized)) continue;
    const directory = normalized.slice(0, Math.max(0, normalized.lastIndexOf("/"))).toLowerCase();
    const files = databases.get(directory) ?? [];
    files.push(path);
    databases.set(directory, files);
  }
  const declaredNeDb = new Map<string, PackType>();
  const declaredSources = new Map<string, PackType>();
  const readDatabase = async (files: string[], type?: PackType) => {
    if (files.every((file) => handledFiles.has(file))) return;
    files.forEach((file) => handledFiles.add(file));
    const path = normalizeZipPath(files[0]).toLowerCase();
    const deletions = getPackDeletions(path.slice(0, Math.max(0, path.lastIndexOf("/"))));
    addScenesFromLdbBuffers(
      scenes,
      seenSceneIds,
      folders,
      seenFolderIds,
      await loadLdbBuffers(zip, files),
      fileSource,
      deletions.scenes,
      deletions.adventures,
      type,
    );
  };
  const readDocuments = async (path: string, type?: PackType) => {
    if (handledFiles.has(path)) return;
    const file = zip.file(path);
    if (!file) return;
    handledFiles.add(path);
    const content = await file.async("string");
    const lower = normalizeZipPath(path).toLowerCase();
    const isNeDb = lower.endsWith(".db");
    const deletions = isNeDb ? getPackDeletions(lower.slice(0, -3)) : findSourcePackDeletions(path);
    const tombstones = isNeDb && type !== "Folder" ? new Set<string>() : undefined;
    const docs = /\.ya?ml$/i.test(path)
      ? await parseYamlDocs(content)
      : parseJsonDocs(content, tombstones);
    if (deletions && tombstones) {
      for (const id of tombstones) {
        if (type !== "Adventure") deletions.scenes.add(id);
        if (type !== "Scene") deletions.adventures.add(id);
      }
    }
    addFoldersFromDocs(
      folders,
      seenFolderIds,
      type === "Folder" ? docs : docs.filter((doc) => isFolderDoc(doc, lower)),
    );
    if (type !== "Folder") {
      addScenesFromDocs(
        scenes,
        seenSceneIds,
        folders,
        seenFolderIds,
        docs,
        fileSource,
        type,
        deletions,
      );
    }
  };

  // A world may retain a compendium scene's ID when that scene is imported.
  // Read the live scene collection first so the edited world record wins.
  const worldScenesPath = `${packRoot}data/scenes`;
  const worldScenesDatabase = databases.get(worldScenesPath);
  if (worldScenesDatabase) await readDatabase(worldScenesDatabase, "Scene");
  const worldSceneFiles = paths.filter((path) => {
    const key = normalizeZipPath(path).toLowerCase();
    const sourceStem = key.replace(/\.(json|ya?ml)$/, "");
    return (
      key === `${worldScenesPath}.db` ||
      (key !== sourceStem &&
        (sourceStem === worldScenesPath || sourceStem.startsWith(`${worldScenesPath}/`)))
    );
  });
  // Prefer a live NeDB record over a loose copy of the same world scene.
  for (const path of worldSceneFiles.filter((file) => /\.db$/i.test(file))) {
    await readDocuments(path, "Scene");
  }
  for (const path of worldSceneFiles) await readDocuments(path, "Scene");

  for (const pack of Array.isArray(moduleJson?.packs) ? moduleJson.packs : []) {
    if (!pack || typeof pack.path !== "string" || !pack.path) continue;
    const relativePath = normalizeZipPath(pack.path);
    const packPath = manifestRoot ? `${manifestRoot}/${relativePath}` : relativePath;
    declaredPackKeys.add(sourcePackKey(packPath));
    const path = paths.find((entry) => normalizeZipPath(entry) === packPath);
    const dbFiles =
      databases.get(packPath.toLowerCase()) ??
      databases.get(packPath.toLowerCase().replace(/\.db$/, "")) ??
      [];
    const type = pack.type ?? pack.entity;
    if (type !== "Scene" && type !== "Adventure" && type !== "Folder") {
      if (path) handledFiles.add(path);
      dbFiles.forEach((file) => handledFiles.add(file));
      continue;
    }
    if (dbFiles.length > 0) {
      await readDatabase(dbFiles, type);
      if (path) handledFiles.add(path);
    } else if (path?.toLowerCase().endsWith(".db")) {
      declaredNeDb.set(path, type);
    } else if (path) {
      declaredSources.set(path, type);
    }
  }

  for (const files of databases.values()) {
    if (files.some((file) => !handledFiles.has(file))) await readDatabase(files.sort());
  }
  for (const [path, type] of declaredNeDb) await readDocuments(path, type);
  for (const path of paths) {
    if (!handledFiles.has(path) && /\.db$/i.test(path)) await readDocuments(path);
  }

  // Packed live records win globally. Tombstones only affect the matching pack.
  for (const [path, type] of declaredSources) await readDocuments(path, type);
  for (const path of paths) {
    if (handledFiles.has(path) || !/\.(json|ya?ml)$/i.test(path)) continue;
    if (MANIFEST_NAMES.includes(path.split("/").pop()?.toLowerCase() ?? "")) continue;
    await readDocuments(path);
  }

  return { scenes, folders };
}
