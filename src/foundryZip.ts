import JSZip from "jszip";
import { isFoundryVTTData } from "./vttGuards.ts";
import {
  extractFoldersFromLevelDB,
  extractScenesFromAdventureLevelDB,
  extractScenesFromLevelDB,
} from "./leveldb.ts";
import { getFoundryBackgroundShift } from "./foundryScenePlan.ts";
import type { FoundryVTTData } from "./vttTypes";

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
  kind: "background" | "tile";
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

export const getFoundrySceneMapImagePaths = (scene: FoundrySceneData): string[] => {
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

  const primaryPaths = collectUniquePaths([scene.img, scene.background?.src]);
  const tilePaths: Array<string | null> = [];
  if (Array.isArray(scene.tiles)) {
    for (const tile of scene.tiles) {
      if (typeof tile === "string") continue;
      tilePaths.push(extractTileSourcePath(tile));
    }
  }
  return collectUniquePaths([...primaryPaths, ...tilePaths]);
};

export const getFoundrySceneMapSources = (scene: FoundrySceneData): FoundrySceneMapSource[] => {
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
  const primaryPaths = [normalizePath(scene.img), normalizePath(scene.background?.src)];
  for (const path of primaryPaths) {
    if (!path) continue;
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
      },
    });
  }

  if (!Array.isArray(scene.tiles)) return sources;

  for (let tileIndex = 0; tileIndex < scene.tiles.length; tileIndex++) {
    const tile = scene.tiles[tileIndex];
    if (!tile || typeof tile !== "object") continue;
    const path = normalizePath(extractTileSourcePath(tile));
    if (!path) continue;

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
    addSource({
      id:
        typeof placementSource._id === "string" && placementSource._id.trim()
          ? placementSource._id.trim()
          : `tile:${tileIndex}:${path}`,
      kind: "tile",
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
    });
  }

  return sources;
};

