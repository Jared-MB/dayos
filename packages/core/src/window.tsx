"use client";

import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useId,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import { createPortal } from "react-dom";
import { Rnd, type RndDragEvent } from "react-rnd";
import {
  useDesktop,
  useDesktopApp,
  useIsWindowKept,
  useSetSnapPreview,
  useSetWindowName,
  useSnapPreview,
} from "./desktop";
import {
  DEFAULT_SNAP_THRESHOLD,
  SNAP_ZONES,
  type Snap,
  snapRect,
  snapZoneAt,
} from "./snap";
import { cn, mergeProps, type RenderProp, renderSlot } from "./utils";
import {
  useWindowPresenceState,
  WindowPresenceProvider,
} from "./window-presence";

const DEFAULT_CASCADE_OFFSET = 32;
const DEFAULT_SIZE_RATIO = 0.7;

type Rect = { x: number; y: number; width: number; height: number };

/** A window dimension: px as a number, or a percentage of the desktop. */
export type WindowLength = number | `${number}%`;

/**
 * The initial size of a window. Each side is optional: the one left out
 * defaults to 70% of the desktop.
 */
export type WindowSize = { width?: WindowLength; height?: WindowLength };

const DEFAULT_LENGTH: WindowLength = `${DEFAULT_SIZE_RATIO * 100}%`;

/** A percentage's ratio: `"50%"` → `0.5`. */
const percentRatio = (length: `${number}%`) => Number.parseFloat(length) / 100;

/** A length in px against the desktop side it's relative to. */
function resolveLength(length: WindowLength = DEFAULT_LENGTH, desktop: number) {
  return typeof length === "number" ? length : desktop * percentRatio(length);
}

/**
 * A length and its centered offset in CSS, for the static frame. Same math as
 * `windowRect`: a percentage centers with a percentage, px with `calc`.
 */
function cssLength(length: WindowLength = DEFAULT_LENGTH) {
  if (typeof length === "number")
    return { size: length, center: `calc(50% - ${length / 2}px)` };

  const ratio = percentRatio(length);
  // Rounded because the raw float comes out as `15.000000000000002%` in the
  // DOM. Capped at 100% like `windowRect` caps the size at the desktop.
  const margin = ((1 - Math.min(ratio, 1)) / 2) * 100;
  return { size: length, center: `${Number(margin.toFixed(4))}%` };
}

/**
 * Where a freshly opened window goes, in px. It's the only initial-position
 * math there is: `StaticWindowFrame` expresses it in CSS because the server
 * doesn't know the viewport, and if the two versions drift apart the window
 * jumps on hydration. It lives free and pure so a test can compare them.
 */
export function windowRect({
  desktopWidth,
  desktopHeight,
  defaultSize,
  defaultPosition,
  cascadeStep = 0,
  cascadeOffset = DEFAULT_CASCADE_OFFSET,
}: {
  desktopWidth: number;
  desktopHeight: number;
  defaultSize?: WindowSize;
  defaultPosition?: { x: number; y: number };
  cascadeStep?: number;
  cascadeOffset?: number;
}): Rect {
  const width = Math.min(
    resolveLength(defaultSize?.width, desktopWidth),
    desktopWidth,
  );
  const height = Math.min(
    resolveLength(defaultSize?.height, desktopHeight),
    desktopHeight,
  );

  if (defaultPosition) return { width, height, ...defaultPosition };

  const maxX = Math.max(0, desktopWidth - width);
  const maxY = Math.max(0, desktopHeight - height);

  // The modulo keeps the nth window from landing off screen: the cascade wraps
  // around and starts over at the top left.
  const step = cascadeStep * cascadeOffset;
  const cascadeX = maxX > 0 ? step % maxX : 0;
  const cascadeY = maxY > 0 ? step % maxY : 0;

  return {
    width,
    height,
    x: Math.min((desktopWidth - width) / 2 + cascadeX, maxX),
    y: Math.min((desktopHeight - height) / 2 + cascadeY, maxY),
  };
}

/**
 * Shared by both frames: if they drift apart, the server window and the real
 * one lay out differently and the swap on hydration reads as a jump.
 */
