import { CheckIcon, Undo2Icon, XIcon } from "lucide-react";
import { useEffect, useRef, useState } from "react";

import { Button } from "~/components/ui/button";

import { canvasFile } from "../markup/markupOutput";
import { Tip } from "../TipButton";

type Stroke = ReadonlyArray<{ readonly x: number; readonly y: number }>;

/** The picture, then each stroke in red on top. */
function paintStrokes(el: HTMLCanvasElement, img: HTMLImageElement, list: ReadonlyArray<Stroke>) {
  const ctx = el.getContext("2d");
  if (!ctx) return;
  ctx.drawImage(img, 0, 0, el.width, el.height);
  ctx.strokeStyle = "#ef4444";
  ctx.lineWidth = Math.max(4, el.width / 160);
  ctx.lineCap = "round";
  ctx.lineJoin = "round";
  for (const stroke of list) {
    ctx.beginPath();
    stroke.forEach((point, index) =>
      index === 0 ? ctx.moveTo(point.x, point.y) : ctx.lineTo(point.x, point.y),
    );
    ctx.stroke();
  }
}

/**
 * Fleet fork (#2): draw on a picture with a finger before it goes on a ticket. Red pen and Undo;
 * Done hands back the marked-up picture as a file. (The chat's Mark up panel is tied to a chat's
 * browser; a phone ticket has neither.)
 */
export function PhoneMarkup(props: {
  readonly src: string;
  readonly onDone: (file: File) => void;
  readonly onCancel: () => void;
}) {
  const canvas = useRef<HTMLCanvasElement>(null);
  const image = useRef<HTMLImageElement | null>(null);
  const [strokes, setStrokes] = useState<ReadonlyArray<Stroke>>([]);
  const drawing = useRef<{ x: number; y: number }[] | null>(null);
  const [ready, setReady] = useState(false);

  const paint = (list: ReadonlyArray<Stroke>) => {
    if (canvas.current && image.current) paintStrokes(canvas.current, image.current, list);
  };

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- loads each picture into the canvas once it is mounted
  useEffect(() => {
    const img = new Image();
    img.onload = () => {
      const el = canvas.current;
      if (!el) return;
      const scale = Math.min(1, 2400 / Math.max(img.naturalWidth, img.naturalHeight));
      el.width = Math.round(img.naturalWidth * scale);
      el.height = Math.round(img.naturalHeight * scale);
      image.current = img;
      setReady(true);
      paintStrokes(el, img, []);
    };
    img.src = props.src;
  }, [props.src]);

  const point = (event: React.PointerEvent<HTMLCanvasElement>) => {
    const el = event.currentTarget;
    const box = el.getBoundingClientRect();
    return {
      x: ((event.clientX - box.left) / box.width) * el.width,
      y: ((event.clientY - box.top) / box.height) * el.height,
    };
  };

  return (
    <div data-keyboard-avoid className="fixed inset-0 z-70 flex flex-col bg-black">
      <div className="pt-safe">
        <div className="flex items-center gap-2 p-2 text-white">
          <Tip tip="Cancel">
            <Button size="icon-xl" variant="ghost" aria-label="Cancel" onClick={props.onCancel}>
              <XIcon className="text-white" />
            </Button>
          </Tip>
          <span className="flex-1 text-sm">Draw on the picture</span>
          <Tip tip="Undo">
            <Button
              size="icon-xl"
              variant="ghost"
              aria-label="Undo"
              disabled={strokes.length === 0}
              onClick={() => {
                const next = strokes.slice(0, -1);
                setStrokes(next);
                paint(next);
              }}
            >
              <Undo2Icon className="text-white" />
            </Button>
          </Tip>
          <Button
            disabled={!ready}
            onClick={() => {
              const el = canvas.current;
              if (el) void canvasFile(el, "marked-up").then(props.onDone);
            }}
          >
            <CheckIcon /> Done
          </Button>
        </div>
      </div>
      <div className="flex min-h-0 flex-1 items-center justify-center p-2">
        <canvas
          ref={canvas}
          className="max-h-full max-w-full touch-none"
          onPointerDown={(event) => {
            event.currentTarget.setPointerCapture(event.pointerId);
            drawing.current = [point(event)];
          }}
          onPointerMove={(event) => {
            if (!drawing.current) return;
            drawing.current.push(point(event));
            paint([...strokes, drawing.current]);
          }}
          onPointerUp={() => {
            if (drawing.current && drawing.current.length > 1) {
              const next = [...strokes, drawing.current];
              setStrokes(next);
              paint(next);
            }
            drawing.current = null;
          }}
        />
      </div>
    </div>
  );
}
