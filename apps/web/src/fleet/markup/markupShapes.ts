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
      readonly at: MarkupPoint;
      readonly text: string;
    };

export const MARKUP_COLORS = ["#ef4444", "#f59e0b", "#22c55e", "#3b82f6", "#ffffff", "#111111"];

/** Stroke width that reads the same on a phone screenshot and a 4K one. */
export function strokeWidthFor(imageWidth: number): number {
  return Math.max(2, Math.round(imageWidth / 400));
}

function fontSizeFor(imageWidth: number): number {
  return Math.max(14, Math.round(imageWidth / 45));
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
      const size = fontSizeFor(imageWidth);
      ctx.font = `600 ${size}px system-ui, sans-serif`;
      ctx.textBaseline = "top";
      // A dark or light halo keeps the words readable on any background.
      ctx.lineWidth = Math.max(2, size / 8);
      ctx.strokeStyle = shape.color === "#111111" ? "#ffffff" : "#000000";
      shape.text.split("\n").forEach((line, i) => {
        ctx.strokeText(line, shape.at.x, shape.at.y + i * size * 1.2);
        ctx.fillText(line, shape.at.x, shape.at.y + i * size * 1.2);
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
