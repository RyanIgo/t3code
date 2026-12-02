/** Fleet fork: the shapes of an image markup, in the image's own pixels, and how they paint. */

export type MarkupTool = "pen" | "arrow" | "box" | "circle" | "text";

export interface MarkupPoint {
  readonly x: number;
  readonly y: number;
}

export type MarkupShape =
  | { readonly kind: "pen"; readonly color: string; readonly points: readonly MarkupPoint[] }
  | {
      readonly kind: "arrow" | "box" | "circle";
      readonly color: string;
      readonly from: MarkupPoint;
      readonly to: MarkupPoint;
    }
  | {
      readonly kind: "text";
      readonly color: string;
      /** Top-left corner of the label. */
      readonly at: MarkupPoint;
      readonly text: string;
      /** Font size in image pixels; unset means the default for the image's width. */
      readonly size?: number | undefined;
    };

export type TextShape = Extract<MarkupShape, { kind: "text" }>;

export const MARKUP_COLORS = ["#ef4444", "#f59e0b", "#22c55e", "#3b82f6", "#ffffff", "#111111"];

/** Stroke width that reads the same on a phone screenshot and a 4K one. */
export function strokeWidthFor(imageWidth: number): number {
  return Math.max(2, Math.round(imageWidth / 400));
}

function fontSizeFor(imageWidth: number): number {
  return Math.max(14, Math.round(imageWidth / 60));
}

export const textSizeOf = (shape: TextShape, imageWidth: number) =>
  shape.size ?? fontSizeFor(imageWidth);

/** A clean UI face, the label look of a screenshot callout rather than outlined meme text. */
export const markupFont = (size: number) =>
  `500 ${size}px Inter, "Segoe UI", system-ui, -apple-system, sans-serif`;

const LIGHT_COLORS = new Set(["#ffffff", "#f59e0b", "#22c55e"]);
/** Dark words on light labels, white on dark ones. */
export const labelInk = (color: string) => (LIGHT_COLORS.has(color) ? "#111111" : "#ffffff");

const LINE_HEIGHT = 1.25;
const padOf = (size: number) => Math.round(size * 0.4);

export interface MarkupBox {
  readonly x: number;
  readonly y: number;
  readonly w: number;
  readonly h: number;
}

type Measure = Pick<CanvasRenderingContext2D, "save" | "restore" | "measureText"> & {
  font: string;
};

/** The label's box in image pixels: the words plus padding. */
export function textBox(ctx: Measure, shape: TextShape, imageWidth: number): MarkupBox {
  const size = textSizeOf(shape, imageWidth);
  ctx.save();
  ctx.font = markupFont(size);
  const lines = shape.text.split("\n");
  const width = Math.max(0, ...lines.map((line) => ctx.measureText(line).width));
  ctx.restore();
  const pad = padOf(size);
  return {
    x: shape.at.x,
    y: shape.at.y,
    w: width + pad * 2,
    h: size * (1 + (lines.length - 1) * LINE_HEIGHT) + pad * 2,
  };
}

/** Size of the corner grip that resizes a selected label, in image pixels. */
const gripSize = (imageWidth: number) => Math.max(10, Math.round(imageWidth / 100));

function inBox(p: MarkupPoint, box: MarkupBox, slack = 0): boolean {
  return (
    p.x >= box.x - slack &&
    p.x <= box.x + box.w + slack &&
    p.y >= box.y - slack &&
    p.y <= box.y + box.h + slack
  );
}

export function onGrip(p: MarkupPoint, box: MarkupBox, imageWidth: number): boolean {
  const grip = gripSize(imageWidth);
  return Math.abs(p.x - (box.x + box.w)) <= grip && Math.abs(p.y - (box.y + box.h)) <= grip;
}

/** The topmost label under the point, or null. */
export function textAt(
  ctx: Measure,
  shapes: readonly MarkupShape[],
  p: MarkupPoint,
  imageWidth: number,
): number | null {
  for (let i = shapes.length - 1; i >= 0; i--) {
    const shape = shapes[i];
    if (shape?.kind === "text" && inBox(p, textBox(ctx, shape, imageWidth))) return i;
  }
  return null;
}

/** A dragged grip: the new size keeps the label's corner under the pointer, within sane limits. */
export function resizedText(
  shape: TextShape,
  box: MarkupBox,
  dy: number,
  imageWidth: number,
): TextShape {
  const size = textSizeOf(shape, imageWidth);
  const next = (size * Math.max(1, box.h + dy)) / box.h;
  return { ...shape, size: Math.round(Math.min(imageWidth / 6, Math.max(8, next))) };
}

/** The dashed outline and corner grip of the selected label (never part of the saved picture). */
export function paintSelection(
  ctx: CanvasRenderingContext2D,
  box: MarkupBox,
  imageWidth: number,
): void {
  const width = Math.max(1, strokeWidthFor(imageWidth) / 2);
  const grip = gripSize(imageWidth);
  ctx.save();
  ctx.lineWidth = width;
  ctx.strokeStyle = "#3b82f6";
  ctx.setLineDash([width * 4, width * 3]);
  ctx.strokeRect(box.x - width * 2, box.y - width * 2, box.w + width * 4, box.h + width * 4);
  ctx.setLineDash([]);
  ctx.fillStyle = "#ffffff";
  ctx.fillRect(box.x + box.w - grip / 2, box.y + box.h - grip / 2, grip, grip);
  ctx.strokeRect(box.x + box.w - grip / 2, box.y + box.h - grip / 2, grip, grip);
  ctx.restore();
}

