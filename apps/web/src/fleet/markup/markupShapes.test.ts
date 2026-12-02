import { describe, expect, it } from "vite-plus/test";

import {
  arrowHead,
  isMeaningful,
  markupPageLine,
  movedShape,
  regripped,
  shapeAt,
  onGrip,
  resizedText,
  strokeWidthFor,
  textAt,
  textBox,
  type TextShape,
  toImagePoint,
} from "./markupShapes";

describe("markup shapes", () => {
  it("maps a pointer on a scaled-down canvas to image pixels, clamped to the image", () => {
    const rect = { left: 100, top: 50, width: 400, height: 300 };
    const image = { width: 1600, height: 1200 };
    expect(toImagePoint({ x: 300, y: 200 }, rect, image)).toEqual({ x: 800, y: 600 });
    expect(toImagePoint({ x: 0, y: 999 }, rect, image)).toEqual({ x: 0, y: 1200 });
  });

  it("puts the arrow head's barbs behind the tip, one each side", () => {
    const [a, b] = arrowHead({ x: 0, y: 0 }, { x: 100, y: 0 }, 10);
    expect(a.x).toBeLessThan(100);
    expect(b.x).toBeLessThan(100);
    expect(Math.sign(a.y)).toBe(-Math.sign(b.y));
  });

  it("drops a click without a drag and empty text", () => {
    const p = { x: 5, y: 5 };
    expect(isMeaningful({ kind: "box", color: "red", from: p, to: p }, 4)).toBe(false);
    expect(isMeaningful({ kind: "text", color: "red", at: p, text: "  " }, 4)).toBe(false);
    expect(isMeaningful({ kind: "arrow", color: "red", from: p, to: { x: 50, y: 5 } }, 4)).toBe(
      true,
    );
  });

  it("keeps strokes visible on small images", () => {
    expect(strokeWidthFor(300)).toBe(2);
    expect(strokeWidthFor(2400)).toBe(6);
  });
});

describe("markup Page line", () => {
  it("uses the note as the caption, or Markup when there is none", () => {
    expect(markupPageLine("  Button\n too far left ", "abc.png")).toBe(
      "Button too far left ![markup](img:abc.png)",
    );
    expect(markupPageLine("", "abc.png")).toBe("Markup ![markup](img:abc.png)");
  });

  const measure = {
    font: "",
    save() {},
    restore() {},
    measureText: (text: string) => ({ width: text.length * 10 }) as TextMetrics,
  };
  const label: TextShape = {
    kind: "text",
    color: "#ef4444",
    at: { x: 100, y: 50 },
    text: "hi",
    size: 20,
  };

  it("boxes a label as its words plus padding, and finds the topmost one under a point", () => {
    expect(textBox(measure, label, 1600)).toEqual({ x: 100, y: 50, w: 36, h: 36 });
    const other: TextShape = { ...label, at: { x: 110, y: 60 } };
    expect(textAt(measure, [label, other], { x: 120, y: 70 }, 1600)).toBe(1);
    expect(textAt(measure, [label, other], { x: 500, y: 500 }, 1600)).toBeNull();
  });

  it("resizes a label from its corner grip, within limits", () => {
    const box = textBox(measure, label, 1600);
    expect(onGrip({ x: 136, y: 86 }, box, 1600)).toBe(true);
    expect(resizedText(label, box, 36, 1600).size).toBe(40);
    expect(resizedText(label, box, -500, 1600).size).toBe(8);
  });

  it("selects any mark under the pointer, moves it, and drags a shape's end point", () => {
    const arrow = {
      kind: "arrow",
      color: "#ef4444",
      from: { x: 0, y: 0 },
      to: { x: 100, y: 0 },
    } as const;
    const box = {
      kind: "box",
      color: "#ef4444",
      from: { x: 200, y: 200 },
      to: { x: 300, y: 300 },
    } as const;
    expect(shapeAt(measure, [arrow, box], { x: 50, y: 3 }, 800)).toBe(0);
    expect(shapeAt(measure, [arrow, box], { x: 250, y: 250 }, 800)).toBe(1);
    expect(shapeAt(measure, [arrow, box], { x: 50, y: 150 }, 800)).toBeNull();
    expect(movedShape(arrow, 10, 5)).toMatchObject({ from: { x: 10, y: 5 }, to: { x: 110, y: 5 } });
    expect(regripped(measure, box, 20, 0, 800)).toMatchObject({ to: { x: 320, y: 300 } });
  });
});
