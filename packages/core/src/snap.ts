/**
 * Where a window can snap: half of the desktop on either side, or all of it.
 * `"full"` is the same state `WindowExpand` toggles, so a maximized window is
 * just a window snapped to `"full"`.
 */
export type Snap = "left" | "right" | "full";

export const SNAP_ZONES: Snap[] = ["left", "right", "full"];

/** How close to an edge, in px, the pointer has to get to offer a snap. */
export const DEFAULT_SNAP_THRESHOLD = 8;

type Size = { width: number; height: number };
type Point = { x: number; y: number };

/**
 * The geometry a snap takes on a desktop of the given size, in px. Free and
 * pure so `WindowSnapPreview` paints exactly where the window will land.
 */
export function snapRect(snap: Snap, desktop: Size) {
  // Whole pixels, with the right half taking the remainder: two halves side by
  // side cover the desktop exactly, without a seam or an overlap.
  const half = Math.round(desktop.width / 2);

  if (snap === "left")
    return { x: 0, y: 0, width: half, height: desktop.height };
  if (snap === "right")
    return {
      x: half,
      y: 0,
      width: desktop.width - half,
      height: desktop.height,
    };

  return { x: 0, y: 0, ...desktop };
}

/**
 * The snap a drag offers with the pointer at `point`, relative to the desktop.
 * The sides win over the top in the corners: a side snap is the one that's
 * easy to miss, while reaching the top edge away from a corner is trivial.
 *
 * It goes by the pointer and not by the window because the window stops at the
 * desktop's edge while the pointer keeps going.
 */
export function snapZoneAt(
  point: Point,
  desktop: Size,
  zones: Snap[],
  threshold: number,
): Snap | null {
  if (point.x <= threshold && zones.includes("left")) return "left";
  if (point.x >= desktop.width - threshold && zones.includes("right"))
    return "right";
  if (point.y <= threshold && zones.includes("full")) return "full";

  return null;
}