/** A pointer position on the displayed canvas, in the image's pixels (clamped to the image). */
export function toImagePoint(
  client: MarkupPoint,
  rect: {
    readonly left: number;
    readonly top: number;
    readonly width: number;
    readonly height: number;
  },
  image: { readonly width: number; readonly height: number },
): MarkupPoint {
  const x = ((client.x - rect.left) / rect.width) * image.width;
  const y = ((client.y - rect.top) / rect.height) * image.height;
  return {
    x: Math.min(image.width, Math.max(0, x)),
    y: Math.min(image.height, Math.max(0, y)),
  };
}

/** The two barbs of an arrow head at `to`, each `length` long, 28° off the shaft. */
export function arrowHead(
  from: MarkupPoint,
  to: MarkupPoint,
  length: number,
): readonly [MarkupPoint, MarkupPoint] {
  const angle = Math.atan2(to.y - from.y, to.x - from.x);
  const spread = (28 * Math.PI) / 180;
  const barb = (offset: number) => ({
    x: to.x - length * Math.cos(angle + offset),
    y: to.y - length * Math.sin(angle + offset),
  });
  return [barb(spread), barb(-spread)];
}

/** Shapes too small to mean anything (a click without a drag) are dropped. */
export function isMeaningful(shape: MarkupShape, minSize: number): boolean {
  switch (shape.kind) {
    case "pen":
      return shape.points.length > 1;
    case "text":
      return shape.text.trim().length > 0;
    default:
      return Math.hypot(shape.to.x - shape.from.x, shape.to.y - shape.from.y) >= minSize;
  }
}

export function paintShape(
  ctx: CanvasRenderingContext2D,
  shape: MarkupShape,
  imageWidth: number,
): void {
  const width = strokeWidthFor(imageWidth);
  ctx.save();
  ctx.strokeStyle = shape.color;
  ctx.fillStyle = shape.color;
  ctx.lineWidth = width;
  ctx.lineCap = "round";
  ctx.lineJoin = "round";
  switch (shape.kind) {
    case "pen": {
      ctx.beginPath();
      shape.points.forEach((p, i) => (i === 0 ? ctx.moveTo(p.x, p.y) : ctx.lineTo(p.x, p.y)));
      ctx.stroke();
      break;
    }
    case "arrow": {
      const [a, b] = arrowHead(shape.from, shape.to, width * 6);
      ctx.beginPath();
      ctx.moveTo(shape.from.x, shape.from.y);
      ctx.lineTo(shape.to.x, shape.to.y);
      ctx.moveTo(a.x, a.y);
      ctx.lineTo(shape.to.x, shape.to.y);
      ctx.lineTo(b.x, b.y);
      ctx.stroke();
      break;
    }
    case "box": {
      ctx.strokeRect(
        Math.min(shape.from.x, shape.to.x),
        Math.min(shape.from.y, shape.to.y),
        Math.abs(shape.to.x - shape.from.x),
        Math.abs(shape.to.y - shape.from.y),
      );
      break;
    }
    case "circle": {
      ctx.beginPath();
      ctx.ellipse(
        (shape.from.x + shape.to.x) / 2,
        (shape.from.y + shape.to.y) / 2,
        Math.abs(shape.to.x - shape.from.x) / 2,
        Math.abs(shape.to.y - shape.from.y) / 2,
        0,
        0,
        Math.PI * 2,
      );
      ctx.stroke();
      break;
    }
    case "text": {
      const size = textSizeOf(shape, imageWidth);
      const box = textBox(ctx, shape, imageWidth);
      const pad = padOf(size);
      ctx.beginPath();
      if (typeof ctx.roundRect === "function") ctx.roundRect(box.x, box.y, box.w, box.h, pad * 0.8);
      else ctx.rect(box.x, box.y, box.w, box.h);
      ctx.shadowColor = "rgba(0, 0, 0, 0.25)";
      ctx.shadowBlur = pad;
      ctx.shadowOffsetY = pad / 4;
      ctx.fill();
      ctx.shadowColor = "transparent";
      ctx.font = markupFont(size);
      ctx.textBaseline = "top";
      ctx.fillStyle = labelInk(shape.color);
      shape.text.split("\n").forEach((line, i) => {
        ctx.fillText(line, box.x + pad, box.y + pad + i * size * LINE_HEIGHT);
      });
      break;
    }
  }
  ctx.restore();
}

/** The Page line for a markup: the note (or "Markup") and the picture, as an open item. */
export function markupPageLine(note: string, imageId: string): string {
  const caption = note.replace(/\s+/g, " ").trim() || "Markup";
  return `${caption} ![markup](img:${imageId})`;
}
