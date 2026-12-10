import { act, fireEvent, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { Desktop, DesktopApp, useDesktopApp } from "./desktop";
import { type Snap, snapRect, snapZoneAt } from "./snap";
import {
  Window,
  WindowActions,
  WindowContent,
  WindowExpand,
  WindowHeader,
  type WindowProps,
  WindowSnap,
  WindowSnapPreview,
} from "./window";

let desktopSize = { width: 1000, height: 800 };

/**
 * jsdom has no layout: every box measures 0. The desktop measures what the
 * test says, and the rest read their size back from the inline styles `Rnd`
 * writes.
 */
function measure(element: HTMLElement, axis: "width" | "height") {
  if (element.dataset.testid === "desktop") return desktopSize[axis];
  if (element.style.display === "none") return 0;
  return Number.parseFloat(element.style[axis]) || 0;
}

let resizeDesktop: () => void = () => {};
let controls: ReturnType<typeof useDesktopApp>;

function Controls() {
  controls = useDesktopApp();
  return null;
}

beforeEach(() => {
  desktopSize = { width: 1000, height: 800 };

  vi.stubGlobal(
    "ResizeObserver",
    class {
      constructor(private callback: () => void) {}
      observe() {
        const previous = resizeDesktop;
        resizeDesktop = () => {
          previous();
          this.callback();
        };
      }
      unobserve() {}
      disconnect() {}
    },
  );

  for (const axis of ["width", "height"] as const) {
    const client = axis === "width" ? "clientWidth" : "clientHeight";
    const offset = axis === "width" ? "offsetWidth" : "offsetHeight";
    vi.spyOn(HTMLElement.prototype, client, "get").mockImplementation(
      () => desktopSize[axis],
    );
    vi.spyOn(HTMLElement.prototype, offset, "get").mockImplementation(function (
      this: HTMLElement,
    ) {
      return measure(this, axis);
    });
  }
});

afterEach(() => {
  resizeDesktop = () => {};
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

function renderWindow(props: Partial<WindowProps> = {}) {
  render(
    <Desktop data-testid="desktop">
      <WindowSnapPreview data-testid="preview" />
      <DesktopApp id="notes">
        <Controls />
        <Window
          defaultSize={{ width: 400, height: 300 }}
          defaultPosition={{ x: 100, y: 200 }}
          {...props}
        >
          <WindowHeader data-testid="header">
            <WindowActions>
              <WindowSnap snap="left" />
              <WindowSnap snap="right" />
              <WindowExpand />
            </WindowActions>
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

/** Grabs the title bar and drags the pointer through `points`, in order. */
function drag(...points: { x: number; y: number }[]) {
  const header = screen.getByTestId("header");
  fireEvent.mouseDown(header, { clientX: 300, clientY: 210 });

  for (const point of points)
    fireEvent.mouseMove(document, { clientX: point.x, clientY: point.y });

  const last = points.at(-1);
  fireEvent.mouseUp(document, { clientX: last?.x, clientY: last?.y });
}

/** Only moves the pointer: the drag stays in progress. */
function dragWithoutDropping(point: { x: number; y: number }) {
  fireEvent.mouseDown(screen.getByTestId("header"), {
    clientX: 300,
    clientY: 210,
  });
  fireEvent.mouseMove(document, { clientX: point.x, clientY: point.y });
}

describe("snapRect", () => {
  it("splits the desktop into two halves that cover it exactly", () => {
    const desktop = { width: 1001, height: 800 };
    const left = snapRect("left", desktop);
    const right = snapRect("right", desktop);

    expect(left).toEqual({ x: 0, y: 0, width: 501, height: 800 });
    expect(right).toEqual({ x: 501, y: 0, width: 500, height: 800 });
    expect(snapRect("full", desktop)).toEqual({ x: 0, y: 0, ...desktop });
  });
});

describe("snapZoneAt", () => {
  const desktop = { width: 1000, height: 800 };
  const all: Snap[] = ["left", "right", "full"];

  it("offers a snap only within the threshold of an edge", () => {
    expect(snapZoneAt({ x: 8, y: 400 }, desktop, all, 8)).toBe("left");
    expect(snapZoneAt({ x: 9, y: 400 }, desktop, all, 8)).toBeNull();
    expect(snapZoneAt({ x: 992, y: 400 }, desktop, all, 8)).toBe("right");
    expect(snapZoneAt({ x: 500, y: 0 }, desktop, all, 8)).toBe("full");
  });

  it("counts a pointer past the edge, where the window can't follow", () => {
    expect(snapZoneAt({ x: -40, y: 400 }, desktop, all, 8)).toBe("left");
  });

  it("gives the corners to the sides", () => {
    expect(snapZoneAt({ x: 0, y: 0 }, desktop, all, 8)).toBe("left");
  });

  it("skips the zones that aren't enabled", () => {
    expect(snapZoneAt({ x: 0, y: 400 }, desktop, ["full"], 8)).toBeNull();
  });
});

describe("dragging a window against an edge", () => {
  it("previews the snap while dragging and applies it on drop", () => {
    renderWindow();
    const preview = screen.getByTestId("preview");

    expect(preview.hidden).toBe(true);

    dragWithoutDropping({ x: 0, y: 400 });

    expect(preview.hidden).toBe(false);
    expect(preview.dataset.snap).toBe("left");
    expect(preview.style.width).toBe("500px");
    expect(preview.style.height).toBe("800px");

    fireEvent.mouseUp(document, { clientX: 0, clientY: 400 });

    expect(preview.hidden).toBe(true);
    expect(geometry()).toEqual({ x: 0, y: 0, width: 500, height: 800 });
    expect(screen.getByRole("dialog").dataset.snap).toBe("left");
    expect(screen.getByTestId("header").dataset.snap).toBe("left");
  });

  it("puts the preview right below the dragged window", () => {
    renderWindow();
    const preview = screen.getByTestId("preview");

    dragWithoutDropping({ x: 999, y: 400 });

    expect(preview.style.zIndex).toBe(box().style.zIndex);
    // Same `z-index`, so the one that comes first in the DOM paints below.
    expect(
      preview.compareDocumentPosition(box()) & Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy();
  });

  it("drops the preview when the pointer leaves the edge", () => {
    renderWindow();

    drag({ x: 0, y: 400 }, { x: 300, y: 400 });

    expect(screen.getByTestId("preview").hidden).toBe(true);
    expect(screen.getByRole("dialog").dataset.snap).toBeUndefined();
  });

  it("maximizes from the top edge", () => {
    renderWindow();

    drag({ x: 500, y: 0 });

    expect(geometry()).toEqual({ x: 0, y: 0, width: 1000, height: 800 });
    expect(screen.getByRole("dialog").hasAttribute("data-maximized")).toBe(
      true,
    );
    const expand = screen.getByRole("button", { name: "Restore window" });
    expect(expand.getAttribute("aria-pressed")).toBe("true");
  });

  it("frees a snapped window back to its size when dragged off", () => {
    renderWindow();

    drag({ x: 0, y: 400 });
    drag({ x: 400, y: 400 });

    expect(screen.getByRole("dialog").dataset.snap).toBeUndefined();
    expect(geometry()).toMatchObject({ width: 400, height: 300 });
  });

  it("does nothing with snapZones={false}", () => {
    renderWindow({ snapZones: false });

    drag({ x: 0, y: 400 });

    expect(screen.getByTestId("preview").hidden).toBe(true);
    expect(screen.getByRole("dialog").dataset.snap).toBeUndefined();
  });

  it("only offers the zones it's given", () => {
    renderWindow({ snapZones: ["full"] });

    drag({ x: 0, y: 400 });

    expect(screen.getByRole("dialog").dataset.snap).toBeUndefined();
  });
});

describe("WindowSnap", () => {
  it("snaps from the keyboard and frees the window on a second press", async () => {
    const user = userEvent.setup();
    renderWindow();

    const right = screen.getByRole("button", {
      name: "Snap window to the right",
    });
    right.focus();
    await user.keyboard("{Enter}");

    expect(right.getAttribute("aria-pressed")).toBe("true");
    expect(geometry()).toEqual({ x: 500, y: 0, width: 500, height: 800 });

    await user.keyboard("{Enter}");

    expect(right.getAttribute("aria-pressed")).toBe("false");
    expect(geometry()).toEqual({ x: 100, y: 200, width: 400, height: 300 });
  });

  it("keeps the original geometry when going from one snap to another", async () => {
    const user = userEvent.setup();
    renderWindow();

    await user.click(
      screen.getByRole("button", { name: "Snap window to the left" }),
    );
    const right = screen.getByRole("button", {
      name: "Snap window to the right",
    });
    await user.click(right);
    await user.click(right);

    expect(geometry()).toEqual({ x: 100, y: 200, width: 400, height: 300 });
  });

  it("frees a window snapped by dragging back to where the drag started", async () => {
    const user = userEvent.setup();
    renderWindow();

    drag({ x: 0, y: 400 });
    await user.click(
      screen.getByRole("button", { name: "Snap window to the left" }),
    );

    expect(geometry()).toEqual({ x: 100, y: 200, width: 400, height: 300 });
  });
});

describe("a snapped window", () => {
  it("follows the desktop when it resizes", async () => {
    const user = userEvent.setup();
    renderWindow();

    await user.click(
      screen.getByRole("button", { name: "Snap window to the right" }),
    );
    desktopSize = { width: 600, height: 500 };
    act(() => resizeDesktop());

    expect(geometry()).toEqual({ x: 300, y: 0, width: 300, height: 500 });
  });
});
