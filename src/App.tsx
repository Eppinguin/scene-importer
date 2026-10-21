import { useState, useRef, useEffect, useMemo } from "react";
import "./App.css";
import {
  uploadSceneFromVTT,
  uploadMediaSceneWithWallData,
  addItemsFromVTT,
  addItemsFromData,
  uploadFoundryScene,
  extractImageFromZip,
  addMapsToCurrentScene,
  addWallsToCurrentSceneWithLayout,
  addFoundryLogicalMapToExistingMap,
  findFoundrySceneAnchorOnTable,
  type FoundrySceneAnchorOnTable,
  createSceneWithMultipleMaps,
  MapSelectionPendingError,
  type MapWorkflowResult,
  type MapFileProgress,
  buildMapImportSourceFromVTTFile,
  convertFoundryToVTTData,
  type MapImportSource,
  type MapLayoutMode,
  type MapPlacementMode,
  type CompressionMode,
  type VideoCompressionErrorCode,
  type VideoCodecPreference,
  type VideoCompressionOptions,
  type LightImportOptions,
  preflightVideoCompression,
  type BrowserVideoCodecAvailability,
  getBrowserVideoCodecAvailability,
  isFoundryVTTData,
  hasMapImage,
  clearMapSelectionState,
} from "./importVTT";
import OBR, { type Theme } from "@owlbear-rodeo/sdk";
import JSZip from "jszip";
import Box from "@mui/material/Box";
import Button from "@mui/material/Button";
import Checkbox from "@mui/material/Checkbox";
import FormControl from "@mui/material/FormControl";
import FormControlLabel from "@mui/material/FormControlLabel";
import InputLabel from "@mui/material/InputLabel";
import LinearProgress from "@mui/material/LinearProgress";
import MenuItem from "@mui/material/MenuItem";
import Select from "@mui/material/Select";
import Stack from "@mui/material/Stack";
import TextField from "@mui/material/TextField";
import Typography from "@mui/material/Typography";
import {
  extractScenesFromFoundryZip,
  type FoundryFolderMeta,
  getFoundrySceneMapImagePaths,
  getFoundrySceneMapSources,
} from "./foundryZip";
import {
  buildFolderTree,
  filterGroupedScenesBySearch,
  groupScenesByFolder,
  sortScenesFoundryOrder,
  UNGROUPED_FOLDER_ID,
  type FoundryGroupedFolderNode,
  type FoundrySceneGroupingItem,
} from "./foundrySceneGrouping";
import {
  buildFoundryScenePlan,
  type FoundryLogicalMap,
} from "./foundryScenePlan";
import type { FoundryMapIdentity } from "./foundryMapMetadata";
import type { FoundryVTTData, VTTMapData } from "./vttTypes";

type SceneData = (FoundryVTTData | VTTMapData) & {
  _id?: string;
  name?: string;
  folder?: string | null;
  sort?: number;
  img?: string;
  thumb?: string;
  background?: {
    src?: string;
    offsetX?: number;
    offsetY?: number;
  };
};

type SceneInfo = {
  name: string;
  data: SceneData;
  fileSource: string;
  thumbUrl?: string;
  isVideo?: boolean;
};

type PairedImportSelection = {
  name: string;
  mediaFile: File;
  wallDataFile: File;
  wallData: VTTMapData;
  isVideo: boolean;
};

type PendingMapSelectionAction = "add-current" | "multi-scene";
type CompanionWallData = FoundryVTTData | VTTMapData;
type ContextMultiMapImportMode = "selected-only" | "full-rooted";
type MapWorkflowRunOptions = {
  forceSelectionPrompt?: boolean;
  resetSelectionCache?: boolean;
};

const PREVIEW_HOVER_OPEN_DELAY_MS = 500;
const PREVIEW_TOUCH_OPEN_DELAY_MS = 240;
const PREVIEW_TOUCH_RELEASE_THRESHOLD_MS = 120;

const showMapWorkflowMismatchWarning = async (
  result: MapWorkflowResult,
  options: {
    includeWalls: boolean;
    includeDrawings: boolean;
    includeLights: boolean;
  },
) => {
  const enabledFeatureLabels: string[] = [];
  if (options.includeWalls) enabledFeatureLabels.push("walls/doors");
  if (options.includeDrawings) enabledFeatureLabels.push("drawings/text");
  if (options.includeLights) enabledFeatureLabels.push("lights");
  if (enabledFeatureLabels.length === 0) return;
  if (result.unmatchedSelectionNames.length === 0) return;

  const unmatchedCount = result.unmatchedSelectionNames.length;
  const preview = result.unmatchedSelectionNames.slice(0, 3).join(", ");
  const moreSuffix = unmatchedCount > 3 ? ` (+${unmatchedCount - 3} more)` : "";
  const skippedFeatureSummary =
    enabledFeatureLabels.length === 1
      ? enabledFeatureLabels[0]
      : enabledFeatureLabels.length === 2
        ? `${enabledFeatureLabels[0]} or ${enabledFeatureLabels[1]}`
        : `${enabledFeatureLabels.slice(0, -1).join(", ")}, or ${enabledFeatureLabels[enabledFeatureLabels.length - 1]}`;
  const skippedVerb = enabledFeatureLabels.length === 1 ? "was" : "were";

  await OBR.notification.show(
    `${unmatchedCount} selected map(s) did not match uploaded metadata, so ${skippedFeatureSummary} ${skippedVerb} skipped for those maps. ${preview}${moreSuffix}`,
    "WARNING",
  );
};

