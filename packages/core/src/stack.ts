"use client";

import { useSyncExternalStore } from "react";

/**
 * Below what viewport size the desktop stacks its windows, in px: a number is
 * a width, and the object adds a height, for a phone held sideways. Either one
 * is enough to stack.
 */
export type StackBelow = number | { width?: number; height?: number };

/**
 * The media query behind `stackBelow`. It's exported so whatever else has to
 * agree with the desktop — a stylesheet, an adapter — asks the same question.
 *
 * `max-*` with `.02` less and not the range syntax (`width < 768px`): the
 * range syntax is newer than some phones still in use, and a query a browser
 * doesn't understand never matches, so those phones would get the desktop.
 */
export function stackMediaQuery(stackBelow: StackBelow) {
  const { width, height } =
    typeof stackBelow === "number" ? { width: stackBelow } : stackBelow;

  const conditions = [
    width === undefined ? null : `(max-width: ${width - 0.02}px)`,
    height === undefined ? null : `(max-height: ${height - 0.02}px)`,
  ].filter(Boolean);

  // An empty object stacks nothing, and an empty media query would match all.
  return conditions.length > 0 ? conditions.join(", ") : "not all";
}

const noop = () => {};

/**
 * Whether `query` matches, kept in sync with the viewport. `false` on the
 * server and while hydrating, which never knows the viewport: whatever has to
 * be right on the first paint is solved with CSS instead.
 */
export function useMediaQuery(query: string | undefined) {
  return useSyncExternalStore(
    (onChange) => {
      if (!query) return noop;
      const list = window.matchMedia(query);
      list.addEventListener("change", onChange);
      return () => list.removeEventListener("change", onChange);
    },
    () => (query ? window.matchMedia(query).matches : false),
    () => false,
  );
}

/**
 * The only CSS the stacked layout needs, and only for the window the server
 * rendered: until the desktop mounts it's a static frame placed with CSS for
 * a desktop-sized screen, and on a phone it has to cover the screen from the
 * first paint instead of jumping there on hydration. Once mounted, the frame
 * places itself.
 */
export function stackedWindowCss(scope: string, query: string) {
  return (
    `@media ${query}{[data-dayos-desktop="${scope}"] [data-window]{` +
    "inset:0!important;width:auto!important;height:auto!important;" +
    "max-width:none!important;max-height:none!important}}"
  );
}