const WINDOW_BODY_STYLE: React.CSSProperties = {
  display: "flex",
  flexDirection: "column",
  height: "100%",
};

type WindowFrameContextType = {
  /** Where the window is snapped, or `null` when it's free. */
  snap: Snap | null;
  /**
   * Snaps the window, or frees it with `null`, back to the geometry it had
   * before snapping. Going from one snap to another keeps that geometry.
   */
  snapTo: (snap: Snap | null) => void;
  /** Same as `snap === "full"`. */
  isMaximized: boolean;
  toggleMaximize: () => void;
  /** The `WindowName` id, to hang the dialog's accessible name off. */
  titleId: string;
};

const WindowFrameContext = createContext<WindowFrameContextType | null>(null);

/**
 * The window's snap state, for anything inside a `Window`: a keyboard shortcut,
 * a menu, a button that `WindowSnap` doesn't cover.
 */
export function useWindowFrame() {
  const context = useContext(WindowFrameContext);

  if (!context) throw new Error("useWindowFrame must be used within a Window");

  return context;
}

export type WindowProps = {
  children: React.ReactNode;
  className?: string;
  style?: React.CSSProperties;
  /**
   * Initial size, in px or as a percentage of the desktop (`"50%"`). Either
   * side can be left out: it defaults to 70% of the desktop.
   */
  defaultSize?: WindowSize;
  /** Initial position in px. Defaults to centered, cascading per window. */
  defaultPosition?: { x: number; y: number };
  minWidth?: number;
  minHeight?: number;
  cascadeOffset?: number;
  /**
   * Keeps the window mounted when it's closed. Without this, closing unmounts
   * the subtree and all of its state goes with it (scroll, forms, playback).
   * To keep it for a single close instead (a minimize), pass `keepMounted` to
   * `close` or `closeWindow`.
   */
  keepMounted?: boolean;
  closeOnEscape?: boolean;
  /**
   * Selector for elements that don't start a drag. Defaults to the header
   * controls: without it, hitting "restore" also starts a drag and the window
   * ends up stuck to the cursor instead of returning to its saved position.
   */
  dragCancel?: string;
  /**
   * Where dragging the window against an edge snaps it: the left or right half
   * of the desktop, or all of it from the top edge. `false` turns it off.
   */
  snapZones?: Snap[] | false;
  /** How close to an edge, in px, the pointer has to get to snap. */
  snapThreshold?: number;
  /**
   * Replaces the window's body, the `section` with the dialog role inside the
   * positioned box. It's the body and not the box because the box belongs to
   * the drag library, which moves it with `transform`: an animation of your own
   * there would fight it. `className` and `style` still go to the box. Pair it
   * with `useWindowPresence` to animate the close too.
   */
  render?: RenderProp<React.ComponentProps<"section">>;
};

export function Window({ keepMounted = false, ...props }: WindowProps) {
  const { desktopEl } = useDesktop();
  const { id, isWindowOpen } = useDesktopApp();
  const isKept = useIsWindowKept(id);
  const { isRendered, presence } = useWindowPresenceState(isWindowOpen);

  // With `keepMounted` the window mounts the first time it opens and not
  // before: mounting them all up front would pay for rendering apps that may
  // never be used.
  const [hasBeenOpen, setHasBeenOpen] = useState(isWindowOpen);

  useEffect(() => {
    if (isWindowOpen) setHasBeenOpen(true);
  }, [isWindowOpen]);

  // A window that closed before the desktop mounted was only ever the
  // server's static frame: there's no frame on screen to play an exit from,
  // and an exit that only reacts to changes would wait on `safeToRemove`
  // forever. It goes at once, as if nothing had registered an exit.
  const wasOpenOnDesktopRef = useRef(false);
  if (desktopEl && isWindowOpen) wasOpenOnDesktopRef.current = true;
  const skipsExit =
    desktopEl !== null && !isWindowOpen && !wasOpenOnDesktopRef.current;
  const isOnScreen = isRendered && !skipsExit;

  useLayoutEffect(() => {
    if (skipsExit) presence.safeToRemove();
  }, [skipsExit, presence]);

  // A `closeWindow(id, { keepMounted: true })` keeps it for that one close,
  // the prop keeps it for every close. `isRendered` and not `isWindowOpen`:
  // a window playing its exit animation is closed but still on screen.
  const shouldMount = isOnScreen || (hasBeenOpen && (keepMounted || isKept));

  if (!shouldMount) return null;

  // With no desktop mounted — the server render and the hydration render, where
  // `desktopEl` is null in both — the window renders in place in the tree and
  // without `Rnd`: portals don't exist on the server, and rendering here is
  // what puts the open window into the HTML. The browser paints that markup
  // long before React runs, so CSS resolves its geometry.
  if (!desktopEl) {
    return (
      <WindowPresenceProvider value={presence}>
        <StaticWindowFrame {...props} windowId={id} />
      </WindowPresenceProvider>
    );
  }

  return createPortal(
    <WindowPresenceProvider value={presence}>
      <WindowFrame
        {...props}
        desktopEl={desktopEl}
        hidden={!isOnScreen}
        isExiting={isOnScreen && !isWindowOpen}
      />
    </WindowPresenceProvider>,
    desktopEl,
  );
}

