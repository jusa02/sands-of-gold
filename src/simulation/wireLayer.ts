/**
 * Pure wiring sub-layer and PowerGrid connectivity helpers.
 * Decoupled from rendering and const enums for direct unit testing.
 */

export interface WireGridView {
  tilesW: number;
  tilesH: number;
  wires: Uint8Array;
  isPowerNode: (tx: number, ty: number) => boolean;
  isSinkNode: (tx: number, ty: number) => boolean;
  isProducerNode: (tx: number, ty: number) => boolean;
}

export interface WireNetworkTraceResult {
  connectedToSink: boolean;
  visitedCount: number;
  connectedProducers: number;
}

/**
 * Breadth-first traversal across both exposed wires, behind-wall wires,
 * and power-connectable machines with cycle and bounds guards.
 */
export function traceWireNetwork(
  view: WireGridView,
  startTx: number,
  startTy: number
): WireNetworkTraceResult {
  const { tilesW, tilesH, wires, isPowerNode, isSinkNode, isProducerNode } = view;
  if (
    !Number.isFinite(startTx) ||
    !Number.isFinite(startTy) ||
    startTx < 0 ||
    startTy < 0 ||
    startTx >= tilesW ||
    startTy >= tilesH
  ) {
    return { connectedToSink: false, visitedCount: 0, connectedProducers: 0 };
  }

  const startIdx = startTy * tilesW + startTx;
  const hasStart = wires[startIdx] === 1 || isPowerNode(startTx, startTy);
  if (!hasStart) {
    return { connectedToSink: false, visitedCount: 0, connectedProducers: 0 };
  }

  const total = tilesW * tilesH;
  const visited = new Uint8Array(total);
  const queue: number[] = [startIdx];
  visited[startIdx] = 1;

  let connectedToSink = false;
  let visitedCount = 0;
  let connectedProducers = 0;
  let head = 0;

  while (head < queue.length && visitedCount < 4096) {
    const idx = queue[head++];
    visitedCount++;
    const tx = idx % tilesW;
    const ty = (idx / tilesW) | 0;

    if (isSinkNode(tx, ty)) connectedToSink = true;
    if (isProducerNode(tx, ty)) connectedProducers++;

    if (tx > 0) {
      const ni = idx - 1;
      if (!visited[ni] && (wires[ni] === 1 || isPowerNode(tx - 1, ty))) {
        visited[ni] = 1;
        queue.push(ni);
      }
    }
    if (tx + 1 < tilesW) {
      const ni = idx + 1;
      if (!visited[ni] && (wires[ni] === 1 || isPowerNode(tx + 1, ty))) {
        visited[ni] = 1;
        queue.push(ni);
      }
    }
    if (ty > 0) {
      const ni = idx - tilesW;
      if (!visited[ni] && (wires[ni] === 1 || isPowerNode(tx, ty - 1))) {
        visited[ni] = 1;
        queue.push(ni);
      }
    }
    if (ty + 1 < tilesH) {
      const ni = idx + tilesW;
      if (!visited[ni] && (wires[ni] === 1 || isPowerNode(tx, ty + 1))) {
        visited[ni] = 1;
        queue.push(ni);
      }
    }
  }

  return { connectedToSink, visitedCount, connectedProducers };
}
