/**
 * Checks if a move from (x, y) to (nx, ny) is allowed without squeezing diagonally
 * through a corner pinch point where two solid blocks touch corner-to-corner.
 *
 * - Cardinal moves (nx === x || ny === y) are always corner-valid.
 * - Diagonal moves (nx !== x && ny !== y) require BOTH adjacent cardinal cells
 *   (nx, y) and (x, ny) to be open (non-solid). If either is solid, the diagonal
 *   move is blocked—preventing water, steam, and fire from leaking through corners
 *   anywhere in the grid including across chunk seams.
 */
export function canPassDiagonalCorner(
  x: number,
  y: number,
  nx: number,
  ny: number,
  isSolidBarrier: (cx: number, cy: number) => boolean
): boolean {
  if (nx === x || ny === y) return true;
  return !isSolidBarrier(nx, y) && !isSolidBarrier(x, ny);
}