/**
 * The window before there's a desktop to measure: same accessible markup, no
 * dragging and no resizing. Its whole reason to exist is that the server HTML
 * carries the open window with its content inside.
 *
 * The geometry comes from CSS and not computed px because the server doesn't
 * know the viewport, and it's picked to land exactly where `Rnd` will place the
 * window on mount: centered, same size. If the two didn't line up, the swap
 * would read as a jump — which is exactly what happened back when this frame
 * came out in the corner.
 */
function StaticWindowFrame({
  children,
  className,
  style,
  defaultSize,
  defaultPosition,
  render,
  windowId,
}: Omit<WindowProps, "keepMounted"> & { windowId: string }) {
  const titleId = useId();

  const frame = useMemo(
    () => ({
      snap: null,
      snapTo: () => {},
      isMaximized: false,
      toggleMaximize: () => {},
      titleId,
    }),
    [titleId],
  );

  // `calc(50% - half)` centers a px size against a percentage container, which
  // is exactly the math `WindowFrame` does with `clientWidth`.
  const width = cssLength(defaultSize?.width);
  const height = cssLength(defaultSize?.height);

  const geometry: React.CSSProperties = {
    width: width.size,
    height: height.size,
    left: defaultPosition ? defaultPosition.x : width.center,
    top: defaultPosition ? defaultPosition.y : height.center,
  };

  return (
    <div
      data-window=""
      // Which window this is, for CSS that has to pick one out before React
      // runs: `@dayos/next` hides the home screen's window on a stacked phone.
      data-window-id={windowId}
      className={className}
      style={{
        position: "absolute",
        // The clamp `WindowFrame` does against the desktop, in CSS: without it
        // a `defaultSize` in px overflows on small viewports.
        maxWidth: "100%",
        maxHeight: "100%",
        zIndex: 1,
        ...geometry,
        ...style,
      }}
    >
      {renderSlot(
        render,
        {
          role: "dialog",
          "aria-labelledby": titleId,
          "aria-modal": false,
          tabIndex: -1,
          "data-state": "open",
          // Structural: the header and the content are one column, and that's
          // where the `flex-1` that scrolls the content instead of the whole
          // window comes from.
          style: WINDOW_BODY_STYLE,
          children: (
            <WindowFrameContext value={frame}>{children}</WindowFrameContext>
          ),
        },
        (finalProps) => (
          <section {...(finalProps as React.ComponentProps<"section">)} />
        ),
      )}
    </div>
  );
}

/** A snapped window and the geometry it goes back to when freed. */
type Snapped = { snap: Snap; restoreRect: Rect };

const desktopSize = (desktopEl: HTMLElement) => ({
  width: desktopEl.clientWidth,
  height: desktopEl.clientHeight,
});

function currentRect(rnd: Rnd | null): Rect | null {
  const self = rnd?.getSelfElement();
  if (!rnd || !self) return null;

  const { x, y } = rnd.getDraggablePosition();
  return { x, y, width: self.offsetWidth, height: self.offsetHeight };
}

