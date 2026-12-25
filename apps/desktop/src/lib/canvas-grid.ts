export type CanvasGrid = "dots" | "lines" | "blank";

const STORAGE_KEY = "agentica.canvasGrid";

export function readCanvasGrid(): CanvasGrid {
  try {
    const value = localStorage.getItem(STORAGE_KEY);
    if (value === "lines" || value === "blank") return value;
  } catch {
    // Keep the original dots when browser storage is unavailable.
  }
  return "dots";
}

export function saveCanvasGrid(grid: CanvasGrid): boolean {
  try {
    localStorage.setItem(STORAGE_KEY, grid);
    return true;
  } catch {
    return false;
  }
}
