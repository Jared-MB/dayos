import { act, fireEvent, render, screen } from "@testing-library/react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { Desktop, DesktopApp, useDesktop, useDesktopApp } from "./desktop";
import { stackMediaQuery } from "./stack";
import {
  Window,
  WindowContent,
  WindowExpand,
  WindowHeader,
  type WindowProps,
} from "./window";

const DESKTOP = { width: 400, height: 800 };

/** Whether the viewport is below `stackBelow`, which the test flips at will. */
let viewportStacks = false;
const mediaListeners = new Set<() => void>();

function setViewportStacks(next: boolean) {
  viewportStacks = next;
  act(() => {
    for (const notify of mediaListeners) notify();
  });
}

let controls: ReturnType<typeof useDesktopApp>;
let desktop: ReturnType<typeof useDesktop>;

function Controls() {
  controls = useDesktopApp();
  desktop = useDesktop();
  return null;
}

beforeEach(() => {
  viewportStacks = false;
  mediaListeners.clear();

  vi.stubGlobal("matchMedia", (query: string) => ({
    media: query,
    get matches() {
      return viewportStacks;
    },
    addEventListener: (_: string, listener: () => void) =>
      mediaListeners.add(listener),
    removeEventListener: (_: string, listener: () => void) =>
      mediaListeners.delete(listener),
  }));

  // jsdom has no layout: the desktop measures what the test says and every
  // other box reads its size back from the inline styles `Rnd` writes.
  for (const axis of ["width", "height"] as const) {
    const client = axis === "width" ? "clientWidth" : "clientHeight";
    const offset = axis === "width" ? "offsetWidth" : "offsetHeight";
    vi.spyOn(HTMLElement.prototype, client, "get").mockImplementation(
      () => DESKTOP[axis],
    );
    vi.spyOn(HTMLElement.prototype, offset, "get").mockImplementation(function (
      this: HTMLElement,
    ) {
      return Number.parseFloat(this.style[axis]) || 0;
    });
  }
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

const FREE_RECT = { x: 20, y: 40, width: 300, height: 200 };

function renderWindow(
  desktopProps: Partial<React.ComponentProps<typeof Desktop>> = {
    stackBelow: 768,
  },
  windowProps: Partial<WindowProps> = {},
) {
  render(
    <Desktop data-testid="desktop" {...desktopProps}>
      <DesktopApp id="notes">
        <Controls />
        <Window
          defaultSize={{ width: FREE_RECT.width, height: FREE_RECT.height }}
          defaultPosition={{ x: FREE_RECT.x, y: FREE_RECT.y }}
          {...windowProps}
        >
          <WindowHeader data-testid="header">
            <WindowExpand />
          </WindowHeader>
          <WindowContent>Notes</WindowContent>
        </Window>
      </DesktopApp>
    </Desktop>,
  );

  act(() => controls.open());
}

const box = () => screen.getByRole("dialog").parentElement as HTMLElement;

function geometry() {
  const [, x = "0", y = "0"] =
    box().style.transform.match(/translate\((-?[\d.]+)px,\s*(-?[\d.]+)px\)/) ??
    [];

  return {
    x: Number(x),
    y: Number(y),
    width: Number.parseFloat(box().style.width),
    height: Number.parseFloat(box().style.height),
  };
}

const FULL = { x: 0, y: 0, ...DESKTOP };

describe("stackMediaQuery", () => {
  it("asks for a width, a height, or either", () => {
    expect(stackMediaQuery(768)).toBe("(max-width: 767.98px)");
    expect(stackMediaQuery({ height: 512 })).toBe("(max-height: 511.98px)");
    expect(stackMediaQuery({ width: 768, height: 512 })).toBe(
      "(max-width: 767.98px), (max-height: 511.98px)",
    );
  });

  it("stacks nothing when given no size", () => {
    expect(stackMediaQuery({})).toBe("not all");
  });
});

describe("a stacked window", () => {
  it("is born covering the desktop", () => {
    viewportStacks = true;
    renderWindow();

    expect(desktop.isStacked).toBe(true);
    expect(geometry()).toEqual(FULL);
  });

  it("can't be dragged or resized", () => {
    viewportStacks = true;
    renderWindow();

    const header = screen.getByTestId("header");
    fireEvent.mouseDown(header, { clientX: 100, clientY: 10 });
    fireEvent.mouseMove(document, { clientX: 150, clientY: 300 });
    fireEvent.mouseUp(document, { clientX: 150, clientY: 300 });

    expect(geometry()).toEqual(FULL);
    // With resizing off, `Rnd` keeps the handles' wrapper but leaves it empty.
    const handles = [...box().children].filter(
      (el) => el.tagName !== "SECTION",
    );
    expect(handles.every((wrapper) => wrapper.childElementCount === 0)).toBe(
      true,
    );
  });

  it("ignores maximize and restore instead of shrinking under the stack", () => {
    viewportStacks = true;
    renderWindow();

    fireEvent.click(screen.getByRole("button", { name: "Maximize window" }));
    fireEvent.click(screen.getByRole("button", { name: "Maximize window" }));

    expect(geometry()).toEqual(FULL);
  });

  it("goes back to where it was when the viewport stops stacking", () => {
    renderWindow();
    expect(geometry()).toEqual(FREE_RECT);

    setViewportStacks(true);
    expect(geometry()).toEqual(FULL);

    setViewportStacks(false);
    expect(geometry()).toEqual(FREE_RECT);
  });

  it("goes to the geometry it would have opened with if it was born stacked", () => {
    viewportStacks = true;
    renderWindow();

    setViewportStacks(false);

    expect(geometry()).toEqual(FREE_RECT);
  });
});

describe("without stackBelow", () => {
  it("never stacks, whatever the viewport", () => {
    viewportStacks = true;
    renderWindow({});

    expect(desktop.isStacked).toBe(false);
    expect(geometry()).toEqual(FREE_RECT);
    expect(document.querySelector("style")).toBeNull();
  });
});

describe("the server HTML", () => {
  const serverHtml = (props: Partial<React.ComponentProps<typeof Desktop>>) =>
    renderToStaticMarkup(
      <Desktop defaultOpenWindows={["notes"]} {...props}>
        <DesktopApp id="notes">
          <Window defaultSize={{ width: 300, height: 200 }}>
            <WindowContent>Notes</WindowContent>
          </Window>
        </DesktopApp>
      </Desktop>,
    );

  // The server doesn't know the viewport: only CSS can put the window it
  // rendered over the whole screen of a phone before React runs.
  it("carries the CSS that covers a phone's screen with the window", () => {
    const html = serverHtml({ stackBelow: 768 });

    expect(html).toMatch(/<style>@media \(max-width: 767\.98px\)\{/);
    expect(html).toContain("[data-window]{inset:0!important");
    expect(html).toContain('data-window-id="notes"');
  });

  it("scopes that CSS to its own desktop", () => {
    const html = serverHtml({ stackBelow: 768 });
    const [, scope] = html.match(/data-dayos-desktop="([^"]+)"/) ?? [];

    expect(scope).toBeTruthy();
    expect(html).toContain(`[data-dayos-desktop="${scope}"] [data-window]`);
  });

  it("has no extra CSS without stackBelow", () => {
    expect(serverHtml({})).not.toContain("<style>");
  });
});