function applyRect(rnd: Rnd, { x, y, width, height }: Rect) {
  rnd.updateSize({ width, height });
  rnd.updatePosition({ x, y });
}

/** Fits a geometry inside the desktop, which may have shrunk in the meantime. */
function clampToDesktop(rect: Rect, desktopEl: HTMLElement): Rect {
  const width = Math.min(rect.width, desktopEl.clientWidth);
  const height = Math.min(rect.height, desktopEl.clientHeight);

  return {
    width,
    height,
    x: Math.min(Math.max(0, rect.x), desktopEl.clientWidth - width),
    y: Math.min(Math.max(0, rect.y), desktopEl.clientHeight - height),
  };
}

/** The pointer of a drag event, relative to the desktop's content box. */
function pointerIn(desktopEl: HTMLElement, event: RndDragEvent) {
  const point =
    "touches" in event
      ? (event.touches[0] ?? event.changedTouches[0])
      : (event as MouseEvent);
  const box = desktopEl.getBoundingClientRect();

  return {
    x: (point?.clientX ?? 0) - box.left - desktopEl.clientLeft,
    y: (point?.clientY ?? 0) - box.top - desktopEl.clientTop,
  };
}

function WindowFrame({
  children,
  desktopEl,
  className,
  style,
  defaultSize,
  defaultPosition,
  minWidth = 240,
  minHeight = 120,
  cascadeOffset = DEFAULT_CASCADE_OFFSET,
  closeOnEscape = true,
  dragCancel = "button, a, input, select, textarea",
  snapZones = SNAP_ZONES,
  snapThreshold = DEFAULT_SNAP_THRESHOLD,
  render,
  hidden,
  isExiting,
}: Omit<WindowProps, "keepMounted"> & {
  desktopEl: HTMLDivElement;
  hidden: boolean;
  /** Closed, but still on screen while its exit animation plays. */
  isExiting: boolean;
}) {
  const { openWindows, focusWindow, setInteracting, isStacked } = useDesktop();
  const { id, close } = useDesktopApp();
  const titleId = useId();

  // It only mounts on open, so the initial position is computed once with the
  // desktop's real measurements. `Rnd` ignores `default` after mount, which is
  // why there's no need to track desktop resizes here.
  const [freeRect] = useState<Rect>(() =>
    windowRect({
      desktopWidth: desktopEl.clientWidth,
      desktopHeight: desktopEl.clientHeight,
      defaultSize,
      defaultPosition,
      cascadeStep: Math.max(0, openWindows.indexOf(id)),
      cascadeOffset,
    }),
  );

  // Stacked, the window is born covering the desktop: starting at `freeRect`
  // and growing a frame later would read as a jump.
  const [defaultRect] = useState<Rect>(() =>
    isStacked ? snapRect("full", desktopSize(desktopEl)) : freeRect,
  );

  const rndRef = useRef<Rnd>(null);
  const [snapped, setSnapped] = useState<Snapped | null>(null);

  const snap = snapped?.snap ?? null;
  const isMaximized = snap === "full";

  // `from` is where freeing the window goes back to. Without it, it's the
  // geometry from before the current snap, or the current one if it's free.
  const applySnap = useCallback(
    (next: Snap | null, from?: Rect | null) => {
      const rnd = rndRef.current;
      // A stacked window already covers the desktop, and freeing it would
      // shrink it under the stack.
      if (!rnd || isStacked) return;

      if (next === null) {
        if (snapped)
          applyRect(rnd, clampToDesktop(snapped.restoreRect, desktopEl));
        setSnapped(null);
        return;
      }

      const restoreRect = from ?? snapped?.restoreRect ?? currentRect(rnd);
      if (!restoreRect) return;

      setSnapped({ snap: next, restoreRect });
      applyRect(rnd, snapRect(next, desktopSize(desktopEl)));
    },
    [snapped, desktopEl, isStacked],
  );

  const snapTo = useCallback(
    (next: Snap | null) => applySnap(next),
    [applySnap],
  );

  const toggleMaximize = useCallback(
    () => applySnap(isMaximized ? null : "full"),
    [applySnap, isMaximized],
  );

  // The observer must not resubscribe every time the snap or hidden state
  // changes, so it reads them from refs.
  const snapRef = useRef(snap);
  snapRef.current = snap;
  const hiddenRef = useRef(hidden);
  hiddenRef.current = hidden;
  const stackedRef = useRef(isStacked);
  stackedRef.current = isStacked;

  // `bounds="parent"` only kicks in while dragging: without this, shrinking the
  // viewport leaves windows bigger than the desktop or out of sight.
  const fitToDesktop = useCallback(() => {
    const rnd = rndRef.current;
    // A hidden (minimized) window is `display: none` and measures 0x0: fitting
    // it would shrink it down to `minWidth` x `minHeight`. It fits once it's
    // shown again instead.
    const rect = currentRect(rnd);
    if (!rnd || !rect || hiddenRef.current) return;

    if (stackedRef.current) {
      applyRect(rnd, snapRect("full", desktopSize(desktopEl)));
      return;
    }

    // A snapped window follows the desktop: half of it stays half of it.
    if (snapRef.current) {
      applyRect(rnd, snapRect(snapRef.current, desktopSize(desktopEl)));
      return;
    }

    applyRect(rnd, clampToDesktop(rect, desktopEl));
  }, [desktopEl]);

  useEffect(() => {
    const observer = new ResizeObserver(fitToDesktop);

    observer.observe(desktopEl);

    return () => observer.disconnect();
  }, [desktopEl, fitToDesktop]);

  // The desktop may have shrunk while the window was hidden, and the observer
  // skipped it then.
  useLayoutEffect(() => {
    if (!hidden) fitToDesktop();
  }, [hidden, fitToDesktop]);

  // Where the window goes back to when the stack lets it go (a phone turned
  // sideways, a window made wider): what it had before stacking, or the
  // geometry it would have opened with if it was born stacked.
  const unstackedRectRef = useRef(freeRect);
  const wasStackedRef = useRef(isStacked);

  useLayoutEffect(() => {
    if (wasStackedRef.current === isStacked) return;
    wasStackedRef.current = isStacked;

    const rnd = rndRef.current;
    if (!rnd) return;

    if (isStacked) {
      // A hidden (minimized) window measures 0x0: it keeps what it had.
      if (!hiddenRef.current)
        unstackedRectRef.current = currentRect(rnd) ?? unstackedRectRef.current;
      fitToDesktop();
      return;
    }

    // Straight to the geometry and not through `fitToDesktop`: that one reads
    // the size back from the DOM, and `updateSize` hasn't reached it yet.
    applyRect(
      rnd,
      snapRef.current
        ? snapRect(snapRef.current, desktopSize(desktopEl))
        : clampToDesktop(unstackedRectRef.current, desktopEl),
    );
  }, [isStacked, fitToDesktop, desktopEl]);

  // Dragging a snapped window frees it and hooks it to the cursor, keeping
  // the cursor over the same proportional point of the title bar.
  const restoreOnDrag = useCallback(
    (event: RndDragEvent) => {
      const rnd = rndRef.current;
      if (!snapped || !rnd) return;

      const self = rnd.getSelfElement();
      if (!self?.offsetWidth) return;

      const selfRect = self.getBoundingClientRect();
      const pointerX =
        "touches" in event ? (event.touches[0]?.clientX ?? 0) : event.clientX;
      const grabX = pointerX - selfRect.left;

      const { x, y } = rnd.getDraggablePosition();
      const { restoreRect } = snapped;
      const width = Math.min(restoreRect.width, desktopEl.clientWidth);
      const height = Math.min(restoreRect.height, desktopEl.clientHeight);
      const maxX = desktopEl.clientWidth - width;
      const nextX = x + grabX * (1 - width / self.offsetWidth);

      // `updateSize` is an async setState, but react-rnd computes the drag
      // bounds by reading `offsetWidth` off the DOM the moment this handler
      // returns. Without writing the measurement straight to the node, the
      // bounds would come out with the snapped size and the window wouldn't
      // move at all.
      self.style.width = `${width}px`;
      self.style.height = `${height}px`;
      rnd.updateSize({ width, height });
      rnd.updatePosition({ x: Math.min(Math.max(0, nextX), maxX), y });

      setSnapped(null);
    },
    [snapped, desktopEl],
  );

  // What a drag remembers: where the window was before it started, to free it
  // back there if the drag ends in a snap, and the snap on offer right now.
  const dragStartRectRef = useRef<Rect | null>(null);
  const snapCandidateRef = useRef<Snap | null>(null);
  const setSnapPreview = useSetSnapPreview();

  const offerSnap = (event: RndDragEvent) => {
    const zones = snapZones === false ? [] : snapZones;
    const candidate = snapZoneAt(
      pointerIn(desktopEl, event),
      desktopSize(desktopEl),
      zones,
      snapThreshold,
    );

    // Only crossing into or out of a zone updates the preview, not every move.
    if (candidate === snapCandidateRef.current) return;

    snapCandidateRef.current = candidate;
    setSnapPreview(candidate ? { snap: candidate, windowId: id } : null);
  };

  const takeSnapCandidate = () => {
    const candidate = snapCandidateRef.current;
    if (candidate) setSnapPreview(null);
    snapCandidateRef.current = null;
    return candidate;
  };

  // A window that goes away mid drag mustn't leave its preview behind.
  useEffect(
    () => () => {
      if (snapCandidateRef.current) setSnapPreview(null);
    },
    [setSnapPreview],
  );

  const frame = useMemo(
    () => ({ snap, snapTo, isMaximized, toggleMaximize, titleId }),
    [snap, snapTo, isMaximized, toggleMaximize, titleId],
  );

  // Once closed the window leaves `openWindows` and its index drops to -1, so
  // an exit animation would play behind every other window. It keeps the last
  // stacking it had while open instead.
  const stackIndex = openWindows.indexOf(id);
  const lastZIndexRef = useRef(1);
  if (stackIndex !== -1) lastZIndexRef.current = stackIndex + 1;

  const bodyProps = {
    role: "dialog",
    "aria-labelledby": titleId,
    // Not modal: several windows coexist and the rest of the desktop stays
    // reachable, so announcing it as modal would be a lie.
    "aria-modal": false,
    tabIndex: -1,
    "data-maximized": isMaximized ? "" : undefined,
    "data-snap": snap ?? undefined,
    "data-state": isExiting ? "closed" : "open",
    // A window on its way out is just a picture of itself: no focus, no clicks.
    inert: isExiting || undefined,
    style: WINDOW_BODY_STYLE,
    onFocusCapture: () => focusWindow(id),
    onMouseDown: () => focusWindow(id),
    onKeyDown: (event: React.KeyboardEvent) => {
      if (!closeOnEscape || event.key !== "Escape") return;
      if (event.defaultPrevented) return;

      event.stopPropagation();
      close();
    },
    children: <WindowFrameContext value={frame}>{children}</WindowFrameContext>,
  };

  return (
    <Rnd
      ref={rndRef}
      bounds="parent"
      className={className}
      default={defaultRect}
      minWidth={minWidth}
      minHeight={minHeight}
      disableDragging={isExiting || isStacked}
      enableResizing={!isExiting && !isStacked}
      data-window-id={id}
      style={{
        zIndex: lastZIndexRef.current,
        ...(hidden ? { display: "none" } : null),
        ...style,
      }}
      dragHandleClassName="window-drag-handle"
      cancel={dragCancel}
      onResizeStart={() => {
        focusWindow(id);
        setInteracting(true);
      }}
      onResizeStop={() => setInteracting(false)}
      onDragStart={(event) => {
        focusWindow(id);
        setInteracting(true);
        dragStartRectRef.current =
          snapped?.restoreRect ?? currentRect(rndRef.current);
        restoreOnDrag(event);
      }}
      onDrag={offerSnap}
      onDragStop={() => {
        setInteracting(false);
        const candidate = takeSnapCandidate();
        if (candidate) applySnap(candidate, dragStartRectRef.current);
      }}
    >
      {renderSlot(render, bodyProps, (finalProps) => (
        <section {...(finalProps as React.ComponentProps<"section">)} />
      ))}
    </Rnd>
  );
}

