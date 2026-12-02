import type { Vector2 } from "@owlbear-rodeo/sdk";

export interface VTTLight {
  position: Vector2;
  range: number;
  color: string;
  angle?: number;
  rotation?: number;
  hidden?: boolean;
  vision?: boolean;
}

export type VTTDrawingType = "RECTANGLE" | "ELLIPSE" | "POLYGON" | "FREEHAND" | "TEXT";

export interface VTTDrawing {
  id?: string;
  type: VTTDrawingType;
  x: number;
  y: number;
  width?: number;
  height?: number;
  radius?: number;
  points?: number[];
  rotation?: number;
  hidden?: boolean;
  locked?: boolean;
  zIndex?: number;
  fillColor?: string;
  fillOpacity?: number;
  strokeColor?: string;
  strokeOpacity?: number;
  strokeWidth?: number;
  text?: string;
  textColor?: string;
  textOpacity?: number;
  fontFamily?: string;
  fontSize?: number;
  textHasShapeDecoration?: boolean;
  bezierFactor?: number;
}

export interface VTTMapData {
  line_of_sight: Vector2[][];
  objects_line_of_sight: Vector2[][];
  lights?: VTTLight[];
  drawings?: VTTDrawing[];
  portals?: {
    position: { x: number; y: number };
    bounds: Vector2[];
    rotation: number;
    closed: boolean;
    freestanding: boolean;
  }[];
  resolution: {
    map_origin: { x: number; y: number };
    map_size: { x: number; y: number };
    pixels_per_grid: number;
  };
  gridScale?: string;
  gridType?: "SQUARE" | "HEX_VERTICAL" | "HEX_HORIZONTAL";
}

export interface FoundryVTTWall {
  _id?: string;
  c: number[]; // coordinates [x1, y1, x2, y2]
  move?: number;
  sense?: number;
  door?: number; // 0 none, 1 door, 2 secret door
  ds?: number; // 0 closed, 1 open, 2 locked
  sound?: number;
  levels?: FoundryLevelIds;
  flags?: Record<string, unknown>;
}

/** Foundry v14 tags placeables with the ids of the scene levels they belong to. */
export type FoundryLevelIds = string[] | null;

export interface FoundryVTTLevel {
  _id?: string;
  name?: string;
  sort?: number;
  elevation?: { bottom?: number; top?: number };
  visibility?: { levels?: FoundryLevelIds };
  background?: { src?: string; color?: number | string };
  foreground?: { src?: string };
  textures?: {
    offsetX?: number;
    offsetY?: number;
    scaleX?: number;
    scaleY?: number;
    rotation?: number;
    anchorX?: number;
    anchorY?: number;
  };
}

export interface FoundryVTTLight {
  _id?: string;
  x: number;
  y: number;
  hidden?: boolean;
  vision?: boolean;
  rotation?: number;
  walls?: boolean;
  tintColor?: string;
  tintAlpha?: number;
  config?: {
    dim?: number;
    bright?: number;
    rotation?: number;
    angle?: number;
    color?: string;
    tintColor?: string;
    tintAlpha?: number;
    luminosity?: number;
    attenuation?: number;
    walls?: boolean;
    vision?: boolean;
  };
  dim?: number;
  bright?: number;
  angle?: number;
  color?: string;
  luminosity?: number;
  attenuation?: number;
  levels?: FoundryLevelIds;
  flags?: Record<string, unknown>;
}

export interface FoundryVTTTile {
  _id?: string;
  name?: string;
  img?: string;
  texture?: {
    src?: string;
    scaleX?: number;
    scaleY?: number;
    offsetX?: number;
    offsetY?: number;
    rotation?: number;
    anchorX?: number;
    anchorY?: number;
  };
  x?: number;
  y?: number;
  width?: number;
  height?: number;
  rotation?: number;
  hidden?: boolean;
  alpha?: number;
  elevation?: number;
  z?: number;
  sort?: number;
  levels?: FoundryLevelIds;
  // Foundry v9–v11; v12 derives "overhead" from elevation instead.
  overhead?: boolean;
  // Foundry v10–v11
  roof?: boolean;
  occlusion?: { mode?: number; alpha?: number };
  flags?: Record<string, unknown>;
}

export interface FoundryShapeData {
  type?: string;
  width?: number;
  height?: number;
  radius?: number;
  points?: number[] | Array<number[]>;
}

export interface FoundryVTTDrawing {
  _id?: string | null;
  type?: string;
  t?: string;
  x?: number;
  y?: number;
  width?: number;
  height?: number;
  points?: number[] | Array<number[]>;
  shape?: FoundryShapeData;
  rotation?: number;
  elevation?: number;
  sort?: number;
  z?: number;
  hidden?: boolean;
  locked?: boolean;
  fillType?: number;
  fillColor?: string | number;
  fillAlpha?: number;
  strokeWidth?: number;
  strokeColor?: string | number;
  strokeAlpha?: number;
  text?: string;
  textColor?: string | number;
  textAlpha?: number;
  fontFamily?: string;
  fontSize?: number;
  bezierFactor?: number;
  texture?: string;
  interface?: boolean;
  levels?: FoundryLevelIds;
  flags?: Record<string, unknown>;
}

export interface FoundryVTTData {
  _id?: string;
  name?: string;
  width: number;
  height: number;
  grid: number | { size: number; distance?: number; units?: string; [key: string]: unknown };
  gridDistance?: number;
  gridUnits?: string;
  // Foundry v9; v10 moved it to grid.type.
  gridType?: number;
  padding?: number;
  shiftX?: number;
  shiftY?: number;
  img?: string;
  // Foundry v10–v13; v14 moved it into levels.
  foreground?: string | null;
  foregroundElevation?: number | null;
  background?: {
    offsetX?: number;
    offsetY?: number;
    src?: string;
    scaleX?: number;
    scaleY?: number;
    rotation?: number;
    anchorX?: number;
    anchorY?: number;
  };
  // Foundry v14 moved the background from the scene into its levels.
  levels?: Array<FoundryVTTLevel | string>;
  initialLevel?: string | null;
  tiles?: Array<FoundryVTTTile | string>;
  walls?: FoundryVTTWall[];
  lights?: FoundryVTTLight[];
  drawings?: Array<FoundryVTTDrawing | string>;
  _stats?: {
    compendiumSource?: string | null;
    duplicateSource?: string | null;
    exportSource?: { uuid?: string | null } | null;
    coreVersion?: string | null;
  };
}

export interface UniversalVTT extends VTTMapData {
  format: number;
  environment?: {
    baked_lighting: boolean;
    ambient_light: string;
  };
  lights?: VTTLight[];
  image?: string;
}
