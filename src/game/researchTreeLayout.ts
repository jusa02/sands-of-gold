/**
 * Deterministic DAG/tier layout solver for the Research Tree.
 * Guarantees zero bounding-box overlaps regardless of node count or description length.
 */

export interface ResearchLayoutInputNode {
  id: string;
  prerequisites: readonly string[];
  description?: string;
}

export interface ResearchNodeBox {
  id: string;
  col: number;
  row: number;
  x: number;
  y: number;
  width: number;
  height: number;
}

export interface ResearchTreeLayoutResult {
  boxes: Record<string, ResearchNodeBox>;
  ordered: ResearchNodeBox[];
  canvasWidth: number;
  canvasHeight: number;
}

export const RESEARCH_NODE_WIDTH = 240;
export const RESEARCH_NODE_MIN_HEIGHT = 128;
export const RESEARCH_COL_GAP = 96;
export const RESEARCH_ROW_GAP = 36;
export const RESEARCH_CANVAS_PAD_X = 36;
export const RESEARCH_CANVAS_PAD_Y = 36;

export function estimateResearchNodeHeight(description = ''): number {
  const len = typeof description === 'string' ? description.length : 0;
  const extraLines = Math.max(0, Math.ceil((len - 85) / 36));
  return RESEARCH_NODE_MIN_HEIGHT + extraLines * 16;
}

export function computeResearchTreeLayout(
  nodes: readonly ResearchLayoutInputNode[]
): ResearchTreeLayoutResult {
  const byId = new Map<string, ResearchLayoutInputNode>();
  for (const n of nodes) byId.set(n.id, n);

  const depthMemo = new Map<string, number>();
  const visiting = new Set<string>();

  const getCol = (id: string): number => {
    if (depthMemo.has(id)) return depthMemo.get(id)!;
    if (visiting.has(id)) return 0; // cycle guard
    visiting.add(id);
    const node = byId.get(id);
    let col = 0;
    if (node && node.prerequisites.length > 0) {
      for (const pid of node.prerequisites) {
        if (byId.has(pid)) {
          col = Math.max(col, getCol(pid) + 1);
        }
      }
    }
    visiting.delete(id);
    depthMemo.set(id, col);
    return col;
  };

  const columns = new Map<number, ResearchLayoutInputNode[]>();
  let maxCol = 0;
  for (const n of nodes) {
    const col = getCol(n.id);
    maxCol = Math.max(maxCol, col);
    const list = columns.get(col) ?? [];
    list.push(n);
    columns.set(col, list);
  }

  const boxes: Record<string, ResearchNodeBox> = {};
  const ordered: ResearchNodeBox[] = [];
  let maxX = 1400;
  let maxY = 640;

  for (let col = 0; col <= maxCol; col++) {
    const colNodes = columns.get(col) ?? [];
    let curY = RESEARCH_CANVAS_PAD_Y;
    const x = RESEARCH_CANVAS_PAD_X + col * (RESEARCH_NODE_WIDTH + RESEARCH_COL_GAP);
    for (let row = 0; row < colNodes.length; row++) {
      const n = colNodes[row];
      const height = estimateResearchNodeHeight(n.description);
      const box: ResearchNodeBox = {
        id: n.id,
        col,
        row,
        x,
        y: curY,
        width: RESEARCH_NODE_WIDTH,
        height,
      };
      boxes[n.id] = box;
      ordered.push(box);
      curY += height + RESEARCH_ROW_GAP;
      maxX = Math.max(maxX, x + RESEARCH_NODE_WIDTH + RESEARCH_CANVAS_PAD_X);
      maxY = Math.max(maxY, curY - RESEARCH_ROW_GAP + RESEARCH_CANVAS_PAD_Y);
    }
  }

  return {
    boxes,
    ordered,
    canvasWidth: maxX,
    canvasHeight: maxY,
  };
}

export function boxesOverlap(a: ResearchNodeBox, b: ResearchNodeBox): boolean {
  return (
    a.x < b.x + b.width &&
    a.x + a.width > b.x &&
    a.y < b.y + b.height &&
    a.y + a.height > b.y
  );
}