export type WindowHeaderProps = React.ComponentProps<"header"> & {
  render?: RenderProp<React.ComponentProps<"header">>;
};

export function WindowHeader({
  render,
  className,
  children,
  ...props
}: WindowHeaderProps) {
  const { isMaximized, snap } = useWindowFrame();

  const elementProps = mergeProps(
    {
      // Not styling: it's the selector `Rnd` uses to recognize where the window
      // is dragged from. That's why it stays a class and not a data attribute.
      className: cn("window-drag-handle", className),
      "data-maximized": isMaximized ? "" : undefined,
      "data-snap": snap ?? undefined,
      children,
    },
    props,
  );

  return renderSlot(render, elementProps, (finalProps) => (
    <header {...(finalProps as React.ComponentProps<"header">)} />
  ));
}

export type WindowContentProps = React.ComponentProps<"div"> & {
  render?: RenderProp<React.ComponentProps<"div">>;
};

export function WindowContent({
  render,
  children,
  ...props
}: WindowContentProps) {
  const elementProps = mergeProps(
    {
      // `flex: 1` with `minHeight: 0` and not `height: 100%`: inside the flex
      // column, 100% measures against the full height and ignores the header,
      // so it used to overflow. Structural, which is why DayOS sets it and not
      // the consumer.
      style: { flex: "1 1 0%", minHeight: 0, overflow: "auto" },
      children,
    },
    props,
  );

  return renderSlot(render, elementProps, (finalProps) => (
    <div {...(finalProps as React.ComponentProps<"div">)} />
  ));
}