const normalizeZipPath = (path: string): string =>
  path.replace(/\\/g, "/").replace(/^\.\//, "").replace(/^\//, "").replace(/\/+/g, "/");

// SSTables (`000123.ldb`) and write-ahead logs (`000124.log`). Packs that were
// never compacted keep their newest documents only in the log.
const isLevelDbDataPath = (path: string): boolean => /(^|\/)\d+\.(ldb|log)$/i.test(path);

const findLevelDbFilesForPack = (zip: JSZip, packPath: string): string[] => {
  const allPaths = Object.keys(zip.files);
  const normalizedPackPath = normalizeZipPath(packPath).replace(/\/+$/, "");
  const candidateRoots = new Set<string>();

  if (normalizedPackPath) {
    candidateRoots.add(normalizedPackPath);

    if (normalizedPackPath.toLowerCase().endsWith(".db")) {
      candidateRoots.add(normalizedPackPath.slice(0, -3));
    }

    const lastSlash = normalizedPackPath.lastIndexOf("/");
    const baseName = lastSlash >= 0 ? normalizedPackPath.slice(lastSlash + 1) : normalizedPackPath;
    if (baseName.toLowerCase().endsWith(".db")) {
      const trimmedBase = baseName.slice(0, -3);
      candidateRoots.add(trimmedBase);
      if (lastSlash >= 0) {
        candidateRoots.add(`${normalizedPackPath.slice(0, lastSlash + 1)}${trimmedBase}`);
      }
    }
  }

  const normalizedCandidates = Array.from(candidateRoots).map((candidate) =>
    normalizeZipPath(candidate).replace(/\/+$/, "/").toLowerCase(),
  );

  const matches = allPaths.filter((path) => {
    const normalizedPath = normalizeZipPath(path).toLowerCase();
    if (!isLevelDbDataPath(normalizedPath)) return false;

    return normalizedCandidates.some(
      (candidate) =>
        normalizedPath.startsWith(candidate) || normalizedPath.includes(`/${candidate}`),
    );
  });

  return Array.from(new Set(matches)).sort();
};

// Accepts a whole JSON file (one document or an array, e.g. foundryvtt-cli
// `_source` output) or NeDB (`.db`, one document per line, v10 and older).
const parseJsonDocs = (content: string): unknown[] => {
  try {
    const parsed: unknown = JSON.parse(content);
    return Array.isArray(parsed) ? parsed : [parsed];
  } catch {
    // Not a single JSON value; fall through to JSON lines.
  }

  // NeDB appends a new line for every update and `{"$$deleted":true}` for
  // deletions, so the last line for an _id wins.
  const docsById = new Map<string, unknown>();
  const docsWithoutId: unknown[] = [];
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
    } else {
      docsById.delete(id);
      docsById.set(id, doc);
    }
  }
  return [...docsById.values(), ...docsWithoutId];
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
  docs: unknown[],
  fileSource: string,
  sourceType?: PackType,
) => {
  const addScenesFromAdventureDocument = (candidate: unknown) => {
    if (!candidate || typeof candidate !== "object") return;
    const adventureScenes = (candidate as { scenes?: unknown[] }).scenes;
    if (!Array.isArray(adventureScenes)) return;

    for (const adventureScene of adventureScenes) {
      addFoundrySceneCandidate(scenes, seenSceneIds, adventureScene, fileSource);
    }
  };

  const isAdventureSource = sourceType === "Adventure";
  for (const doc of docs) {
    if (isAdventureSource) {
      addScenesFromAdventureDocument(doc);
    } else {
      addFoundrySceneCandidate(scenes, seenSceneIds, doc, fileSource);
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
  sourceType?: PackType,
) => {
  for (const folder of extractFoldersFromLevelDB(ldbBuffers)) {
    addFoundryFolderCandidate(folders, seenFolderIds, folder);
  }

  if (sourceType === "Adventure") {
    for (const scene of extractScenesFromAdventureLevelDB(ldbBuffers)) {
      addFoundrySceneCandidate(scenes, seenSceneIds, scene, fileSource);
    }
    return;
  }
  if (sourceType === "Scene") {
    for (const scene of extractScenesFromLevelDB(ldbBuffers)) {
      addFoundrySceneCandidate(scenes, seenSceneIds, scene, fileSource);
    }
    return;
  }
  for (const scene of extractScenesFromLevelDB(ldbBuffers)) {
    addFoundrySceneCandidate(scenes, seenSceneIds, scene, fileSource);
  }
  for (const scene of extractScenesFromAdventureLevelDB(ldbBuffers)) {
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

  if (moduleJson && Array.isArray(moduleJson.packs)) {
    for (const pack of moduleJson.packs) {
      const declaredType = pack.type ?? pack.entity;
      if (
        (declaredType === "Scene" || declaredType === "Adventure" || declaredType === "Folder") &&
        pack.path
      ) {
        const packType = declaredType as PackType;
        let packPath = pack.path.replace(/\\/g, "/");
        if (packPath.startsWith(".")) packPath = packPath.substring(1);
        if (packPath.startsWith("/")) packPath = packPath.substring(1);

        let packFile = zip.file(packPath);
        if (!packFile) {
          const match = Object.keys(zip.files).find(
            (p) => p.endsWith(packPath) || packPath.endsWith(p),
          );
          if (match) packFile = zip.file(match);
        }

        if (packFile) {
          const content = await packFile.async("string");
          const docs = parseJsonDocs(content);
          if (packType === "Folder") {
            addFoldersFromDocs(folders, seenFolderIds, docs);
          } else {
            addScenesFromDocs(scenes, seenSceneIds, docs, fileSource, packType);
          }
        } else {
          // Try LevelDB format (it might be a directory in the zip)
          // Support both legacy `<pack>.db` paths and modern `<pack>/` ldb directories.
          const ldbFiles = findLevelDbFilesForPack(zip, packPath);

          if (ldbFiles.length > 0) {
            addScenesFromLdbBuffers(
              scenes,
              seenSceneIds,
              folders,
              seenFolderIds,
              await loadLdbBuffers(zip, ldbFiles),
              fileSource,
              packType,
            );
          }
        }
      }
    }
  }

  if (scenes.length === 0) {
    // Worlds keep their documents in `data/<collection>/` instead of declared packs.
    const allLdbFiles = Object.keys(zip.files)
      .filter((path) => isLevelDbDataPath(normalizeZipPath(path)))
      .sort();

    if (allLdbFiles.length > 0) {
      addScenesFromLdbBuffers(
        scenes,
        seenSceneIds,
        folders,
        seenFolderIds,
        await loadLdbBuffers(zip, allLdbFiles),
        fileSource,
      );
    }

    if (scenes.length === 0) {
      for (const path of Object.keys(zip.files)) {
        const lower = path.toLowerCase();
        if (lower.endsWith(".db") || lower.endsWith(".json")) {
          if (MANIFEST_NAMES.some((name) => lower.endsWith(name))) continue;
          const file = zip.file(path);
          if (!file) continue;
          const content = await file.async("string");
          const docs = parseJsonDocs(content);
          addFoldersFromDocs(
            folders,
            seenFolderIds,
            docs.filter((doc) => isFolderDoc(doc, lower)),
          );
          addScenesFromDocs(scenes, seenSceneIds, docs, fileSource);
        }
      }
    }
  }

  return { scenes, folders };
}
