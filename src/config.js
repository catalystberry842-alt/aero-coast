export const WORLD = {
  OCEAN_Y: 0,
  ALTITUDE: 16,
  FORWARD_SPEED: 82,
  CORRIDOR_HALF_WIDTH: 38,
  JET_MAX_X: 33,
  CHUNK_LENGTH: 160,
  VISIBLE_CHUNKS_AHEAD: 7,
  CHUNKS_BEHIND: 1,
  MAX_LATERAL_SPEED: 31,
  FOG_NEAR: 180,
  FOG_FAR: 920
};

export const JET = {
  WINGSPAN: 9.6,
  LENGTH: 11.2,
  HEIGHT: 2.9,
  MAX_BANK: 0.72,
  BANK_RESPONSE: 9.0,
  LATERAL_ACCEL: 95,
  LATERAL_DRAG: 5.2,
  YAW_FROM_BANK: 0.14,
  PITCH_LEVEL: 0.015,
  ROLL_DEADZONE: 0.02
};

export const CAMERA = {
  OFFSET_Y: 6.2,
  OFFSET_Z: 18.5,
  LOOK_AHEAD_Z: -44,
  LOOK_Y: 14.5,
  FOLLOW_X_FACTOR: 0.78,
  FOLLOW_X_SMOOTH: 6.0,
  BANK_FOLLOW: 0.16,
  BASE_FOV: 58,
  TURN_FOV_ADD: 3.5
};

export const COLORS = {
  // Bright sunlit coastal sky & atmosphere
  SKY_ZENITH: 0x1e6bb8,
  SKY_MID: 0x5ca4dc,
  SKY_HORIZON: 0xdbeeff,
  SKY_HAZE: 0xeef5f8,
  SUN_WARM: 0xfff1cc,
  SUN_GLOW: 0xffd28a,
  FOG: 0xcbe3f4,

  // Ocean palette
  OCEAN_DEEP: 0x0b3d66,
  OCEAN_MID: 0x14648f,
  OCEAN_SHALLOW: 0x2a9fb4,
  OCEAN_FOAM: 0xf0f8fc,

  // Coastal limestone, basalt & cliffs
  CLIFF_WARM: 0xb99d7a,
  CLIFF_OCHRE: 0x9e7e5d,
  CLIFF_SLATE: 0x6f777c,
  CLIFF_DARK: 0x4b5156,
  CLIFF_CREVICE: 0x353b40,
  CLIFF_SAND: 0xdac8a8,

  // Mediterranean / Pacific coastal vegetation
  FOLIAGE_DARK: 0x355331,
  FOLIAGE_MID: 0x4d7341,
  FOLIAGE_BRIGHT: 0x6b8e4e,
  FOLIAGE_DRY: 0x8d8e5a,

  // Bridges & structures
  CONCRETE_LIGHT: 0xc8c7c1,
  CONCRETE_WEATHERED: 0x8f908a,
  STEEL_DARK: 0x46515a,
  WARNING_STRIPE: 0xe25a34,

  // Jet livery (high contrast pearl-silver with coral-vermilion accents)
  JET_PRIMARY: 0xe8edf2,
  JET_SECONDARY: 0xccd4dc,
  JET_SPINE: 0x38424d,
  JET_DARK: 0x1f262d,
  JET_ACCENT: 0xf05028,
  JET_ACCENT_DARK: 0xc23818,
  JET_CANOPY_TINT: 0x8cc8ec,
  JET_NOZZLE: 0x2d3238,
  JET_EXHAUST_CORE: 0x9fe7ff,
  JET_EXHAUST_OUTER: 0xffa654,
  NAV_LEFT: 0xff3b30,
  NAV_RIGHT: 0x34c759,
  NAV_TAIL: 0xf8fbff
};

export const STORAGE_KEYS = {
  BEST_DISTANCE: 'aero_coast_best_distance_m'
};