export type WindowNameProps = React.ComponentProps<"h2"> & {
  render?: RenderProp<React.ComponentProps<"h2">>;
};

export function WindowName({ render, children, ...props }: WindowNameProps) {
  const { titleId } = useWindowFrame();
  const { id } = useDesktopApp();
  const setWindowName = useSetWindowName();

  // The rendered text and not `children`, so `<WindowName><Icon /> Notes`
  // still names the window "Notes". Read from the DOM through the title id
  // because a ref of ours would lose against one passed in `props` or
  // `render`. It runs after every render since the text can change with any of
  // them; `setWindowName` ignores a name that didn't change.
  useEffect(() => {
    const name = document.getElementById(titleId)?.textContent?.trim();
    setWindowName(id, name || undefined);
  });

  useEffect(() => () => setWindowName(id, undefined), [id, setWindowName]);

  const elementProps = mergeProps({ id: titleId, children }, props);

  return renderSlot(render, elementProps, (finalProps) => (
    <h2 {...(finalProps as React.ComponentProps<"h2">)} />
  ));
}

export type WindowActionsProps = React.ComponentProps<"div"> & {
  render?: RenderProp<React.ComponentProps<"div">>;
};

export function WindowActions({
  render,
  children,
  ...props
}: WindowActionsProps) {
  const elementProps = mergeProps({ children }, props);

  return renderSlot(render, elementProps, (finalProps) => (
    <div {...(finalProps as React.ComponentProps<"div">)} />
  ));
}

