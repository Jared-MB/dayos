// The whole core is client-side: it uses context, effects and portals. The
// directive goes here too because the bundle takes it from the entry, and
// without it the published package loses it even though every source file has
// one.
"use client";

export {
  type CloseWindowOptions,
  Desktop,
  DesktopApp,
  type DesktopAppProps,
  DesktopIcon,
  type DesktopIconProps,
  DesktopIconText,
  type DesktopIconTextProps,
  type DesktopProps,
  useDesktop,
  useDesktopApp,
  useOptionalDesktopApp,
} from "./desktop";
export { type Snap, snapRect } from "./snap";
export { type StackBelow, stackMediaQuery } from "./stack";
// Composition: anyone wrapping a DayOS component with `render` needs the type,
// so it's part of the public API even though the rest of `utils` isn't.
export type { RenderProp } from "./utils";
export {
  useWindowFrame,
  Window,
  WindowAction,
  type WindowActionProps,
  WindowActions,
  type WindowActionsProps,
  WindowClose,
  WindowContent,
  type WindowContentProps,
  WindowExpand,
  type WindowExpandProps,
  WindowHeader,
  type WindowHeaderProps,
  type WindowLength,
  WindowMinimize,
  WindowName,
  type WindowNameProps,
  type WindowProps,
  type WindowSize,
  WindowSnap,
  WindowSnapPreview,
  type WindowSnapPreviewProps,
  type WindowSnapProps,
  windowRect,
} from "./window";
export { useWindowPresence, type WindowPresence } from "./window-presence";
