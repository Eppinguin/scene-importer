import { useState, useRef, useEffect, useMemo } from "react";
import "./App.css";
import {
  uploadSceneFromVTT,
  uploadMediaSceneWithWallData,
  addItemsFromVTT,
  addItemsFromData,
  extractImageFromZip,
  compositeFoundryFloorArtwork,
  addMapsToCurrentScene,
  addWallsToCurrentSceneWithLayout,
  addFoundryLogicalMapToExistingMap,
  addFoundryFloorFeaturesToExistingMaps,
  findFoundrySceneAnchorOnTable,
  type FoundrySceneAnchorOnTable,
  createSceneWithMultipleMaps,
  createScenesPerSourceScene,
  MapSelectionPendingError,
  type MapWorkflowResult,
  type MapSelectionDecision,
  type MapSelectionReview,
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
import { canContinueMapSelection } from "./mapSelection";
import JSZip from "jszip";
import Box from "@mui/material/Box";
import Chip from "@mui/material/Chip";
import Button from "@mui/material/Button";
import Dialog from "@mui/material/Dialog";
import DialogActions from "@mui/material/DialogActions";
import DialogContent from "@mui/material/DialogContent";
import DialogTitle from "@mui/material/DialogTitle";
import Checkbox from "@mui/material/Checkbox";
import FormControl from "@mui/material/FormControl";
import FormControlLabel from "@mui/material/FormControlLabel";
import FormHelperText from "@mui/material/FormHelperText";
import InputLabel from "@mui/material/InputLabel";
import LinearProgress from "@mui/material/LinearProgress";
import MenuItem from "@mui/material/MenuItem";
import Select from "@mui/material/Select";
import Stack from "@mui/material/Stack";
import TextField from "@mui/material/TextField";
import ToggleButton from "@mui/material/ToggleButton";
import ToggleButtonGroup from "@mui/material/ToggleButtonGroup";
import Typography from "@mui/material/Typography";
import {
  extractScenesFromFoundryZip,
  type FoundryFolderMeta,
  getFoundrySceneMapImagePaths,
  getFoundrySceneMapSources,
  type FoundryMapSourceOptions,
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
  findFoundryMapLayer,
  resolveFoundryMapFootprint,
  type FoundryLogicalMap,
} from "./foundryScenePlan";
import {
  findFoundryLevelViewsForImage,
  getFoundryDocumentLevelIds,
  getFoundryImageStem,
  getFoundryLevelViews,
  pickFoundryLevelViewForImage,
  splitFoundrySceneByLevel,
  type FoundrySceneLevelView,
} from "./foundryLevels";
import { planFoundryFloorArtwork } from "./foundryFloorArtwork";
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

type MediaWallData = {
  wallData: VTTMapData;
  foundryScene?: FoundryVTTData;
  foundryMapIdentity?: FoundryMapIdentity;
};

type PairedImportSelection = MediaWallData & {
  name: string;
  mediaFile: File;
  wallDataFile: File;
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
// Busy states that run inside Owlbear and cannot be cancelled from here.
const UPLOADING_BUSY_LABEL = "Uploading to Owlbear…";
const ADDING_BUSY_LABEL = "Adding to the scene…";
const PREVIEW_TOUCH_OPEN_DELAY_MS = 240;
const PREVIEW_TOUCH_RELEASE_THRESHOLD_MS = 120;

const showMapWorkflowMismatchWarning = async (
  result: MapWorkflowResult,
  options: {
    includeWalls: boolean;
    includeDrawings: boolean;
    includeLights: boolean;
  },
  reason: "not-in-import" | "no-feature-data" = "not-in-import",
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
  const mapCountLabel = unmatchedCount === 1 ? "1 map" : `${unmatchedCount} maps`;

  await OBR.notification.show(
    reason === "not-in-import"
      ? `${mapCountLabel} added without ${skippedFeatureSummary} because ${unmatchedCount === 1 ? "it isn't" : "they aren't"} part of this import: ${preview}${moreSuffix}`
      : `No ${skippedFeatureSummary} found for ${mapCountLabel}: ${preview}${moreSuffix}`,
    "INFO",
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

const getSceneMapImagePaths = (
  sceneData: SceneData,
  options?: FoundryMapSourceOptions,
): string[] => {
  if (!isFoundryVTTData(sceneData)) {
    return [];
  }
  return getFoundrySceneMapImagePaths(sceneData, options);
};

const getSceneMapSources = (
  sceneData: SceneData,
  options?: FoundryMapSourceOptions,
): ReturnType<typeof getFoundrySceneMapSources> => {
  if (!isFoundryVTTData(sceneData)) {
    return [];
  }
  return getFoundrySceneMapSources(sceneData, options);
};

const buildFoundryMapSourceKey = (scene: SceneInfo, mapPath: string, index: number): string => {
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
  return typeof sortValue === "number" && Number.isFinite(sortValue) ? sortValue : 0;
};

const sceneHasWallsOrDoors = (sceneData: SceneData): boolean => {
  if (isFoundryVTTData(sceneData)) {
    return Array.isArray(sceneData.walls) && sceneData.walls.length > 0;
  }

  const vttData = sceneData as Partial<VTTMapData>;
  return (
    (Array.isArray(vttData.line_of_sight) && vttData.line_of_sight.length > 0) ||
    (Array.isArray(vttData.objects_line_of_sight) && vttData.objects_line_of_sight.length > 0) ||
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

const wallDataHasWallsOrDoors = (wallData: CompanionWallData | null): boolean => {
  if (!wallData) return false;
  if (isFoundryVTTData(wallData)) {
    return Array.isArray(wallData.walls) && wallData.walls.length > 0;
  }
  return (
    (Array.isArray(wallData.line_of_sight) && wallData.line_of_sight.length > 0) ||
    (Array.isArray(wallData.objects_line_of_sight) && wallData.objects_line_of_sight.length > 0) ||
    (Array.isArray(wallData.portals) && wallData.portals.length > 0)
  );
};

type FeatureCounts = {
  walls: number;
  doors: number;
  lights: number;
  drawings: number;
};

const EMPTY_FEATURE_COUNTS: FeatureCounts = {
  walls: 0,
  doors: 0,
  lights: 0,
  drawings: 0,
};

const arrayLength = (value: unknown): number => (Array.isArray(value) ? value.length : 0);

const countSceneFeatures = (data: unknown): FeatureCounts => {
  if (!data || typeof data !== "object") return EMPTY_FEATURE_COUNTS;
  if (isFoundryVTTData(data)) {
    const walls = Array.isArray(data.walls) ? data.walls : [];
    const doors = walls.filter((wall) => (wall?.door ?? 0) > 0).length;
    return {
      walls: walls.length - doors,
      doors,
      lights: arrayLength(data.lights),
      drawings: arrayLength(data.drawings),
    };
  }
  const vttData = data as Partial<VTTMapData>;
  return {
    walls: arrayLength(vttData.line_of_sight) + arrayLength(vttData.objects_line_of_sight),
    doors: arrayLength(vttData.portals),
    lights: arrayLength(vttData.lights),
    drawings: arrayLength(vttData.drawings),
  };
};

const sumFeatureCounts = (counts: FeatureCounts[]): FeatureCounts =>
  counts.reduce(
    (total, next) => ({
      walls: total.walls + next.walls,
      doors: total.doors + next.doors,
      lights: total.lights + next.lights,
      drawings: total.drawings + next.drawings,
    }),
    EMPTY_FEATURE_COUNTS,
  );

const COMPRESSION_MODE_STORAGE_KEY = "scene-importer:compression-mode";

const readStoredCompressionMode = (): CompressionMode => {
  try {
    const stored = window.localStorage.getItem(COMPRESSION_MODE_STORAGE_KEY);
    if (stored === "none" || stored === "standard" || stored === "high") {
      return stored;
    }
  } catch {
    // Storage can be unavailable in sandboxed iframes; fall back to the default.
  }
  return "standard";
};

const storeCompressionMode = (mode: CompressionMode) => {
  try {
    window.localStorage.setItem(COMPRESSION_MODE_STORAGE_KEY, mode);
  } catch {
    // Not persisting is fine; the default stays safe for every tier.
  }
};

const pluralize = (count: number, singular: string, plural = `${singular}s`) =>
  `${count} ${count === 1 ? singular : plural}`;

const listNames = (names: string[], limit = 3): string =>
  names.length <= limit
    ? names.join(", ")
    : `${names.slice(0, limit).join(", ")} and ${names.length - limit} more`;

const describeMapPickerStage = (stage: string | null): string | null => {
  if (stage === "Choose map storage location") {
    return "Owlbear asks where to store the maps. After that, its map picker opens: select the maps that were just uploaded.";
  }
  if (stage === "Select uploaded maps") {
    return "Select the maps that were just uploaded in Owlbear's picker, then confirm.";
  }
  return null;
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

const probeBrowserVideoReadability = async (blob: Blob): Promise<VideoReadabilityProbe> => {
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

    timeoutId = window.setTimeout(() => finish({ readable: false, width: 0, height: 0 }), 7000);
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

function ImportToggleChip({
  label,
  checked,
  onToggle,
  disabled,
}: {
  label: string;
  checked: boolean;
  onToggle: (next: boolean) => void;
  disabled?: boolean;
}) {
  return (
    <Chip
      label={label}
      clickable
      size="small"
      color={checked ? "primary" : "default"}
      variant={checked ? "filled" : "outlined"}
      className={`import-chip${checked ? "" : " is-off"}`}
      icon={
        checked ? (
          <svg viewBox="0 0 24 24" fill="none" stroke="currentColor">
            <path
              d="M5 12.5l4.5 4.5L19 7.5"
              strokeWidth="2.6"
              strokeLinecap="round"
              strokeLinejoin="round"
            />
          </svg>
        ) : undefined
      }
      aria-pressed={checked}
      disabled={disabled}
      onClick={() => onToggle(!checked)}
    />
  );
}

function App() {
  const queryParams = new URLSearchParams(window.location.search);
  const isContextMenuMode = queryParams.get("context") === "true";
  const contextAnchorMapId = queryParams.get("anchorMapId")?.trim() || "";
  const contextAnchorMapName = queryParams.get("anchorMapName")?.trim() || "";
  const contextAnchorSceneId = queryParams.get("anchorSceneId")?.trim() || "";
  const contextAnchorLogicalMapId = queryParams.get("anchorLogicalMapId")?.trim() || "";
  const contextAnchorLayerId = queryParams.get("anchorLayerId")?.trim() || "";
  const contextAnchorLevelId = queryParams.get("anchorLevelId")?.trim() || undefined;
  const [selectedFile, setSelectedFile] = useState<File | null>(null);
  const [selectedWallData, setSelectedWallData] = useState<CompanionWallData | null>(null);
  const [selectedRawFiles, setSelectedRawFiles] = useState<File[]>([]);
  const [selectedPairedImports, setSelectedPairedImports] = useState<PairedImportSelection[]>([]);
  const [moduleUrl, setModuleUrl] = useState("");
  const [zipObject, setZipObject] = useState<JSZip | null>(null);
  const [availableScenes, setAvailableScenes] = useState<SceneInfo[]>([]);
  const [availableSceneFolders, setAvailableSceneFolders] = useState<FoundryFolderMeta[]>([]);
  const [selectedSceneIndex, setSelectedSceneIndex] = useState(0);
  const [selectedSceneIndices, setSelectedSceneIndices] = useState<number[]>([]);
  const [sceneSearchQuery, setSceneSearchQuery] = useState("");
  const [expandedFolderIds, setExpandedFolderIds] = useState<Record<string, boolean>>({});
  const [layoutMode, setLayoutMode] = useState<MapLayoutMode>("GRID");
  const [mapPlacementMode, setMapPlacementMode] = useState<MapPlacementMode>("RIGHT");
  const [layoutSpacing, setLayoutSpacing] = useState("");
  const [snapToGrid, setSnapToGrid] = useState(true);
  const [layoutScalePercent, setLayoutScalePercent] = useState("100");
  const [includeMapImages, setIncludeMapImages] = useState(true);
  const [includeWallsWithMaps, setIncludeWallsWithMaps] = useState(true);
  const [includeImportedDrawings, setIncludeImportedDrawings] = useState(true);
  const [includeOverheadImages, setIncludeOverheadImages] = useState(true);
  const [includeImportedLights, setIncludeImportedLights] = useState(true);
  const [importedLightType, setImportedLightType] = useState<
    "AUTO" | "PRIMARY" | "SECONDARY" | "AUXILIARY"
  >("AUTO");
  const [useSoftEdgesForLights, setUseSoftEdgesForLights] = useState(true);
  const [lightShadowDetail, setLightShadowDetail] = useState<"fast" | "obr-default">("fast");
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
  const [mapSelectionToken, setMapSelectionToken] = useState<string | null>(null);
  const [lastMapWorkflowAction, setLastMapWorkflowAction] =
    useState<PendingMapSelectionAction | null>(null);

  const [hoveredSceneThumb, setHoveredSceneThumb] = useState<{
    url: string;
    isVideo?: boolean;
    name?: string;
  } | null>(null);
  const [canHoverPreview, setCanHoverPreview] = useState(false);
  const [touchMultiSelectMode, setTouchMultiSelectMode] = useState(false);
  const [showUrlInput, setShowUrlInput] = useState(false);
  const [manualDownloadUrl, setManualDownloadUrl] = useState<string | null>(null);

  const [hasImage, setHasImage] = useState(false);
  const [selectedFileHasWallsOrDoors, setSelectedFileHasWallsOrDoors] = useState(false);
  const [selectedFileHasDrawings, setSelectedFileHasDrawings] = useState(false);
  const [selectedFileHasLights, setSelectedFileHasLights] = useState(false);
  const [selectedFileFeatureCounts, setSelectedFileFeatureCounts] =
    useState<FeatureCounts>(EMPTY_FEATURE_COUNTS);
  const [zipSourceName, setZipSourceName] = useState<string | null>(null);
  const [busyLabel, setBusyLabel] = useState<string | null>(null);
  const [multiSceneNameEdited, setMultiSceneNameEdited] = useState(false);
  const [multiSceneMode, setMultiSceneMode] = useState<"combine" | "separate">("combine");
  const [floorChoice, setFloorChoice] = useState<{
    title: string;
    views: FoundrySceneLevelView[];
    resolve: (view: FoundrySceneLevelView | null) => void;
  } | null>(null);
  const [selectionReview, setSelectionReview] = useState<{
    review: MapSelectionReview;
    resolve: (decision: MapSelectionDecision) => void;
  } | null>(null);
  const [includeExtraPicks, setIncludeExtraPicks] = useState(false);
  const [compressionMode, setCompressionMode] =
    useState<CompressionMode>(readStoredCompressionMode);
  const [preferredVideoCodec, setPreferredVideoCodec] = useState<VideoCodecPreference>("auto");
  const [browserCodecAvailability, setBrowserCodecAvailability] =
    useState<BrowserVideoCodecAvailability | null>(null);
  const [removeVideoAudio, setRemoveVideoAudio] = useState(false);
  const [forceVideoTranscode, setForceVideoTranscode] = useState(false);
  const [maxResolutionDimension, setMaxResolutionDimension] = useState<string>("");
  const [isVideoCompressionSupported, setIsVideoCompressionSupported] = useState(true);
  const [videoCompressionSupportMessage, setVideoCompressionSupportMessage] = useState<
    string | null
  >(null);

  const [uploadProgress, setUploadProgress] = useState<number | null>(null);
  const [compressionStage, setCompressionStage] = useState<string | null>(null);
  const [mapFileProgress, setMapFileProgress] = useState<MapFileProgress | null>(null);
  const [isLoading, setIsLoading] = useState(false);
  const [theme, setTheme] = useState<Theme | null>(null);
  const [isGM, setIsGM] = useState(false);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const fileLoadTokenRef = useRef(0);
  const selectionReviewCancelledRef = useRef(false);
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
    preview: { url: string; isVideo?: boolean; name?: string },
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
  const selectedContextScene = isContextMenuMode ? availableScenes[selectedSceneIndex] : undefined;
  const contextFoundrySceneData = useMemo(() => {
    if (!isContextMenuMode) return null;
    if (selectedContextScene && isFoundryVTTData(selectedContextScene.data)) {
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
      const normalizedTerms = map.matchTerms.map(normalizeAnchorMatchName).filter(Boolean);
      let matchScore = 0;
      if (normalizedAnchorName) {
        if (normalizedLabel === normalizedAnchorName) matchScore = 5;
        else if (normalizedTerms.includes(normalizedAnchorName)) matchScore = 4;
        else if (
          normalizedTerms.some(
            (term) => term.includes(normalizedAnchorName) || normalizedAnchorName.includes(term),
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
    if (!contextAnchorLayerId || !contextFoundryPlan) return undefined;
    return findFoundryMapLayer(
      contextFoundryPlan.maps,
      contextAnchorLayerId,
      contextAnchorLevelId,
      contextAnchorSceneId === contextFoundryPlan.sceneId ? contextAnchorLogicalMapId : undefined,
    );
  }, [
    contextAnchorLayerId,
    contextAnchorLevelId,
    contextAnchorLogicalMapId,
    contextAnchorSceneId,
    contextFoundryPlan,
  ]);
  const contextRecommendedLogicalMapId = useMemo(() => {
    const options = contextAnchorLevelId
      ? contextLogicalMapOptions.filter(({ map }) => map.levelIds.includes(contextAnchorLevelId))
      : contextLogicalMapOptions;
    if (options.length === 0) return "";
    if (
      contextFoundryPlan &&
      contextAnchorSceneId === contextFoundryPlan.sceneId &&
      options.some((option) => option.id === contextAnchorLogicalMapId)
    ) {
      return contextAnchorLogicalMapId;
    }
    if (contextAnchorLayerMatch) return contextAnchorLayerMatch.map.id;
    if (options.length === 1) {
      return options[0].id;
    }
    const highestScore = Math.max(...options.map((option) => option.matchScore));
    if (highestScore <= 0) return "";
    const bestMatches = options.filter((option) => option.matchScore === highestScore);
    return bestMatches.length === 1 ? bestMatches[0].id : "";
  }, [
    contextAnchorLayerMatch,
    contextAnchorLevelId,
    contextAnchorLogicalMapId,
    contextAnchorSceneId,
    contextFoundryPlan,
    contextLogicalMapOptions,
  ]);
  const resolvedContextLogicalMapId = contextLogicalMapOptions.some(
    (option) => option.id === contextLogicalMapId,
  )
    ? contextLogicalMapId
    : contextRecommendedLogicalMapId;
  const resolvedContextLogicalMap: FoundryLogicalMap | undefined = contextLogicalMapOptions.find(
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
      contextAnchorLayerMatch.map.id === resolvedContextLogicalMap.id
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
  const contextHasMultiMapScene = isContextMenuMode && contextLogicalMapOptions.length > 1;
  const contextNeedsLogicalMapChoice =
    isContextMenuMode && contextLogicalMapOptions.length > 0 && !resolvedContextLogicalMapId;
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
    () => buildFolderTree(availableSceneFolders, sceneGroupingItemsInFoundryOrder),
    [availableSceneFolders, sceneGroupingItemsInFoundryOrder],
  );
  const groupedScenesByFolder = useMemo(
    () => groupScenesByFolder(sceneGroupingItemsInFoundryOrder, foundryFolderTree),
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
    filteredGroupedScenes.roots.reduce((total, folder) => total + folder.totalSceneCount, 0) +
    filteredGroupedScenes.ungroupedSceneIndices.length;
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
    selectedRawFiles.length > 0 || (!!selectedFile && isRawMediaFile(selectedFile));
  const hasPairedMapSources = selectedPairedImports.length > 0;
  const hasEmbeddedMapDataSource =
    availableScenes.length === 0 && !!selectedFile && !isRawMediaFile(selectedFile) && hasImage;
  const selectedArchiveFloors = selectedScenes.map(({ data }) =>
    isFoundryVTTData(data) ? splitFoundrySceneByLevel(data) : [],
  );
  const archiveSourcesByScene = selectedArchiveFloors.map((floors) =>
    floors.flatMap(({ scene }) => getSceneMapSources(scene)),
  );
  const hasArchiveMapSources = archiveSourcesByScene.some((sources) =>
    sources.some((source) => includeOverheadImages || !source.overlay),
  );
  const hasArchiveLightSources =
    availableScenes.length > 0 && selectedScenes.some((scene) => sceneHasLightData(scene.data));
  const hasArchiveDrawingSources =
    availableScenes.length > 0 && selectedScenes.some((scene) => sceneHasDrawingsData(scene.data));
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
    (selection) => Array.isArray(selection.wallData.lights) && selection.wallData.lights.length > 0,
  );
  const hasStandaloneFileLightData =
    !!selectedFile && !isRawMediaFile(selectedFile) && selectedFileHasLights;
  const hasStandaloneFileDrawingData =
    !!selectedFile && !isRawMediaFile(selectedFile) && selectedFileHasDrawings;
  const hasStandaloneFileWallData =
    !!selectedFile && !isRawMediaFile(selectedFile) && selectedFileHasWallsOrDoors;
  const hasLightImportSources =
    hasArchiveLightSources ||
    hasCompanionLightData ||
    hasPairedImportLightData ||
    hasStandaloneFileLightData;
  const hasMapWorkflowSources =
    hasArchiveMapSources || hasRawMediaSources || hasEmbeddedMapDataSource || hasPairedMapSources;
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
    selectedScenes.some((scene) => getSceneMapImagePaths(scene.data).length > 0);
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
  // Floors of a Foundry v14 scene become separate scenes.
  const separateSceneCount = selectedArchiveFloors.reduce(
    (count, floors) => count + floors.length,
    0,
  );
  const selectedArchiveSources = archiveSourcesByScene.flat();
  const selectedArchiveMapSourceCount = selectedArchiveSources.filter(
    (source) => includeOverheadImages || !source.overlay,
  ).length;
  const selectedArchiveOverlayCount = selectedArchiveSources.filter(
    (source) => source.overlay,
  ).length;
  const selectedSourceCount =
    availableScenes.length > 0
      ? Math.max(selectedArchiveMapSourceCount, separateSceneCount)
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
  const wantsFogFeatureImport = wantsWallDoorImport || wantsDrawingImport || wantsLightImport;
  const canImportToCurrentScene = wantsMapImport || wantsFogFeatureImport;
  const canCreateNewScene =
    !isContextMenuMode && selectedSourceCount > 0 && includeMapImages && hasMapWorkflowSources;
  // Foundry maps go through the picker so their placed images can carry source identity.
  const shouldUseMultiMapSceneCreation =
    !isContextMenuMode &&
    includeMapImages &&
    hasMapWorkflowSources &&
    (selectedSourceCount > 1 ||
      hasArchiveMapSources ||
      selectedPairedImports.some(({ foundryMapIdentity }) => !!foundryMapIdentity) ||
      (hasRawMediaSources &&
        isFoundryVTTData(selectedWallData) &&
        getFoundryLevelViews(selectedWallData).length > 0));
  const shouldShowLayoutControls =
    !isContextMenuMode && includeMapImages && hasMapWorkflowSources && selectedSourceCount > 1;
  const shouldShowPlacementControl =
    !isContextMenuMode && includeMapImages && hasMapWorkflowSources;
  const useMultiSceneSelectionLabel = !isContextMenuMode && selectedSceneIndices.length > 1;
  const videoCompressionBlocked = selectedInputIsVideo && !isVideoCompressionSupported;
  const shouldShowImportOptionsPanel = isContextMenuMode
    ? hasWallImportSources || hasDrawingImportSources || hasLightImportSources
    : hasImage || hasWallImportSources || hasDrawingImportSources || hasLightImportSources;
  const hasAdvancedOptionContent =
    hasMapWorkflowSources ||
    hasWallImportSources ||
    hasDrawingImportSources ||
    hasLightImportSources ||
    hasImage;
  const containerClassName = `container ${isContextMenuMode ? "context-mode" : "action-mode"} ${availableScenes.length > 0 ? "has-scenes" : ""}`;
  const hasLoadedSource =
    !!selectedFile ||
    selectedRawFiles.length > 0 ||
    selectedPairedImports.length > 0 ||
    availableScenes.length > 0;
  const loadedSourceLabel =
    availableScenes.length > 0
      ? `${zipSourceName ?? "Module"} · ${pluralize(availableScenes.length, "scene")}`
      : selectedPairedImports.length > 0
        ? `${pluralize(selectedPairedImports.length, "map")} with wall files`
        : selectedRawFiles.length > 0
          ? pluralize(selectedRawFiles.length, "file")
          : (selectedFile?.name ?? null);
  const loadedFeatureCounts =
    availableScenes.length > 0
      ? sumFeatureCounts(selectedScenes.map((scene) => countSceneFeatures(scene.data)))
      : selectedPairedImports.length > 0
        ? sumFeatureCounts(
            selectedPairedImports.map((selection) => countSceneFeatures(selection.wallData)),
          )
        : selectedFile && !isRawMediaFile(selectedFile)
          ? selectedFileFeatureCounts
          : countSceneFeatures(selectedWallData);
  const loadedMapCount = hasMapWorkflowSources ? Math.max(selectedSourceCount, 1) : 0;
  // Overhead images are uploaded like maps but listed under their own chip.
  const mapChipCount = Math.max(
    1,
    loadedMapCount - (includeOverheadImages ? selectedArchiveOverlayCount : 0),
  );
  const wallChipLabel = (() => {
    const { walls, doors } = loadedFeatureCounts;
    if (walls === 0 && doors === 0) return "Walls & doors";
    if (doors === 0) return pluralize(walls, "wall");
    if (walls === 0) return pluralize(doors, "door");
    return `${pluralize(walls, "wall")}, ${pluralize(doors, "door")}`;
  })();
  const nothingEnabledToImport = hasLoadedSource && !wantsMapImport && !wantsFogFeatureImport;
  const offersSceneSplit =
    !isContextMenuMode && availableScenes.length > 0 && separateSceneCount > 1 && includeMapImages;
  const createsSeparateScenes = offersSceneSplit && multiSceneMode === "separate";
  const usesEditableSceneName =
    shouldUseMultiMapSceneCreation &&
    selectedSourceCount > 1 &&
    !createsSeparateScenes &&
    !(availableScenes.length > 0 && selectedScenes.length === 1);
  const createSceneButtonLabel =
    pendingMapSelection?.action === "multi-scene"
      ? "Continue Creating Scene"
      : createsSeparateScenes
        ? `Create ${separateSceneCount} Scenes`
        : usesEditableSceneName
          ? `Create Scene with ${pluralize(loadedMapCount, "Map")}`
          : "Create New Scene";
  const importToCurrentButtonLabel =
    pendingMapSelection?.action === "add-current" && wantsMapImport
      ? "Continue Adding Maps"
      : wantsMapImport
        ? loadedMapCount > 1
          ? `Add ${loadedMapCount} Maps to Current Scene`
          : "Add Map to Current Scene"
        : wantsWallDoorImport
          ? "Add Walls to Current Scene"
          : "Add to Current Scene";
  const mapPickerHint = describeMapPickerStage(compressionStage);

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
              "Compression for this video is not supported by this browser. The original file will be uploaded instead.",
            );
            return;
          }

          const preflight = await preflightVideoCompression(mediaBlob, preflightOptions);
          if (!isMounted) return;
          if (!preflight.supported) {
            setUnsupported(
              preflight.reason
                ? `Compression for this file is not supported by this browser (${preflight.reason}). The original file will be uploaded instead.`
                : "Compression for this file is not supported by this browser. The original file will be uploaded instead.",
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
          "Compression for this video is not supported by this browser. The original file will be uploaded instead.",
        );
      } else {
        const preflight = await preflightVideoCompression(primaryMediaFile, preflightOptions);
        if (!isMounted) return;
        if (!preflight.supported) {
          setUnsupported(
            preflight.reason
              ? `Compression for this file is not supported by this browser (${preflight.reason}). The original file will be uploaded instead.`
              : "Compression for this file is not supported by this browser. The original file will be uploaded instead.",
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
        const nextHeight = Math.max(containerRef.current.offsetHeight, minHeight);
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
    setExpandedFolderIds((previous) => (Object.keys(previous).length > 0 ? {} : previous));
    setAvailableSceneFolders((previous) => (previous.length > 0 ? [] : previous));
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

    const selectedScene = sceneGroupingItems.find((scene) => scene.index === selectedSceneIndex);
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
          previousValue !== undefined ? previousValue : rootFolderIds.has(folderId);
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
      setHasImage(selectedScenes.some((scene) => getSceneMapImagePaths(scene.data).length > 0));
    }
  }, [availableScenes, selectedScenes, selectedRawFiles, selectedPairedImports, hasImage]);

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
    root.style.setProperty("--secondary-contrast", theme.secondary.contrastText);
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

  const handleZipFile = async (
    fileOrBlob: Blob | File,
    sourceName = fileOrBlob instanceof File ? fileOrBlob.name : "module.zip",
  ) => {
    const loadToken = ++fileLoadTokenRef.current;
    const isStale = () => loadToken !== fileLoadTokenRef.current;
    setIsLoading(true);
    setBusyLabel(`Reading ${sourceName}…`);
    try {
      const zip = await JSZip.loadAsync(fileOrBlob);
      if (isStale()) return;
      const { scenes, folders } = await extractScenesFromFoundryZip(
        zip,
        fileOrBlob instanceof File ? fileOrBlob.name : "module",
      );
      if (isStale()) return;
      const sceneList: SceneInfo[] = scenes;

      if (sceneList.length > 0) {
        // Pre-fetch thumbnails as object URLs
        // Extract previews a few at a time; one-by-one is slow on big modules.
        const PREVIEW_CONCURRENCY = 4;
        let nextSceneOffset = 0;
        let loadedPreviewCount = 0;
        setBusyLabel(`Loading scene previews (0/${sceneList.length})…`);
        const loadNextPreview = async (): Promise<void> => {
          while (nextSceneOffset < sceneList.length && !isStale()) {
            const s = sceneList[nextSceneOffset++];
            // V11+ stores thumbnails in assets/scenes/<id>-thumb.webp
            const sceneId = s.data._id || "";
            const v11ThumbPath = sceneId ? `assets/scenes/${sceneId}-thumb.webp` : null;
            const mapPaths = getSceneMapImagePaths(s.data);

            const possiblePaths = [v11ThumbPath, s.data.thumb, ...mapPaths].filter(
              Boolean,
            ) as string[];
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
              console.warn(`Failed to extract any thumbnail or image for scene ${s.name}`);
            }
            loadedPreviewCount++;
            if (!isStale()) {
              setBusyLabel(`Loading scene previews (${loadedPreviewCount}/${sceneList.length})…`);
            }
          }
        };
        await Promise.all(
          Array.from({ length: Math.min(PREVIEW_CONCURRENCY, sceneList.length) }, loadNextPreview),
        );

        if (isStale()) {
          sceneList.forEach((scene) => {
            if (scene.thumbUrl) URL.revokeObjectURL(scene.thumbUrl);
          });
          return;
        }
        setZipObject(zip);
        setZipSourceName(sourceName);
        setAvailableScenes(sceneList);
        setAvailableSceneFolders(folders);
        setSelectedSceneIndex(0);
        setSelectedSceneIndices([0]);
        setSceneSearchQuery("");
        setExpandedFolderIds({});
        setSelectedFile(null);
        setSelectedWallData(null);
        setSelectedRawFiles([]);
        setSelectedPairedImports([]);
        resetMapWorkflowState();
        setSelectedFileHasWallsOrDoors(false);
        setSelectedFileHasDrawings(false);
        setSelectedFileHasLights(false);
        const firstScene = sceneList[0].data;
        setHasImage(getSceneMapImagePaths(firstScene).length > 0);
        setMultiSceneName((sceneList[0].name || "Scene").trim() || "Scene");
        setMultiSceneNameEdited(false);
      } else {
        OBR.notification.show(
          "No Foundry scenes were found in this ZIP. Pick a Foundry module or world ZIP.",
          "WARNING",
        );
        setZipObject(null);
        setZipSourceName(null);
        setAvailableScenes([]);
        setAvailableSceneFolders([]);
        setSelectedSceneIndices([]);
        setSelectedWallData(null);
        setSelectedPairedImports([]);
        resetMapWorkflowState();
        setSelectedFileHasWallsOrDoors(false);
        setSelectedFileHasDrawings(false);
        setSelectedFileHasLights(false);
      }
    } catch (e) {
      if (isStale()) return;
      console.error(e);
      OBR.notification.show(
        "This ZIP could not be read. Check that the download finished and try again.",
        "ERROR",
      );
      setZipObject(null);
      setZipSourceName(null);
      setAvailableScenes([]);
      setAvailableSceneFolders([]);
      setSelectedSceneIndices([]);
      setSelectedWallData(null);
      setSelectedPairedImports([]);
      resetMapWorkflowState();
      setSelectedFileHasWallsOrDoors(false);
      setSelectedFileHasDrawings(false);
      setSelectedFileHasLights(false);
    } finally {
      if (!isStale()) {
        setIsLoading(false);
        setBusyLabel(null);
      }
    }
  };

  const cancelFileLoad = () => {
    fileLoadTokenRef.current++;
    if (fileInputRef.current) fileInputRef.current.value = "";
    setIsLoading(false);
    setBusyLabel(null);
  };

  const normalizeCorsUrl = (url: string): string => {
    if (!url) return url;
    let newUrl = url.trim();

    // Dropbox transformations
    if (newUrl.includes("dropbox.com/s/")) {
      newUrl = newUrl.replace("www.dropbox.com/s/", "dl.dropboxusercontent.com/s/");
      newUrl = newUrl.replace("dropbox.com/s/", "dl.dropboxusercontent.com/s/");
    }
    if (newUrl.includes("dropbox.com/scl/")) {
      newUrl = newUrl.replace("www.dropbox.com/scl/", "dl.dropboxusercontent.com/scl/");
      newUrl = newUrl.replace("dropbox.com/scl/", "dl.dropboxusercontent.com/scl/");
    }

    // GitHub transformations
    if (newUrl.includes("github.com/") && newUrl.includes("/blob/")) {
      newUrl = newUrl.replace("github.com", "raw.githubusercontent.com").replace("/blob/", "/");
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
      setIsLoading(true);
      setBusyLabel("Downloading module ZIP…");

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

      if (!zipRes.ok) throw new Error(`HTTP Error ${zipRes.status} downloading ZIP file.`);

      const zipBlob = await zipRes.blob();
      await handleZipFile(zipBlob, downloadUrl.split("/").pop()?.split("?")[0] || "module.zip");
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
        (Array.isArray((fileData as Partial<VTTMapData>).objects_line_of_sight) &&
          ((fileData as Partial<VTTMapData>).objects_line_of_sight?.length ?? 0) > 0) ||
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
    setHasImage(imageExists);
    setSelectedFileHasWallsOrDoors(fileHasWallsOrDoors);
    setSelectedFileHasDrawings(fileHasDrawings);
    setSelectedFileHasLights(fileHasLights);
    setSelectedFileFeatureCounts(countSceneFeatures(fileData));

    const fileObj =
      originalBlob instanceof File
        ? originalBlob
        : new File([originalBlob], originalName, { type: originalBlob.type });

    setSelectedFile(fileObj);
    setSelectedWallData(foundryFormat ? (fileData as FoundryVTTData) : null);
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
      lowerName.endsWith(".uvtt") ||
      lowerName.endsWith(".dd2vtt") ||
      file.type === "application/json" ||
      file.type === "application/octet-stream"
    );
  };

  const chooseFoundryFloor = async (
    views: FoundrySceneLevelView[],
    title: string,
    confirmPlacement = false,
  ): Promise<FoundrySceneLevelView | null> => {
    if (views.length === 0 || (views.length === 1 && !confirmPlacement)) return views[0] ?? null;
    return new Promise((resolve) => setFloorChoice({ title, views, resolve }));
  };

  const answerFoundryFloorChoice = (choice: FoundrySceneLevelView | null) => {
    floorChoice?.resolve(choice);
    setFloorChoice(null);
  };

  const buildFoundryMediaWallData = (
    { level, scene }: FoundrySceneLevelView,
    imageName?: string,
    fullScene?: FoundryVTTData,
  ): MediaWallData => {
    const sources = getSceneMapSources(scene, { includeOverlays: false });
    const stem = imageName && getFoundryImageStem(imageName);
    const source =
      sources.find((entry) => stem && getFoundryImageStem(entry.path) === stem) ?? sources[0];
    const { x, y, width, height, rotation, mirrorX, mirrorY } = resolveFoundryMapFootprint(
      scene,
      source?.placement,
    );
    const hasFloorFrame = !!level && !!fullScene && width > 0 && height > 0;
    const wallData = convertFoundryToVTTData(scene, {
      origin: { x, y },
      mapSizePixels: { x: width, y: height },
      // Placed floor images use scene coordinates, including when a second tile carries the walls.
      sourceRotation: hasFloorFrame ? undefined : rotation,
    });
    if (!level || !fullScene || width <= 0 || height <= 0) return { wallData };

    const plan = buildFoundryScenePlan(fullScene);
    const layerId = source?.id ?? `level:${level._id}`;
    const logicalMap = findFoundryMapLayer(plan.maps, layerId, level._id)?.map;
    return {
      wallData,
      foundryScene: scene,
      foundryMapIdentity: {
        version: 1,
        sceneId: plan.sceneId,
        logicalMapId: logicalMap?.id ?? `level:${level._id}`,
        layerId,
        levelId: level._id,
        floor: { levelId: level._id, x, y, width, height, rotation, mirrorX, mirrorY },
      },
    };
  };

  const resolveFoundryMediaData = async (
    scene: FoundryVTTData,
    file: File,
  ): Promise<MediaWallData | null> => {
    const views = getFoundryLevelViews(scene);
    if (views.length === 0) return { wallData: convertFoundryToVTTData(scene) };
    const matches = findFoundryLevelViewsForImage(scene, file.name);
    const view =
      pickFoundryLevelViewForImage(scene, file.name) ??
      (await chooseFoundryFloor(
        matches.length > 1 ? matches : views,
        `Choose a Foundry floor for ${file.name}`,
      ));
    return view ? buildFoundryMediaWallData(view, file.name, scene) : null;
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
    const levelPairedJsonFiles = new Set<File>();
    for (const mediaFile of mediaFiles) {
      const stem = normalizeFileStem(mediaFile.name);
      const bucket = jsonBuckets.get(stem);
      const exactMatch = bucket?.[0];
      // A scene JSON can also supply several floors, provided the image name
      // identifies exactly one floor across the batch.
      const inferredMatches = exactMatch
        ? []
        : parsedJsonFiles.flatMap((entry) =>
            isFoundryVTTData(entry.wallData)
              ? findFoundryLevelViewsForImage(entry.wallData, mediaFile.name).map((view) => ({
                  entry,
                  view,
                }))
              : [],
          );
      let levelMatch = inferredMatches.length === 1 ? inferredMatches[0] : undefined;
      if (
        inferredMatches.length > 1 &&
        inferredMatches.every(({ entry }) => entry === inferredMatches[0].entry)
      ) {
        const view = await chooseFoundryFloor(
          inferredMatches.map(({ view }) => view),
          `Choose a Foundry floor for ${mediaFile.name}`,
        );
        levelMatch = inferredMatches.find((match) => match.view === view);
      }
      const match = exactMatch ?? levelMatch?.entry;

      if (!match) {
        unmatchedMediaFiles.push(mediaFile);
        continue;
      }

      const mediaData = isFoundryVTTData(match.wallData)
        ? levelMatch
          ? buildFoundryMediaWallData(levelMatch.view, mediaFile.name, match.wallData)
          : await resolveFoundryMediaData(match.wallData, mediaFile)
        : { wallData: match.wallData };
      if (!mediaData) {
        unmatchedMediaFiles.push(mediaFile);
        continue;
      }

      if (exactMatch) {
        bucket?.shift();
        if (bucket?.length === 0) jsonBuckets.delete(stem);
      }
      if (levelMatch) levelPairedJsonFiles.add(match.file);
      pairedImports.push({
        name: stem || mediaFile.name,
        mediaFile,
        wallDataFile: match.file,
        ...mediaData,
        isVideo:
          mediaFile.type.startsWith("video/") ||
          /\.(mp4|webm|mov|avi|mkv|ogv)$/i.test(mediaFile.name.toLowerCase()),
      });
    }

    const unmatchedJsonFiles = Array.from(jsonBuckets.values())
      .flatMap((bucket) => bucket.map((entry) => entry.file))
      .filter((file) => !levelPairedJsonFiles.has(file));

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

    const lineOfSight = Array.isArray(source.line_of_sight) ? source.line_of_sight : [];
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
    setSelectedWallData(null);
    setSelectedRawFiles([]);
    setSelectedPairedImports([]);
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
    setBusyLabel("Downloading…");
    setManualDownloadUrl(null);
    const fetchToken = fileLoadTokenRef.current;
    try {
      let res;
      const targetUrl = normalizeCorsUrl(moduleUrl);
      try {
        res = await fetch(targetUrl);
        if (fetchToken !== fileLoadTokenRef.current) return;
      } catch {
        setManualDownloadUrl(targetUrl);
        throw new Error(`Failed to fetch (CORS block or invalid URL). Please download manually.`);
      }
      if (!res.ok) throw new Error(`HTTP ${res.status} returned from remote server.`);

      const clonedRes = res.clone();

      // First try to see if it's a ZIP by looking at filename or content-type
      const isZipPath = moduleUrl.toLowerCase().split("?")[0].endsWith(".zip");
      const contentType = res.headers.get("content-type") || "";

      if (isZipPath || contentType.includes("zip") || contentType.includes("octet-stream")) {
        try {
          const zipBlob = await res.blob();
          await handleZipFile(zipBlob, moduleUrl.split("/").pop()?.split("?")[0] || "module.zip");
          if (fileInputRef.current) fileInputRef.current.value = "";
          setShowUrlInput(false);
          return; // Successfully handled as zip
        } catch (e) {
          // Might not actually be a zip, fallback to text parsing if needed
          console.warn("Attempted to parse as zip but failed, falling back to JSON parsing", e);
        }
      }

      const mediaUrlPattern = /\.(png|jpe?g|webp|avif|gif|bmp|mp4|webm|mov|avi|mkv|ogv)(\?.*)?$/i;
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
          setBusyLabel(null);
          return;
        }

        const mediaBlob = await res.blob();
        const fileName = moduleUrl.split("/").pop()?.split("?")[0] || "downloaded.asset";
        const file = new File([mediaBlob], fileName, { type: mediaBlob.type });
        processMediaFile(file);
        if (fileInputRef.current) fileInputRef.current.value = "";
        setShowUrlInput(false);
        setIsLoading(false);
        setBusyLabel(null);
        return;
      }

      // Next, try parsing it as text/json
      const text = await clonedRes.text();
      let fileData;
      try {
        fileData = JSON.parse(text);
      } catch {
        throw new Error("Target file was not a valid ZIP archive or JSON formatted string.");
      }

      const fileName = moduleUrl.split("/").pop()?.split("?")[0] || "downloaded.json";
      const blob = new Blob([text], { type: "application/json" });

      await processJsonData(fileData, fileName, blob);
      if (fileInputRef.current) fileInputRef.current.value = "";
      setShowUrlInput(false);
    } catch (e: unknown) {
      console.error(e);
      const errorMessage = e instanceof Error ? e.message : "Unknown error";
      if (!errorMessage.includes("download manually") && !errorMessage.includes("CORS block")) {
        OBR.notification.show(`${errorMessage}`, "ERROR");
      }
    }
    setIsLoading(false);
    setBusyLabel(null);
  };

  const handleFileSelect = async (event: React.ChangeEvent<HTMLInputElement>) => {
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
      const hasMixedMediaAndJson = mediaFiles.length > 0 && jsonFiles.length > 0;

      if (hasMixedMediaAndJson) {
        try {
          const { pairedImports, unmatchedMediaFiles, unmatchedJsonFiles } =
            await buildPairedImportSelections(files);

          if (pairedImports.length === 0) {
            await OBR.notification.show(
              "No matching pairs found. Give each image or video the same name as its wall file (e.g. cave.png + cave.uvtt).",
              "WARNING",
            );
            if (fileInputRef.current) {
              fileInputRef.current.value = "";
            }
            return;
          }

          if (unmatchedMediaFiles.length > 0 || unmatchedJsonFiles.length > 0) {
            const skippedCount = unmatchedMediaFiles.length + unmatchedJsonFiles.length;
            await OBR.notification.show(
              `${pluralize(skippedCount, "file")} skipped without a confirmed image and wall-data pair.`,
              "WARNING",
            );
          }

          setSelectedPairedImports(pairedImports);
          setSelectedRawFiles([]);
          setSelectedFile(null);
          setSelectedWallData(null);
          setAvailableScenes([]);
          setSelectedSceneIndices([]);
          setZipObject(null);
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
          "Pick several images or videos, or pair each one with a wall file of the same name (e.g. cave.png + cave.uvtt).",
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
      setSelectedWallData(null);
      setAvailableScenes([]);
      setSelectedSceneIndices([]);
      setZipObject(null);
      setHasImage(true);
      setSelectedFileHasWallsOrDoors(false);
      setSelectedFileHasDrawings(false);
      setSelectedFileHasLights(false);
      return;
    }

    const file = files[0];
    if (file) {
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
        fileName.endsWith(".uvtt") || fileName.endsWith(".dd2vtt") || fileName.endsWith(".json");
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
          setIsLoading(false);
          setBusyLabel(null);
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
          setSelectedWallData(null);
          setSelectedPairedImports([]);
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
        setSelectedWallData(null);
        setSelectedPairedImports([]);
        setHasImage(false);
        setSelectedFileHasWallsOrDoors(false);
        setSelectedFileHasDrawings(false);
        setSelectedFileHasLights(false);
      }
    }
  };

  const buildVideoCompressionOptions = (abortSignal?: AbortSignal): VideoCompressionOptions => {
    const parsedMaxDimension = Number(maxResolutionDimension);
    return {
      preferredCodec: preferredVideoCodec,
      keepAudio: !removeVideoAudio,
      forceTranscodeUnderLimit: forceVideoTranscode,
      ...(abortSignal && { abortSignal }),
      ...(Number.isFinite(parsedMaxDimension) &&
        parsedMaxDimension > 0 && { maxDimension: parsedMaxDimension }),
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
        const lastModified = typeof fileLike.lastModified === "number" ? fileLike.lastModified : 0;
        const wallData = source.wallData;
        const wallResolution = wallData?.resolution;

        return [
          index,
          source.name,
          source.sourceKey,
          JSON.stringify(source.foundryMapIdentity),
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

  const buildMapSelectionSettingsFingerprint = (action: PendingMapSelectionAction): string => {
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
    const floorsWithoutMaps = new Set<string>();
    const scenesWithoutMaps = new Set<string>();
    const missingMediaPaths = new Set<string>();
    const mediaBlobByPath = new Map<string, Blob>();

    const archive = zipObject;
    const loadMedia = async (path: string) => {
      const cached = mediaBlobByPath.get(path);
      if (cached) return cached;
      const blob = await extractImageFromZip(archive, path);
      mediaBlobByPath.set(path, blob);
      return blob;
    };

    for (const scene of scenesToImport) {
      const data = scene.data;
      if (!isFoundryVTTData(data)) continue;
      const firstSceneSourceIndex = sources.length;
      const foundryPlan = buildFoundryScenePlan(data);
      const floors = splitFoundrySceneByLevel(data);
      const hasEnabledFeatures = (floor: FoundryVTTData, levelId?: string) => {
        const hasFeatures = (docs: unknown[] | undefined) =>
          Array.isArray(docs) &&
          docs.some(
            (doc) =>
              !!doc &&
              typeof doc === "object" &&
              (!levelId || getFoundryDocumentLevelIds(doc).includes(levelId)),
          );
        return (
          (includeWallsWithMaps && hasFeatures(floor.walls)) ||
          (includeImportedDrawings && hasFeatures(floor.drawings)) ||
          (includeImportedLights && hasFeatures(floor.lights))
        );
      };
      const floorName = (name: string | undefined, id: string) =>
        `${scene.name || "Scene"} · ${name?.trim() || id}`;
      const mappedIds = new Set(floors.map(({ level }) => level?._id));
      for (const { level, scene: floor } of getFoundryLevelViews(data)) {
        if (
          !mappedIds.has(level._id) &&
          hasEnabledFeatures(floor, floors.length ? level._id : undefined)
        ) {
          floorsWithoutMaps.add(floorName(level.name, level._id));
        }
      }
      const allSources = floors.some(({ level }) => level?.visibility?.levels?.length)
        ? getSceneMapSources(data, { includeOverlays: false })
        : [];
      // Each floor keeps its own gameplay features.
      for (const { level, scene: levelScene } of floors) {
        const wallData = convertFoundryToVTTData(levelScene);
        let mapSources = getSceneMapSources(levelScene, {
          includeOverlays: includeOverheadImages,
        });
        const levelName = level ? level.name?.trim() || "Level" : null;
        const sceneName = levelName ? `${scene.name || "Scene"} · ${levelName}` : scene.name;
        const artwork =
          level && planFoundryFloorArtwork(data, allSources, level, levelScene, mapSources);
        let composite: Awaited<ReturnType<typeof compositeFoundryFloorArtwork>> | undefined;
        if (artwork) {
          try {
            composite = await compositeFoundryFloorArtwork(data, artwork.layers, loadMedia);
            const { x, y, width, height } = composite.frame;
            mapSources = [
              { ...artwork.anchor, placement: { x, y, targetWidth: width, targetHeight: height } },
              ...mapSources.filter((source) => source.overlay),
            ];
          } catch (error) {
            console.warn(`Could not composite the background for "${sceneName}".`, error);
            await OBR.notification.show(
              `Could not combine the background images for "${sceneName}". Using the floor's original images.`,
              "WARNING",
            );
          }
        }
        let featuresAttached = false;
        const firstSourceIndex = sources.length;
        for (let index = 0; index < mapSources.length; index++) {
          const mapSource = mapSources[index];
          const mapPath = mapSource.path;
          if (!mapPath) continue;
          try {
            const floorMap = index === 0 ? composite : undefined;
            const mediaBlob = floorMap?.blob ?? (await loadMedia(mapPath));
            const mapName =
              mapSources.length > 1 ? `${sceneName || "Map"} (${index + 1})` : sceneName || "Map";
            const logicalMap = findFoundryMapLayer(foundryPlan.maps, mapSource.id, level?._id)?.map;
            const foundryMapIdentity: FoundryMapIdentity | undefined = logicalMap
              ? {
                  version: 1,
                  sceneId: foundryPlan.sceneId,
                  logicalMapId: logicalMap.id,
                  layerId: mapSource.id,
                  ...(level ? { levelId: level._id } : {}),
                  ...(level && floorMap
                    ? { floor: { levelId: level._id, ...floorMap.frame } }
                    : {}),
                }
              : undefined;
            const carriesFeatures = !featuresAttached && !mapSource.overlay;
            sources.push({
              name: mapName,
              mediaBlob,
              dpi: wallData.resolution.pixels_per_grid,
              // Measure features from the first ground image that was read successfully.
              wallData: carriesFeatures
                ? Number.isFinite(mapSource.placement?.x) && Number.isFinite(mapSource.placement?.y)
                  ? convertFoundryToVTTData(levelScene, {
                      origin: {
                        x: mapSource.placement?.x as number,
                        y: mapSource.placement?.y as number,
                      },
                      mapSizePixels: floorMap
                        ? { x: floorMap.frame.width, y: floorMap.frame.height }
                        : undefined,
                    })
                  : wallData
                : undefined,
              foundryScene: carriesFeatures ? levelScene : undefined,
              sourceKey:
                buildFoundryMapSourceKey(scene, mapPath, index) +
                (level ? `::${level._id}` : "") +
                (floorMap ? "::composite" : ""),
              sourceSceneName: sceneName || "Scene",
              foundryMapIdentity,
              groupKey: level ? `${foundryPlan.sceneId}::level:${level._id}` : undefined,
              mapPlacement: mapSource.placement,
              overlay: mapSource.overlay,
            });
            if (carriesFeatures) featuresAttached = true;
          } catch (error) {
            missingMediaPaths.add(mapPath);
            console.warn(
              `Failed to extract map media "${mapPath}" from scene "${scene.name}".`,
              error,
            );
          }
        }
        if (level && !featuresAttached) {
          // A roof or foreground cannot carry a floor whose ground image failed to load.
          sources.length = firstSourceIndex;
          if (hasEnabledFeatures(levelScene))
            floorsWithoutMaps.add(floorName(level.name, level._id));
        }
      }
      if (createsSeparateScenes && sources.length === firstSceneSourceIndex) {
        scenesWithoutMaps.add(scene.name || "Unnamed Scene");
      }
    }

    if (scenesWithoutMaps.size > 0) {
      await OBR.notification.show(
        `Skipped ${listNames([...scenesWithoutMaps])}: no usable map image in this ZIP.`,
        "WARNING",
      );
    }

    if (floorsWithoutMaps.size > 0) {
      await OBR.notification.show(
        `Skipped features for ${listNames([...floorsWithoutMaps])} because no ground map was available.`,
        "WARNING",
      );
    }
    if (missingMediaPaths.size > 0) {
      await OBR.notification.show(
        `Could not read ${pluralize(missingMediaPaths.size, "image")} from the Foundry archive: ${listNames([...missingMediaPaths])}.`,
        "WARNING",
      );
    }
    return sources;
  };

  const getMediaMapSourceData = ({ wallData, foundryScene, foundryMapIdentity }: MediaWallData) => {
    const floor = foundryMapIdentity?.floor;
    return {
      wallData,
      foundryScene,
      foundryMapIdentity,
      groupKey:
        foundryMapIdentity && floor
          ? `${foundryMapIdentity.sceneId}::level:${floor.levelId}`
          : undefined,
      mapPlacement: floor
        ? {
            x: floor.x,
            y: floor.y,
            targetWidth: floor.width,
            targetHeight: floor.height,
            rotation: floor.rotation,
            scaleX: floor.mirrorX ? -1 : 1,
            scaleY: floor.mirrorY ? -1 : 1,
          }
        : undefined,
    };
  };

  const buildMapImportSources = async (
    archiveScenes = selectedScenes,
  ): Promise<MapImportSource[]> => {
    const sources: MapImportSource[] = [];

    if (selectedPairedImports.length > 0) {
      const floorsWithFeatures = new Set<string>();
      for (const pairedImport of selectedPairedImports) {
        const { groupKey, wallData, ...mapData } = getMediaMapSourceData(pairedImport);
        const carriesFeatures = !groupKey || !floorsWithFeatures.has(groupKey);
        if (groupKey) floorsWithFeatures.add(groupKey);
        sources.push({
          name: pairedImport.name,
          mediaBlob: pairedImport.mediaFile,
          dpi: pairedImport.wallData.resolution.pixels_per_grid,
          ...mapData,
          groupKey,
          wallData: carriesFeatures ? wallData : undefined,
        });
      }

      return sources;
    }

    if (availableScenes.length > 0) {
      return buildArchiveSceneMapImportSources(archiveScenes);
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
      const mediaData = isFoundryVTTData(companionData)
        ? await resolveFoundryMediaData(companionData, file)
        : companionData
          ? { wallData: companionData }
          : undefined;
      if (mediaData === null) continue;

      sources.push({
        name: file.name,
        mediaBlob: file,
        dpi: mediaData?.wallData.resolution?.pixels_per_grid ?? 100,
        ...(mediaData ? getMediaMapSourceData(mediaData) : {}),
      });
    }

    if (sources.length === 0 && selectedFile && !isRawMediaFile(selectedFile) && hasImage) {
      const embeddedMapSource = await buildMapImportSourceFromVTTFile(selectedFile);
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

  // Pauses the import until the GM decides what to do about maps that were
  // left out of (or added to) the selection in Owlbear's map picker.
  const requestSelectionReview = (review: MapSelectionReview) =>
    new Promise<MapSelectionDecision>((resolve) => {
      setIncludeExtraPicks(false);
      setSelectionReview({ review, resolve });
    });

  const answerSelectionReview = (decision: MapSelectionDecision) => {
    selectionReviewCancelledRef.current = decision.action === "cancel";
    selectionReview?.resolve(decision);
    setSelectionReview(null);
  };

  const handleAddMapsToCurrentScene = async (runOptions: MapWorkflowRunOptions = {}) => {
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
        onSelectionReview: requestSelectionReview,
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
          selectionReviewCancelledRef.current
            ? "Import canceled. Your maps are already uploaded; press Continue to pick them again."
            : "No maps were picked. Press Continue to reopen the picker. Your maps are already uploaded.",
          "INFO",
        );
        selectionReviewCancelledRef.current = false;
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

  const handleCreateMultiMapScene = async (runOptions: MapWorkflowRunOptions = {}) => {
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

      const createScenes = createsSeparateScenes
        ? createScenesPerSourceScene
        : createSceneWithMultipleMaps;
      const result = await createScenes(sources, {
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
            : selectedPairedImports.length === 1
              ? selectedPairedImports[0].name
              : selectedRawFiles.length <= 1 && selectedFile && isRawMediaFile(selectedFile)
                ? selectedFile.name.replace(/\.[^/.]+$/, "")
                : multiSceneName,
        selectionToken: activeSelectionToken,
        forceSelectionPrompt: !!runOptions.forceSelectionPrompt,
        onSelectionReview: requestSelectionReview,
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
      await OBR.notification.show(
        createsSeparateScenes ? "Scenes created." : "Multi-map scene created.",
        "SUCCESS",
      );
      await OBR.modal.close("com.eppinguin.scene-importer/modal");
    } catch (error) {
      if (error instanceof MapSelectionPendingError) {
        setMapSelectionToken(error.token);
        setPendingMapSelection({ token: error.token, action: "multi-scene" });
        setLastMapWorkflowAction("multi-scene");
        await OBR.notification.show(
          selectionReviewCancelledRef.current
            ? "Import canceled. Your maps are already uploaded; press Continue to pick them again."
            : "No maps were picked. Press Continue to reopen the picker. Your maps are already uploaded.",
          "INFO",
        );
        selectionReviewCancelledRef.current = false;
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

  const runMapWorkflowFromSelectionState = (runOptions: MapWorkflowRunOptions = {}) => {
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
    if (!selectedFile && availableScenes.length === 0 && selectedPairedImports.length === 0) return;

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
    setCompressionStage(selectedInputIsVideo ? "Preparing video encoder" : "Preparing image");
    await waitForProgressFrame();
    try {
      const abortController = new AbortController();
      compressionAbortRef.current = abortController;
      const videoCompressionOptions = buildVideoCompressionOptions(abortController.signal);
      const fogImportOptions = {
        includeWalls: includeWallsWithMaps,
        includeDrawings: includeImportedDrawings,
        lightOptions: buildLightImportOptions(),
      };

      if (selectedPairedImports.length > 0) {
        const pairedImport = selectedPairedImports[0];
        const uploadName =
          pairedImport.name || pairedImport.mediaFile.name.replace(/\.[^/.]+$/, "");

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
      } else if (selectedFile) {
        const fileToUpload = selectedFile;
        if (selectedWallData) {
          if (!isRawMediaFile(fileToUpload)) {
            throw new Error(
              "When using a wall data JSON companion file, the map file must be an image or video.",
            );
          }

          const mediaData = isFoundryVTTData(selectedWallData)
            ? await resolveFoundryMediaData(selectedWallData, fileToUpload)
            : { wallData: selectedWallData };
          if (!mediaData) return;
          await uploadMediaSceneWithWallData(
            fileToUpload,
            mediaData.wallData,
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
      setBusyLabel(UPLOADING_BUSY_LABEL);

      OBR.modal.close("com.eppinguin.scene-importer/modal");
    } catch (error) {
      console.error("Error creating scene:", error);
      const getErrorMessage = (err: unknown): string => {
        if (err instanceof Error) return err.message;
        if (err && typeof err === "object") {
          const asRecord = err as Record<string, unknown>;
          const nested = asRecord.error as Record<string, unknown> | undefined;
          if (nested && typeof nested.message === "string") return nested.message;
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
      if (errorCode === "VIDEO_COMPRESSION_ABORTED" || lowerMessage.includes("aborted")) {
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
        OBR.notification.show(toNotificationMessage(`${message}${suffix} ${hint}`), "WARNING");
      } else {
        OBR.notification.show(toNotificationMessage(`Failed to create scene: ${message}`), "ERROR");
      }
    } finally {
      compressionAbortRef.current = null;
      setUploadProgress(null);
      setCompressionStage(null);
      setMapFileProgress(null);
      setIsLoading(false);
      setBusyLabel(null);
    }
  };

  const handleAddWallsToCurrentScene = async () => {
    if (!includeWallsWithMaps && !includeImportedDrawings && !includeImportedLights) {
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
      : (selectedWallData ?? availableScenes[selectedSceneIndex]?.data);
    const globalFoundrySceneData =
      !hasMapWorkflowSources && isFoundryVTTData(globalSceneData) ? globalSceneData : null;
    const showUnmatchedFloors = async (floors: string[] = []) => {
      if (floors.length > 0) {
        await OBR.notification.show(
          `Skipped ${listNames(floors)} because each needs a uniquely matching map on the table.`,
          "WARNING",
        );
      }
    };
    let globalFoundryAnchor: FoundrySceneAnchorOnTable | undefined;

    setIsLoading(true);
    setBusyLabel(ADDING_BUSY_LABEL);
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
            scope: contextMultiMapImportMode === "full-rooted" ? "full-scene" : "selected-map",
            includeWalls: includeWallsWithMaps,
            includeDrawings: includeImportedDrawings,
            lightOptions: buildLightImportOptions(),
            anchorLayer: resolvedContextAnchorLayer,
          },
        );
        const importedCount =
          result.wallCount + result.doorCount + result.lightCount + result.drawingItemCount;
        if (importedCount === 0 && !result.unmatchedFloors?.length) {
          await OBR.notification.show(
            `No enabled scene features were found for ${result.logicalMapLabel}.`,
            "INFO",
          );
        } else if (importedCount > 0) {
          const scopeLabel = result.unmatchedFloors?.length
            ? "the matched Foundry floors"
            : contextMultiMapImportMode === "full-rooted"
              ? "the full Foundry scene"
              : result.logicalMapLabel;
          await OBR.notification.show(
            `Imported ${importedCount} scene item(s) from ${scopeLabel}.`,
            "SUCCESS",
          );
        }
        await showUnmatchedFloors(result.unmatchedFloors);
        if (contextMultiMapImportMode === "selected-only" && !result.includedWholeFloor) {
          const unassigned = [
            includeWallsWithMaps && contextFoundryPlan.unassignedWallIndexes.length
              ? pluralize(
                  contextFoundryPlan.unassignedWallIndexes.length,
                  "wall or door",
                  "walls or doors",
                )
              : "",
            includeImportedLights && contextFoundryPlan.unassignedLightIndexes.length
              ? pluralize(contextFoundryPlan.unassignedLightIndexes.length, "light")
              : "",
            includeImportedDrawings && contextFoundryPlan.unassignedDrawingIndexes.length
              ? pluralize(contextFoundryPlan.unassignedDrawingIndexes.length, "drawing")
              : "",
          ].filter(Boolean);
          if (unassigned.length > 0) {
            await OBR.notification.show(
              `Skipped ${unassigned.join(", ")} that could not be assigned to a Foundry map.`,
              "WARNING",
            );
          }
          const ambiguousCount =
            (includeWallsWithMaps ? resolvedContextLogicalMap.ambiguousWallIndexes.length : 0) +
            (includeImportedLights ? resolvedContextLogicalMap.ambiguousLightIndexes.length : 0) +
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
        const featureOptions = {
          includeWalls: includeWallsWithMaps,
          includeDrawings: includeImportedDrawings,
          lightOptions: buildLightImportOptions(),
        };
        const otherScenes: SceneInfo[] = [];
        const unmatchedFloors: string[] = [];
        let floorItemCount = 0;
        for (const scene of selectedScenes) {
          if (!isFoundryVTTData(scene.data) || getFoundryLevelViews(scene.data).length === 0) {
            otherScenes.push(scene);
            continue;
          }
          // Use the placed floor's identity and transform, including the frame of baked artwork.
          const result = await addFoundryFloorFeaturesToExistingMaps(scene.data, featureOptions);
          floorItemCount +=
            result.wallCount + result.doorCount + result.lightCount + result.drawingItemCount;
          unmatchedFloors.push(...result.unmatchedFloors.map((name) => `${scene.name} · ${name}`));
        }
        if (floorItemCount > 0) {
          await OBR.notification.show(
            `Imported ${pluralize(floorItemCount, "scene item")}, aligned to the matched Foundry floors.`,
            "SUCCESS",
          );
        }
        await showUnmatchedFloors(unmatchedFloors);
        if (selectedScenes.length > 0 && otherScenes.length === 0) {
          if (floorItemCount === 0 && unmatchedFloors.length === 0) {
            await OBR.notification.show("No enabled scene features were found.", "INFO");
          }
          return;
        }

        const sources = await buildMapImportSources(otherScenes);
        const result = await addWallsToCurrentSceneWithLayout(sources, {
          ...featureOptions,
          layout: layoutMode,
          spacing: getLayoutSpacing(),
          snapToGrid,
          scale: getLayoutScale(),
          placement: "ORIGIN",
        });

        await showMapWorkflowMismatchWarning(
          result,
          {
            includeWalls: includeWallsWithMaps && hasWallImportSources,
            includeDrawings: includeImportedDrawings && hasDrawingImportSources,
            includeLights: includeImportedLights && hasLightImportSources,
          },
          "no-feature-data",
        );
        await showUnmatchedFloors(result.unmatchedFoundryFloors);

        if (result.wallsAppliedToMapCount === 0 && !result.unmatchedFoundryFloors?.length) {
          await OBR.notification.show(
            "No walls, doors, drawings, or lights were found for the selected maps.",
            "INFO",
          );
        } else if (result.wallsAppliedToMapCount > 0) {
          await OBR.notification.show(
            `Imported walls/doors/drawings/lights for ${result.wallsAppliedToMapCount} map(s).`,
            "SUCCESS",
          );
        }
      } else if (
        globalFoundrySceneData &&
        getFoundryLevelViews(globalFoundrySceneData).length > 0
      ) {
        const result = await addFoundryFloorFeaturesToExistingMaps(globalFoundrySceneData, {
          includeWalls: includeWallsWithMaps,
          includeDrawings: includeImportedDrawings,
          lightOptions: buildLightImportOptions(),
        });
        if (result.matchedFloorCount === 0) {
          const view = await chooseFoundryFloor(
            getFoundryLevelViews(globalFoundrySceneData),
            "No unique matching map. Import at the scene origin?",
            true,
          );
          if (view) {
            await addItemsFromData(buildFoundryMediaWallData(view).wallData, false, {
              includeWalls: includeWallsWithMaps,
              includeDrawings: includeImportedDrawings,
              lightOptions: buildLightImportOptions(),
            });
          }
          return;
        }
        const importedCount =
          result.wallCount + result.doorCount + result.lightCount + result.drawingItemCount;
        if (importedCount > 0 || !result.unmatchedFloors.length) {
          await OBR.notification.show(
            importedCount > 0
              ? `Imported ${importedCount} scene item(s), aligned to the matched floor maps.`
              : "No enabled scene features were found in this scene.",
            importedCount > 0 ? "SUCCESS" : "INFO",
          );
        }
        await showUnmatchedFloors(result.unmatchedFloors);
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
          result.wallCount + result.doorCount + result.lightCount + result.drawingItemCount;
        await OBR.notification.show(
          importedCount === 0
            ? "No enabled scene features were found in this scene."
            : `Imported ${importedCount} scene item(s), aligned to the maps already on the table.`,
          importedCount === 0 ? "INFO" : "SUCCESS",
        );
      } else if (selectedWallData || availableScenes[selectedSceneIndex]) {
        const data = selectedWallData ?? availableScenes[selectedSceneIndex]?.data;
        if (!data) return;
        let wallData: VTTMapData;
        if (isFoundryVTTData(data)) {
          const views = getFoundryLevelViews(data);
          const view = await chooseFoundryFloor(views, "Choose a Foundry floor to import");
          if (views.length > 0 && !view) return;
          wallData = view
            ? buildFoundryMediaWallData(view).wallData
            : convertFoundryToVTTData(data);
        } else {
          wallData = data;
        }
        await addItemsFromData(wallData, isContextMenuMode, {
          includeWalls: includeWallsWithMaps,
          includeDrawings: includeImportedDrawings,
          lightOptions: buildLightImportOptions(),
        });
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
      setBusyLabel(null);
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
      if (!multiSceneNameEdited) {
        setMultiSceneName((selectedScene.name || "Scene").trim() || "Scene");
      }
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
        role="option"
        tabIndex={0}
        aria-selected={isSceneSelected(sceneIndex)}
        aria-label={scene.name || `Scene ${sceneIndex + 1}`}
        onKeyDown={(event) => {
          if (event.key !== "Enter" && event.key !== " ") return;
          event.preventDefault();
          handleSceneCardSelection(
            sceneIndex,
            event.shiftKey,
            event.metaKey || event.ctrlKey || (usesTouchSelectionControls && touchMultiSelectMode),
          );
        }}
        onClick={(event) => {
          if (suppressNextCardClickRef.current) {
            suppressNextCardClickRef.current = false;
            return;
          }

          const isRangeSelect = event.shiftKey;
          const isMultiSelectToggle =
            event.metaKey || event.ctrlKey || (usesTouchSelectionControls && touchMultiSelectMode);

          handleSceneCardSelection(sceneIndex, isRangeSelect, isMultiSelectToggle);
        }}
        onMouseEnter={() => {
          if (!canHoverPreview || !scene.thumbUrl) return;
          if (suppressedPreviewCardIndexRef.current === sceneIndex) return;
          const preview = {
            url: scene.thumbUrl,
            isVideo: scene.isVideo,
            name: scene.name,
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
              name: scene.name,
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
          if (!hoveredSceneThumb && elapsedMs >= PREVIEW_TOUCH_RELEASE_THRESHOLD_MS) {
            clearPreviewOpenTimeout();
            clearPreviewHideTimeout();
            previewSourceIndexRef.current = sceneIndex;
            setHoveredSceneThumb({
              url: scene.thumbUrl,
              isVideo: scene.isVideo,
              name: scene.name,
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
        }}
      >
        <div className="scene-thumb-container">
          {isSceneSelected(sceneIndex) && (
            <div className="scene-selected-badge" aria-hidden="true">
              <svg viewBox="0 0 24 24" fill="none" stroke="currentColor">
                <path
                  d="M5 12.5l4.5 4.5L19 7.5"
                  strokeWidth="3"
                  strokeLinecap="round"
                  strokeLinejoin="round"
                />
              </svg>
            </div>
          )}
          {scene.isVideo && (
            <div className="video-badge" aria-hidden="true">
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
                preload={selectedSceneIndex === sceneIndex ? "metadata" : "none"}
              />
            ) : (
              <img
                src={scene.thumbUrl}
                className="scene-thumb"
                alt=""
                loading="lazy"
                decoding="async"
              />
            )
          ) : (
            <span className="scene-thumb-placeholder" aria-hidden="true">
              No preview
            </span>
          )}
        </div>
        <div
          className="scene-name"
          aria-hidden="true"
          title={scene.name || `Scene ${sceneIndex + 1}`}
        >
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

  const renderFolderNode = (folder: FoundryGroupedFolderNode, depth: number) => {
    if (folder.totalSceneCount === 0) return null;
    const expanded = isFolderExpanded(folder.id);

    return (
      <section
        key={folder.id}
        className="scene-folder-section"
        style={{ marginLeft: `${Math.max(0, depth) * 10}px` }}
      >
        <button
          type="button"
          className="scene-folder-header"
          onClick={() => toggleFolderExpanded(folder.id)}
          aria-expanded={expanded}
          aria-controls={`scene-folder-${folder.id}`}
        >
          <span className={`scene-folder-caret${expanded ? " expanded" : ""}`} aria-hidden="true">
            ▸
          </span>
          <span className="scene-folder-name" title={folder.name}>
            {folder.name}
          </span>
          <span className="scene-folder-count">{folder.totalSceneCount}</span>
        </button>
        {expanded && (
          <div className="scene-folder-content" id={`scene-folder-${folder.id}`}>
            {folder.sceneIndices.length > 0 && (
              <div
                className="scene-gallery"
                role="listbox"
                aria-label={folder.name}
                aria-multiselectable={!isContextMenuMode}
              >
                {folder.sceneIndices.map((sceneIndex) => renderSceneCard(sceneIndex))}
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
        <Typography variant="body2">This extension requires GM privileges to use.</Typography>
      ) : (
        <>
          <Typography variant="h6" sx={{ fontWeight: 600 }}>
            Scene Importer
          </Typography>

          <Stack className="file-upload" spacing={1}>
            <Button
              component="label"
              variant="outlined"
              color={hasLoadedSource ? "inherit" : "primary"}
              className={`file-picker${hasLoadedSource ? " has-file" : ""}`}
              disabled={isLoading}
              fullWidth
            >
              <span className="file-picker-title">
                {loadedSourceLabel ??
                  (isContextMenuMode
                    ? contextAnchorMapName
                      ? `Choose wall data for ${contextAnchorMapName}`
                      : "Choose wall data"
                    : "Choose a file")}
              </span>
              <span className="file-picker-hint">
                {hasLoadedSource
                  ? "Choose a different file"
                  : isContextMenuMode
                    ? ".uvtt, .dd2vtt, Foundry scene JSON, or module ZIP"
                    : "Module ZIP, .uvtt, .dd2vtt, Foundry scene JSON, image, or video"}
              </span>
              <input
                type="file"
                multiple={!isContextMenuMode}
                accept=".uvtt,.dd2vtt,.json,.zip,application/json,application/octet-stream,application/zip,image/*,video/*"
                onChange={handleFileSelect}
                ref={fileInputRef}
                className="visually-hidden-input"
                tabIndex={-1}
                disabled={isLoading}
              />
            </Button>

            {showUrlInput ? (
              <Stack className="url-upload" spacing={1}>
                <TextField
                  value={moduleUrl}
                  onChange={(e) => setModuleUrl(e.target.value)}
                  label="File or module.json URL"
                  placeholder="https://…"
                  size="small"
                  fullWidth
                  disabled={isLoading}
                  onKeyDown={(event) => {
                    if (event.key === "Enter" && moduleUrl && !isLoading) {
                      void handleFetchUrl();
                    }
                  }}
                />
                <Stack className="inline-actions" direction="row" spacing={1}>
                  <Button
                    onClick={handleFetchUrl}
                    disabled={!moduleUrl || isLoading}
                    variant="contained"
                    sx={{ flex: 1 }}
                  >
                    Fetch from URL
                  </Button>
                  <Button
                    onClick={() => setShowUrlInput(false)}
                    disabled={isLoading}
                    variant="outlined"
                  >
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
                sx={{ alignSelf: "flex-start", px: 0.5 }}
              >
                Import from URL instead
              </Button>
            )}

            {manualDownloadUrl && (
              <Box className="options notice-card">
                <Typography variant="subtitle2" sx={{ mb: 1 }}>
                  Download it first
                </Typography>
                <Typography variant="body2" className="notice-text">
                  This server doesn't allow direct imports. Download the file, then choose it above.
                </Typography>
                <Button
                  href={manualDownloadUrl}
                  target="_blank"
                  rel="noreferrer"
                  variant="contained"
                  fullWidth
                >
                  Download File
                </Button>
              </Box>
            )}

            {availableScenes.length > 0 && (
              <Box className="scene-selection section-gap">
                <Box className="scene-selection-header">
                  <Typography variant="subtitle2" id="scene-selection-heading">
                    {isContextMenuMode ? "Choose the scene" : "Choose scenes"}
                    <span className="scene-selection-count">
                      {useMultiSceneSelectionLabel
                        ? `${selectedScenes.length} of ${availableScenes.length} selected`
                        : `${availableScenes.length} found`}
                    </span>
                  </Typography>
                  {!isContextMenuMode &&
                    !usesTouchSelectionControls &&
                    availableScenes.length > 1 && (
                      <Button
                        size="small"
                        variant="text"
                        sx={{ minWidth: "auto", px: 0.75 }}
                        onClick={() =>
                          setSelectedSceneIndices(
                            selectedSceneIndices.length === availableScenes.length
                              ? [selectedSceneIndex]
                              : visibleSceneIndicesInDisplayOrder.length > 0 && hasActiveSceneSearch
                                ? visibleSceneIndicesInDisplayOrder
                                : availableScenes.map((_, index) => index),
                          )
                        }
                      >
                        {selectedSceneIndices.length === availableScenes.length
                          ? "Keep one"
                          : "Select all"}
                      </Button>
                    )}
                </Box>
                {!isContextMenuMode && availableScenes.length > 1 && (
                  <Typography variant="caption" className="help-text" sx={{ mb: 0.5 }}>
                    {usesTouchSelectionControls
                      ? touchMultiSelectMode
                        ? "Tap scenes to add or remove them."
                        : "Tap a scene to pick it. Turn on Multi-select to pick several."
                      : "Shift-click selects a range. Cmd/Ctrl-click adds or removes a scene."}
                  </Typography>
                )}
                {usesTouchSelectionControls && (
                  <Stack
                    direction="row"
                    spacing={1}
                    className="touch-selection-controls"
                    sx={{ mb: 1 }}
                  >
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
                      }}
                    >
                      {touchMultiSelectMode ? "Multi-select: On" : "Enable Multi-select"}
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
                          }}
                        >
                          Select All
                        </Button>
                        <Button
                          size="small"
                          variant="text"
                          onClick={() => {
                            setSelectedSceneIndices([selectedSceneIndex]);
                          }}
                        >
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
                  slotProps={{
                    htmlInput: {
                      "aria-label": "Search scenes",
                    },
                  }}
                />
                <div
                  className="scene-folder-scroll"
                  onClickCapture={() => {
                    if (!canHoverPreview || !hoveredSceneThumb) return;
                    suppressedPreviewCardIndexRef.current = previewSourceIndexRef.current;
                    clearPreviewOpenTimeout();
                    clearPreviewHideTimeout();
                    setHoveredSceneThumb(null);
                  }}
                  onScroll={() => setHoveredSceneThumb(null)}
                >
                  {filteredGroupedScenes.roots.map((folder) => renderFolderNode(folder, 0))}
                  {filteredGroupedScenes.ungroupedSceneIndices.length > 0 && (
                    <section className="scene-folder-section">
                      <button
                        type="button"
                        className="scene-folder-header"
                        onClick={() => toggleFolderExpanded(UNGROUPED_FOLDER_ID)}
                        aria-expanded={isFolderExpanded(UNGROUPED_FOLDER_ID)}
                        aria-controls="scene-folder-ungrouped"
                      >
                        <span
                          className={`scene-folder-caret${isFolderExpanded(UNGROUPED_FOLDER_ID) ? " expanded" : ""}`}
                          aria-hidden="true"
                        >
                          ▸
                        </span>
                        <span className="scene-folder-name">Ungrouped</span>
                        <span className="scene-folder-count">
                          {filteredGroupedScenes.ungroupedSceneIndices.length}
                        </span>
                      </button>
                      {isFolderExpanded(UNGROUPED_FOLDER_ID) && (
                        <div className="scene-folder-content" id="scene-folder-ungrouped">
                          <div
                            className="scene-gallery"
                            role="listbox"
                            aria-label="Ungrouped scenes"
                            aria-multiselectable={!isContextMenuMode}
                          >
                            {filteredGroupedScenes.ungroupedSceneIndices.map((sceneIndex) =>
                              renderSceneCard(sceneIndex),
                            )}
                          </div>
                        </div>
                      )}
                    </section>
                  )}
                  {visibleSceneCount === 0 && (
                    <Typography variant="caption" className="help-text scene-empty-search">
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
                  This Foundry scene contains several maps and the selected OBR map could not be
                  identified safely. Choose the matching map; its composed image layers are handled
                  automatically.
                </Typography>
                <FormControl fullWidth size="small">
                  <InputLabel id="context-logical-map-label">Foundry map</InputLabel>
                  <Select
                    labelId="context-logical-map-label"
                    label="Foundry map"
                    value={contextLogicalMapId}
                    onChange={(event) => setContextLogicalMapId(event.target.value as string)}
                    disabled={isLoading}
                  >
                    {contextLogicalMapOptions.map((option) => (
                      <MenuItem key={option.id} value={option.id}>
                        <Box sx={{ display: "flex", flexDirection: "column" }}>
                          <Typography variant="body2">{option.label}</Typography>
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
                suppressedPreviewCardIndexRef.current = previewSourceIndexRef.current;
                clearPreviewOpenTimeout();
                clearPreviewHideTimeout();
                setHoveredSceneThumb(null);
              }}
              onKeyDown={(event) => {
                if (event.key === "Escape" || event.key === "Enter" || event.key === " ") {
                  event.preventDefault();
                  suppressedPreviewCardIndexRef.current = previewSourceIndexRef.current;
                  clearPreviewOpenTimeout();
                  clearPreviewHideTimeout();
                  setHoveredSceneThumb(null);
                }
              }}
            >
              {hoveredSceneThumb.isVideo ? (
                <video src={hoveredSceneThumb.url} autoPlay loop muted playsInline />
              ) : (
                <img
                  src={hoveredSceneThumb.url}
                  alt={
                    hoveredSceneThumb.name
                      ? `Preview of ${hoveredSceneThumb.name}`
                      : "Scene preview"
                  }
                />
              )}
            </div>
          )}

          {hasLoadedSource && (
            <Box className="import-summary" aria-labelledby="import-summary-heading">
              <Typography
                variant="caption"
                className="import-summary-heading"
                id="import-summary-heading"
              >
                What to import
              </Typography>
              <Box className="import-chips">
                {!isContextMenuMode && hasMapWorkflowSources && (
                  <ImportToggleChip
                    label={mapChipCount > 1 ? `${mapChipCount} maps` : "Map"}
                    checked={includeMapImages}
                    onToggle={setIncludeMapImages}
                    disabled={isLoading}
                  />
                )}
                {!isContextMenuMode && includeMapImages && selectedArchiveOverlayCount > 0 && (
                  <ImportToggleChip
                    label={pluralize(selectedArchiveOverlayCount, "roof/overhead image")}
                    checked={includeOverheadImages}
                    onToggle={setIncludeOverheadImages}
                    disabled={isLoading}
                  />
                )}
                {hasWallImportSources && (
                  <ImportToggleChip
                    label={wallChipLabel}
                    checked={includeWallsWithMaps}
                    onToggle={setIncludeWallsWithMaps}
                    disabled={isLoading}
                  />
                )}
                {hasLightImportSources && (
                  <ImportToggleChip
                    label={
                      loadedFeatureCounts.lights > 0
                        ? pluralize(loadedFeatureCounts.lights, "light")
                        : "Lights"
                    }
                    checked={includeImportedLights}
                    onToggle={setIncludeImportedLights}
                    disabled={isLoading}
                  />
                )}
                {hasDrawingImportSources && (
                  <ImportToggleChip
                    label={
                      loadedFeatureCounts.drawings > 0
                        ? pluralize(loadedFeatureCounts.drawings, "drawing")
                        : "Drawings & text"
                    }
                    checked={includeImportedDrawings}
                    onToggle={setIncludeImportedDrawings}
                    disabled={isLoading}
                  />
                )}
              </Box>
              {!isContextMenuMode && !hasMapWorkflowSources && (
                <Typography variant="caption" className="help-text">
                  No map image in this file. Open the scene that has the map and add the walls
                  there, or right-click the map and choose Import Walls.
                </Typography>
              )}
              {nothingEnabledToImport && (
                <Typography variant="caption" className="help-text">
                  Turn on at least one item to import.
                </Typography>
              )}
            </Box>
          )}

          {shouldShowImportOptionsPanel && (
            <Box className="options">
              <Stack className="compression-options" spacing={1}>
                {!isContextMenuMode && includeMapImages && hasImage && (
                  <>
                    <FormControl fullWidth size="small">
                      <InputLabel id="compression-mode-label">Your Owlbear plan</InputLabel>
                      <Select
                        labelId="compression-mode-label"
                        label="Your Owlbear plan"
                        value={compressionMode}
                        onChange={(e) => {
                          const nextMode = e.target.value as CompressionMode;
                          setCompressionMode(nextMode);
                          storeCompressionMode(nextMode);
                        }}
                        disabled={isLoading}
                      >
                        <MenuItem value="standard" disabled={videoCompressionBlocked}>
                          {selectedInputIsVideo
                            ? "Nestling · fit to 50 MB"
                            : "Nestling or Fledgling · fit to 25 MB"}
                        </MenuItem>
                        <MenuItem value="high" disabled={videoCompressionBlocked}>
                          {selectedInputIsVideo
                            ? "Fledgling or Bestling · fit to 100 MB"
                            : "Bestling · fit to 50 MB"}
                        </MenuItem>
                        <MenuItem value="none">Don't compress</MenuItem>
                      </Select>
                      <FormHelperText sx={{ mx: 0.5 }}>
                        {videoCompressionBlocked && videoCompressionSupportMessage
                          ? videoCompressionSupportMessage
                          : compressionMode === "none"
                            ? "Uploads the original. Owlbear rejects files over your plan's limit."
                            : "Files are only compressed as much as your plan's limit requires."}
                      </FormHelperText>
                    </FormControl>
                  </>
                )}

                {offersSceneSplit && (
                  <FormControl>
                    <ToggleButtonGroup
                      exclusive
                      fullWidth
                      size="small"
                      value={createsSeparateScenes ? "separate" : "combine"}
                      onChange={(_, next) => {
                        if (next) setMultiSceneMode(next);
                      }}
                      aria-label="How to create scenes"
                      disabled={isLoading}
                    >
                      <ToggleButton value="combine">One combined scene</ToggleButton>
                      <ToggleButton value="separate">One scene each</ToggleButton>
                    </ToggleButtonGroup>
                    <FormHelperText sx={{ mx: 0.5 }}>
                      {!createsSeparateScenes
                        ? "Puts every selected map side by side in one scene."
                        : `Creates ${separateSceneCount} scenes. Owlbear will ask you to pick the uploaded maps.`}
                    </FormHelperText>
                  </FormControl>
                )}

                {usesEditableSceneName && (
                  <TextField
                    label="New scene name"
                    value={multiSceneName}
                    onChange={(e) => {
                      setMultiSceneName(e.target.value);
                      setMultiSceneNameEdited(true);
                    }}
                    helperText={`All ${pluralize(loadedMapCount, "map")} go into this one scene.`}
                    size="small"
                    fullWidth
                    disabled={isLoading}
                  />
                )}

                <Button
                  onClick={() => setShowAdvancedOptions((previous) => !previous)}
                  disabled={isLoading}
                  variant="text"
                  size="small"
                  aria-expanded={showAdvancedOptions}
                  sx={{ alignSelf: "flex-start", px: 0.5 }}
                >
                  {showAdvancedOptions ? "Hide advanced settings" : "Show advanced settings"}
                </Button>

                {showAdvancedOptions && (
                  <Stack className="advanced-video-options" spacing={1}>
                    {isContextMenuMode && contextHasMultiMapScene && (
                      <Box className="advanced-option-group">
                        <Typography variant="caption" className="advanced-option-group-heading">
                          Context multi-map behavior
                        </Typography>
                        <Stack spacing={0.8}>
                          <FormControl fullWidth size="small">
                            <InputLabel id="context-multi-map-mode-label">Import mode</InputLabel>
                            <Select
                              labelId="context-multi-map-mode-label"
                              label="Import mode"
                              value={contextMultiMapImportMode}
                              onChange={(event) =>
                                setContextMultiMapImportMode(
                                  event.target.value as ContextMultiMapImportMode,
                                )
                              }
                              disabled={isLoading}
                            >
                              <MenuItem value="selected-only">Selected map only (default)</MenuItem>
                              <MenuItem value="full-rooted">Entire Foundry scene</MenuItem>
                            </Select>
                          </FormControl>
                          <Typography variant="caption" className="help-text">
                            The default imports features for the matching map. For scenes with
                            several floors, the entire-scene option aligns each floor to its
                            matching map. Other scenes use this map for alignment.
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
                          <Typography variant="caption" className="advanced-option-group-heading">
                            Map setup
                          </Typography>
                          <Stack spacing={0.8}>
                            {shouldShowPlacementControl && (
                              <FormControl fullWidth size="small">
                                <InputLabel id="placement-mode-label">
                                  When adding to the current scene
                                </InputLabel>
                                <Select
                                  labelId="placement-mode-label"
                                  label="When adding to the current scene"
                                  value={mapPlacementMode}
                                  onChange={(e) =>
                                    setMapPlacementMode(e.target.value as MapPlacementMode)
                                  }
                                  disabled={isLoading}
                                >
                                  <MenuItem value="RIGHT">Place right of existing</MenuItem>
                                  <MenuItem value="BELOW">Place below existing</MenuItem>
                                  <MenuItem value="ORIGIN">Place at origin</MenuItem>
                                </Select>
                              </FormControl>
                            )}
                            {shouldShowLayoutControls && (
                              <>
                                <FormControl fullWidth size="small">
                                  <InputLabel id="layout-mode-label">Layout</InputLabel>
                                  <Select
                                    labelId="layout-mode-label"
                                    label="Layout"
                                    value={layoutMode}
                                    onChange={(e) => setLayoutMode(e.target.value as MapLayoutMode)}
                                    disabled={isLoading}
                                  >
                                    <MenuItem value="GRID">Grid (auto columns)</MenuItem>
                                    <MenuItem value="ROW">Single row</MenuItem>
                                    <MenuItem value="COLUMN">Single column</MenuItem>
                                    <MenuItem value="STACK">Stacked on top of each other</MenuItem>
                                  </Select>
                                </FormControl>
                                <TextField
                                  type="number"
                                  label="Minimum Spacing (px, optional)"
                                  value={layoutSpacing}
                                  onChange={(e) => setLayoutSpacing(e.target.value)}
                                  slotProps={{ htmlInput: { min: 0, step: 1 } }}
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
                                      onChange={(e) => setSnapToGrid(e.target.checked)}
                                      disabled={isLoading}
                                    />
                                  }
                                  label="Snap placement to grid"
                                />
                                <TextField
                                  type="number"
                                  label="Scale (%)"
                                  value={layoutScalePercent}
                                  onChange={(e) => setLayoutScalePercent(e.target.value)}
                                  slotProps={{ htmlInput: { min: 10, step: 5 } }}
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
                                    onChange={(e) => setLockImportedMaps(e.target.checked)}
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
                        <Typography variant="caption" className="advanced-option-group-heading">
                          Lighting
                        </Typography>
                        <Stack spacing={0.8}>
                          <FormControl fullWidth size="small">
                            <InputLabel id="light-visibility-type-label">Light behavior</InputLabel>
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
                                  e.target.value as "AUTO" | "PRIMARY" | "SECONDARY" | "AUXILIARY",
                                )
                              }
                              disabled={isLoading}
                            >
                              <MenuItem value="AUTO">
                                Auto: based on data, fallback Secondary
                              </MenuItem>
                              <MenuItem value="SECONDARY">
                                Secondary: visible in line of sight
                              </MenuItem>
                              <MenuItem value="PRIMARY">Primary: reveals fog on its own</MenuItem>
                              <MenuItem value="AUXILIARY">
                                Auxiliary: won’t activate secondary lights
                              </MenuItem>
                            </Select>
                          </FormControl>
                          <FormControl fullWidth size="small">
                            <InputLabel id="light-shadow-detail-label">Light shadow</InputLabel>
                            <Select
                              labelId="light-shadow-detail-label"
                              label="Light shadow"
                              value={lightShadowDetail}
                              onChange={(e) =>
                                setLightShadowDetail(e.target.value as "fast" | "obr-default")
                              }
                              disabled={isLoading}
                            >
                              <MenuItem value="fast">Hard (better performance)</MenuItem>
                              <MenuItem value="obr-default">Soft (OBR default)</MenuItem>
                            </Select>
                          </FormControl>
                          <FormControlLabel
                            control={
                              <Checkbox
                                size="small"
                                checked={useSoftEdgesForLights}
                                onChange={(e) => setUseSoftEdgesForLights(e.target.checked)}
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
                        <Typography variant="caption" className="advanced-option-group-heading">
                          Media
                        </Typography>
                        <Stack spacing={0.8}>
                          <TextField
                            type="number"
                            label="Max resolution (optional)"
                            slotProps={{ htmlInput: { min: 0, step: 1 } }}
                            value={maxResolutionDimension}
                            onChange={(e) => setMaxResolutionDimension(e.target.value)}
                            placeholder="e.g. 1920"
                            disabled={isLoading || videoCompressionBlocked}
                            size="small"
                            fullWidth
                          />
                          <Typography variant="caption" className="help-text">
                            Limits the longest side in pixels for both images and videos. Leave
                            empty to keep original resolution.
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
                                    setPreferredVideoCodec(e.target.value as VideoCodecPreference)
                                  }
                                  disabled={isLoading || videoCompressionBlocked}
                                >
                                  <MenuItem value="auto">Auto (AV1 - H.265 - VP9 - H.264)</MenuItem>
                                  <MenuItem
                                    value="vp9"
                                    disabled={
                                      !!browserCodecAvailability && !browserCodecAvailability.vp9
                                    }
                                  >
                                    {browserCodecAvailability && !browserCodecAvailability.vp9
                                      ? "VP9/WebM (not available in current browser)"
                                      : "VP9/WebM"}
                                  </MenuItem>
                                  <MenuItem
                                    value="av1"
                                    disabled={
                                      !!browserCodecAvailability && !browserCodecAvailability.av1
                                    }
                                  >
                                    {browserCodecAvailability && !browserCodecAvailability.av1
                                      ? "AV1 (not available in current browser)"
                                      : "AV1 (maximum compression)"}
                                  </MenuItem>
                                  <MenuItem
                                    value="h265"
                                    disabled={
                                      !!browserCodecAvailability && !browserCodecAvailability.h265
                                    }
                                  >
                                    {browserCodecAvailability && !browserCodecAvailability.h265
                                      ? "H.265/HEVC (not available in current browser)"
                                      : "H.265/HEVC (high efficiency)"}
                                  </MenuItem>
                                  <MenuItem
                                    value="h264"
                                    disabled={
                                      !!browserCodecAvailability && !browserCodecAvailability.h264
                                    }
                                  >
                                    {browserCodecAvailability && !browserCodecAvailability.h264
                                      ? "H.264 (not available in current browser)"
                                      : "H.264 (maximum compatibility)"}
                                  </MenuItem>
                                </Select>
                              </FormControl>
                              {browserCodecAvailability && (
                                <Typography variant="caption" className="help-text">
                                  Browser codec availability: AV1
                                  {browserCodecAvailability.av1 ? " yes" : " no"}, H.265
                                  {browserCodecAvailability.h265 ? " yes" : " no"}, VP9
                                  {browserCodecAvailability.vp9 ? " yes" : " no"}, H.264
                                  {browserCodecAvailability.h264 ? " yes" : " no"}
                                </Typography>
                              )}
                              <FormControlLabel
                                control={
                                  <Checkbox
                                    size="small"
                                    checked={removeVideoAudio}
                                    onChange={(e) => setRemoveVideoAudio(e.target.checked)}
                                    disabled={isLoading || videoCompressionBlocked}
                                  />
                                }
                                label="Remove audio track"
                              />
                              <FormControlLabel
                                control={
                                  <Checkbox
                                    size="small"
                                    checked={forceVideoTranscode}
                                    onChange={(e) => setForceVideoTranscode(e.target.checked)}
                                    disabled={isLoading || videoCompressionBlocked}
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

          <Dialog open={!!floorChoice} onClose={() => answerFoundryFloorChoice(null)}>
            <DialogTitle>{floorChoice?.title}</DialogTitle>
            <DialogContent>
              <Stack spacing={1}>
                {floorChoice?.views.map((view) => (
                  <Button
                    key={view.level?._id}
                    variant="outlined"
                    onClick={() => answerFoundryFloorChoice(view)}
                  >
                    {view.level?.name?.trim() || view.level?._id}
                  </Button>
                ))}
              </Stack>
            </DialogContent>
            <DialogActions>
              <Button onClick={() => answerFoundryFloorChoice(null)}>Cancel</Button>
            </DialogActions>
          </Dialog>

          {selectionReview && (
            <Box
              className="options notice-card"
              role="alertdialog"
              aria-labelledby="selection-review-title"
            >
              <Typography variant="subtitle2" sx={{ mb: 0.5 }} id="selection-review-title">
                {selectionReview.review.missing.length > 0
                  ? `${pluralize(selectionReview.review.missing.length, "map")} ${selectionReview.review.missing.length === 1 ? "wasn't" : "weren't"} picked`
                  : `${pluralize(selectionReview.review.extra.length, "picked image")} ${selectionReview.review.extra.length === 1 ? "isn't" : "aren't"} part of this import`}
              </Typography>
              {selectionReview.review.missing.length > 0 && (
                <Typography variant="body2" className="notice-text" sx={{ mb: 0.75 }}>
                  {listNames(selectionReview.review.missing.map((entry) => entry.name))}.{" "}
                  {[
                    selectionReview.review.scenesLeftOut.length > 0 &&
                      `Without them, ${listNames(selectionReview.review.scenesLeftOut)} won't be imported.`,
                    selectionReview.review.featuresDropped.length > 0 &&
                      `Walls and lights from ${listNames(selectionReview.review.featuresDropped)} won't be imported.`,
                  ]
                    .filter(Boolean)
                    .join(" ") || "Their walls and lights are kept either way."}
                </Typography>
              )}
              {selectionReview.review.extra.length > 0 && (
                <>
                  <Typography variant="body2" className="notice-text" sx={{ mb: 0.25 }}>
                    {selectionReview.review.missing.length > 0
                      ? "Also picked, but not part of this import: "
                      : ""}
                    {listNames(selectionReview.review.extra.map((entry) => entry.name))}.
                  </Typography>
                  <FormControlLabel
                    sx={{ mb: 0.5 }}
                    control={
                      <Checkbox
                        size="small"
                        checked={includeExtraPicks}
                        onChange={(event) => setIncludeExtraPicks(event.target.checked)}
                      />
                    }
                    label={
                      selectionReview.review.extra.length === 1
                        ? "Add it anyway, without walls"
                        : "Add them anyway, without walls"
                    }
                  />
                </>
              )}
              <Stack spacing={1}>
                {selectionReview.review.missing.length > 0 && (
                  <Button
                    variant="contained"
                    onClick={() => answerSelectionReview({ action: "pick-missing" })}
                  >
                    Pick Missing Maps
                  </Button>
                )}
                <Button
                  variant={selectionReview.review.missing.length > 0 ? "outlined" : "contained"}
                  disabled={!canContinueMapSelection(selectionReview.review, includeExtraPicks)}
                  onClick={() =>
                    answerSelectionReview({
                      action: "continue",
                      includeExtra: includeExtraPicks,
                    })
                  }
                >
                  {selectionReview.review.missing.length > 0 ? "Continue Without Them" : "Continue"}
                </Button>
                <Button
                  variant="text"
                  color="inherit"
                  size="small"
                  sx={{ alignSelf: "flex-start" }}
                  onClick={() => answerSelectionReview({ action: "cancel" })}
                >
                  Cancel
                </Button>
              </Stack>
            </Box>
          )}

          {uploadProgress !== null && !selectionReview && (
            <Box className="compression-progress" role="status">
              {mapFileProgress && mapFileProgress.totalFiles > 1 && (
                <Typography className="compression-progress-label" variant="caption">
                  {`File ${mapFileProgress.currentFile} of ${mapFileProgress.totalFiles} (${mapFileProgress.remainingFiles} remaining): ${mapFileProgress.fileName}`}
                </Typography>
              )}
              <Typography className="compression-progress-label" variant="caption">
                {selectedInputIsVideo
                  ? `${compressionStage ?? "Compressing video"} (${uploadProgress}%)`
                  : (compressionStage ?? "Compressing image…")}
              </Typography>
              <LinearProgress
                variant={selectedInputIsVideo ? "determinate" : "indeterminate"}
                value={selectedInputIsVideo ? uploadProgress : undefined}
                aria-label={compressionStage ?? "Compressing"}
                sx={{ height: 6, borderRadius: 999 }}
              />
              {mapPickerHint && (
                <Typography variant="caption" className="help-text">
                  {mapPickerHint}
                </Typography>
              )}
              <Button
                variant="outlined"
                size="small"
                onClick={() => {
                  compressionAbortRef.current?.abort();
                  setUploadProgress(null);
                  setCompressionStage(null);
                }}
              >
                Cancel Compression
              </Button>
            </Box>
          )}

          {(pendingMapSelection || mapSelectionToken) &&
            includeMapImages &&
            hasMapWorkflowSources &&
            uploadProgress === null && (
              <Box className="reupload-row">
                <Typography variant="caption" className="help-text">
                  These maps are already uploaded.
                </Typography>
                <Box className="reupload-actions">
                  <Button
                    variant="text"
                    size="small"
                    sx={{ minWidth: "auto", px: 1 }}
                    onClick={() =>
                      runMapWorkflowFromSelectionState({
                        forceSelectionPrompt: true,
                      })
                    }
                    disabled={isLoading || !mapSelectionToken}
                  >
                    Pick again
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
                    }
                  >
                    Upload again
                  </Button>
                  <Button
                    variant="text"
                    color="inherit"
                    size="small"
                    sx={{ minWidth: "auto", px: 1 }}
                    onClick={resetMapWorkflowState}
                    disabled={isLoading}
                  >
                    Forget
                  </Button>
                </Box>
              </Box>
            )}

          {isLoading && uploadProgress === null && (
            <Box className="busy-status" role="status">
              <Typography className="compression-progress-label" variant="caption">
                {busyLabel ?? "Preparing…"}
              </Typography>
              <LinearProgress
                aria-label={busyLabel ?? "Preparing"}
                sx={{ height: 4, borderRadius: 999 }}
              />
              {busyLabel !== UPLOADING_BUSY_LABEL && busyLabel !== ADDING_BUSY_LABEL && (
                <Button
                  variant="text"
                  color="inherit"
                  size="small"
                  sx={{ alignSelf: "flex-start", px: 0.5 }}
                  onClick={() => {
                    cancelFileLoad();
                    compressionAbortRef.current?.abort();
                    setUploadProgress(null);
                    setCompressionStage(null);
                  }}
                >
                  Cancel
                </Button>
              )}
            </Box>
          )}

          {hasLoadedSource && (
            <Stack className="actions" direction={{ xs: "column", sm: "row" }} spacing={1}>
              {!isContextMenuMode && uploadProgress === null && canCreateNewScene && (
                <Button
                  onClick={handleCreateSceneDestination}
                  variant="contained"
                  disabled={isLoading}
                >
                  {createSceneButtonLabel}
                </Button>
              )}

              {!isContextMenuMode && uploadProgress === null && (
                <Button
                  onClick={handleImportToCurrentScene}
                  variant={canCreateNewScene ? "outlined" : "contained"}
                  disabled={isLoading || !canImportToCurrentScene}
                >
                  {importToCurrentButtonLabel}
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
                      (availableScenes.length > 0 && !selectedSceneHasEnabledFogData)
                    }
                  >
                    {!!contextFoundryPlan &&
                    contextFoundryPlan.maps.length > 0 &&
                    !contextAnchorMapId
                      ? "Re-open From Target Map"
                      : contextNeedsLogicalMapChoice
                        ? "Choose Matching Map"
                        : !includeWallsWithMaps &&
                            !includeImportedDrawings &&
                            !includeImportedLights
                          ? "Enable Walls/Doors, Drawings, or Lights"
                          : availableScenes.length > 0 && !selectedSceneHasEnabledFogData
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
                            : contextHasMultiMapScene && contextMultiMapImportMode === "full-rooted"
                              ? "Import Entire Scene"
                              : contextAnchorMapName
                                ? `Add to ${contextAnchorMapName}`
                                : "Add to Selected Map"}
                  </Button>
                </>
              )}
            </Stack>
          )}
        </>
      )}
    </Box>
  );
}

export default App;