export type WindowActionProps = React.ComponentProps<"button"> & {
  render?: RenderProp<React.ComponentProps<"button">>;
};

export function WindowAction({
  render,
  children,
  ...props
}: WindowActionProps) {
  const elementProps = mergeProps({ type: "button", children }, props);

  return renderSlot(render, elementProps, (finalProps) => (
    <button {...(finalProps as React.ComponentProps<"button">)} />
  ));
}

export type WindowExpandProps = Omit<WindowActionProps, "aria-pressed"> & {
  /**
   * The button does two things depending on the state, so its accessible name
   * is two strings and not one: a lone `aria-label` can only describe half.
   */
  maximizeLabel?: string;
  restoreLabel?: string;
};

export function WindowExpand({
  onClick,
  // Plain props rather than a locale context: anyone who wants to set them once
  // can already wrap the component, which is how everything else here is
  // configured.
  maximizeLabel = "Maximize window",
  restoreLabel = "Restore window",
  ...props
}: WindowExpandProps) {
  const { isMaximized, toggleMaximize } = useWindowFrame();

  return (
    <WindowAction
      aria-pressed={isMaximized}
      aria-label={isMaximized ? restoreLabel : maximizeLabel}
      onClick={(event) => {
        onClick?.(event);
        if (!event.defaultPrevented) toggleMaximize();
      }}
      {...props}
    />
  );
}

