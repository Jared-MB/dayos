import { describe, expect, it } from "vitest";
import { type WindowSize, windowRect } from "./window";

const DESKTOP = { desktopWidth: 1000, desktopHeight: 800 };

const size = (defaultSize?: WindowSize) => {
  const { width, height } = windowRect({ ...DESKTOP, defaultSize });
  return { width, height };
};

describe("windowRect's defaultSize", () => {
  it("takes px", () => {
    expect(size({ width: 400, height: 300 })).toEqual({
      width: 400,
      height: 300,
    });
  });

  it("takes percentages of the desktop", () => {
    expect(size({ width: "50%", height: "25%" })).toEqual({
      width: 500,
      height: 200,
    });
  });

  it("mixes px and percentages", () => {
    expect(size({ width: 400, height: "50%" })).toEqual({
      width: 400,
      height: 400,
    });
  });

  it("defaults the side left out to 70% of the desktop", () => {
    expect(size({ width: 400 })).toEqual({ width: 400, height: 560 });
    expect(size({ height: "50%" })).toEqual({ width: 700, height: 400 });
    expect(size({})).toEqual({ width: 700, height: 560 });
  });

  it("clamps percentages over 100% to the desktop", () => {
    expect(size({ width: "150%", height: "120%" })).toEqual({
      width: 1000,
      height: 800,
    });
  });

  it("centers a percentage size", () => {
    expect(windowRect({ ...DESKTOP, defaultSize: { width: "50%" } })).toEqual({
      width: 500,
      height: 560,
      x: 250,
      y: 120,
    });
  });
});
