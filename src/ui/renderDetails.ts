/**
 * Pure deterministic micro-texture, neighbor-aware seam, and engineered machine
 * detail helpers. Zero RNG calls and zero per-frame allocations.
 */

export function hash2D(x: number, y: number): number {
  let h = ((x | 0) * 374761393 + (y | 0) * 668265263) | 0;
  h = ((h ^ (h >>> 13)) * 1274126177) | 0;
  return (h ^ (h >>> 16)) >>> 0;
}

/**
 * Returns a deterministic RGB brightness delta [-18, +18] for coordinate-seeded
 * material micro-textures (stone masonry, wood grain, foliage clusters, ice frost, sand/dirt).
 */
export function getDeterministicMicroShade(matId: number, gx: number, gy: number): number {
  const h = hash2D(gx, gy);
  const lx = ((gx % 4) + 4) % 4;
  const ly = ((gy % 4) + 4) % 4;

  // STONE (8) & LIMESTONE (20): dressed block seams + micro-pitting
  if (matId === 8 || matId === 20) {
    if (ly === 0 || (lx === 0 && (gy & 4) === 0)) return -10;
    if (ly === 1 && lx === 1) return 8;
    return (h & 7) === 0 ? -9 : ((h & 3) - 1) * 3;
  }

  // WOOD_LOG (19): vertical grain lines + bark edge
  if (matId === 19) {
    if (lx === 0 || lx === 3) return -8;
    return ((gx + (h & 1)) & 1) === 0 ? 7 : -4;
  }

  // LEAF (28): layered canopy clusters
  if (matId === 28) {
    const cluster = hash2D(gx >> 1, gy >> 1) & 3;
    return cluster === 0 ? 12 : cluster === 3 ? -10 : 2;
  }

  // ICE (14): diagonal crystalline frost & specular streaks
  if (matId === 14) {
    if (((gx + gy) & 3) === 0) return 14;
    return (h & 3) === 0 ? -6 : 3;
  }

  // CRUSHED_STONE (35): lighter dusty aggregate with speckled highlights
  if (matId === 35) {
    return (h & 7) === 0 ? 15 : (h & 7) === 1 ? -6 : ((h & 3) - 1) * 3;
  }

  // DIRT (1), SAND (2), SAND_GRAVEL (21), LOOSE_STONE (34), FINE_STONE (36): fine granular variation
  if (matId === 1 || matId === 2 || matId === 21 || matId === 34 || matId === 36) {
    return ((h & 7) - 3) * 3;
  }

  // Ores (22 IRON, 23 COPPER, 25 LEAD, 17 COAL): mineral flecks
  if (matId === 17 || matId === 22 || matId === 23 || matId === 25) {
    return (h & 7) === 0 ? 14 : (h & 7) === 1 ? -10 : 0;
  }

  return 0;
}

export function applyDeltaToAbgr(abgr: number, delta: number): number {
  if (!delta) return abgr;
  let r = (abgr & 0xff) + delta;
  let g = ((abgr >>> 8) & 0xff) + delta;
  let b = ((abgr >>> 16) & 0xff) + delta;
  r = r < 0 ? 0 : r > 255 ? 255 : r;
  g = g < 0 ? 0 : g > 255 ? 255 : g;
  b = b < 0 ? 0 : b > 255 ? 255 : b;
  return ((abgr & 0xff000000) | (b << 16) | (g << 8) | r) >>> 0;
}

/**
 * 4-bit cardinal solid neighbor mask: N=1, E=2, S=4, W=8.
 */
export function computeSolidNeighborMask(
  isSolidAt: (tx: number, ty: number) => boolean,
  tx: number,
  ty: number
): number {
  let mask = 0;
  if (isSolidAt(tx, ty - 1)) mask |= 1;
  if (isSolidAt(tx + 1, ty)) mask |= 2;
  if (isSolidAt(tx, ty + 1)) mask |= 4;
  if (isSolidAt(tx - 1, ty)) mask |= 8;
  return mask;
}

/**
 * Computes thermal fill/glow ratio [0, 1] for insulated tanks & thermal blocks.
 */
export function computeThermalGlowRatio(tempC: number, minC = 60, maxC = 900): number {
  if (!Number.isFinite(tempC) || tempC <= minC) return 0;
  const span = Math.max(1, maxC - minC);
  return Math.max(0, Math.min(1, (tempC - minC) / span));
}