const SNAP_LABELS: Record<Snap, string> = {
  left: "Snap window to the left",
  right: "Snap window to the right",
  full: "Maximize window",
};

export type WindowSnapProps = Omit<WindowActionProps, "aria-pressed"> & {
  snap: Snap;
};

/**
 * Snaps the window without dragging it, which is what makes snapping reachable
 * from the keyboard. Pressing it again frees the window: it's a toggle, so it
 * keeps one accessible name and reports the state with `aria-pressed`.
 */
export function WindowSnap({ snap, onClick, ...props }: WindowSnapProps) {
  const { snap: current, snapTo } = useWindowFrame();
  const isSnapped = current === snap;

  return (
    <WindowAction
      aria-pressed={isSnapped}
      aria-label={SNAP_LABELS[snap]}
      onClick={(event) => {
        onClick?.(event);
        if (!event.defaultPrevented) snapTo(isSnapped ? null : snap);
      }}
      {...props}
    />
  );
}

export type WindowSnapPreviewProps = React.ComponentProps<"div"> & {
  render?: RenderProp<React.ComponentProps<"div">>;
};

/**
 * Where a dragged window will land if it's dropped now. DayOS positions it and
 * paints nothing, so without a `className` it's invisible.
 *
 * It goes inside `Desktop`, once, and stays mounted (`hidden` while there's no
 * snap on offer) because its place in the DOM is what puts it below the dragged
 * window: it takes that window's `z-index`, and being mounted before the
 * windows it paints underneath it and over all the others.
 */
export function WindowSnapPreview({
  render,
  children,
  ...props
}: WindowSnapPreviewProps) {
  const preview = useSnapPreview();
  const { desktopEl, openWindows } = useDesktop();

  const rect =
    preview && desktopEl
      ? snapRect(preview.snap, desktopSize(desktopEl))
      : null;

  const elementProps = mergeProps(
    {
      "aria-hidden": true,
      hidden: !rect,
      "data-snap": rect ? preview?.snap : undefined,
      style: {
        position: "absolute",
        pointerEvents: "none",
        ...(rect && preview
          ? {
              left: rect.x,
              top: rect.y,
              width: rect.width,
              height: rect.height,
              zIndex: openWindows.indexOf(preview.windowId) + 1,
            }
          : null),
      } satisfies React.CSSProperties,
      children,
    },
    props,
  );

  return renderSlot(render, elementProps, (finalProps) => (
    <div {...(finalProps as React.ComponentProps<"div">)} />
  ));
}

/**
 * `WindowClose` with `keepMounted`: hides the window and keeps its state until
 * it opens again. Lives next to `WindowClose` and not as a flag on it because
 * a header with both buttons is the usual case, and each one needs its own
 * accessible name.
 */
export function WindowMinimize({ onClick, ...props }: WindowActionProps) {
  const { close } = useDesktopApp();

  return (
    <WindowAction
      aria-label="Minimize window"
      onClick={(event) => {
        onClick?.(event);
        if (!event.defaultPrevented) close({ keepMounted: true });
      }}
      {...props}
    />
  );
}

export function WindowClose({ onClick, ...props }: WindowActionProps) {
  // Goes through the app's `close` and not the desktop's `closeWindow` so the
  // close also reaches whoever controls the window from outside.
  const { close } = useDesktopApp();

  return (
    <WindowAction
      // Overridden by an `aria-label` of your own: `props` goes last on purpose.
      aria-label="Close window"
      onClick={(event) => {
        onClick?.(event);
        if (!event.defaultPrevented) close();
      }}
      {...props}
    />
  );
}
