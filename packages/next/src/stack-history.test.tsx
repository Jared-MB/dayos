import { act, render, screen } from "@testing-library/react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { RoutedApp, TEST_ROUTES, windowMarker } from "../test/fixtures";
import { popTo, routerState, setLocation } from "../test/next-router";
import { RoutedDesktop, WindowRouteProvider } from "./index";
import { planStackedHistoryMove } from "./stack-history";

/** Whether the viewport is below `stackBelow`. */
let viewportStacks = true;

beforeEach(() => {
  viewportStacks = true;
  vi.stubGlobal("matchMedia", (query: string) => ({
    media: query,
    get matches() {
      return viewportStacks;
    },
    addEventListener: () => {},
    removeEventListener: () => {},
  }));
});

afterEach(() => {
  vi.unstubAllGlobals();
});

const desktop = (
  <WindowRouteProvider content={null} routes={TEST_ROUTES}>
    <RoutedDesktop stackBelow={768}>
      {TEST_ROUTES.map((href) => (
        <RoutedApp href={href} key={href} />
      ))}
    </RoutedDesktop>
  </WindowRouteProvider>
);

const mount = () => render(desktop);

/** The windows on screen, by their href. */
const shownWindows = () =>
  screen
    .queryAllByText(/^WINDOW\(/)
    .map((name) => name.textContent?.slice("WINDOW(".length, -1))
    .sort();

/** A link the visitor followed: Next pushes the URL. */
const follow = (url: string) => act(() => routerState.push(url));

describe("planStackedHistoryMove", () => {
  const plan = (stack: string[], target: string | undefined) =>
    planStackedHistoryMove({ stack, target, exitWindow: "/" });

  it("closes whatever is on top of the app it goes back to", () => {
    expect(plan(["/docs", "/docs/api"], "/docs")).toEqual({
      close: ["/docs/api"],
      open: "/docs",
    });
  });

  it("closes everything on the home screen's URL", () => {
    expect(plan(["/github"], "/")).toEqual({ close: ["/github"] });
    expect(plan(["/"], "/")).toEqual({ close: ["/"] });
  });

  it("opens an app that isn't open anymore on its own", () => {
    expect(plan(["/docs"], "/github")).toEqual({
      close: ["/docs"],
      open: "/github",
    });
  });

  it("leaves the app in front alone", () => {
    expect(plan(["/docs", "/github"], "/github")).toEqual({ close: [] });
  });
});

describe("a stacked desktop", () => {
  it("shows the home screen when landing on exitHref", () => {
    setLocation("/");
    mount();

    expect(shownWindows()).toEqual([]);
  });

  it("opens the app a link lands on", () => {
    setLocation("/github");
    mount();

    expect(shownWindows()).toEqual(["/github"]);
  });

  it("goes back to the home screen from an app opened there", () => {
    setLocation("/");
    mount();

    follow("/github");
    expect(shownWindows()).toEqual(["/github"]);

    act(() => popTo("/"));

    expect(shownWindows()).toEqual([]);
  });

  it("goes back through the apps it opened, one at a time", () => {
    setLocation("/");
    mount();

    follow("/docs");
    follow("/docs/api");
    expect(shownWindows()).toEqual(["/docs", "/docs/api"]);

    act(() => popTo("/docs"));
    expect(shownWindows()).toEqual(["/docs"]);

    act(() => popTo("/"));
    expect(shownWindows()).toEqual([]);
  });

  it("reopens an app going forward again", () => {
    setLocation("/");
    mount();

    follow("/github");
    act(() => popTo("/"));
    act(() => popTo("/github"));

    expect(shownWindows()).toEqual(["/github"]);
  });
});

describe("the same desktop on a wide viewport", () => {
  it("still opens exitHref's window on landing", () => {
    viewportStacks = false;
    setLocation("/");
    mount();

    expect(screen.getByText(windowMarker("/"))).toBeTruthy();
  });

  it("opens the window of the URL the history lands on", () => {
    viewportStacks = false;
    setLocation("/");
    mount();

    follow("/github");
    act(() => popTo("/"));

    expect(shownWindows()).toEqual(["/", "/github"]);
  });
});

describe("the server HTML", () => {
  // The server rendered exitHref's window because the URL is its route. On a
  // phone it has to stay off screen until React closes it, or the home screen
  // would flash an app.
  it("hides exitHref's window on a stacked phone", () => {
    setLocation("/");
    const html = renderToStaticMarkup(desktop);

    expect(html).toContain(
      '@media (max-width: 767.98px){[data-window][data-window-id="/"]{display:none!important}}',
    );
    expect(html).toContain('data-window-id="/"');
  });
});
