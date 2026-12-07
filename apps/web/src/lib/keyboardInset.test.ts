import { describe, expect, it } from "vite-plus/test";

import {
  installKeyboardInset,
  KEYBOARD_OVERLAY_ATTRIBUTE,
  keyboardGeometry,
} from "./keyboardInset";

describe("keyboardGeometry", () => {
  it("is closed when the page resized with the keyboard (Android, resizes-content)", () => {
    expect(keyboardGeometry(460, { height: 460, offsetTop: 0, scale: 1 })).toEqual({ open: false });
  });

  it("is closed for a small change such as the URL bar", () => {
    expect(keyboardGeometry(844, { height: 780, offsetTop: 0, scale: 1 })).toEqual({ open: false });
  });

  it("is closed while pinch-zoomed", () => {
    expect(keyboardGeometry(844, { height: 300, offsetTop: 100, scale: 2 })).toEqual({
      open: false,
    });
  });

  // regression: #5 on iOS the keyboard covered the bottom of the screen and its send buttons
  it("measures what an overlaying keyboard (iOS) covers", () => {
    expect(keyboardGeometry(844, { height: 460, offsetTop: 0, scale: 1 })).toEqual({
      open: true,
      visibleHeight: 460,
      inset: 384,
    });
  });

  it("lifts fixed layers less when iOS has panned the visual viewport down", () => {
    expect(keyboardGeometry(844, { height: 460, offsetTop: 100, scale: 1 })).toEqual({
      open: true,
      visibleHeight: 460,
      inset: 284,
    });
  });
});

function fixture() {
  const viewport = Object.assign(new EventTarget(), { height: 844, offsetTop: 0, scale: 1 });
  const attributes = new Set<string>();
  const style = new Map<string, string>();
  const documentEvents = new EventTarget();
  const document = Object.assign(documentEvents, {
    activeElement: null,
    documentElement: {
      setAttribute: (name: string) => attributes.add(name),
      removeAttribute: (name: string) => attributes.delete(name),
      style: {
        setProperty: (name: string, value: string) => style.set(name, value),
        removeProperty: (name: string) => style.delete(name),
      },
    },
  });
  const scrolls: number[] = [];
  const win = {
    innerHeight: 844,
    scrollY: 0,
    visualViewport: viewport,
    document,
    scrollTo: (_x: number, y: number) => scrolls.push(y),
    setTimeout: (fn: () => void) => {
      fn();
      return 0;
    },
    clearTimeout: () => {},
  };
  const resize = (height: number, offsetTop = 0) => {
    Object.assign(viewport, { height, offsetTop });
    viewport.dispatchEvent(new Event("resize"));
  };
  return { win, attributes, style, scrolls, resize };
}

describe("installKeyboardInset", () => {
  it("marks the page and sizes it while an overlaying keyboard is up, then clears it", () => {
    const { win, attributes, style, scrolls, resize } = fixture();
    const stop = installKeyboardInset(win as unknown as Parameters<typeof installKeyboardInset>[0]);
    expect(attributes.has(KEYBOARD_OVERLAY_ATTRIBUTE)).toBe(false);

    win.scrollY = 120;
    resize(460, 120);
    expect(attributes.has(KEYBOARD_OVERLAY_ATTRIBUTE)).toBe(true);
    expect(style.get("--keyboard-viewport-height")).toBe("460px");
    expect(style.get("--keyboard-inset")).toBe("264px");
    expect(scrolls).toEqual([0]);

    resize(844);
    expect(attributes.has(KEYBOARD_OVERLAY_ATTRIBUTE)).toBe(false);
    expect(style.size).toBe(0);

    resize(460);
    stop();
    expect(attributes.has(KEYBOARD_OVERLAY_ATTRIBUTE)).toBe(false);
    expect(style.size).toBe(0);
  });

  it("leaves a page that resizes with the keyboard alone", () => {
    const { win, attributes, resize } = fixture();
    installKeyboardInset(win as unknown as Parameters<typeof installKeyboardInset>[0]);
    win.innerHeight = 460;
    resize(460);
    expect(attributes.has(KEYBOARD_OVERLAY_ATTRIBUTE)).toBe(false);
  });
});
