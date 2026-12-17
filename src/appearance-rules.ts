export type OutfitSettings = {
  outfit: string;
  pose: string;
  mode?: string;
  adultMode?: boolean;
  shoes?: boolean;
  headwear?: string;
  helmet?: boolean;
  waist?: string;
  outfitSubstates?: Record<string, string | Record<string, string>>;
  [field: string]: unknown;
};

export type PoseMapping = {
  bodies: Record<string, { default: string; shoes?: string }>;
  headwear?: Record<string, string>;
  waist?: Record<string, string>;
  back?: boolean;
  runtimeEyes?: Record<string, unknown>;
  runtimeMouths?: Record<string, unknown>;
};

export type AppearanceManifest = {
  composition: {
    poses: Record<string, PoseMapping>;
    assets: Record<string, { file?: string; restricted?: boolean }>;
  };
  bath?: { head?: string; audio?: Record<string, string> };
  scenes?: Record<string, { file?: string }>;
};

export type AppearanceRules = {
  defaults?: Partial<OutfitSettings>;
  poseNames: Record<string, string>;
  outfitNames: Record<string, string>;
  headNames: Record<string, string>;
  waistNames: Record<string, string>;
  headwearOutfits?: Record<string, string[]>;
  waistOutfits?: Record<string, string[]>;
  restrictedOutfits?: string[];
  clothingFamilies?: Record<string, { trousers?: string }>;
  transitions?: {
    holdMs: number;
    categories: Record<string, string>;
    accessoryOutfits?: Record<string, string[]>;
  };
};

export type SubstateRow = {
  id: string;
  signature?: string;
  name?: string;
  available?: boolean;
  automatic?: boolean;
  restricted?: boolean;
  reason?: string;
  traits: {
    wear?: string;
    shoes?: boolean;
    accessories?: string[];
    [trait: string]: unknown;
  };
};

export type SubstateServices = {
  current: (edits: unknown, settings: OutfitSettings) => SubstateRow | null;
  list: (edits: unknown, settings: OutfitSettings) => SubstateRow[];
  available: (edits: unknown, settings: OutfitSettings) => SubstateRow[];
  preflight: (row: SubstateRow) => boolean;
};