const hexToRgbChannels = (color: string): string | null => {
  const hex = color.match(/^#([A-Fa-f0-9]{6}|[A-Fa-f0-9]{3})$/)?.[1];
  if (!hex) return null;

  const r = parseInt(hex.length === 3 ? hex[0].repeat(2) : hex.slice(0, 2), 16);
  const g = parseInt(hex.length === 3 ? hex[1].repeat(2) : hex.slice(2, 4), 16);
  const b = parseInt(hex.length === 3 ? hex[2].repeat(2) : hex.slice(4, 6), 16);
  return `${r}, ${g}, ${b}`;
};

const getSceneMapImagePaths = (sceneData: SceneData): string[] => {
  if (!isFoundryVTTData(sceneData)) {
    return [];
  }
  return getFoundrySceneMapImagePaths(sceneData);
};

const getSceneMapSources = (
  sceneData: SceneData,
): ReturnType<typeof getFoundrySceneMapSources> => {
  if (!isFoundryVTTData(sceneData)) {
    return [];
  }
  return getFoundrySceneMapSources(sceneData);
};

const buildFoundryMapSourceKey = (
  scene: SceneInfo,
  mapPath: string,
  index: number,
): string => {
  const sceneId =
    typeof scene.data._id === "string" && scene.data._id.trim().length > 0
      ? scene.data._id.trim()
      : (scene.name || "scene").trim().toLowerCase();
  return `${sceneId}::${index}::${mapPath.trim()}`;
};

const normalizeAnchorMatchName = (value: string): string =>
  value
    .toLowerCase()
    .replace(/\.[^/.]+$/, "")
    .replace(/[_\s-]+/g, "")
    .trim();

const getMapPathBaseName = (path: string): string => {
  const segments = path.trim().split("/");
  return segments[segments.length - 1] || path;
};

const getSceneFolderId = (sceneData: SceneData): string | null => {
  const folderId = sceneData.folder;
  if (typeof folderId !== "string") return null;
  const normalized = folderId.trim();
  return normalized.length > 0 ? normalized : null;
};

const getSceneSortOrder = (sceneData: SceneData): number => {
  const sortValue = sceneData.sort;
  return typeof sortValue === "number" && Number.isFinite(sortValue)
    ? sortValue
    : 0;
};

const sceneHasWallsOrDoors = (sceneData: SceneData): boolean => {
  if (isFoundryVTTData(sceneData)) {
    return Array.isArray(sceneData.walls) && sceneData.walls.length > 0;
  }

  const vttData = sceneData as Partial<VTTMapData>;
  return (
    (Array.isArray(vttData.line_of_sight) &&
      vttData.line_of_sight.length > 0) ||
    (Array.isArray(vttData.objects_line_of_sight) &&
      vttData.objects_line_of_sight.length > 0) ||
    (Array.isArray(vttData.portals) && vttData.portals.length > 0)
  );
};

const sceneHasLightData = (sceneData: SceneData): boolean => {
  if (isFoundryVTTData(sceneData)) {
    const foundryLights = (sceneData as { lights?: unknown[] }).lights;
    return Array.isArray(foundryLights) && foundryLights.length > 0;
  }

  const vttData = sceneData as Partial<VTTMapData>;
  return Array.isArray(vttData.lights) && vttData.lights.length > 0;
};

const sceneHasDrawingsData = (sceneData: SceneData): boolean => {
  if (isFoundryVTTData(sceneData)) {
    const foundryDrawings = (sceneData as { drawings?: unknown[] }).drawings;
    return Array.isArray(foundryDrawings) && foundryDrawings.length > 0;
  }

  const vttData = sceneData as Partial<VTTMapData>;
  return Array.isArray(vttData.drawings) && vttData.drawings.length > 0;
};

const wallDataHasLights = (wallData: CompanionWallData | null): boolean => {
  if (!wallData) return false;
  if (isFoundryVTTData(wallData)) {
    const foundryLights = (wallData as { lights?: unknown[] }).lights;
    return Array.isArray(foundryLights) && foundryLights.length > 0;
  }
  return Array.isArray(wallData.lights) && wallData.lights.length > 0;
};

const wallDataHasDrawings = (wallData: CompanionWallData | null): boolean => {
  if (!wallData) return false;
  if (isFoundryVTTData(wallData)) {
    const foundryDrawings = (wallData as { drawings?: unknown[] }).drawings;
    return Array.isArray(foundryDrawings) && foundryDrawings.length > 0;
  }
  return Array.isArray(wallData.drawings) && wallData.drawings.length > 0;
};

const wallDataHasWallsOrDoors = (
  wallData: CompanionWallData | null,
): boolean => {
  if (!wallData) return false;
  if (isFoundryVTTData(wallData)) {
    return Array.isArray(wallData.walls) && wallData.walls.length > 0;
  }
  return (
    (Array.isArray(wallData.line_of_sight) &&
      wallData.line_of_sight.length > 0) ||
    (Array.isArray(wallData.objects_line_of_sight) &&
      wallData.objects_line_of_sight.length > 0) ||
    (Array.isArray(wallData.portals) && wallData.portals.length > 0)
  );
};

function isRawMediaFile(file: File): boolean {
  const lowerName = file.name.toLowerCase();
  return (
    file.type.startsWith("image/") ||
    file.type.startsWith("video/") ||
    /\.(png|jpe?g|webp|avif|gif|bmp|mp4|webm|mov|avi|mkv|ogv)$/i.test(lowerName)
  );
}

type VideoReadabilityProbe = {
  readable: boolean;
  width: number;
  height: number;
};

const probeBrowserVideoReadability = async (
  blob: Blob,
): Promise<VideoReadabilityProbe> => {
  if (typeof document === "undefined") {
    return { readable: false, width: 0, height: 0 };
  }

  return new Promise<VideoReadabilityProbe>((resolve) => {
    const video = document.createElement("video");
    video.preload = "metadata";
    video.muted = true;
    video.playsInline = true;

    let settled = false;
    let timeoutId: number | null = null;
    const objectUrl = URL.createObjectURL(blob);

    const finish = (result: VideoReadabilityProbe) => {
      if (settled) return;
      settled = true;
      if (timeoutId !== null) {
        window.clearTimeout(timeoutId);
        timeoutId = null;
      }
      video.onloadedmetadata = null;
      video.onerror = null;
      video.removeAttribute("src");
      video.load();
      URL.revokeObjectURL(objectUrl);
      resolve(result);
    };

    const onLoaded = () => {
      const width = Number(video.videoWidth);
      const height = Number(video.videoHeight);
      if (width > 0 && height > 0) {
        finish({ readable: true, width, height });
      }
    };

    video.onloadedmetadata = onLoaded;
    video.onloadeddata = onLoaded;

    video.onerror = () => finish({ readable: false, width: 0, height: 0 });

    timeoutId = window.setTimeout(
      () => finish({ readable: false, width: 0, height: 0 }),
      7000,
    );
    video.src = objectUrl;
  });
};

const hashMapSourceSignature = (value: string): string => {
  let hash = 2166136261;
  for (let i = 0; i < value.length; i++) {
    hash ^= value.charCodeAt(i);
    hash = Math.imul(hash, 16777619);
  }
  return (hash >>> 0).toString(36);
};

function App() {
  const queryParams = new URLSearchParams(window.location.search);
  const isContextMenuMode = queryParams.get("context") === "true";
  const contextAnchorMapId = queryParams.get("anchorMapId")?.trim() || "";
  const contextAnchorMapName = queryParams.get("anchorMapName")?.trim() || "";
  const contextAnchorSceneId = queryParams.get("anchorSceneId")?.trim() || "";
  const contextAnchorLogicalMapId =
    queryParams.get("anchorLogicalMapId")?.trim() || "";
  const contextAnchorLayerId = queryParams.get("anchorLayerId")?.trim() || "";
  const [selectedFile, setSelectedFile] = useState<File | null>(null);
  const [selectedWallDataFile, setSelectedWallDataFile] = useState<File | null>(
    null,
  );
  const [selectedWallData, setSelectedWallData] =
    useState<CompanionWallData | null>(null);
  const [selectedRawFiles, setSelectedRawFiles] = useState<File[]>([]);
  const [selectedPairedImports, setSelectedPairedImports] = useState<
    PairedImportSelection[]
  >([]);
  const [moduleUrl, setModuleUrl] = useState("");
  const [zipObject, setZipObject] = useState<JSZip | null>(null);
  const [availableScenes, setAvailableScenes] = useState<SceneInfo[]>([]);
  const [availableSceneFolders, setAvailableSceneFolders] = useState<
    FoundryFolderMeta[]
  >([]);
  const [selectedSceneIndex, setSelectedSceneIndex] = useState(0);
  const [selectedSceneIndices, setSelectedSceneIndices] = useState<number[]>(
    [],
  );
  const [sceneSearchQuery, setSceneSearchQuery] = useState("");
  const [expandedFolderIds, setExpandedFolderIds] = useState<
    Record<string, boolean>
  >({});
  const [layoutMode, setLayoutMode] = useState<MapLayoutMode>("GRID");
  const [mapPlacementMode, setMapPlacementMode] =
    useState<MapPlacementMode>("RIGHT");
  const [layoutSpacing, setLayoutSpacing] = useState("");
  const [snapToGrid, setSnapToGrid] = useState(true);
  const [layoutScalePercent, setLayoutScalePercent] = useState("100");
  const [includeMapImages, setIncludeMapImages] = useState(true);
  const [includeWallsWithMaps, setIncludeWallsWithMaps] = useState(true);
  const [includeImportedDrawings, setIncludeImportedDrawings] = useState(true);
  const [includeImportedLights, setIncludeImportedLights] = useState(true);
  const [importedLightType, setImportedLightType] = useState<
    "AUTO" | "PRIMARY" | "SECONDARY" | "AUXILIARY"
  >("AUTO");
  const [useSoftEdgesForLights, setUseSoftEdgesForLights] = useState(true);
  const [lightShadowDetail, setLightShadowDetail] = useState<
    "fast" | "obr-default"
  >("fast");
  const [lockImportedMaps, setLockImportedMaps] = useState(true);
  const [showAdvancedOptions, setShowAdvancedOptions] = useState(false);
  const [multiSceneName, setMultiSceneName] = useState("Multi Map Scene");
  const [contextMultiMapImportMode, setContextMultiMapImportMode] =
    useState<ContextMultiMapImportMode>("selected-only");
  const [contextLogicalMapId, setContextLogicalMapId] = useState("");
  const [pendingMapSelection, setPendingMapSelection] = useState<{
    token: string;
    action: PendingMapSelectionAction;
  } | null>(null);
  const [mapSelectionToken, setMapSelectionToken] = useState<string | null>(
    null,
  );
  const [lastMapWorkflowAction, setLastMapWorkflowAction] =
    useState<PendingMapSelectionAction | null>(null);

  const [hoveredSceneThumb, setHoveredSceneThumb] = useState<{
    url: string;
    isVideo?: boolean;
  } | null>(null);
  const [canHoverPreview, setCanHoverPreview] = useState(false);
  const [touchMultiSelectMode, setTouchMultiSelectMode] = useState(false);
  const [showUrlInput, setShowUrlInput] = useState(false);
  const [manualDownloadUrl, setManualDownloadUrl] = useState<string | null>(
    null,
  );

  const [isFoundryFormat, setIsFoundryFormat] = useState(false);
  const [hasImage, setHasImage] = useState(false);
  const [selectedFileHasWallsOrDoors, setSelectedFileHasWallsOrDoors] =
    useState(false);
  const [selectedFileHasDrawings, setSelectedFileHasDrawings] = useState(false);
  const [selectedFileHasLights, setSelectedFileHasLights] = useState(false);
  const [compressionMode, setCompressionMode] =
    useState<CompressionMode>("standard");
  const [preferredVideoCodec, setPreferredVideoCodec] =
    useState<VideoCodecPreference>("auto");
  const [browserCodecAvailability, setBrowserCodecAvailability] =
    useState<BrowserVideoCodecAvailability | null>(null);
  const [removeVideoAudio, setRemoveVideoAudio] = useState(false);
  const [forceVideoTranscode, setForceVideoTranscode] = useState(false);
  const [maxResolutionDimension, setMaxResolutionDimension] =
    useState<string>("");
  const [isVideoCompressionSupported, setIsVideoCompressionSupported] =
    useState(true);
  const [videoCompressionSupportMessage, setVideoCompressionSupportMessage] =
    useState<string | null>(null);

  const [uploadProgress, setUploadProgress] = useState<number | null>(null);
  const [compressionStage, setCompressionStage] = useState<string | null>(null);
  const [mapFileProgress, setMapFileProgress] =
    useState<MapFileProgress | null>(null);
  const [isLoading, setIsLoading] = useState(false);
  const [theme, setTheme] = useState<Theme | null>(null);
  const [isGM, setIsGM] = useState(false);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const containerRef = useRef<HTMLDivElement>(null);
  const compressionAbortRef = useRef<AbortController | null>(null);
  const heightRafRef = useRef<number | null>(null);
  const previewOpenTimeoutRef = useRef<number | null>(null);
  const previewHideTimeoutRef = useRef<number | null>(null);
  const suppressNextCardClickRef = useRef(false);
  const previewSourceIndexRef = useRef<number | null>(null);
  const suppressedPreviewCardIndexRef = useRef<number | null>(null);
  const touchPreviewPressStartedAtRef = useRef<number | null>(null);

  const clearPreviewOpenTimeout = () => {
    if (previewOpenTimeoutRef.current !== null) {
      window.clearTimeout(previewOpenTimeoutRef.current);
      previewOpenTimeoutRef.current = null;
    }
  };

  const clearPreviewHideTimeout = () => {
    if (previewHideTimeoutRef.current !== null) {
      window.clearTimeout(previewHideTimeoutRef.current);
      previewHideTimeoutRef.current = null;
    }
  };

  const schedulePreviewOpen = (
    sourceIndex: number,
    preview: { url: string; isVideo?: boolean },
    delayMs: number,
    onShow?: () => void,
  ) => {
    if (suppressedPreviewCardIndexRef.current === sourceIndex) return;
    clearPreviewOpenTimeout();
    clearPreviewHideTimeout();
    previewOpenTimeoutRef.current = window.setTimeout(() => {
      previewSourceIndexRef.current = sourceIndex;
      setHoveredSceneThumb(preview);
      previewOpenTimeoutRef.current = null;
      onShow?.();
    }, delayMs);
  };

  const hideHoverPreviewSoon = () => {
    clearPreviewOpenTimeout();
    clearPreviewHideTimeout();
    previewHideTimeoutRef.current = window.setTimeout(() => {
      setHoveredSceneThumb(null);
      previewSourceIndexRef.current = null;
      previewHideTimeoutRef.current = null;
    }, 140);
  };
  const selectedSceneIndexes = isContextMenuMode
    ? [selectedSceneIndex]
    : selectedSceneIndices.length > 0
      ? selectedSceneIndices
      : [selectedSceneIndex];
  const selectedScenes = selectedSceneIndexes
    .map((idx) => availableScenes[idx])
    .filter((scene): scene is SceneInfo => !!scene);
  const selectedContextScene = isContextMenuMode
    ? availableScenes[selectedSceneIndex]
    : undefined;
  const contextFoundrySceneData = useMemo(() => {
    if (!isContextMenuMode) return null;
    if (
      selectedContextScene &&
      isFoundryVTTData(selectedContextScene.data)
    ) {
      return selectedContextScene.data;
    }
    return isFoundryVTTData(selectedWallData) ? selectedWallData : null;
  }, [isContextMenuMode, selectedContextScene, selectedWallData]);
  const contextFoundryPlan = useMemo(() => {
    if (!contextFoundrySceneData) return null;
    return buildFoundryScenePlan(contextFoundrySceneData);
  }, [contextFoundrySceneData]);
  const contextLogicalMapOptions = useMemo(() => {
    const maps = contextFoundryPlan?.maps ?? [];
    const normalizedAnchorName = normalizeAnchorMatchName(contextAnchorMapName);
    return maps.map((map) => {
      const normalizedLabel = normalizeAnchorMatchName(map.label);
      const normalizedTerms = map.matchTerms
        .map(normalizeAnchorMatchName)
        .filter(Boolean);
      let matchScore = 0;
      if (normalizedAnchorName) {
        if (normalizedLabel === normalizedAnchorName) matchScore = 5;
        else if (normalizedTerms.includes(normalizedAnchorName)) matchScore = 4;
        else if (
          normalizedTerms.some(
            (term) =>
              term.includes(normalizedAnchorName) ||
              normalizedAnchorName.includes(term),
          )
        ) {
          matchScore = 2;
        }
      }
      return {
        id: map.id,
        label: map.label,
        detail: `${map.wallIndexes.length} wall/door segment(s) · ${map.layers.length} image layer(s)`,
        matchScore,
        map,
      };
    });
  }, [contextAnchorMapName, contextFoundryPlan]);
  // The image layer the selected OBR map was imported from. Tile ids survive
  // Foundry exports, so this still matches when the scene JSON comes from a
  // different source (world export vs. module ZIP) than the map did.
  const contextAnchorLayerMatch = useMemo(() => {
    if (!contextAnchorLayerId) return undefined;
    for (const option of contextLogicalMapOptions) {
      const layer = option.map.layers.find(
        (candidate) => candidate.id === contextAnchorLayerId,
      );
      if (layer) return { logicalMapId: option.id, layer };
    }
    return undefined;
  }, [contextAnchorLayerId, contextLogicalMapOptions]);
  const contextRecommendedLogicalMapId = useMemo(() => {
    if (contextLogicalMapOptions.length === 0) return "";
    if (
      contextFoundryPlan &&
      contextAnchorSceneId === contextFoundryPlan.sceneId &&
      contextLogicalMapOptions.some(
        (option) => option.id === contextAnchorLogicalMapId,
      )
    ) {
      return contextAnchorLogicalMapId;
    }
    if (contextAnchorLayerMatch) return contextAnchorLayerMatch.logicalMapId;
    if (contextLogicalMapOptions.length === 1) {
      return contextLogicalMapOptions[0].id;
    }
    const highestScore = Math.max(
      ...contextLogicalMapOptions.map((option) => option.matchScore),
    );
    if (highestScore <= 0) return "";
    const bestMatches = contextLogicalMapOptions.filter(
      (option) => option.matchScore === highestScore,
    );
    return bestMatches.length === 1 ? bestMatches[0].id : "";
  }, [
    contextAnchorLayerMatch,
    contextAnchorLogicalMapId,
    contextAnchorSceneId,
    contextFoundryPlan,
    contextLogicalMapOptions,
  ]);
  const resolvedContextLogicalMapId =
    contextLogicalMapOptions.some((option) => option.id === contextLogicalMapId)
      ? contextLogicalMapId
      : contextRecommendedLogicalMapId;
  const resolvedContextLogicalMap: FoundryLogicalMap | undefined =
    contextLogicalMapOptions.find(
      (option) => option.id === resolvedContextLogicalMapId,
    )?.map;
  const resolvedContextAnchorLayer = useMemo(() => {
    if (!resolvedContextLogicalMap) return undefined;
    if (
      contextFoundryPlan &&
      contextAnchorSceneId === contextFoundryPlan.sceneId &&
      contextAnchorLogicalMapId === resolvedContextLogicalMap.id
    ) {
      const metadataLayer = resolvedContextLogicalMap.layers.find(
        (layer) => layer.id === contextAnchorLayerId,
      );
      if (metadataLayer) return metadataLayer;
    }
    if (
      contextAnchorLayerMatch &&
      contextAnchorLayerMatch.logicalMapId === resolvedContextLogicalMap.id
    ) {
      return contextAnchorLayerMatch.layer;
    }

    const normalizedAnchorName = normalizeAnchorMatchName(contextAnchorMapName);
    if (normalizedAnchorName) {
      const matchingLayer = resolvedContextLogicalMap.layers.find((layer) =>
        [layer.path, getMapPathBaseName(layer.path)].some(
          (term) => normalizeAnchorMatchName(term) === normalizedAnchorName,
        ),
      );
      if (matchingLayer) return matchingLayer;
    }
    return resolvedContextLogicalMap.primaryLayer;
  }, [
    contextAnchorLayerId,
    contextAnchorLayerMatch,
    contextAnchorLogicalMapId,
    contextAnchorMapName,
    contextAnchorSceneId,
    contextFoundryPlan,
    resolvedContextLogicalMap,
  ]);
  const contextHasMultiMapScene =
    isContextMenuMode && contextLogicalMapOptions.length > 1;
  const contextNeedsLogicalMapChoice =
    contextHasMultiMapScene && !resolvedContextLogicalMapId;
  const sceneGroupingItems = useMemo<FoundrySceneGroupingItem[]>(
    () =>
      availableScenes.map((scene, index) => ({
        index,
        name:
          typeof scene.name === "string" && scene.name.trim().length > 0
            ? scene.name
            : `Scene ${index + 1}`,
        folderId: getSceneFolderId(scene.data),
        sort: getSceneSortOrder(scene.data),
      })),
    [availableScenes],
  );
  const sceneGroupingItemsInFoundryOrder = useMemo(
    () => sortScenesFoundryOrder(sceneGroupingItems),
    [sceneGroupingItems],
  );
  const foundryFolderTree = useMemo(
    () =>
      buildFolderTree(availableSceneFolders, sceneGroupingItemsInFoundryOrder),
    [availableSceneFolders, sceneGroupingItemsInFoundryOrder],
  );
  const groupedScenesByFolder = useMemo(
    () =>
      groupScenesByFolder(sceneGroupingItemsInFoundryOrder, foundryFolderTree),
    [sceneGroupingItemsInFoundryOrder, foundryFolderTree],
  );
  const filteredGroupedScenes = useMemo(
    () =>
      filterGroupedScenesBySearch(
        groupedScenesByFolder,
        sceneGroupingItemsInFoundryOrder,
        sceneSearchQuery,
      ),
    [groupedScenesByFolder, sceneGroupingItemsInFoundryOrder, sceneSearchQuery],
  );
  const foundryFolderParentById = useMemo(() => {
    const parentById = new Map<string, string | null>();
    const stack = [...foundryFolderTree];
    while (stack.length > 0) {
      const current = stack.pop();
      if (!current) continue;
      parentById.set(current.id, current.parentId);
      for (const child of current.children) {
        stack.push(child);
      }
    }
    return parentById;
  }, [foundryFolderTree]);
  const visibleSceneCount =
    filteredGroupedScenes.roots.reduce(
      (total, folder) => total + folder.totalSceneCount,
      0,
    ) + filteredGroupedScenes.ungroupedSceneIndices.length;
  const hasActiveSceneSearch = sceneSearchQuery.trim().length > 0;
  const visibleSceneIndicesInDisplayOrder = useMemo(() => {
    const orderedSceneIndices: number[] = [];
    const isExpanded = (folderId: string): boolean =>
      hasActiveSceneSearch ? true : (expandedFolderIds[folderId] ?? true);
    const visitFolder = (folder: FoundryGroupedFolderNode) => {
      if (!isExpanded(folder.id)) return;
      orderedSceneIndices.push(...folder.sceneIndices);
      for (const child of folder.children) {
        visitFolder(child);
      }
    };

    for (const root of filteredGroupedScenes.roots) {
      visitFolder(root);
    }
    if (isExpanded(UNGROUPED_FOLDER_ID)) {
      orderedSceneIndices.push(...filteredGroupedScenes.ungroupedSceneIndices);
    }
    return orderedSceneIndices;
  }, [expandedFolderIds, filteredGroupedScenes, hasActiveSceneSearch]);
  const visibleSceneOrderByIndex = useMemo(() => {
    const orderByIndex = new Map<number, number>();
    visibleSceneIndicesInDisplayOrder.forEach((sceneIndex, position) => {
      orderByIndex.set(sceneIndex, position);
    });
    return orderByIndex;
  }, [visibleSceneIndicesInDisplayOrder]);
  const usesTouchSelectionControls =
    !isContextMenuMode && availableScenes.length > 1 && !canHoverPreview;
  const hasRawMediaSources =
    selectedRawFiles.length > 0 ||
    (!!selectedFile && isRawMediaFile(selectedFile));
  const hasPairedMapSources = selectedPairedImports.length > 0;
  const hasEmbeddedMapDataSource =
    availableScenes.length === 0 &&
    !!selectedFile &&
    !isRawMediaFile(selectedFile) &&
    hasImage;
  const hasArchiveMapSources =
    availableScenes.length > 0 &&
    selectedScenes.some(
      (scene) => getSceneMapImagePaths(scene.data).length > 0,
    );
  const hasArchiveLightSources =
    availableScenes.length > 0 &&
    selectedScenes.some((scene) => sceneHasLightData(scene.data));
  const hasArchiveDrawingSources =
    availableScenes.length > 0 &&
    selectedScenes.some((scene) => sceneHasDrawingsData(scene.data));
  const hasCompanionWallData = wallDataHasWallsOrDoors(selectedWallData);
  const hasCompanionDrawingData = wallDataHasDrawings(selectedWallData);
  const hasCompanionLightData = wallDataHasLights(selectedWallData);
  const hasPairedImportWallData = selectedPairedImports.some((selection) =>
    wallDataHasWallsOrDoors(selection.wallData),
  );
  const hasPairedImportDrawingData = selectedPairedImports.some((selection) =>
    wallDataHasDrawings(selection.wallData),
  );
  const hasPairedImportLightData = selectedPairedImports.some(
    (selection) =>
      Array.isArray(selection.wallData.lights) &&
      selection.wallData.lights.length > 0,
  );
  const hasStandaloneFileLightData =
    !!selectedFile && !isRawMediaFile(selectedFile) && selectedFileHasLights;
  const hasStandaloneFileDrawingData =
    !!selectedFile && !isRawMediaFile(selectedFile) && selectedFileHasDrawings;
  const hasStandaloneFileWallData =
    !!selectedFile &&
    !isRawMediaFile(selectedFile) &&
    selectedFileHasWallsOrDoors;
  const hasLightImportSources =
    hasArchiveLightSources ||
    hasCompanionLightData ||
    hasPairedImportLightData ||
    hasStandaloneFileLightData;
  const hasMapWorkflowSources =
    hasArchiveMapSources ||
    hasRawMediaSources ||
    hasEmbeddedMapDataSource ||
    hasPairedMapSources;
  const selectedSceneHasWallsOrDoors =
    availableScenes.length === 0 ||
    selectedScenes.some((scene) => sceneHasWallsOrDoors(scene.data));
  const selectedSceneHasEnabledFogData =
    availableScenes.length === 0 ||
    selectedScenes.some(
      (scene) =>
        (includeWallsWithMaps && sceneHasWallsOrDoors(scene.data)) ||
        (includeImportedDrawings && sceneHasDrawingsData(scene.data)) ||
        (includeImportedLights && sceneHasLightData(scene.data)),
    );
  const selectedSceneHasMap =
    availableScenes.length === 0 ||
    selectedScenes.some(
      (scene) => getSceneMapImagePaths(scene.data).length > 0,
    );
  const selectedSceneIsVideo = selectedScenes.some((scene) => !!scene.isVideo);
  const selectedPairedImportsContainVideo = selectedPairedImports.some(
    (selection) => selection.isVideo,
  );
  const selectedFileIsVideo =
    !!selectedFile &&
    (selectedFile.type.startsWith("video/") ||
      /\.(mp4|webm|mov|avi|mkv|ogv)$/i.test(selectedFile.name.toLowerCase()));
  const selectedRawFilesContainVideo = selectedRawFiles.some(
    (file) =>
      file.type.startsWith("video/") ||
      /\.(mp4|webm|mov|avi|mkv|ogv)$/i.test(file.name.toLowerCase()),
  );
  const selectedInputIsVideo =
    availableScenes.length > 0
      ? selectedSceneIsVideo
      : selectedPairedImports.length > 0
        ? selectedPairedImportsContainVideo
        : selectedRawFiles.length > 0
          ? selectedRawFilesContainVideo
          : selectedFileIsVideo;
  const selectedArchiveMapSourceCount =
    availableScenes.length > 0
      ? selectedScenes.reduce(
          (count, scene) => count + getSceneMapImagePaths(scene.data).length,
          0,
        )
      : 0;
  const selectedSourceCount =
    availableScenes.length > 0
      ? selectedArchiveMapSourceCount
      : selectedPairedImports.length > 0
        ? selectedPairedImports.length
        : selectedRawFiles.length > 0
          ? selectedRawFiles.length
          : selectedFile
            ? 1
            : 0;
  const hasWallImportSources =
    (availableScenes.length > 0 && selectedSceneHasWallsOrDoors) ||
    hasCompanionWallData ||
    hasPairedImportWallData ||
    hasStandaloneFileWallData;
  const hasDrawingImportSources =
    hasArchiveDrawingSources ||
    hasCompanionDrawingData ||
    hasPairedImportDrawingData ||
    hasStandaloneFileDrawingData;
  const wantsMapImport = includeMapImages && hasMapWorkflowSources;
  const wantsWallDoorImport = includeWallsWithMaps && hasWallImportSources;
  const wantsDrawingImport = includeImportedDrawings && hasDrawingImportSources;
  const wantsLightImport = includeImportedLights && hasLightImportSources;
  const wantsFogFeatureImport =
    wantsWallDoorImport || wantsDrawingImport || wantsLightImport;
  const canImportToCurrentScene = wantsMapImport || wantsFogFeatureImport;
  const canCreateNewScene =
    !isContextMenuMode &&
    selectedSourceCount > 0 &&
    includeMapImages &&
    hasMapWorkflowSources;
  const shouldUseMultiMapSceneCreation =
    !isContextMenuMode &&
    includeMapImages &&
    hasMapWorkflowSources &&
    selectedSourceCount > 1;
  const shouldShowLayoutControls =
    !isContextMenuMode &&
    includeMapImages &&
    hasMapWorkflowSources &&
    selectedSourceCount > 1;
  const shouldShowPlacementControl =
    !isContextMenuMode && includeMapImages && hasMapWorkflowSources;
  const useMultiSceneSelectionLabel =
    !isContextMenuMode && selectedSceneIndices.length > 1;
  const videoCompressionBlocked =
    selectedInputIsVideo && !isVideoCompressionSupported;
  const shouldShowImportOptionsPanel = isContextMenuMode
    ? hasWallImportSources || hasDrawingImportSources || hasLightImportSources
    : hasImage ||
      hasWallImportSources ||
      hasDrawingImportSources ||
      hasLightImportSources;
  const hasQuickImportOptions = includeMapImages && hasImage;
  const hasAdvancedOptionContent =
    hasMapWorkflowSources ||
    hasWallImportSources ||
    hasDrawingImportSources ||
    hasLightImportSources ||
    hasImage;
  const containerClassName = `container ${isContextMenuMode ? "context-mode" : "action-mode"} ${availableScenes.length > 0 ? "has-scenes" : ""}`;

  useEffect(
    () =>
      OBR.onReady(() => {
        // Check if player is GM
        OBR.player.getRole().then((role) => {
          setIsGM(role === "GM");
        });

        // Get initial theme
        OBR.theme.getTheme().then(setTheme);
        // Subscribe to theme changes
        return OBR.theme.onChange(setTheme);
      }),
    [],
  );

  useEffect(() => {
    let isMounted = true;

    void getBrowserVideoCodecAvailability()
      .then((availability) => {
        if (!isMounted) return;
        setBrowserCodecAvailability(availability);
      })
      .catch((error) => {
        console.warn("Failed to determine browser codec availability", error);
      });

    return () => {
      isMounted = false;
    };
  }, []);

  useEffect(() => {
    if (!browserCodecAvailability || preferredVideoCodec === "auto") return;
    if (!browserCodecAvailability[preferredVideoCodec]) {
      setPreferredVideoCodec("auto");
    }
  }, [browserCodecAvailability, preferredVideoCodec]);

  useEffect(() => {
    if (typeof window === "undefined" || !window.matchMedia) return;

    const mediaQuery = window.matchMedia("(hover: hover) and (pointer: fine)");
    const updateCanHover = () => {
      setCanHoverPreview(mediaQuery.matches);
    };

    updateCanHover();
    mediaQuery.addEventListener("change", updateCanHover);

    return () => {
      mediaQuery.removeEventListener("change", updateCanHover);
    };
  }, []);

  useEffect(
    () => () => {
      clearPreviewOpenTimeout();
      clearPreviewHideTimeout();
    },
    [],
  );

  useEffect(() => {
    clearPreviewOpenTimeout();
    clearPreviewHideTimeout();
    setHoveredSceneThumb(null);
  }, [canHoverPreview]);

  useEffect(() => {
    if (canHoverPreview && touchMultiSelectMode) {
      setTouchMultiSelectMode(false);
    }
  }, [canHoverPreview, touchMultiSelectMode]);

  useEffect(() => {
    let isMounted = true;
    const parsedMaxDimension = Number(maxResolutionDimension);
    const preflightOptions =
      Number.isFinite(parsedMaxDimension) && parsedMaxDimension > 0
        ? { maxDimension: parsedMaxDimension }
        : undefined;

    const setSupported = () => {
      if (!isMounted) return;
      setIsVideoCompressionSupported(true);
      setVideoCompressionSupportMessage(null);
    };

    const setUnsupported = (message: string) => {
      if (!isMounted) return;
      setIsVideoCompressionSupported(false);
      setVideoCompressionSupportMessage(message);
    };

    const checkSupport = async () => {
      if (!selectedInputIsVideo) {
        setSupported();
        return;
      }

      if (availableScenes.length > 0) {
        if (!zipObject) {
          setSupported();
          return;
        }

        const seenVideoPaths = new Set<string>();
        const videoBlobs: Blob[] = [];
        for (const scene of selectedScenes) {
          if (!scene.isVideo || !isFoundryVTTData(scene.data)) continue;
          const mapPaths = getSceneMapImagePaths(scene.data);
          for (const mapPath of mapPaths) {
            if (!mapPath || seenVideoPaths.has(mapPath)) continue;
            seenVideoPaths.add(mapPath);
            try {
              const mediaBlob = await extractImageFromZip(zipObject, mapPath);
              if (!isMounted) return;
              if (mediaBlob.type.startsWith("video/")) {
                videoBlobs.push(mediaBlob);
              }
            } catch {
              // If we cannot access a media blob here, do not block compression preemptively.
            }
          }
        }

        if (videoBlobs.length === 0) {
          setSupported();
          return;
        }

        for (const mediaBlob of videoBlobs) {
          const probe = await probeBrowserVideoReadability(mediaBlob);
          if (!isMounted) return;

          if (!probe.readable) {
            setUnsupported(
              "Compression for this video is not supported by this browser. No Compression has been selected automatically.",
            );
            return;
          }

          const preflight = await preflightVideoCompression(
            mediaBlob,
            preflightOptions,
          );
          if (!isMounted) return;
          if (!preflight.supported) {
            setUnsupported(
              preflight.reason
                ? `Compression for this file is not supported by this browser (${preflight.reason}). No Compression has been selected automatically.`
                : "Compression for this file is not supported by this browser. No Compression has been selected automatically.",
            );
            return;
          }
        }
        setSupported();
        return;
      }

      const primaryMediaFile =
        selectedRawFiles.find(
          (file) =>
            file.type.startsWith("video/") ||
            /\.(mp4|webm|mov|avi|mkv|ogv)$/i.test(file.name.toLowerCase()),
        ) || (selectedFileIsVideo ? selectedFile : null);

      if (!primaryMediaFile) {
        setSupported();
        return;
      }

      const probe = await probeBrowserVideoReadability(primaryMediaFile);
      if (!isMounted) return;

      if (!probe.readable) {
        setUnsupported(
          "Compression for this video is not supported by this browser. No Compression has been selected automatically.",
        );
      } else {
        const preflight = await preflightVideoCompression(
          primaryMediaFile,
          preflightOptions,
        );
        if (!isMounted) return;
        if (!preflight.supported) {
          setUnsupported(
            preflight.reason
              ? `Compression for this file is not supported by this browser (${preflight.reason}). No Compression has been selected automatically.`
              : "Compression for this file is not supported by this browser. No Compression has been selected automatically.",
          );
        } else {
          setSupported();
        }
      }
    };

    void checkSupport();

    return () => {
      isMounted = false;
    };
  }, [
    availableScenes,
    selectedScenes,
    selectedFile,
    selectedRawFiles,
    selectedFileIsVideo,
    selectedInputIsVideo,
    maxResolutionDimension,
    zipObject,
  ]);

  useEffect(() => {
    if (videoCompressionBlocked && compressionMode !== "none") {
      setCompressionMode("none");
    }
  }, [videoCompressionBlocked, compressionMode]);

  // Clean up object URLs to prevent memory leaks
  useEffect(() => {
    return () => {
      availableScenes.forEach((s) => {
        if (s.thumbUrl) URL.revokeObjectURL(s.thumbUrl);
      });
    };
  }, [availableScenes]);

  useEffect(() => {
    // Context menu runs inside a modal. Do not mutate action popover height from here.
    if (isContextMenuMode) {
      return;
    }

    const updateHeight = () => {
      if (heightRafRef.current !== null) return;

      heightRafRef.current = requestAnimationFrame(() => {
        heightRafRef.current = null;
        if (!OBR.isReady || !containerRef.current) return;

        const minHeight = 250;
        const nextHeight = Math.max(
          containerRef.current.offsetHeight,
          minHeight,
        );
        OBR.action.setHeight(nextHeight);
      });
    };

    const cancelScheduledHeight = () => {
      if (heightRafRef.current !== null) {
        cancelAnimationFrame(heightRafRef.current);
        heightRafRef.current = null;
      }
    };

    // Initial height update
    updateHeight();
    if (!OBR.isReady) {
      OBR.onReady(() => updateHeight());
    }

    // Update height when content changes
    const observer = new ResizeObserver(updateHeight);
    const currentContainer = containerRef.current;

    if (currentContainer) {
      observer.observe(currentContainer);
    }

    return () => {
      cancelScheduledHeight();
      if (currentContainer) {
        observer.unobserve(currentContainer);
      }
      observer.disconnect();
    };
  }, [
    selectedFile,
    hasImage,
    isLoading,
    compressionMode,
    availableScenes,
    selectedSceneIndex,
    isContextMenuMode,
  ]);

  useEffect(() => {
    if (availableScenes.length === 0) {
      if (selectedSceneIndices.length > 0) {
        setSelectedSceneIndices([]);
      }
      return;
    }

    if (selectedSceneIndices.length === 0) {
      setSelectedSceneIndices([selectedSceneIndex]);
    }
  }, [availableScenes, selectedSceneIndex, selectedSceneIndices]);

  useEffect(() => {
    if (selectedSceneIndices.length === 0) {
      return;
    }
    if (!selectedSceneIndices.includes(selectedSceneIndex)) {
      setSelectedSceneIndex(selectedSceneIndices[0]);
    }
  }, [selectedSceneIndices, selectedSceneIndex]);

  useEffect(() => {
    if (!contextLogicalMapId) return;
    const currentSelectionIsValid = contextLogicalMapOptions.some(
      (option) => option.id === contextLogicalMapId,
    );
    if (!currentSelectionIsValid) setContextLogicalMapId("");
  }, [contextLogicalMapId, contextLogicalMapOptions]);

  useEffect(() => {
    if (availableScenes.length !== 0) return;
    setSceneSearchQuery((previous) => (previous.length > 0 ? "" : previous));
    setExpandedFolderIds((previous) =>
      Object.keys(previous).length > 0 ? {} : previous,
    );
    setAvailableSceneFolders((previous) =>
      previous.length > 0 ? [] : previous,
    );
  }, [availableScenes.length]);

  useEffect(() => {
    if (foundryFolderTree.length === 0 || availableScenes.length === 0) {
      return;
    }

    const validFolderIds = new Set<string>();
    const stack = [...foundryFolderTree];
    while (stack.length > 0) {
      const folder = stack.pop();
      if (!folder) continue;
      validFolderIds.add(folder.id);
      for (const child of folder.children) {
        stack.push(child);
      }
    }

    const selectedScene = sceneGroupingItems.find(
      (scene) => scene.index === selectedSceneIndex,
    );
    const selectedFolderAncestors = new Set<string>();
    let currentFolderId = selectedScene?.folderId ?? null;
    while (currentFolderId) {
      selectedFolderAncestors.add(currentFolderId);
      currentFolderId = foundryFolderParentById.get(currentFolderId) ?? null;
    }

    const rootFolderIds = new Set(foundryFolderTree.map((root) => root.id));

    setExpandedFolderIds((previous) => {
      const nextState: Record<string, boolean> = {};
      let hasChanges = false;

      for (const folderId of validFolderIds) {
        const previousValue = previous[folderId];
        nextState[folderId] =
          previousValue !== undefined
            ? previousValue
            : rootFolderIds.has(folderId);
      }
      if (previous[UNGROUPED_FOLDER_ID] !== undefined) {
        nextState[UNGROUPED_FOLDER_ID] = previous[UNGROUPED_FOLDER_ID];
      }

      for (const folderId of selectedFolderAncestors) {
        if (!nextState[folderId]) {
          nextState[folderId] = true;
        }
      }

      const previousKeys = Object.keys(previous);
      const nextKeys = Object.keys(nextState);
      if (previousKeys.length !== nextKeys.length) {
        hasChanges = true;
      } else {
        for (const key of nextKeys) {
          if (previous[key] !== nextState[key]) {
            hasChanges = true;
            break;
          }
        }
      }

      return hasChanges ? nextState : previous;
    });
  }, [
    availableScenes.length,
    foundryFolderTree,
    foundryFolderParentById,
    sceneGroupingItems,
    selectedSceneIndex,
  ]);

  useEffect(() => {
    if (selectedRawFiles.length > 0 || selectedPairedImports.length > 0) {
      if (!hasImage) setHasImage(true);
      return;
    }

    if (availableScenes.length > 0) {
      setHasImage(
        selectedScenes.some(
          (scene) => getSceneMapImagePaths(scene.data).length > 0,
        ),
      );
    }
  }, [
    availableScenes,
    selectedScenes,
    selectedRawFiles,
    selectedPairedImports,
    hasImage,
  ]);

  useEffect(() => {
    if (!hasAdvancedOptionContent && showAdvancedOptions) {
      setShowAdvancedOptions(false);
    }
  }, [hasAdvancedOptionContent, showAdvancedOptions]);

  // Set theme CSS variables when theme changes
  useEffect(() => {
    if (!theme) return;

    const root = document.documentElement;
    root.style.setProperty("--primary-main", theme.primary.main);
    root.style.setProperty("--primary-light", theme.primary.light);
    root.style.setProperty("--primary-dark", theme.primary.dark);
    root.style.setProperty("--primary-contrast", theme.primary.contrastText);
    root.style.setProperty("--secondary-main", theme.secondary.main);
    root.style.setProperty("--secondary-light", theme.secondary.light);
    root.style.setProperty("--secondary-dark", theme.secondary.dark);
    root.style.setProperty(
      "--secondary-contrast",
      theme.secondary.contrastText,
    );
    root.style.setProperty("--background-default", theme.background.default);
    root.style.setProperty("--background-paper", theme.background.paper);

    const backgroundDefaultRgb = hexToRgbChannels(theme.background.default);
    if (backgroundDefaultRgb) {
      root.style.setProperty("--background-default-rgb", backgroundDefaultRgb);
    }

    const paperRgb = hexToRgbChannels(theme.background.paper);
    if (paperRgb) root.style.setProperty("--background-paper-rgb", paperRgb);

    const primaryRgb = hexToRgbChannels(theme.primary.main);
    if (primaryRgb) root.style.setProperty("--primary-main-rgb", primaryRgb);

    root.style.setProperty("--text-primary", theme.text.primary);
    root.style.setProperty("--text-secondary", theme.text.secondary);
    root.style.setProperty("--text-disabled", theme.text.disabled);

    const textRgb = hexToRgbChannels(theme.text.primary);
    if (textRgb) root.style.setProperty("--text-primary-rgb", textRgb);
  }, [theme]);

  const normalizeFileStem = (fileName: string): string =>
    fileName
      .toLowerCase()
      .replace(/\.[^/.]+$/, "")
      .trim();

  const handleZipFile = async (fileOrBlob: Blob | File) => {
    setIsLoading(true);
    try {
      const zip = await JSZip.loadAsync(fileOrBlob);
      setZipObject(zip);
      const { scenes, folders } = await extractScenesFromFoundryZip(
        zip,
        fileOrBlob instanceof File ? fileOrBlob.name : "module",
      );
      const sceneList: SceneInfo[] = scenes;

      if (sceneList.length > 0) {
        // Pre-fetch thumbnails as object URLs
        for (const s of sceneList) {
          // V11+ stores thumbnails in assets/scenes/<id>-thumb.webp
          const sceneId = s.data._id || "";
          const v11ThumbPath = sceneId
            ? `assets/scenes/${sceneId}-thumb.webp`
            : null;
          const mapPaths = getSceneMapImagePaths(s.data);

          const possiblePaths = [
            v11ThumbPath,
            s.data.thumb,
            ...mapPaths,
          ].filter(Boolean) as string[];
          for (const imgPath of possiblePaths) {
            try {
              const blob = await extractImageFromZip(zip, imgPath);
              s.thumbUrl = URL.createObjectURL(blob);
              s.isVideo = blob.type.startsWith("video/");
              break; // Success, stop trying fallbacks
            } catch {
              // Silently try the next fallback path
            }
          }
          if (!s.thumbUrl) {
            console.warn(
              `Failed to extract any thumbnail or image for scene ${s.name}`,
            );
          }
        }

        setAvailableScenes(sceneList);
        setAvailableSceneFolders(folders);
        setSelectedSceneIndex(0);
        setSelectedSceneIndices([0]);
        setSceneSearchQuery("");
        setExpandedFolderIds({});
        setSelectedFile(null);
        setSelectedWallDataFile(null);
        setSelectedWallData(null);
        setSelectedRawFiles([]);
        setSelectedPairedImports([]);
        resetMapWorkflowState();
        setIsFoundryFormat(true);
        setSelectedFileHasWallsOrDoors(false);
        setSelectedFileHasDrawings(false);
        setSelectedFileHasLights(false);
        const firstScene = sceneList[0].data;
        setHasImage(getSceneMapImagePaths(firstScene).length > 0);
        setMultiSceneName((sceneList[0].name || "Scene").trim() || "Scene");
      } else {
        OBR.notification.show("No scenes found in this ZIP.", "WARNING");
        setZipObject(null);
        setAvailableScenes([]);
        setAvailableSceneFolders([]);
        setSelectedSceneIndices([]);
        setSelectedWallDataFile(null);
        setSelectedWallData(null);
        setSelectedPairedImports([]);
        resetMapWorkflowState();
        setSelectedFileHasWallsOrDoors(false);
        setSelectedFileHasDrawings(false);
        setSelectedFileHasLights(false);
      }
    } catch (e) {
      console.error(e);
      OBR.notification.show("Failed to parse ZIP file.", "ERROR");
      setZipObject(null);
      setAvailableScenes([]);
      setAvailableSceneFolders([]);
      setSelectedSceneIndices([]);
      setSelectedWallDataFile(null);
      setSelectedWallData(null);
      setSelectedPairedImports([]);
      resetMapWorkflowState();
      setSelectedFileHasWallsOrDoors(false);
      setSelectedFileHasDrawings(false);
      setSelectedFileHasLights(false);
    }
    setIsLoading(false);
  };

  const normalizeCorsUrl = (url: string): string => {
    if (!url) return url;
    let newUrl = url.trim();

    // Dropbox transformations
    if (newUrl.includes("dropbox.com/s/")) {
      newUrl = newUrl.replace(
        "www.dropbox.com/s/",
        "dl.dropboxusercontent.com/s/",
      );
      newUrl = newUrl.replace("dropbox.com/s/", "dl.dropboxusercontent.com/s/");
    }
    if (newUrl.includes("dropbox.com/scl/")) {
      newUrl = newUrl.replace(
        "www.dropbox.com/scl/",
        "dl.dropboxusercontent.com/scl/",
      );
      newUrl = newUrl.replace(
        "dropbox.com/scl/",
        "dl.dropboxusercontent.com/scl/",
      );
    }

    // GitHub transformations
    if (newUrl.includes("github.com/") && newUrl.includes("/blob/")) {
      newUrl = newUrl
        .replace("github.com", "raw.githubusercontent.com")
        .replace("/blob/", "/");
    }

    return newUrl;
  };

  const processJsonData = async (
    fileData: unknown,
    originalName: string,
    originalBlob: Blob | File,
  ) => {
    // Is it a module.json with a download link?
    const downloadUrl =
      typeof fileData === "object" &&
      fileData !== null &&
      "download" in fileData &&
      typeof fileData.download === "string"
        ? fileData.download
        : null;

    if (downloadUrl) {
      OBR.notification.show("Downloading module ZIP...", "INFO");

      let zipRes;
      const targetUrl = normalizeCorsUrl(downloadUrl);
      try {
        zipRes = await fetch(targetUrl);
      } catch {
        setManualDownloadUrl(targetUrl);
        throw new Error(
          `CORS blocked auto-download. Please manually download the ZIP module and upload it.`,
        );
      }

      if (!zipRes.ok)
        throw new Error(`HTTP Error ${zipRes.status} downloading ZIP file.`);

      const zipBlob = await zipRes.blob();
      await handleZipFile(zipBlob);
      return;
    }

    // Otherwise, it's a standard VTT scene or regular Foundry config map
    const foundryFormat = isFoundryVTTData(fileData);
    const imageExists = hasMapImage(fileData);
    const fileHasWallsOrDoors = foundryFormat
      ? Array.isArray((fileData as { walls?: unknown[] }).walls) &&
        ((fileData as { walls?: unknown[] }).walls?.length ?? 0) > 0
      : (Array.isArray((fileData as Partial<VTTMapData>).line_of_sight) &&
          ((fileData as Partial<VTTMapData>).line_of_sight?.length ?? 0) > 0) ||
        (Array.isArray(
          (fileData as Partial<VTTMapData>).objects_line_of_sight,
        ) &&
          ((fileData as Partial<VTTMapData>).objects_line_of_sight?.length ??
            0) > 0) ||
        (Array.isArray((fileData as Partial<VTTMapData>).portals) &&
          ((fileData as Partial<VTTMapData>).portals?.length ?? 0) > 0);
    const fileHasLights = foundryFormat
      ? Array.isArray((fileData as { lights?: unknown[] }).lights) &&
        ((fileData as { lights?: unknown[] }).lights?.length ?? 0) > 0
      : Array.isArray((fileData as Partial<VTTMapData>).lights) &&
        ((fileData as Partial<VTTMapData>).lights?.length ?? 0) > 0;
    const fileHasDrawings = foundryFormat
      ? Array.isArray((fileData as { drawings?: unknown[] }).drawings) &&
        ((fileData as { drawings?: unknown[] }).drawings?.length ?? 0) > 0
      : Array.isArray((fileData as Partial<VTTMapData>).drawings) &&
        ((fileData as Partial<VTTMapData>).drawings?.length ?? 0) > 0;
    setIsFoundryFormat(foundryFormat);
    setHasImage(imageExists);
    setSelectedFileHasWallsOrDoors(fileHasWallsOrDoors);
    setSelectedFileHasDrawings(fileHasDrawings);
    setSelectedFileHasLights(fileHasLights);

    const fileObj =
      originalBlob instanceof File
        ? originalBlob
        : new File([originalBlob], originalName, { type: originalBlob.type });

    setSelectedFile(fileObj);
    setSelectedWallDataFile(null);
    setSelectedWallData(
      foundryFormat ? (fileData as FoundryVTTData) : null,
    );
    setSelectedRawFiles([]);
    setSelectedPairedImports([]);
    setAvailableScenes([]);
    setSelectedSceneIndices([]);
    setZipObject(null);
    resetMapWorkflowState();
  };

  const isJsonDataFile = (file: File): boolean => {
    const lowerName = file.name.toLowerCase();
    return (
      lowerName.endsWith(".json") ||
      file.type === "application/json" ||
      file.type === "application/octet-stream"
    );
  };

  const buildPairedImportSelections = async (
    files: File[],
  ): Promise<{
    pairedImports: PairedImportSelection[];
    unmatchedMediaFiles: File[];
    unmatchedJsonFiles: File[];
  }> => {
    const mediaFiles = files.filter((file) => isRawMediaFile(file));
    const jsonFiles = files.filter((file) => isJsonDataFile(file));

    if (mediaFiles.length === 0 || jsonFiles.length === 0) {
      return {
        pairedImports: [],
        unmatchedMediaFiles: mediaFiles,
        unmatchedJsonFiles: jsonFiles,
      };
    }

    const parsedJsonFiles = await Promise.all(
      jsonFiles.map(async (file) => ({
        file,
        stem: normalizeFileStem(file.name),
        wallData: await parseWallDataFile(file),
      })),
    );

    const jsonBuckets = new Map<string, typeof parsedJsonFiles>();
    for (const entry of parsedJsonFiles) {
      const bucket = jsonBuckets.get(entry.stem) ?? [];
      bucket.push(entry);
      jsonBuckets.set(entry.stem, bucket);
    }

    const pairedImports: PairedImportSelection[] = [];
    const unmatchedMediaFiles: File[] = [];

    for (const mediaFile of mediaFiles) {
      const stem = normalizeFileStem(mediaFile.name);
      const bucket = jsonBuckets.get(stem);
      const match = bucket?.shift();

      if (!match) {
        unmatchedMediaFiles.push(mediaFile);
        continue;
      }

      if (bucket && bucket.length === 0) {
        jsonBuckets.delete(stem);
      }

      const wallData = isFoundryVTTData(match.wallData)
        ? convertFoundryToVTTData(match.wallData)
        : match.wallData;

      pairedImports.push({
        name: stem || mediaFile.name,
        mediaFile,
        wallDataFile: match.file,
        wallData,
        isVideo:
          mediaFile.type.startsWith("video/") ||
          /\.(mp4|webm|mov|avi|mkv|ogv)$/i.test(mediaFile.name.toLowerCase()),
      });
    }

    const unmatchedJsonFiles = Array.from(jsonBuckets.values()).flatMap(
      (bucket) => bucket.map((entry) => entry.file),
    );

    return {
      pairedImports,
      unmatchedMediaFiles,
      unmatchedJsonFiles,
    };
  };

  const normalizeVTTWallDataPayload = (payload: unknown): VTTMapData | null => {
    if (!payload || typeof payload !== "object") return null;

    const source = payload as Partial<VTTMapData> & {
      resolution?: {
        map_origin?: { x?: unknown; y?: unknown };
        map_size?: { x?: unknown; y?: unknown };
        pixels_per_grid?: unknown;
      };
    };

    const resolution = source.resolution;
    if (!resolution || typeof resolution !== "object") return null;

    const pixelsPerGrid = Number(resolution.pixels_per_grid);
    const mapSizeX = Number(resolution.map_size?.x);
    const mapSizeY = Number(resolution.map_size?.y);
    const mapOriginX = Number(resolution.map_origin?.x ?? 0);
    const mapOriginY = Number(resolution.map_origin?.y ?? 0);

    if (
      !Number.isFinite(pixelsPerGrid) ||
      pixelsPerGrid <= 0 ||
      !Number.isFinite(mapSizeX) ||
      !Number.isFinite(mapSizeY)
    ) {
      return null;
    }

    const lineOfSight = Array.isArray(source.line_of_sight)
      ? source.line_of_sight
      : [];
    const objectLineOfSight = Array.isArray(source.objects_line_of_sight)
      ? source.objects_line_of_sight
      : [];
    const portals = Array.isArray(source.portals) ? source.portals : [];
    const drawings = Array.isArray(source.drawings) ? source.drawings : [];
    const lights = Array.isArray(source.lights) ? source.lights : [];

    if (
      lineOfSight.length === 0 &&
      objectLineOfSight.length === 0 &&
      portals.length === 0 &&
      drawings.length === 0 &&
      lights.length === 0
    ) {
      return null;
    }

    return {
      line_of_sight: lineOfSight,
      objects_line_of_sight: objectLineOfSight,
      portals,
      drawings,
      lights,
      resolution: {
        map_origin: { x: mapOriginX, y: mapOriginY },
        map_size: { x: mapSizeX, y: mapSizeY },
        pixels_per_grid: pixelsPerGrid,
      },
    };
  };

  const parseWallDataFile = async (file: File): Promise<CompanionWallData> => {
    const parsed = JSON.parse(await file.text()) as unknown;

    if (isFoundryVTTData(parsed)) {
      return parsed;
    }

    const normalizedVttWallData = normalizeVTTWallDataPayload(parsed);
    if (normalizedVttWallData) {
      return normalizedVttWallData;
    }

    throw new Error(
      "Wall data JSON must be Foundry scene wall data or UVTT-style wall/light data with a valid resolution block.",
    );
  };

  const processMediaFile = (file: File) => {
    setSelectedFile(file);
    setSelectedWallDataFile(null);
    setSelectedWallData(null);
    setSelectedRawFiles([]);
    setSelectedPairedImports([]);
    setIsFoundryFormat(false);
    setHasImage(true);
    setSelectedFileHasWallsOrDoors(false);
    setSelectedFileHasDrawings(false);
    setSelectedFileHasLights(false);
    setAvailableScenes([]);
    setSelectedSceneIndices([]);
    setZipObject(null);
    resetMapWorkflowState();
  };

  const handleFetchUrl = async () => {
    if (!moduleUrl) return;
    setIsLoading(true);
    setManualDownloadUrl(null);
    try {
      let res;
      const targetUrl = normalizeCorsUrl(moduleUrl);
      try {
        res = await fetch(targetUrl);
      } catch {
        setManualDownloadUrl(targetUrl);
        throw new Error(
          `Failed to fetch (CORS block or invalid URL). Please download manually.`,
        );
      }
      if (!res.ok)
        throw new Error(`HTTP ${res.status} returned from remote server.`);

      const clonedRes = res.clone();

      // First try to see if it's a ZIP by looking at filename or content-type
      const isZipPath = moduleUrl.toLowerCase().split("?")[0].endsWith(".zip");
      const contentType = res.headers.get("content-type") || "";

      if (
        isZipPath ||
        contentType.includes("zip") ||
        contentType.includes("octet-stream")
      ) {
        try {
          const zipBlob = await res.blob();
          await handleZipFile(zipBlob);
          if (fileInputRef.current) fileInputRef.current.value = "";
          setIsLoading(false);
          return; // Successfully handled as zip
        } catch (e) {
          // Might not actually be a zip, fallback to text parsing if needed
          console.warn(
            "Attempted to parse as zip but failed, falling back to JSON parsing",
            e,
          );
        }
      }

      const mediaUrlPattern =
        /\.(png|jpe?g|webp|avif|gif|bmp|mp4|webm|mov|avi|mkv|ogv)(\?.*)?$/i;
      const isMediaUrl =
        contentType.startsWith("image/") ||
        contentType.startsWith("video/") ||
        mediaUrlPattern.test(moduleUrl.toLowerCase());

      if (isMediaUrl) {
        if (isContextMenuMode) {
          await OBR.notification.show(
            "Context menu import only supports wall-data files (.uvtt, .dd2vtt, .json, or .zip).",
            "WARNING",
          );
          if (fileInputRef.current) fileInputRef.current.value = "";
          setIsLoading(false);
          return;
        }

        const mediaBlob = await res.blob();
        const fileName =
          moduleUrl.split("/").pop()?.split("?")[0] || "downloaded.asset";
        const file = new File([mediaBlob], fileName, { type: mediaBlob.type });
        processMediaFile(file);
        if (fileInputRef.current) fileInputRef.current.value = "";
        setIsLoading(false);
        return;
      }

      // Next, try parsing it as text/json
      const text = await clonedRes.text();
      let fileData;
      try {
        fileData = JSON.parse(text);
      } catch {
        throw new Error(
          "Target file was not a valid ZIP archive or JSON formatted string.",
        );
      }

      const fileName =
        moduleUrl.split("/").pop()?.split("?")[0] || "downloaded.json";
      const blob = new Blob([text], { type: "application/json" });

      await processJsonData(fileData, fileName, blob);
      if (fileInputRef.current) fileInputRef.current.value = "";
    } catch (e: unknown) {
      console.error(e);
      const errorMessage = e instanceof Error ? e.message : "Unknown error";
      if (
        !errorMessage.includes("download manually") &&
        !errorMessage.includes("CORS block")
      ) {
        OBR.notification.show(`${errorMessage}`, "ERROR");
      }
    }
    setIsLoading(false);
  };

  const handleFileSelect = async (
    event: React.ChangeEvent<HTMLInputElement>,
  ) => {
    setManualDownloadUrl(null);
    const files = Array.from(event.target.files ?? []);
    if (files.length === 0) return;

    resetMapWorkflowState();

    if (files.length > 1) {
      if (isContextMenuMode) {
        await OBR.notification.show(
          "Context menu import accepts one wall-data file at a time (.uvtt, .dd2vtt, .json, or .zip).",
          "WARNING",
        );
        if (fileInputRef.current) {
          fileInputRef.current.value = "";
        }
        return;
      }

      const mediaFiles = files.filter((file) => isRawMediaFile(file));
      const jsonFiles = files.filter((file) => isJsonDataFile(file));
      const hasMixedMediaAndJson =
        mediaFiles.length > 0 && jsonFiles.length > 0;

      if (hasMixedMediaAndJson) {
        try {
          const { pairedImports, unmatchedMediaFiles, unmatchedJsonFiles } =
            await buildPairedImportSelections(files);

          if (pairedImports.length === 0) {
            await OBR.notification.show(
              "No matching media/JSON filename pairs were found. Make sure each image/video and its Foundry JSON share the same base name.",
              "WARNING",
            );
            if (fileInputRef.current) {
              fileInputRef.current.value = "";
            }
            return;
          }

          if (unmatchedMediaFiles.length > 0 || unmatchedJsonFiles.length > 0) {
            const skippedCount =
              unmatchedMediaFiles.length + unmatchedJsonFiles.length;
            await OBR.notification.show(
              `${skippedCount} unpaired file(s) were skipped because they did not match by name.`,
              "WARNING",
            );
          }

          setSelectedPairedImports(pairedImports);
          setSelectedRawFiles([]);
          setSelectedFile(null);
          setSelectedWallDataFile(null);
          setSelectedWallData(null);
          setAvailableScenes([]);
          setSelectedSceneIndices([]);
          setZipObject(null);
          setIsFoundryFormat(false);
          setHasImage(true);
          setSelectedFileHasWallsOrDoors(false);
          setSelectedFileHasDrawings(false);
          setSelectedFileHasLights(false);
          return;
        } catch (error) {
          const message =
            error instanceof Error
              ? error.message
              : "Could not parse one or more wall data JSON files.";
          await OBR.notification.show(message, "WARNING");
          if (fileInputRef.current) {
            fileInputRef.current.value = "";
          }
          return;
        }
      }

      if (!files.every((file) => isRawMediaFile(file))) {
        await OBR.notification.show(
          "Select image/video files only, or select matching image/video and wall data JSON files together.",
          "WARNING",
        );
        if (fileInputRef.current) {
          fileInputRef.current.value = "";
        }
        return;
      }

      setSelectedRawFiles(files);
      setSelectedPairedImports([]);
      setSelectedFile(null);
      setSelectedWallDataFile(null);
      setSelectedWallData(null);
      setAvailableScenes([]);
      setSelectedSceneIndices([]);
      setZipObject(null);
      setIsFoundryFormat(false);
      setHasImage(true);
      setSelectedFileHasWallsOrDoors(false);
      setSelectedFileHasDrawings(false);
      setSelectedFileHasLights(false);
      return;
    }

    const file = files[0];
    if (file) {
      setSelectedWallDataFile(null);
      setSelectedWallData(null);
      setSelectedRawFiles([]);
      const fileName = file.name.toLowerCase();
      if (fileName.endsWith(".zip")) {
        await handleZipFile(file);
        if (fileInputRef.current) fileInputRef.current.value = "";
        return;
      }

      if (isRawMediaFile(file)) {
        if (isContextMenuMode) {
          await OBR.notification.show(
            "Context menu import only supports wall-data files (.uvtt, .dd2vtt, .json, or .zip).",
            "WARNING",
          );
          if (fileInputRef.current) {
            fileInputRef.current.value = "";
          }
          return;
        }
        processMediaFile(file);
        return;
      }

      const isValidExtension =
        fileName.endsWith(".uvtt") ||
        fileName.endsWith(".dd2vtt") ||
        fileName.endsWith(".json");
      // On iOS, the file might not have the correct extension but still be valid JSON
      const isValidType =
        isValidExtension ||
        file.type === "application/json" ||
        file.type === "application/octet-stream";

      if (isValidType) {
        try {
          const content = await file.text();
          const fileData = JSON.parse(content);

          await processJsonData(fileData, file.name, file);
        } catch (error: unknown) {
          console.error("Error parsing file:", error);
          const errMessage = error instanceof Error ? error.message : "";

          if (errMessage.includes("CORS blocked auto-download")) {
            // Hide toast since we now display the in-app fallback UI instead
          } else if (errMessage.includes("HTTP Error")) {
            await OBR.notification.show(errMessage, "ERROR");
          } else {
            await OBR.notification.show(
              "Error reading file. Make sure it's a valid VTT file, module package, image, or video.",
              "WARNING",
            );
          }

          if (fileInputRef.current) {
            fileInputRef.current.value = "";
          }
          setSelectedFile(null);
          setSelectedWallDataFile(null);
          setSelectedWallData(null);
          setSelectedPairedImports([]);
          setIsFoundryFormat(false);
          setHasImage(false);
          setSelectedFileHasWallsOrDoors(false);
          setSelectedFileHasDrawings(false);
          setSelectedFileHasLights(false);
        }
      } else {
        await OBR.notification.show(
          "Please select a valid .uvtt, .dd2vtt, .json, .zip, image, or video file",
          "WARNING",
        );
        if (fileInputRef.current) {
          fileInputRef.current.value = "";
        }
        setSelectedFile(null);
        setSelectedWallDataFile(null);
        setSelectedWallData(null);
        setSelectedPairedImports([]);
        setIsFoundryFormat(false);
        setHasImage(false);
        setSelectedFileHasWallsOrDoors(false);
        setSelectedFileHasDrawings(false);
        setSelectedFileHasLights(false);
      }
    }
  };

  const buildVideoCompressionOptions = (
    abortSignal?: AbortSignal,
  ): VideoCompressionOptions => {
    const parsedMaxDimension = Number(maxResolutionDimension);
    return {
      preferredCodec: preferredVideoCodec,
      keepAudio: !removeVideoAudio,
      forceTranscodeUnderLimit: forceVideoTranscode,
      ...(abortSignal && { abortSignal }),
      ...(Number.isFinite(parsedMaxDimension) && parsedMaxDimension > 0
        && { maxDimension: parsedMaxDimension }),
    };
  };

  const buildLightImportOptions = (): LightImportOptions => {
    return {
      includeLights: includeImportedLights,
      sourceRadius: lightShadowDetail === "obr-default" ? 25 : 0,
      falloff: useSoftEdgesForLights ? 1.5 : 0.2,
      lightType: importedLightType,
    };
  };

  const getLayoutScale = (): number => {
    const parsed = Number(layoutScalePercent);
    if (!Number.isFinite(parsed) || parsed <= 0) return 1;
    return Math.max(0.1, parsed / 100);
  };

  const getLayoutSpacing = (): number | undefined => {
    if (layoutSpacing.trim() === "") return undefined;
    const parsed = Number(layoutSpacing);
    if (!Number.isFinite(parsed) || parsed < 0) return undefined;
    return Math.round(parsed);
  };

  const buildMapSelectionToken = (
    sources: MapImportSource[],
    settingsFingerprint: string,
  ): string => {
    const signature = sources
      .map((source, index) => {
        const media = source.mediaBlob;
        const fileLike = media as File;
        const lastModified =
          typeof fileLike.lastModified === "number" ? fileLike.lastModified : 0;
        const wallData = source.wallData;
        const wallResolution = wallData?.resolution;

        return [
          index,
          source.name,
          media.type,
          media.size,
          lastModified,
          Math.round(source.dpi ?? 0),
          wallResolution?.pixels_per_grid ?? 0,
          wallResolution?.map_size?.x ?? 0,
          wallResolution?.map_size?.y ?? 0,
        ].join("|");
      })
      .concat(settingsFingerprint)
      .join("||");

    return `scene-importer:${hashMapSourceSignature(signature)}`;
  };

  const buildMapSelectionSettingsFingerprint = (
    action: PendingMapSelectionAction,
  ): string => {
    return JSON.stringify({
      action,
      compressionMode,
      preferredVideoCodec,
      removeVideoAudio,
      forceVideoTranscode,
      maxResolutionDimension,
      snapToGrid,
      includeMapImages,
      includeWallsWithMaps,
      includeImportedDrawings,
      includeImportedLights,
      importedLightType,
      lightShadowDetail,
      useSoftEdgesForLights,
    });
  };

  const buildArchiveSceneMapImportSources = async (
    scenesToImport: SceneInfo[],
  ): Promise<MapImportSource[]> => {
    if (!zipObject) {
      throw new Error("Scene archive is not loaded.");
    }

    const sources: MapImportSource[] = [];
    const mediaBlobByPath = new Map<string, Blob>();

    for (const scene of scenesToImport) {
      if (!isFoundryVTTData(scene.data)) continue;
      const wallData = convertFoundryToVTTData(scene.data);
      const mapSources = getSceneMapSources(scene.data);
      const foundryPlan = buildFoundryScenePlan(scene.data);
      for (let index = 0; index < mapSources.length; index++) {
        const mapSource = mapSources[index];
        const mapPath = mapSource.path;
        if (!mapPath) continue;
        try {
          let mediaBlob = mediaBlobByPath.get(mapPath);
          if (!mediaBlob) {
            mediaBlob = await extractImageFromZip(zipObject, mapPath);
            mediaBlobByPath.set(mapPath, mediaBlob);
          }
          const mapName =
            mapSources.length > 1
              ? `${scene.name || "Map"} (${index + 1})`
              : scene.name || "Map";
          const logicalMap = foundryPlan.maps.find((candidate) =>
            candidate.layers.some((layer) => layer.id === mapSource.id),
          );
          const foundryMapIdentity: FoundryMapIdentity | undefined = logicalMap
            ? {
                version: 1,
                sceneId: foundryPlan.sceneId,
                logicalMapId: logicalMap.id,
                layerId: mapSource.id,
              }
            : undefined;
          sources.push({
            name: mapName,
            mediaBlob,
            dpi: wallData.resolution.pixels_per_grid,
            wallData: index === 0 ? wallData : undefined,
            sourceKey: buildFoundryMapSourceKey(scene, mapPath, index),
            sourceSceneName: scene.name || "Scene",
            foundryMapIdentity,
            mapPlacement: mapSource.placement,
          });
        } catch (error) {
          console.warn(
            `Failed to extract map media "${mapPath}" from scene "${scene.name}".`,
            error,
          );
        }
      }
    }

    return sources;
  };

  const buildMapImportSources = async (): Promise<MapImportSource[]> => {
    const sources: MapImportSource[] = [];

    if (selectedPairedImports.length > 0) {
      for (const pairedImport of selectedPairedImports) {
        sources.push({
          name: pairedImport.name,
          mediaBlob: pairedImport.mediaFile,
          dpi: pairedImport.wallData.resolution.pixels_per_grid,
          wallData: pairedImport.wallData,
        });
      }

      return sources;
    }

    if (availableScenes.length > 0) {
      const archiveSources =
        await buildArchiveSceneMapImportSources(selectedScenes);
      return archiveSources;
    }

    const mediaFiles =
      selectedRawFiles.length > 0
        ? selectedRawFiles
        : selectedFile && isRawMediaFile(selectedFile)
          ? [selectedFile]
          : [];

    for (const file of mediaFiles) {
      const companionData =
        selectedWallData && mediaFiles.length === 1 && file === selectedFile
          ? selectedWallData
          : undefined;
      const wallData = companionData
        ? isFoundryVTTData(companionData)
          ? convertFoundryToVTTData(companionData)
          : companionData
        : undefined;
      const sourceDpi = wallData?.resolution?.pixels_per_grid ?? 100;

      sources.push({
        name: file.name,
        mediaBlob: file,
        dpi: sourceDpi,
        wallData,
      });
    }

    if (
      sources.length === 0 &&
      selectedFile &&
      !isRawMediaFile(selectedFile) &&
      hasImage
    ) {
      const embeddedMapSource =
        await buildMapImportSourceFromVTTFile(selectedFile);
      if (embeddedMapSource) {
        sources.push(embeddedMapSource);
      }
    }

    return sources;
  };

  const resetMapWorkflowState = () => {
    if (mapSelectionToken) {
      clearMapSelectionState(mapSelectionToken);
    }
    setPendingMapSelection(null);
    setMapSelectionToken(null);
    setLastMapWorkflowAction(null);
  };

  const handleAddMapsToCurrentScene = async (
    runOptions: MapWorkflowRunOptions = {},
  ) => {
    setIsLoading(true);
    setUploadProgress(0);
    setCompressionStage("Preparing maps");
    setMapFileProgress(null);

    try {
      const sources = await buildMapImportSources();
      if (sources.length === 0) {
        await OBR.notification.show(
          "No map images were found in the current selection.",
          "WARNING",
        );
        return;
      }

      const abortController = new AbortController();
      compressionAbortRef.current = abortController;

      const computedSelectionToken = buildMapSelectionToken(
        sources,
        buildMapSelectionSettingsFingerprint("add-current"),
      );
      if (runOptions.resetSelectionCache) {
        clearMapSelectionState(computedSelectionToken);
      }

      const hasMatchingPendingSelection =
        pendingMapSelection?.action === "add-current" &&
        pendingMapSelection.token === computedSelectionToken;

      const activeSelectionToken = runOptions.resetSelectionCache
        ? computedSelectionToken
        : hasMatchingPendingSelection
          ? pendingMapSelection.token
          : mapSelectionToken === computedSelectionToken
            ? mapSelectionToken
            : computedSelectionToken;

      const result = await addMapsToCurrentScene(sources, {
        layout: layoutMode,
        spacing: getLayoutSpacing(),
        snapToGrid,
        scale: getLayoutScale(),
        placement: mapPlacementMode,
        includeWalls: includeWallsWithMaps,
        includeDrawings: includeImportedDrawings,
        lightOptions: buildLightImportOptions(),
        lockMaps: lockImportedMaps,
        compressionMode,
        selectionToken: activeSelectionToken,
        forceSelectionPrompt: !!runOptions.forceSelectionPrompt,
        videoOptions: buildVideoCompressionOptions(abortController.signal),
        onProgress: setUploadProgress,
        onStage: setCompressionStage,
        onFileProgress: setMapFileProgress,
      });

      await showMapWorkflowMismatchWarning(result, {
        includeWalls: includeWallsWithMaps && hasWallImportSources,
        includeDrawings: includeImportedDrawings && hasDrawingImportSources,
        includeLights: includeImportedLights && hasLightImportSources,
      });

      setMapSelectionToken(activeSelectionToken);
      setPendingMapSelection(null);
      setLastMapWorkflowAction("add-current");
      await OBR.notification.show("Maps added to current scene.", "SUCCESS");
      if (isContextMenuMode) {
        await OBR.modal.close("com.eppinguin.scene-importer/modal");
      }
    } catch (error) {
      if (error instanceof MapSelectionPendingError) {
        setMapSelectionToken(error.token);
        setPendingMapSelection({ token: error.token, action: "add-current" });
        setLastMapWorkflowAction("add-current");
        await OBR.notification.show(
          "No maps were selected. Click Continue Map Selection to reopen the picker without re-uploading.",
          "INFO",
        );
        return;
      }
      console.error("Error adding maps to scene:", error);
      const message = error instanceof Error ? error.message : "Unknown error";
      await OBR.notification.show(`Error adding maps: ${message}`, "ERROR");
    } finally {
      compressionAbortRef.current = null;
      setUploadProgress(null);
      setCompressionStage(null);
      setMapFileProgress(null);
      setIsLoading(false);
    }
  };

  const handleCreateMultiMapScene = async (
    runOptions: MapWorkflowRunOptions = {},
  ) => {
    setIsLoading(true);
    setUploadProgress(0);
    setCompressionStage("Preparing maps");
    setMapFileProgress(null);

    try {
      const sources = await buildMapImportSources();
      if (sources.length === 0) {
        await OBR.notification.show(
          "No map images were found in the current selection.",
          "WARNING",
        );
        return;
      }

      const abortController = new AbortController();
      compressionAbortRef.current = abortController;

      const computedSelectionToken = buildMapSelectionToken(
        sources,
        buildMapSelectionSettingsFingerprint("multi-scene"),
      );
      if (runOptions.resetSelectionCache) {
        clearMapSelectionState(computedSelectionToken);
      }

      const hasMatchingPendingSelection =
        pendingMapSelection?.action === "multi-scene" &&
        pendingMapSelection.token === computedSelectionToken;

      const activeSelectionToken = runOptions.resetSelectionCache
        ? computedSelectionToken
        : hasMatchingPendingSelection
          ? pendingMapSelection.token
          : mapSelectionToken === computedSelectionToken
            ? mapSelectionToken
            : computedSelectionToken;

      const result = await createSceneWithMultipleMaps(sources, {
        layout: layoutMode,
        spacing: getLayoutSpacing(),
        snapToGrid,
        scale: getLayoutScale(),
        includeWalls: includeWallsWithMaps,
        includeDrawings: includeImportedDrawings,
        lightOptions: buildLightImportOptions(),
        lockMaps: lockImportedMaps,
        compressionMode,
        sceneName:
          availableScenes.length > 0 && selectedScenes.length === 1
            ? selectedScenes[0].name || "Scene"
            : multiSceneName,
        selectionToken: activeSelectionToken,
        forceSelectionPrompt: !!runOptions.forceSelectionPrompt,
        videoOptions: buildVideoCompressionOptions(abortController.signal),
        onProgress: setUploadProgress,
        onStage: setCompressionStage,
        onFileProgress: setMapFileProgress,
      });

      await showMapWorkflowMismatchWarning(result, {
        includeWalls: includeWallsWithMaps && hasWallImportSources,
        includeDrawings: includeImportedDrawings && hasDrawingImportSources,
        includeLights: includeImportedLights && hasLightImportSources,
      });

      setMapSelectionToken(activeSelectionToken);
      setPendingMapSelection(null);
      setLastMapWorkflowAction("multi-scene");
      await OBR.notification.show("Multi-map scene created.", "SUCCESS");
      await OBR.modal.close("com.eppinguin.scene-importer/modal");
    } catch (error) {
      if (error instanceof MapSelectionPendingError) {
        setMapSelectionToken(error.token);
        setPendingMapSelection({ token: error.token, action: "multi-scene" });
        setLastMapWorkflowAction("multi-scene");
        await OBR.notification.show(
          "No maps were selected. Click Continue Map Selection to reopen the picker without re-uploading.",
          "INFO",
        );
        return;
      }
      console.error("Error creating multi-map scene:", error);
      const message = error instanceof Error ? error.message : "Unknown error";
      await OBR.notification.show(`Error creating scene: ${message}`, "ERROR");
    } finally {
      compressionAbortRef.current = null;
      setUploadProgress(null);
      setCompressionStage(null);
      setMapFileProgress(null);
      setIsLoading(false);
    }
  };

  const runMapWorkflowByAction = (
    action: PendingMapSelectionAction,
    runOptions: MapWorkflowRunOptions = {},
  ) => {
    if (action === "add-current") {
      void handleAddMapsToCurrentScene(runOptions);
      return;
    }
    void handleCreateMultiMapScene(runOptions);
  };

  const runMapWorkflowFromSelectionState = (
    runOptions: MapWorkflowRunOptions = {},
  ) => {
    const action =
      pendingMapSelection?.action ||
      lastMapWorkflowAction ||
      (shouldUseMultiMapSceneCreation ? "multi-scene" : "add-current");
    runMapWorkflowByAction(action, runOptions);
  };

  const handleImportToCurrentScene = () => {
    if (wantsMapImport) {
      runMapWorkflowByAction("add-current");
      return;
    }
    if (wantsFogFeatureImport) {
      void handleAddWallsToCurrentScene();
      return;
    }
    void OBR.notification.show(
      "Enable at least one import option (image, walls/doors, drawings/text, lights).",
      "INFO",
    );
  };

  const handleCreateSceneDestination = () => {
    if (shouldUseMultiMapSceneCreation) {
      runMapWorkflowByAction("multi-scene");
      return;
    }
    void handleCreateNewScene();
  };

  const handleCreateNewScene = async () => {
    if (
      !selectedFile &&
      availableScenes.length === 0 &&
      selectedPairedImports.length === 0
    )
      return;

    const waitForProgressFrame = async () => {
      await new Promise<void>((resolve) => {
        requestAnimationFrame(() => {
          window.setTimeout(resolve, 0);
        });
      });
    };

    setIsLoading(true);
    resetMapWorkflowState();
    setUploadProgress(0);
    setMapFileProgress(null);
    setCompressionStage(
      selectedInputIsVideo ? "Preparing video encoder" : "Preparing image",
    );
    await waitForProgressFrame();
    try {
      const abortController = new AbortController();
      compressionAbortRef.current = abortController;
      const videoCompressionOptions = buildVideoCompressionOptions(
        abortController.signal,
      );
      const fogImportOptions = {
        includeWalls: includeWallsWithMaps,
        includeDrawings: includeImportedDrawings,
        lightOptions: buildLightImportOptions(),
      };

      if (selectedPairedImports.length > 0) {
        const pairedImport = selectedPairedImports[0];
        const uploadName =
          pairedImport.name ||
          pairedImport.mediaFile.name.replace(/\.[^/.]+$/, "");

        await uploadMediaSceneWithWallData(
          pairedImport.mediaFile,
          pairedImport.wallData,
          uploadName,
          compressionMode,
          (progress) => setUploadProgress(progress),
          videoCompressionOptions,
          (stage) => setCompressionStage(stage),
          fogImportOptions,
        );
      } else if (availableScenes.length > 0 && zipObject) {
        const selectedScene = availableScenes[selectedSceneIndex];
        const scene = selectedScene?.data;
        if (!scene || !isFoundryVTTData(scene)) {
          throw new Error("Selected scene data is not compatible.");
        }
        const sceneMapSources = await buildArchiveSceneMapImportSources([
          selectedScene,
        ]);
        if (sceneMapSources.length === 0) {
          throw new Error("No image found for this scene.");
        }

        if (sceneMapSources.length === 1) {
          await uploadFoundryScene(
            scene,
            sceneMapSources[0].mediaBlob,
            scene.name || "Foundry Scene",
            compressionMode,
            (progress) => setUploadProgress(progress),
            videoCompressionOptions,
            (stage) => setCompressionStage(stage),
            fogImportOptions,
          );
        } else {
          const result = await createSceneWithMultipleMaps(sceneMapSources, {
            layout: "STACK",
            snapToGrid: false,
            scale: 1,
            includeWalls: includeWallsWithMaps,
            includeDrawings: includeImportedDrawings,
            lightOptions: buildLightImportOptions(),
            lockMaps: lockImportedMaps,
            compressionMode,
            sceneName: scene.name || "Scene",
            videoOptions: buildVideoCompressionOptions(abortController.signal),
            onProgress: setUploadProgress,
            onStage: setCompressionStage,
            onFileProgress: setMapFileProgress,
          });

          await showMapWorkflowMismatchWarning(result, {
            includeWalls: includeWallsWithMaps && hasWallImportSources,
            includeDrawings: includeImportedDrawings && hasDrawingImportSources,
            includeLights: includeImportedLights && hasLightImportSources,
          });
        }
        // Compression done — clear progress bar, show uploading state
        setUploadProgress(null);
        setCompressionStage(null);
        setIsLoading(true);
      } else if (selectedFile) {
        const fileToUpload = selectedFile;
        if (selectedWallData) {
          if (!isRawMediaFile(fileToUpload)) {
            throw new Error(
              "When using a wall data JSON companion file, the map file must be an image or video.",
            );
          }

          await uploadMediaSceneWithWallData(
            fileToUpload,
            selectedWallData,
            fileToUpload.name.replace(/\.[^/.]+$/, ""),
            compressionMode,
            (progress) => setUploadProgress(progress),
            videoCompressionOptions,
            (stage) => setCompressionStage(stage),
            fogImportOptions,
          );
        } else {
          await uploadSceneFromVTT(
            fileToUpload,
            compressionMode,
            (progress) => setUploadProgress(progress),
            videoCompressionOptions,
            (stage) => setCompressionStage(stage),
            fogImportOptions,
          );
        }
      }
      // Compression done — clear progress bar, show uploading state
      setUploadProgress(null);
      setCompressionStage(null);
      setIsLoading(true);

      OBR.modal.close("com.eppinguin.scene-importer/modal");
    } catch (error) {
      if (error instanceof MapSelectionPendingError) {
        await OBR.notification.show(
          "No maps were selected. Re-run Create New Scene to reopen map selection.",
          "INFO",
        );
        return;
      }
      console.error("Error creating scene:", error);
      const getErrorMessage = (err: unknown): string => {
        if (err instanceof Error) return err.message;
        if (err && typeof err === "object") {
          const asRecord = err as Record<string, unknown>;
          const nested = asRecord.error as Record<string, unknown> | undefined;
          if (nested && typeof nested.message === "string")
            return nested.message;
          if (typeof asRecord.message === "string") return asRecord.message;
        }
        return "Unknown error";
      };
      const getErrorCode = (err: unknown): VideoCompressionErrorCode | null => {
        if (!err || typeof err !== "object") return null;
        const value = (err as { code?: unknown }).code;
        if (typeof value !== "string") return null;
        return value as VideoCompressionErrorCode;
      };
      const toNotificationMessage = (text: string, max = 240): string =>
        text.length <= max ? text : `${text.slice(0, max - 1)}…`;

      const message = getErrorMessage(error);
      const errorCode = getErrorCode(error);
      const lowerMessage = message.toLowerCase();
      if (
        errorCode === "VIDEO_COMPRESSION_ABORTED" ||
        lowerMessage.includes("aborted")
      ) {
        OBR.notification.show("Compression canceled.", "INFO");
      } else if (
        errorCode === "VIDEO_COMPRESSION_NO_PROGRESS" ||
        errorCode === "VIDEO_COMPRESSION_METADATA_FAILED" ||
        errorCode === "VIDEO_COMPRESSION_DECODE_FAILED" ||
        errorCode === "VIDEO_COMPRESSION_UNSUPPORTED_ENCODER" ||
        errorCode === "VIDEO_COMPRESSION_SIZE_LIMIT" ||
        errorCode === "VIDEO_COMPRESSION_SOURCE_TOO_LARGE"
      ) {
        OBR.notification.show(toNotificationMessage(message), "WARNING");
      } else if (
        lowerMessage.includes("timed out") ||
        lowerMessage.includes("stalled") ||
        lowerMessage.includes("hardware-accelerated")
      ) {
        OBR.notification.show(
          toNotificationMessage(
            "This browser could not finish video compression in time. Try a browser/device with hardware-accelerated video encoding, or lower Max resolution.",
          ),
          "WARNING",
        );
      } else if (
        lowerMessage.includes("too large") ||
        lowerMessage.includes("size") ||
        lowerMessage.includes("limit") ||
        lowerMessage.includes("validation")
      ) {
        const hint =
          compressionMode === "high"
            ? "Bestling may exceed your account upload limit. Try Standard mode or reduce Max resolution in Advanced settings."
            : "Try reducing Max resolution in Advanced settings or using H.264 codec.";
        const suffix = message.endsWith(".") ? "" : ".";
        OBR.notification.show(
          toNotificationMessage(`${message}${suffix} ${hint}`),
          "WARNING",
        );
      } else {
        OBR.notification.show(
          toNotificationMessage(`Failed to create scene: ${message}`),
          "ERROR",
        );
      }
    } finally {
      compressionAbortRef.current = null;
      setUploadProgress(null);
      setCompressionStage(null);
      setMapFileProgress(null);
      setIsLoading(false);
    }
  };

  const handleAddWallsToCurrentScene = async () => {
    if (
      !includeWallsWithMaps &&
      !includeImportedDrawings &&
      !includeImportedLights
    ) {
      await OBR.notification.show(
        "Enable walls/doors, drawings/text, or lights to import scene data.",
        "INFO",
      );
      return;
    }

    if (
      !selectedFile &&
      availableScenes.length === 0 &&
      selectedPairedImports.length === 0 &&
      selectedRawFiles.length === 0
    ) {
      return;
    }
    if (availableScenes.length > 0 && !selectedSceneHasEnabledFogData) {
      const noFogDataMessage =
        includeWallsWithMaps && includeImportedDrawings && includeImportedLights
          ? "Selected scene has no walls, doors, drawings, or lights to import."
          : includeWallsWithMaps && includeImportedDrawings
            ? "Selected scene has no walls, doors, or drawings to import."
            : includeWallsWithMaps && includeImportedLights
              ? "Selected scene has no walls, doors, or lights to import."
              : includeImportedDrawings && includeImportedLights
                ? "Selected scene has no drawings or lights to import."
                : includeWallsWithMaps
                  ? "Selected scene has no walls or doors to import."
                  : includeImportedDrawings
                    ? "Selected scene has no drawings to import."
                    : "Selected scene has no lights to import.";
      await OBR.notification.show(noFogDataMessage, "INFO");
      return;
    }
    const shouldUseContextFoundryLogicalMap =
      isContextMenuMode &&
      !!contextFoundrySceneData &&
      !!contextFoundryPlan &&
      contextFoundryPlan.maps.length > 0;
    if (shouldUseContextFoundryLogicalMap) {
      if (!contextAnchorMapId) {
        await OBR.notification.show(
          "No anchor map was provided. Re-open Import Walls from the target map and try again.",
          "ERROR",
        );
        return;
      }
      if (!resolvedContextLogicalMap) {
        await OBR.notification.show(
          "Choose which Foundry map matches the selected OBR map.",
          "ERROR",
        );
        return;
      }
    }

    // Outside the context menu, a Foundry scene whose maps are already on the
    // table is lined up to them instead of being dropped at the scene origin.
    const globalSceneData = isContextMenuMode
      ? undefined
      : selectedWallData ?? availableScenes[selectedSceneIndex]?.data;
    const globalFoundrySceneData =
      !hasMapWorkflowSources && isFoundryVTTData(globalSceneData)
        ? globalSceneData
        : null;
    let globalFoundryAnchor: FoundrySceneAnchorOnTable | undefined;

    setIsLoading(true);
    try {
      if (
        shouldUseContextFoundryLogicalMap &&
        contextFoundrySceneData &&
        contextFoundryPlan &&
        resolvedContextLogicalMap
      ) {
        const result = await addFoundryLogicalMapToExistingMap(
          contextFoundrySceneData,
          resolvedContextLogicalMap,
          contextAnchorMapId,
          {
            scope:
              contextMultiMapImportMode === "full-rooted"
                ? "full-scene"
                : "selected-map",
            includeWalls: includeWallsWithMaps,
            includeDrawings: includeImportedDrawings,
            lightOptions: buildLightImportOptions(),
            anchorLayer: resolvedContextAnchorLayer,
          },
        );
        const importedCount =
          result.wallCount +
          result.doorCount +
          result.lightCount +
          result.drawingItemCount;
        if (importedCount === 0) {
          await OBR.notification.show(
            `No enabled scene features were found for ${result.logicalMapLabel}.`,
            "INFO",
          );
        } else {
          const scopeLabel =
            contextMultiMapImportMode === "full-rooted"
              ? "the full Foundry scene"
              : result.logicalMapLabel;
          await OBR.notification.show(
            `Imported ${importedCount} scene item(s) from ${scopeLabel}.`,
            "SUCCESS",
          );
        }
        if (contextMultiMapImportMode === "selected-only") {
          const ambiguousCount =
            (includeWallsWithMaps
              ? resolvedContextLogicalMap.ambiguousWallIndexes.length
              : 0) +
            (includeImportedLights
              ? resolvedContextLogicalMap.ambiguousLightIndexes.length
              : 0) +
            (includeImportedDrawings
              ? resolvedContextLogicalMap.ambiguousDrawingIndexes.length
              : 0);
          if (ambiguousCount > 0) {
            await OBR.notification.show(
              `Skipped ${ambiguousCount} scene feature(s) that overlap this map and another map. Nothing uncertain was imported.`,
              "WARNING",
            );
          }
        }
      } else if (!isContextMenuMode && hasMapWorkflowSources) {
        const sources = await buildMapImportSources();
        const result = await addWallsToCurrentSceneWithLayout(sources, {
          layout: layoutMode,
          spacing: getLayoutSpacing(),
          snapToGrid,
          scale: getLayoutScale(),
          placement: "ORIGIN",
          includeWalls: includeWallsWithMaps,
          includeDrawings: includeImportedDrawings,
          lightOptions: buildLightImportOptions(),
        });

        await showMapWorkflowMismatchWarning(result, {
          includeWalls: includeWallsWithMaps && hasWallImportSources,
          includeDrawings: includeImportedDrawings && hasDrawingImportSources,
          includeLights: includeImportedLights && hasLightImportSources,
        });

        if (result.wallsAppliedToMapCount === 0) {
          await OBR.notification.show(
            "No walls, doors, drawings, or lights were found for the selected maps.",
            "INFO",
          );
        } else {
          await OBR.notification.show(
            `Imported walls/doors/drawings/lights for ${result.wallsAppliedToMapCount} map(s).`,
            "SUCCESS",
          );
        }
      } else if (
        globalFoundrySceneData &&
        (globalFoundryAnchor = await findFoundrySceneAnchorOnTable(
          buildFoundryScenePlan(globalFoundrySceneData),
        ))
      ) {
        const result = await addFoundryLogicalMapToExistingMap(
          globalFoundrySceneData,
          globalFoundryAnchor.logicalMap,
          globalFoundryAnchor.anchorMapId,
          {
            scope: "full-scene",
            includeWalls: includeWallsWithMaps,
            includeDrawings: includeImportedDrawings,
            lightOptions: buildLightImportOptions(),
            anchorLayer: globalFoundryAnchor.layer,
          },
        );
        const importedCount =
          result.wallCount +
          result.doorCount +
          result.lightCount +
          result.drawingItemCount;
        await OBR.notification.show(
          importedCount === 0
            ? "No enabled scene features were found in this scene."
            : `Imported ${importedCount} scene item(s), aligned to the maps already on the table.`,
          importedCount === 0 ? "INFO" : "SUCCESS",
        );
      } else if (selectedWallData) {
        await addItemsFromData(
          isFoundryVTTData(selectedWallData)
            ? convertFoundryToVTTData(selectedWallData)
            : selectedWallData,
          isContextMenuMode,
          {
            includeWalls: includeWallsWithMaps,
            includeDrawings: includeImportedDrawings,
            lightOptions: buildLightImportOptions(),
          },
        );
      } else if (availableScenes.length > 0) {
        const s = availableScenes[selectedSceneIndex];
        if (s) {
          const wallData = isFoundryVTTData(s.data)
            ? convertFoundryToVTTData(s.data)
            : (s.data as VTTMapData);
          await addItemsFromData(wallData, isContextMenuMode, {
            includeWalls: includeWallsWithMaps,
            includeDrawings: includeImportedDrawings,
            lightOptions: buildLightImportOptions(),
          });
        }
      } else if (selectedFile) {
        await addItemsFromVTT(selectedFile, isContextMenuMode, {
          includeWalls: includeWallsWithMaps,
          includeDrawings: includeImportedDrawings,
          lightOptions: buildLightImportOptions(),
        });
      }

      if (isContextMenuMode) {
        await OBR.modal.close("com.eppinguin.scene-importer/modal");
      }
    } catch (error) {
      console.error("Error adding items to scene:", error);
      let errorMessage = "Unknown error";
      if (error instanceof Error) {
        errorMessage = error.message;
      } else if (error && typeof error === "object") {
        const asRecord = error as Record<string, unknown>;
        if (typeof asRecord.message === "string") {
          errorMessage = asRecord.message;
        }
      }
      OBR.notification.show(`Error adding to scene: ${errorMessage}`, "ERROR");
    } finally {
      setIsLoading(false);
    }
  };

  const isSceneSelected = (sceneIndex: number): boolean =>
    isContextMenuMode
      ? selectedSceneIndex === sceneIndex
      : selectedSceneIndices.includes(sceneIndex);

  const handleSceneCardSelection = (
    sceneIndex: number,
    isRangeSelect: boolean,
    isMultiSelectToggle: boolean,
  ) => {
    const anchorIndex = Math.min(
      Math.max(selectedSceneIndex, 0),
      Math.max(availableScenes.length - 1, 0),
    );

    setSelectedSceneIndex(sceneIndex);
    const selectedScene = availableScenes[sceneIndex];
    if (selectedScene) {
      setHasImage(getSceneMapImagePaths(selectedScene.data).length > 0);
      setMultiSceneName((selectedScene.name || "Scene").trim() || "Scene");
    }

    if (isContextMenuMode) {
      setSelectedSceneIndices([sceneIndex]);
      return;
    }

    if (isRangeSelect) {
      const anchorOrderIndex = visibleSceneOrderByIndex.get(anchorIndex) ?? -1;
      const targetOrderIndex = visibleSceneOrderByIndex.get(sceneIndex) ?? -1;

      const range =
        anchorOrderIndex >= 0 && targetOrderIndex >= 0
          ? visibleSceneIndicesInDisplayOrder.slice(
              Math.min(anchorOrderIndex, targetOrderIndex),
              Math.max(anchorOrderIndex, targetOrderIndex) + 1,
            )
          : [sceneIndex];

      if (isMultiSelectToggle) {
        setSelectedSceneIndices((previous) => {
          const merged = new Set([...previous, ...range]);
          return Array.from(merged).sort((left, right) => {
            const leftOrder = visibleSceneOrderByIndex.get(left);
            const rightOrder = visibleSceneOrderByIndex.get(right);
            if (leftOrder !== undefined && rightOrder !== undefined) {
              return leftOrder - rightOrder;
            }
            if (leftOrder !== undefined) return -1;
            if (rightOrder !== undefined) return 1;
            return left - right;
          });
        });
        return;
      }

      setSelectedSceneIndices(range);
      return;
    }

    if (!isMultiSelectToggle) {
      setSelectedSceneIndices([sceneIndex]);
      return;
    }

    setSelectedSceneIndices((previous) => {
      const exists = previous.includes(sceneIndex);
      const next = exists
        ? previous.filter((value) => value !== sceneIndex)
        : [...previous, sceneIndex];
      return next.length > 0 ? next : [sceneIndex];
    });
  };

  const renderSceneCard = (sceneIndex: number) => {
    const scene = availableScenes[sceneIndex];
    if (!scene) return null;

    return (
      <div
        key={scene.data._id || `${sceneIndex}-${scene.name}`}
        className={`scene-card ${isSceneSelected(sceneIndex) ? "selected" : ""}`}
        onClick={(event) => {
          if (suppressNextCardClickRef.current) {
            suppressNextCardClickRef.current = false;
            return;
          }

          const isRangeSelect = event.shiftKey;
          const isMultiSelectToggle =
            event.metaKey ||
            event.ctrlKey ||
            (usesTouchSelectionControls && touchMultiSelectMode);

          handleSceneCardSelection(
            sceneIndex,
            isRangeSelect,
            isMultiSelectToggle,
          );
        }}
        onMouseEnter={() => {
          if (!canHoverPreview || !scene.thumbUrl) return;
          if (suppressedPreviewCardIndexRef.current === sceneIndex) return;
          const preview = {
            url: scene.thumbUrl,
            isVideo: scene.isVideo,
          };

          if (hoveredSceneThumb) {
            clearPreviewOpenTimeout();
            clearPreviewHideTimeout();
            previewSourceIndexRef.current = sceneIndex;
            setHoveredSceneThumb(preview);
            return;
          }

          schedulePreviewOpen(sceneIndex, preview, PREVIEW_HOVER_OPEN_DELAY_MS);
        }}
        onMouseLeave={() => {
          if (!canHoverPreview) return;
          if (suppressedPreviewCardIndexRef.current === sceneIndex) {
            suppressedPreviewCardIndexRef.current = null;
          }
          hideHoverPreviewSoon();
        }}
        onPointerDown={(event) => {
          if (canHoverPreview || !scene.thumbUrl) return;
          if (event.pointerType !== "touch" && event.pointerType !== "pen") {
            return;
          }

          touchPreviewPressStartedAtRef.current = Date.now();

          schedulePreviewOpen(
            sceneIndex,
            {
              url: scene.thumbUrl,
              isVideo: scene.isVideo,
            },
            PREVIEW_TOUCH_OPEN_DELAY_MS,
            () => {
              suppressNextCardClickRef.current = true;
            },
          );
        }}
        onPointerUp={() => {
          if (canHoverPreview) return;
          const pressStartedAt = touchPreviewPressStartedAtRef.current;
          touchPreviewPressStartedAtRef.current = null;

          if (!scene.thumbUrl || pressStartedAt === null) {
            clearPreviewOpenTimeout();
            return;
          }

          const elapsedMs = Date.now() - pressStartedAt;
          if (
            !hoveredSceneThumb &&
            elapsedMs >= PREVIEW_TOUCH_RELEASE_THRESHOLD_MS
          ) {
            clearPreviewOpenTimeout();
            clearPreviewHideTimeout();
            previewSourceIndexRef.current = sceneIndex;
            setHoveredSceneThumb({
              url: scene.thumbUrl,
              isVideo: scene.isVideo,
            });
            suppressNextCardClickRef.current = true;
            return;
          }

          clearPreviewOpenTimeout();
        }}
        onPointerCancel={() => {
          if (canHoverPreview) return;
          touchPreviewPressStartedAtRef.current = null;
          clearPreviewOpenTimeout();
        }}
        onPointerLeave={() => {
          if (canHoverPreview) return;
          touchPreviewPressStartedAtRef.current = null;
          clearPreviewOpenTimeout();
        }}>
        <div className="scene-thumb-container">
          {scene.isVideo && (
            <div className="video-badge">
              <svg viewBox="0 0 24 24" fill="currentColor">
                <path d="M17 10.5V7c0-.55-.45-1-1-1H4c-.55 0-1 .45-1 1v10c0 .55.45 1 1 1h12c.55 0 1-.45 1-1v-3.5l4 4v-11l-4 4z" />
              </svg>
            </div>
          )}
          {scene.thumbUrl ? (
            scene.isVideo ? (
              <video
                src={scene.thumbUrl}
                className="scene-thumb"
                autoPlay={selectedSceneIndex === sceneIndex}
                loop
                muted
                playsInline
                preload={
                  selectedSceneIndex === sceneIndex ? "metadata" : "none"
                }
              />
            ) : (
              <img
                src={scene.thumbUrl}
                className="scene-thumb"
                alt={scene.name}
                loading="lazy"
                decoding="async"
              />
            )
          ) : (
            <span className="scene-thumb-placeholder">No Preview</span>
          )}
        </div>
        <div
          className="scene-name"
          title={scene.name || `Scene ${sceneIndex + 1}`}>
          {scene.name || `Scene ${sceneIndex + 1}`}
        </div>
      </div>
    );
  };

  const isFolderExpanded = (folderId: string): boolean =>
    hasActiveSceneSearch ? true : (expandedFolderIds[folderId] ?? true);

  const toggleFolderExpanded = (folderId: string) => {
    if (hasActiveSceneSearch) return;
    setExpandedFolderIds((previous) => ({
      ...previous,
      [folderId]: !(previous[folderId] ?? true),
    }));
  };

  const renderFolderNode = (
    folder: FoundryGroupedFolderNode,
    depth: number,
  ) => {
    if (folder.totalSceneCount === 0) return null;
    const expanded = isFolderExpanded(folder.id);

    return (
      <section
        key={folder.id}
        className="scene-folder-section"
        style={{ marginLeft: `${Math.max(0, depth) * 10}px` }}>
        <button
          type="button"
          className="scene-folder-header"
          onClick={() => toggleFolderExpanded(folder.id)}
          aria-expanded={expanded}
          aria-controls={`scene-folder-${folder.id}`}>
          <span className={`scene-folder-caret${expanded ? " expanded" : ""}`}>
            ▸
          </span>
          <span className="scene-folder-name" title={folder.name}>
            {folder.name}
          </span>
          <span className="scene-folder-count">{folder.totalSceneCount}</span>
        </button>
        {expanded && (
          <div
            className="scene-folder-content"
            id={`scene-folder-${folder.id}`}>
            {folder.sceneIndices.length > 0 && (
              <div className="scene-gallery">
                {folder.sceneIndices.map((sceneIndex) =>
                  renderSceneCard(sceneIndex),
                )}
              </div>
            )}
            {folder.children.map((child) => renderFolderNode(child, depth + 1))}
          </div>
        )}
      </section>
    );
  };

  return (
    <Box className={containerClassName} ref={containerRef}>
      {!isGM ? (
        <Typography variant="body2">
          This extension requires GM privileges to use.
        </Typography>
      ) : (
        <>
          <Typography variant="h6" sx={{ fontWeight: 600 }}>
            Scene Importer
          </Typography>

          <Stack className="file-upload" spacing={1}>
            <input
              type="file"
              multiple
              accept=".uvtt,.dd2vtt,.json,.zip,application/json,application/octet-stream,application/zip,image/*,video/*"
              capture={undefined}
              onChange={handleFileSelect}
              ref={fileInputRef}
              className="file-input"
              disabled={isLoading}
            />

            {showUrlInput ? (
              <Stack className="url-upload" spacing={1}>
                <TextField
                  value={moduleUrl}
                  onChange={(e) => setModuleUrl(e.target.value)}
                  placeholder="Enter asset URL (e.g. .uvtt, .zip, image, or video)"
                  size="small"
                  fullWidth
                  disabled={isLoading}
                />
                <Stack className="inline-actions" direction="row" spacing={1}>
                  <Button
                    onClick={handleFetchUrl}
                    disabled={!moduleUrl || isLoading}
                    variant="contained"
                    sx={{ flex: 1 }}>
                    Fetch from URL
                  </Button>
                  <Button
                    onClick={() => setShowUrlInput(false)}
                    disabled={isLoading}
                    variant="outlined">
                    Cancel
                  </Button>
                </Stack>
              </Stack>
            ) : (
              <Button
                onClick={() => setShowUrlInput(true)}
                disabled={isLoading}
                variant="text"
                size="small"
                sx={{ alignSelf: "flex-start", px: 0.5 }}>
                Import from URL instead
              </Button>
            )}

            {manualDownloadUrl && (
              <Box className="options notice-card">
                <Typography variant="subtitle2" sx={{ mb: 1 }}>
                  Manual Download Required
                </Typography>
                <Typography variant="body2" className="notice-text">
                  The host server rigidly blocked our ability to automatically
                  fetch this file. Please download it manually to your system
                  and then upload the resulting file here!
                </Typography>
                <Button
                  href={manualDownloadUrl}
                  target="_blank"
                  rel="noreferrer"
                  variant="contained"
                  fullWidth>
                  Download File Manually
                </Button>
              </Box>
            )}

            {selectedFile && (
              <Box className="selected-file-block">
                <Typography className="selected-file" variant="body2">
                  Selected: {selectedFile.name}
                </Typography>
                <Typography className="file-info" variant="caption">
                  {(isFoundryFormat || !hasImage) &&
                    "No map image found (walls, doors, and lights only)"}
                </Typography>
                {selectedWallDataFile && (
                  <Typography className="file-info" variant="caption">
                    Walls JSON: {selectedWallDataFile.name}
                  </Typography>
                )}
              </Box>
            )}

            {selectedRawFiles.length > 0 && (
              <Box className="selected-file-block">
                <Typography className="selected-file" variant="body2">
                  Selected files: {selectedRawFiles.length}
                </Typography>
                <Typography className="file-info" variant="caption">
                  {selectedRawFiles
                    .slice(0, 3)
                    .map((file) => file.name)
                    .join(", ")}
                  {selectedRawFiles.length > 3 ? "..." : ""}
                </Typography>
              </Box>
            )}

            {selectedPairedImports.length > 0 && (
              <Box className="selected-file-block">
                <Typography className="selected-file" variant="body2">
                  Paired imports: {selectedPairedImports.length}
                </Typography>
                <Typography className="file-info" variant="caption">
                  {selectedPairedImports
                    .slice(0, 3)
                    .map((pairedImport) => pairedImport.name)
                    .join(", ")}
                  {selectedPairedImports.length > 3 ? "..." : ""}
                </Typography>
                <Typography className="file-info" variant="caption">
                  Media and JSON files are matched by their base filename.
                </Typography>
              </Box>
            )}

            {availableScenes.length > 0 && (
              <Box className="scene-selection section-gap">
                <Typography variant="subtitle2" sx={{ mb: 1 }}>
                  {isContextMenuMode || !useMultiSceneSelectionLabel
                    ? `Select Scene (${availableScenes.length} found)`
                    : `Select Maps (${selectedScenes.length}/${availableScenes.length})`}
                </Typography>
                {!isContextMenuMode && availableScenes.length > 1 && (
                  <Typography
                    variant="caption"
                    className="help-text"
                    sx={{ mb: 0.5 }}>
                    {usesTouchSelectionControls
                      ? touchMultiSelectMode
                        ? "Multi-select mode: tap maps to toggle selection."
                        : "Tap a map to select one. Turn on Multi-select mode to pick several maps."
                      : "Click to select one map. Hold Shift to select a range. Hold Cmd/Ctrl and click to toggle selection."}
                  </Typography>
                )}
                {usesTouchSelectionControls && (
                  <Stack
                    direction="row"
                    spacing={1}
                    className="touch-selection-controls"
                    sx={{ mb: 1 }}>
                    <Button
                      size="small"
                      variant={touchMultiSelectMode ? "contained" : "outlined"}
                      onClick={() => {
                        setTouchMultiSelectMode((previous) => {
                          if (previous) {
                            setSelectedSceneIndices([selectedSceneIndex]);
                          }
                          return !previous;
                        });
                      }}>
                      {touchMultiSelectMode
                        ? "Multi-select: On"
                        : "Enable Multi-select"}
                    </Button>
                    {touchMultiSelectMode && (
                      <>
                        <Button
                          size="small"
                          variant="text"
                          onClick={() => {
                            const everyIndex = Array.from(
                              { length: availableScenes.length },
                              (_, sceneIndex) => sceneIndex,
                            );
                            setSelectedSceneIndices(everyIndex);
                          }}>
                          Select All
                        </Button>
                        <Button
                          size="small"
                          variant="text"
                          onClick={() => {
                            setSelectedSceneIndices([selectedSceneIndex]);
                          }}>
                          Keep One
                        </Button>
                      </>
                    )}
                  </Stack>
                )}
                <TextField
                  size="small"
                  fullWidth
                  value={sceneSearchQuery}
                  onChange={(event) => setSceneSearchQuery(event.target.value)}
                  placeholder="Search scenes"
                  className="scene-search-input"
                  sx={{ mb: 1 }}
                  inputProps={{
                    "aria-label": "Search scenes",
                  }}
                />
                <div
                  className="scene-folder-scroll"
                  onClickCapture={() => {
                    if (!canHoverPreview || !hoveredSceneThumb) return;
                    suppressedPreviewCardIndexRef.current =
                      previewSourceIndexRef.current;
                    clearPreviewOpenTimeout();
                    clearPreviewHideTimeout();
                    setHoveredSceneThumb(null);
                  }}
                  onScroll={() => setHoveredSceneThumb(null)}>
                  {filteredGroupedScenes.roots.map((folder) =>
                    renderFolderNode(folder, 0),
                  )}
                  {filteredGroupedScenes.ungroupedSceneIndices.length > 0 && (
                    <section className="scene-folder-section">
                      <button
                        type="button"
                        className="scene-folder-header"
                        onClick={() =>
                          toggleFolderExpanded(UNGROUPED_FOLDER_ID)
                        }
                        aria-expanded={isFolderExpanded(UNGROUPED_FOLDER_ID)}
                        aria-controls="scene-folder-ungrouped">
                        <span
                          className={`scene-folder-caret${isFolderExpanded(UNGROUPED_FOLDER_ID) ? " expanded" : ""}`}>
                          ▸
                        </span>
                        <span className="scene-folder-name">Ungrouped</span>
                        <span className="scene-folder-count">
                          {filteredGroupedScenes.ungroupedSceneIndices.length}
                        </span>
                      </button>
                      {isFolderExpanded(UNGROUPED_FOLDER_ID) && (
                        <div
                          className="scene-folder-content"
                          id="scene-folder-ungrouped">
                          <div className="scene-gallery">
                            {filteredGroupedScenes.ungroupedSceneIndices.map(
                              (sceneIndex) => renderSceneCard(sceneIndex),
                            )}
                          </div>
                        </div>
                      )}
                    </section>
                  )}
                  {visibleSceneCount === 0 && (
                    <Typography
                      variant="caption"
                      className="help-text scene-empty-search">
                      No scenes matched your search.
                    </Typography>
                  )}
                </div>
              </Box>
            )}

            {isContextMenuMode && contextNeedsLogicalMapChoice && (
              <Box className="options notice-card">
                <Typography variant="subtitle2" sx={{ mb: 0.5 }}>
                  Which map is already on the table?
                </Typography>
                <Typography variant="body2" className="notice-text">
                  This Foundry scene contains several maps and the selected OBR
                  map could not be identified safely. Choose the matching map;
                  its composed image layers are handled automatically.
                </Typography>
                <FormControl fullWidth size="small">
                  <InputLabel id="context-logical-map-label">
                    Foundry map
                  </InputLabel>
                  <Select
                    labelId="context-logical-map-label"
                    label="Foundry map"
                    value={contextLogicalMapId}
                    onChange={(event) =>
                      setContextLogicalMapId(event.target.value as string)
                    }
                    disabled={isLoading}>
                    {contextLogicalMapOptions.map((option) => (
                      <MenuItem key={option.id} value={option.id}>
                        <Box
                          sx={{ display: "flex", flexDirection: "column" }}>
                          <Typography variant="body2">
                            {option.label}
                          </Typography>
                          <Typography variant="caption" sx={{ opacity: 0.75 }}>
                            {option.detail}
                          </Typography>
                        </Box>
                      </MenuItem>
                    ))}
                  </Select>
                </FormControl>
              </Box>
            )}

          </Stack>

          {hoveredSceneThumb && (
            <div
              className={`scene-preview-float${canHoverPreview ? " hover-through" : ""}`}
              role="button"
              tabIndex={0}
              onMouseEnter={() => {
                clearPreviewHideTimeout();
              }}
              onMouseLeave={() => {
                hideHoverPreviewSoon();
              }}
              onClick={() => {
                suppressedPreviewCardIndexRef.current =
                  previewSourceIndexRef.current;
                clearPreviewOpenTimeout();
                clearPreviewHideTimeout();
                setHoveredSceneThumb(null);
              }}
              onKeyDown={(event) => {
                if (
                  event.key === "Escape" ||
                  event.key === "Enter" ||
                  event.key === " "
                ) {
                  event.preventDefault();
                  suppressedPreviewCardIndexRef.current =
                    previewSourceIndexRef.current;
                  clearPreviewOpenTimeout();
                  clearPreviewHideTimeout();
                  setHoveredSceneThumb(null);
                }
              }}>
              {hoveredSceneThumb.isVideo ? (
                <video
                  src={hoveredSceneThumb.url}
                  autoPlay
                  loop
                  muted
                  playsInline
                />
              ) : (
                <img src={hoveredSceneThumb.url} alt="Enlarged preview" />
              )}
            </div>
          )}

          {shouldShowImportOptionsPanel && (
            <Box className="options">
              {!isContextMenuMode && hasQuickImportOptions && (
                <Typography variant="subtitle2" sx={{ mb: 1 }}>
                  Import Options
                </Typography>
              )}
              <Stack className="compression-options" spacing={1}>
                {!isContextMenuMode && includeMapImages && hasImage && (
                  <>
                    <FormControl fullWidth size="small">
                      <InputLabel id="compression-mode-label">
                        Compression Mode
                      </InputLabel>
                      <Select
                        labelId="compression-mode-label"
                        label="Compression Mode"
                        value={compressionMode}
                        onChange={(e) =>
                          setCompressionMode(e.target.value as CompressionMode)
                        }
                        disabled={isLoading}>
                        <MenuItem value="none">No Compression</MenuItem>
                        <MenuItem
                          value="standard"
                          disabled={videoCompressionBlocked}>
                          {selectedInputIsVideo
                            ? "Nestling (Max 50MB)"
                            : "Nestling / Fledgeling (Max 25MB)"}
                        </MenuItem>
                        <MenuItem
                          value="high"
                          disabled={videoCompressionBlocked}>
                          {selectedInputIsVideo
                            ? "Fledgeling / Bestling (Max 100MB)"
                            : "Bestling Tier (Max 50MB)"}
                        </MenuItem>
                      </Select>
                    </FormControl>

                    {videoCompressionBlocked &&
                      videoCompressionSupportMessage && (
                        <Typography
                          variant="caption"
                          className="help-text"
                          color="warning.main">
                          {videoCompressionSupportMessage}
                        </Typography>
                      )}

                    <Box className="compression-info">
                      {compressionMode === "none" && (
                        <Typography variant="body2">
                          Uploads the original file without modification. The
                          upload will fail if it exceeds your account's file
                          size limit.
                        </Typography>
                      )}

                      {compressionMode === "standard" && (
                        <Typography variant="body2">
                          {selectedInputIsVideo
                            ? "Compresses the video to a maximum of 50MB to fit Nestling account limits."
                            : "Compresses the image to a maximum of 25MB to fit Nestling and Fledgeling account limits."}
                        </Typography>
                      )}

                      {compressionMode === "high" && (
                        <Typography variant="body2">
                          {selectedInputIsVideo
                            ? "Compresses the video to a maximum of 100MB to fit Fledgeling and Bestling account limits."
                            : "Compresses the image to a maximum of 50MB to fit Bestling account limits."}
                        </Typography>
                      )}
                    </Box>
                  </>
                )}

                <Button
                  onClick={() =>
                    setShowAdvancedOptions((previous) => !previous)
                  }
                  disabled={isLoading}
                  variant="text"
                  size="small"
                  sx={{ alignSelf: "flex-start", px: 0.5 }}>
                  {showAdvancedOptions
                    ? "Hide advanced settings"
                    : "Show advanced settings"}
                </Button>

                {showAdvancedOptions && (
                  <Stack className="advanced-video-options" spacing={1}>
                    {(hasMapWorkflowSources ||
                      hasWallImportSources ||
                      hasDrawingImportSources ||
                      hasLightImportSources) && (
                      <Box className="advanced-option-group">
                        <Typography
                          variant="caption"
                          className="advanced-option-group-heading">
                          Import content
                        </Typography>
                        <Box className="import-options-grid">
                          {!isContextMenuMode && hasMapWorkflowSources && (
                            <FormControlLabel
                              className="import-option-toggle"
                              control={
                                <Checkbox
                                  size="small"
                                  checked={includeMapImages}
                                  onChange={(e) =>
                                    setIncludeMapImages(e.target.checked)
                                  }
                                  disabled={isLoading}
                                />
                              }
                              label="Map image"
                            />
                          )}
                          {hasWallImportSources && (
                            <FormControlLabel
                              className="import-option-toggle"
                              control={
                                <Checkbox
                                  size="small"
                                  checked={includeWallsWithMaps}
                                  onChange={(e) =>
                                    setIncludeWallsWithMaps(e.target.checked)
                                  }
                                  disabled={isLoading}
                                />
                              }
                              label="Walls & doors"
                            />
                          )}
                          {hasDrawingImportSources && (
                            <FormControlLabel
                              className="import-option-toggle"
                              control={
                                <Checkbox
                                  size="small"
                                  checked={includeImportedDrawings}
                                  onChange={(e) =>
                                    setIncludeImportedDrawings(e.target.checked)
                                  }
                                  disabled={isLoading}
                                />
                              }
                              label="Drawings & text"
                            />
                          )}
                          {hasLightImportSources && (
                            <FormControlLabel
                              className="import-option-toggle"
                              control={
                                <Checkbox
                                  size="small"
                                  checked={includeImportedLights}
                                  onChange={(e) =>
                                    setIncludeImportedLights(e.target.checked)
                                  }
                                  disabled={isLoading}
                                />
                              }
                              label="Lights"
                            />
                          )}
                        </Box>
                      </Box>
                    )}

                    {isContextMenuMode && contextHasMultiMapScene && (
                      <Box className="advanced-option-group">
                        <Typography
                          variant="caption"
                          className="advanced-option-group-heading">
                          Context multi-map behavior
                        </Typography>
                        <Stack spacing={0.8}>
                          <FormControl fullWidth size="small">
                            <InputLabel id="context-multi-map-mode-label">
                              Import mode
                            </InputLabel>
                            <Select
                              labelId="context-multi-map-mode-label"
                              label="Import mode"
                              value={contextMultiMapImportMode}
                              onChange={(event) =>
                                setContextMultiMapImportMode(
                                  event.target
                                    .value as ContextMultiMapImportMode,
                                )
                              }
                              disabled={isLoading}>
                              <MenuItem value="selected-only">
                                Selected map only (default)
                              </MenuItem>
                              <MenuItem value="full-rooted">
                                Entire Foundry scene aligned here
                              </MenuItem>
                            </Select>
                          </FormControl>
                          <Typography variant="caption" className="help-text">
                            The default imports only features belonging to the
                            matching map. The entire-scene option preserves all
                            Foundry positions using this map as the alignment
                            root.
                          </Typography>
                        </Stack>
                      </Box>
                    )}

                    {!isContextMenuMode &&
                      (shouldUseMultiMapSceneCreation ||
                        shouldShowPlacementControl ||
                        shouldShowLayoutControls ||
                        (includeMapImages && hasMapWorkflowSources)) && (
                        <Box className="advanced-option-group">
                          <Typography
                            variant="caption"
                            className="advanced-option-group-heading">
                            Map setup
                          </Typography>
                          <Stack spacing={0.8}>
                            {shouldUseMultiMapSceneCreation && (
                              <TextField
                                label="New Scene Name"
                                value={multiSceneName}
                                onChange={(e) =>
                                  setMultiSceneName(e.target.value)
                                }
                                size="small"
                                fullWidth
                                disabled={isLoading}
                              />
                            )}
                            {shouldShowPlacementControl && (
                              <FormControl fullWidth size="small">
                                <InputLabel id="placement-mode-label">
                                  Map Placement
                                </InputLabel>
                                <Select
                                  labelId="placement-mode-label"
                                  label="Map Placement"
                                  value={mapPlacementMode}
                                  onChange={(e) =>
                                    setMapPlacementMode(
                                      e.target.value as MapPlacementMode,
                                    )
                                  }
                                  disabled={isLoading}>
                                  <MenuItem value="RIGHT">
                                    Place right of existing
                                  </MenuItem>
                                  <MenuItem value="BELOW">
                                    Place below existing
                                  </MenuItem>
                                  <MenuItem value="ORIGIN">
                                    Place at origin
                                  </MenuItem>
                                </Select>
                              </FormControl>
                            )}
                            {shouldShowLayoutControls && (
                              <>
                                <FormControl fullWidth size="small">
                                  <InputLabel id="layout-mode-label">
                                    Layout
                                  </InputLabel>
                                  <Select
                                    labelId="layout-mode-label"
                                    label="Layout"
                                    value={layoutMode}
                                    onChange={(e) =>
                                      setLayoutMode(
                                        e.target.value as MapLayoutMode,
                                      )
                                    }
                                    disabled={isLoading}>
                                    <MenuItem value="GRID">
                                      Grid (auto columns)
                                    </MenuItem>
                                    <MenuItem value="ROW">Single row</MenuItem>
                                    <MenuItem value="COLUMN">
                                      Single column
                                    </MenuItem>
                                    <MenuItem value="STACK">
                                      Stacked on top of each other
                                    </MenuItem>
                                  </Select>
                                </FormControl>
                                <TextField
                                  type="number"
                                  label="Minimum Spacing (px, optional)"
                                  value={layoutSpacing}
                                  onChange={(e) =>
                                    setLayoutSpacing(e.target.value)
                                  }
                                  inputProps={{ min: 0, step: 1 }}
                                  placeholder="One grid size"
                                  helperText="Minimum free space between maps. Leave empty to default to one grid square."
                                  size="small"
                                  fullWidth
                                  disabled={isLoading}
                                />
                                <FormControlLabel
                                  control={
                                    <Checkbox
                                      size="small"
                                      checked={snapToGrid}
                                      onChange={(e) =>
                                        setSnapToGrid(e.target.checked)
                                      }
                                      disabled={isLoading}
                                    />
                                  }
                                  label="Snap placement to grid"
                                />
                                <TextField
                                  type="number"
                                  label="Scale (%)"
                                  value={layoutScalePercent}
                                  onChange={(e) =>
                                    setLayoutScalePercent(e.target.value)
                                  }
                                  inputProps={{ min: 10, step: 5 }}
                                  size="small"
                                  fullWidth
                                  disabled={isLoading}
                                />
                              </>
                            )}
                            {includeMapImages && hasMapWorkflowSources && (
                              <FormControlLabel
                                control={
                                  <Checkbox
                                    size="small"
                                    checked={lockImportedMaps}
                                    onChange={(e) =>
                                      setLockImportedMaps(e.target.checked)
                                    }
                                    disabled={isLoading}
                                  />
                                }
                                label="Lock placed maps"
                              />
                            )}
                          </Stack>
                        </Box>
                      )}

                    {hasLightImportSources && includeImportedLights && (
                      <Box className="advanced-option-group">
                        <Typography
                          variant="caption"
                          className="advanced-option-group-heading">
                          Lighting
                        </Typography>
                        <Stack spacing={0.8}>
                          <FormControl fullWidth size="small">
                            <InputLabel id="light-visibility-type-label">
                              Light behavior
                            </InputLabel>
                            <Select
                              labelId="light-visibility-type-label"
                              label="Light behavior"
                              value={importedLightType}
                              renderValue={(value) =>
                                value === "AUTO"
                                  ? "Auto (data, fallback Secondary)"
                                  : value === "PRIMARY"
                                    ? "Primary"
                                    : value === "AUXILIARY"
                                      ? "Auxiliary"
                                      : "Secondary"
                              }
                              onChange={(e) =>
                                setImportedLightType(
                                  e.target.value as
                                    | "AUTO"
                                    | "PRIMARY"
                                    | "SECONDARY"
                                    | "AUXILIARY",
                                )
                              }
                              disabled={isLoading}>
                              <MenuItem value="AUTO">
                                Auto: based on data, fallback Secondary
                              </MenuItem>
                              <MenuItem value="SECONDARY">
                                Secondary: visible in line of sight
                              </MenuItem>
                              <MenuItem value="PRIMARY">
                                Primary: reveals fog on its own
                              </MenuItem>
                              <MenuItem value="AUXILIARY">
                                Auxiliary: won’t activate secondary lights
                              </MenuItem>
                            </Select>
                          </FormControl>
                          <FormControl fullWidth size="small">
                            <InputLabel id="light-shadow-detail-label">
                              Light shadow
                            </InputLabel>
                            <Select
                              labelId="light-shadow-detail-label"
                              label="Light shadow"
                              value={lightShadowDetail}
                              onChange={(e) =>
                                setLightShadowDetail(
                                  e.target.value as "fast" | "obr-default",
                                )
                              }
                              disabled={isLoading}>
                              <MenuItem value="fast">
                                Hard (better performance)
                              </MenuItem>
                              <MenuItem value="obr-default">
                                Soft (OBR default)
                              </MenuItem>
                            </Select>
                          </FormControl>
                          <FormControlLabel
                            control={
                              <Checkbox
                                size="small"
                                checked={useSoftEdgesForLights}
                                onChange={(e) =>
                                  setUseSoftEdgesForLights(e.target.checked)
                                }
                                disabled={isLoading}
                              />
                            }
                            label="Soft light edge"
                          />
                        </Stack>
                      </Box>
                    )}

                    {!isContextMenuMode && includeMapImages && hasImage && (
                      <Box className="advanced-option-group">
                        <Typography
                          variant="caption"
                          className="advanced-option-group-heading">
                          Media
                        </Typography>
                        <Stack spacing={0.8}>
                          <TextField
                            type="number"
                            label="Max resolution (optional)"
                            inputProps={{ min: 0, step: 1 }}
                            value={maxResolutionDimension}
                            onChange={(e) =>
                              setMaxResolutionDimension(e.target.value)
                            }
                            placeholder="e.g. 1920"
                            disabled={isLoading || videoCompressionBlocked}
                            size="small"
                            fullWidth
                          />
                          <Typography variant="caption" className="help-text">
                            Limits the longest side in pixels for both images
                            and videos. Leave empty to keep original resolution.
                          </Typography>
                          {selectedInputIsVideo && (
                            <>
                              <FormControl fullWidth size="small">
                                <InputLabel id="video-codec-label">
                                  Preferred Video Codec
                                </InputLabel>
                                <Select
                                  labelId="video-codec-label"
                                  label="Preferred Video Codec"
                                  value={preferredVideoCodec}
                                  onChange={(e) =>
                                    setPreferredVideoCodec(
                                      e.target.value as VideoCodecPreference,
                                    )
                                  }
                                  disabled={
                                    isLoading || videoCompressionBlocked
                                  }>
                                  <MenuItem value="auto">
                                    Auto (AV1 - H.265 - VP9 - H.264)
                                  </MenuItem>
                                  <MenuItem
                                    value="vp9"
                                    disabled={
                                      !!browserCodecAvailability &&
                                      !browserCodecAvailability.vp9
                                    }>
                                    {browserCodecAvailability &&
                                    !browserCodecAvailability.vp9
                                      ? "VP9/WebM (not available in current browser)"
                                      : "VP9/WebM"}
                                  </MenuItem>
                                  <MenuItem
                                    value="av1"
                                    disabled={
                                      !!browserCodecAvailability &&
                                      !browserCodecAvailability.av1
                                    }>
                                    {browserCodecAvailability &&
                                    !browserCodecAvailability.av1
                                      ? "AV1 (not available in current browser)"
                                      : "AV1 (maximum compression)"}
                                  </MenuItem>
                                  <MenuItem
                                    value="h265"
                                    disabled={
                                      !!browserCodecAvailability &&
                                      !browserCodecAvailability.h265
                                    }>
                                    {browserCodecAvailability &&
                                    !browserCodecAvailability.h265
                                      ? "H.265/HEVC (not available in current browser)"
                                      : "H.265/HEVC (high efficiency)"}
                                  </MenuItem>
                                  <MenuItem
                                    value="h264"
                                    disabled={
                                      !!browserCodecAvailability &&
                                      !browserCodecAvailability.h264
                                    }>
                                    {browserCodecAvailability &&
                                    !browserCodecAvailability.h264
                                      ? "H.264 (not available in current browser)"
                                      : "H.264 (maximum compatibility)"}
                                  </MenuItem>
                                </Select>
                              </FormControl>
                              {browserCodecAvailability && (
                                <Typography
                                  variant="caption"
                                  className="help-text">
                                  Browser codec availability: AV1
                                  {browserCodecAvailability.av1
                                    ? " yes"
                                    : " no"}
                                  , H.265
                                  {browserCodecAvailability.h265
                                    ? " yes"
                                    : " no"}
                                  , VP9
                                  {browserCodecAvailability.vp9
                                    ? " yes"
                                    : " no"}
                                  , H.264
                                  {browserCodecAvailability.h264
                                    ? " yes"
                                    : " no"}
                                </Typography>
                              )}
                              <FormControlLabel
                                control={
                                  <Checkbox
                                    size="small"
                                    checked={removeVideoAudio}
                                    onChange={(e) =>
                                      setRemoveVideoAudio(e.target.checked)
                                    }
                                    disabled={
                                      isLoading || videoCompressionBlocked
                                    }
                                  />
                                }
                                label="Remove audio track"
                              />
                              <FormControlLabel
                                control={
                                  <Checkbox
                                    size="small"
                                    checked={forceVideoTranscode}
                                    onChange={(e) =>
                                      setForceVideoTranscode(e.target.checked)
                                    }
                                    disabled={
                                      isLoading || videoCompressionBlocked
                                    }
                                  />
                                }
                                label="Transcode anyway when already under size limit"
                              />
                            </>
                          )}
                        </Stack>
                      </Box>
                    )}
                  </Stack>
                )}
              </Stack>
            </Box>
          )}

          {uploadProgress !== null && (
            <Box className="compression-progress">
              {mapFileProgress && mapFileProgress.totalFiles > 1 && (
                <Typography
                  className="compression-progress-label"
                  variant="caption">
                  {`File ${mapFileProgress.currentFile} of ${mapFileProgress.totalFiles} (${mapFileProgress.remainingFiles} remaining): ${mapFileProgress.fileName}`}
                </Typography>
              )}
              <Typography
                className="compression-progress-label"
                variant="caption">
                {selectedInputIsVideo
                  ? `${compressionStage ?? "Compressing video"} (${uploadProgress}%)`
                  : (compressionStage ?? "Compressing image…")}
              </Typography>
              <LinearProgress
                variant={selectedInputIsVideo ? "determinate" : "indeterminate"}
                value={selectedInputIsVideo ? uploadProgress : undefined}
                sx={{ height: 6, borderRadius: 999 }}
              />
              <Button
                variant="outlined"
                size="small"
                onClick={() => {
                  compressionAbortRef.current?.abort();
                  setUploadProgress(null);
                  setCompressionStage(null);
                }}>
                Cancel Compression
              </Button>
            </Box>
          )}

          {(pendingMapSelection || mapSelectionToken) &&
            includeMapImages &&
            hasMapWorkflowSources &&
            uploadProgress === null && (
              <Box
                sx={{
                  display: "flex",
                  alignItems: "center",
                  justifyContent: "flex-end",
                  flexWrap: "wrap",
                  gap: 0.5,
                  mb: 0.5,
                }}>
                <Button
                  variant="text"
                  size="small"
                  sx={{ minWidth: "auto", px: 1 }}
                  onClick={() =>
                    runMapWorkflowFromSelectionState({
                      forceSelectionPrompt: true,
                    })
                  }
                  disabled={isLoading || !mapSelectionToken}>
                  Re-select
                </Button>
                <Button
                  variant="text"
                  size="small"
                  sx={{ minWidth: "auto", px: 1 }}
                  onClick={() =>
                    runMapWorkflowFromSelectionState({
                      resetSelectionCache: true,
                    })
                  }
                  disabled={
                    isLoading ||
                    selectedSourceCount === 0 ||
                    (availableScenes.length > 0 && !selectedSceneHasMap)
                  }>
                  Re-upload
                </Button>
                <Button
                  variant="text"
                  color="error"
                  size="small"
                  sx={{ minWidth: "auto", px: 1 }}
                  onClick={resetMapWorkflowState}
                  disabled={isLoading}>
                  Clear
                </Button>
              </Box>
            )}

          <Stack
            className="actions"
            direction={{ xs: "column", sm: "row" }}
            spacing={1}>
            {!isContextMenuMode && uploadProgress === null && (
              <Button
                onClick={handleCreateSceneDestination}
                variant="contained"
                disabled={
                  isLoading || uploadProgress !== null || !canCreateNewScene
                }>
                {pendingMapSelection?.action === "multi-scene"
                  ? "Continue Create New Scene"
                  : "Create New Scene"}
              </Button>
            )}

            {!isContextMenuMode && uploadProgress === null && (
              <Button
                onClick={handleImportToCurrentScene}
                variant="outlined"
                disabled={
                  isLoading ||
                  uploadProgress !== null ||
                  !canImportToCurrentScene
                }>
                {uploadProgress !== null
                  ? `Compressing… ${uploadProgress}%`
                  : isLoading
                    ? "Uploading..."
                    : pendingMapSelection?.action === "add-current" &&
                        includeMapImages &&
                        wantsMapImport
                      ? "Continue Import to Current Scene"
                      : "Import to Current Scene"}
              </Button>
            )}

            {isContextMenuMode && uploadProgress === null && (
              <>
                <Button
                  onClick={handleAddWallsToCurrentScene}
                  variant="contained"
                  fullWidth
                  disabled={
                    (!selectedFile && availableScenes.length === 0) ||
                    isLoading ||
                    (!includeWallsWithMaps &&
                      !includeImportedDrawings &&
                      !includeImportedLights) ||
                    (!!contextFoundryPlan &&
                      contextFoundryPlan.maps.length > 0 &&
                      (!contextAnchorMapId || !resolvedContextLogicalMapId)) ||
                    (availableScenes.length > 0 &&
                      !selectedSceneHasEnabledFogData)
                  }>
                  {isLoading
                    ? "Uploading..."
                    : !!contextFoundryPlan &&
                        contextFoundryPlan.maps.length > 0 &&
                        !contextAnchorMapId
                      ? "Re-open From Target Map"
                    : contextNeedsLogicalMapChoice
                      ? "Choose Matching Map"
                    : !includeWallsWithMaps &&
                        !includeImportedDrawings &&
                        !includeImportedLights
                      ? "Enable Walls/Doors, Drawings, or Lights"
                    : availableScenes.length > 0 &&
                          !selectedSceneHasEnabledFogData
                        ? includeWallsWithMaps &&
                          includeImportedDrawings &&
                          includeImportedLights
                          ? "No Fog Data In Selected Scene"
                          : includeWallsWithMaps && includeImportedDrawings
                            ? "No Walls/Doors/Drawings In Selected Scene"
                            : includeWallsWithMaps && includeImportedLights
                              ? "No Walls/Doors/Lights In Selected Scene"
                              : includeImportedDrawings && includeImportedLights
                                ? "No Drawings/Lights In Selected Scene"
                                : includeWallsWithMaps
                                  ? "No Walls/Doors In Selected Scene"
                                  : includeImportedDrawings
                                    ? "No Drawings In Selected Scene"
                                    : "No Lights In Selected Scene"
                        : contextHasMultiMapScene &&
                            contextMultiMapImportMode === "full-rooted"
                          ? "Import Entire Scene"
                        : "Import to Selected Map"}
                </Button>
              </>
            )}

            {isLoading && uploadProgress === null && (
              <Button
                variant="text"
                color="error"
                size="small"
                onClick={() => {
                  compressionAbortRef.current?.abort();
                  setIsLoading(false);
                  setUploadProgress(null);
                  setCompressionStage(null);
                }}>
                Cancel
              </Button>
            )}
          </Stack>
        </>
      )}
    </Box>
  );
}

export default App;
