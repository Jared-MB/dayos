/**
 * What going back or forward in the history does to a stacked desktop. On a
 * phone the history is the stack of apps: going back closes the app in front,
 * the way the system's back gesture does, instead of opening the previous
 * URL's window on top of it.
 *
 * Pure, so the rules can be read and tested without a router: `RoutedDesktop`
 * applies the result.
 */
export function planStackedHistoryMove({
  stack,
  target,
  exitWindow,
}: {
  /** The open windows before the move, the one in front last. */
  stack: readonly string[];
  /** The window the new URL belongs to, if any. */
  target: string | undefined;
  /** The window of `exitHref`, whose URL is the home screen when stacked. */
  exitWindow: string | undefined;
}): { close: string[]; open?: string } {
  const index = target === undefined ? -1 : stack.indexOf(target);
  const isInFront = index !== -1 && index === stack.length - 1;

  // Back to an app underneath: whatever was on top of it goes.
  if (index !== -1 && !isInFront) {
    return { close: stack.slice(index + 1), open: target };
  }

  // Already in front: nothing moved, unless it's the home screen's URL.
  if (isInFront && target !== exitWindow) return { close: [] };

  // The home screen's URL, or one no window claims: the home screen.
  if (target === undefined || target === exitWindow) {
    return { close: [...stack] };
  }

  // An app that isn't open anymore (forward after going back): it alone.
  return { close: [...stack], open: target };
}
