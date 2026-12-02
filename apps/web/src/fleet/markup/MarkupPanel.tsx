import type { ScopedThreadRef } from "@t3tools/contracts";
import {
  CircleIcon,
  ImageUpIcon,
  MoveUpRightIcon,
  PencilIcon,
  SquareIcon,
  Trash2Icon,
  TypeIcon,
  Undo2Icon,
} from "lucide-react";
import {
  useEffect,
  useRef,
  useState,
  type ClipboardEvent,
  type DragEvent,
  type KeyboardEvent,
  type PointerEvent,
} from "react";

import { Button } from "~/components/ui/button";
import { cn } from "~/lib/utils";

import { openMarkup, useMarkupImage } from "./markupImage";
import {
  addMarkupToComment,
  addMarkupToPage,
  canvasFile,
  copyMarkup,
  sendMarkupToChat,
} from "./markupOutput";
import {
  isMeaningful,
  MARKUP_COLORS,
  paintShape,
  toImagePoint,
  type MarkupPoint,
  type MarkupShape,
  type MarkupTool,
} from "./markupShapes";

const TOOLS: ReadonlyArray<{ tool: MarkupTool; label: string; Icon: typeof PencilIcon }> = [
  { tool: "pen", label: "Pen (P)", Icon: PencilIcon },
  { tool: "arrow", label: "Arrow (A)", Icon: MoveUpRightIcon },
  { tool: "box", label: "Box (B)", Icon: SquareIcon },
  { tool: "circle", label: "Circle (C)", Icon: CircleIcon },
  { tool: "text", label: "Text (T)", Icon: TypeIcon },
];
const TOOL_KEYS: Record<string, MarkupTool> = {
  p: "pen",
  a: "arrow",
  b: "box",
  c: "circle",
  t: "text",
};

type Status = { kind: "idle" } | { kind: "busy" } | { kind: "done" | "error"; text: string };

/** Fleet fork: the Markup surface — draw on a picture, then send it to the chat or the Page. */
export function MarkupPanel(props: { readonly threadRef: ScopedThreadRef }) {
  const image = useMarkupImage(props.threadRef);
  const takeFile = (file: File | null | undefined) => {
    if (!file || !file.type.startsWith("image/")) return;
    openMarkup(props.threadRef, { src: URL.createObjectURL(file), name: file.name });
  };
  const onPaste = (event: ClipboardEvent) => {
    const file = [...event.clipboardData.files].find((f) => f.type.startsWith("image/"));
    if (file) {
      event.preventDefault();
      takeFile(file);
    }
  };
  const onDrop = (event: DragEvent) => {
    event.preventDefault();
    takeFile([...event.dataTransfer.files].find((f) => f.type.startsWith("image/")));
  };
  return (
    <div
      className="flex size-full min-h-0 flex-col bg-background"
      onPaste={onPaste}
      onDragOver={(event) => event.preventDefault()}
      onDrop={onDrop}
    >
      {image ? (
        <MarkupEditor
          key={image.key}
          threadRef={props.threadRef}
          src={image.src}
          name={image.name}
          commentLine={image.commentLine}
        />
      ) : (
        <div className="flex flex-1 flex-col items-center justify-center gap-3 p-6 text-center text-sm text-muted-foreground">
          <p className="max-w-80">
            Nothing to mark up yet. Use <b>Mark up</b> in the browser toolbar, on a picture in the
            chat or on the Page, or paste or drop an image here.
          </p>
          <label className="inline-flex cursor-pointer items-center gap-1.5 rounded-md border px-2.5 py-1 text-xs font-medium text-foreground hover:bg-accent">
            <ImageUpIcon className="size-3.5" aria-hidden />
            Choose an image
            <input
              type="file"
              accept="image/*"
              className="sr-only"
              onChange={(event) => takeFile(event.target.files?.[0])}
            />
          </label>
        </div>
      )}
    </div>
  );
}

function MarkupEditor(props: {
  readonly threadRef: ScopedThreadRef;
  readonly src: string;
  readonly name: string;
  readonly commentLine?: string | undefined;
}) {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const stageRef = useRef<HTMLDivElement | null>(null);
  const [picture, setPicture] = useState<HTMLImageElement | null>(null);
  const [failed, setFailed] = useState(false);
  const [tool, setTool] = useState<MarkupTool>("arrow");
  const [color, setColor] = useState(MARKUP_COLORS[0] ?? "#ef4444");
  const [shapes, setShapes] = useState<readonly MarkupShape[]>([]);
  const [draft, setDraft] = useState<MarkupShape | null>(null);
  const [typing, setTyping] = useState<{ at: MarkupPoint; left: number; top: number } | null>(null);
  const [typed, setTyped] = useState("");
  const [note, setNote] = useState("");
  const [status, setStatus] = useState<Status>({ kind: "idle" });
  const pointerRef = useRef<number | null>(null);
  const textRef = useRef<HTMLInputElement | null>(null);

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- focuses the text box once it is placed, after the click settles
  useEffect(() => {
    if (!typing) return;
    const frame = requestAnimationFrame(() => textRef.current?.focus());
    return () => cancelAnimationFrame(frame);
  }, [typing]);

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- loads the picture element the canvas paints from
  useEffect(() => {
    const img = new Image();
    img.onload = () => setPicture(img);
    img.onerror = () => setFailed(true);
    img.src = props.src;
  }, [props.src]);

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- repaints the canvas from the picture and the shapes
  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas || !picture) return;
    canvas.width = picture.naturalWidth;
    canvas.height = picture.naturalHeight;
    const ctx = canvas.getContext("2d");
    if (!ctx) return;
    ctx.drawImage(picture, 0, 0);
    for (const shape of draft ? [...shapes, draft] : shapes) paintShape(ctx, shape, canvas.width);
  }, [picture, shapes, draft]);

  const pointAt = (event: { clientX: number; clientY: number }): MarkupPoint | null => {
    const canvas = canvasRef.current;
    if (!canvas) return null;
    return toImagePoint(
      { x: event.clientX, y: event.clientY },
      canvas.getBoundingClientRect(),
      canvas,
    );
  };

  const commitText = () => {
    if (typing && typed.trim()) {
      setShapes((all) => [...all, { kind: "text", color, at: typing.at, text: typed }]);
    }
    setTyping(null);
    setTyped("");
  };

  const onPointerDown = (event: PointerEvent<HTMLCanvasElement>) => {
    const at = pointAt(event);
    if (!at || event.button !== 0) return;
    if (tool === "text") {
      // Keep focus off the canvas (and the chat composer) so the text box below gets the keys.
      event.preventDefault();
      commitText();
      const stage = stageRef.current?.getBoundingClientRect();
      if (!stage) return;
      setTyping({ at, left: event.clientX - stage.left, top: event.clientY - stage.top });
      return;
    }
    event.currentTarget.setPointerCapture(event.pointerId);
    pointerRef.current = event.pointerId;
    setDraft(
      tool === "pen"
        ? { kind: "pen", color, points: [at] }
        : { kind: tool, color, from: at, to: at },
    );
  };

  const onPointerMove = (event: PointerEvent<HTMLCanvasElement>) => {
    if (pointerRef.current !== event.pointerId) return;
    const at = pointAt(event);
    if (!at) return;
    setDraft((current) => {
      if (!current) return current;
      if (current.kind === "pen") return { ...current, points: [...current.points, at] };
      if (current.kind === "text") return current;
      return { ...current, to: at };
    });
  };

  const onPointerUp = (event: PointerEvent<HTMLCanvasElement>) => {
    if (pointerRef.current !== event.pointerId) return;
    pointerRef.current = null;
    const canvas = canvasRef.current;
    if (draft && canvas && isMeaningful(draft, canvas.width / 200)) {
      setShapes((all) => [...all, draft]);
    }
    setDraft(null);
  };

  const onKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    if (event.target instanceof HTMLInputElement) return;
    if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === "z") {
      event.preventDefault();
      setShapes((all) => all.slice(0, -1));
      return;
    }
    const next =
      !event.ctrlKey && !event.metaKey && !event.altKey && TOOL_KEYS[event.key.toLowerCase()];
    if (next) setTool(next);
  };

  const deliver = async (to: "chat" | "page" | "copy" | "comment") => {
    commitText();
    const canvas = canvasRef.current;
    if (!canvas) return;
    setStatus({ kind: "busy" });
    try {
      if (to === "copy") {
        await copyMarkup(canvas);
        setStatus({ kind: "done", text: "Copied. Paste it anywhere." });
        return;
      }
      // Let a just-committed text shape paint before flattening.
      await new Promise((resolve) => requestAnimationFrame(resolve));
      const base = props.name.replace(/\.[a-z0-9]+$/i, "") || "markup";
      const file = await canvasFile(canvas, `${base}-markup`);
      if (to === "comment" && props.commentLine !== undefined) {
        await addMarkupToComment(props.threadRef.threadId, file, note, props.commentLine);
        setStatus({ kind: "done", text: "Saved as a comment on that Page line" });
      } else if (to === "chat") {
        if (!sendMarkupToChat(props.threadRef, file))
          throw new Error("The chat did not take the picture");
        setStatus({ kind: "done", text: "Attached to your next message" });
      } else {
        await addMarkupToPage(props.threadRef.threadId, file, note);
        setStatus({ kind: "done", text: "Added under Feedback on the Page" });
      }
    } catch (error) {
      setStatus({
        kind: "error",
        text: error instanceof Error ? error.message : "Something went wrong",
      });
    }
  };

  return (
    <div className="flex min-h-0 flex-1 flex-col outline-none" tabIndex={-1} onKeyDown={onKeyDown}>
      <div className="flex flex-wrap items-center gap-1 border-b px-2 py-1.5">
        {TOOLS.map(({ tool: value, label, Icon }) => (
          <Button
            key={value}
            size="icon-xs"
            variant={tool === value ? "default" : "ghost"}
            aria-label={label}
            title={label}
            aria-pressed={tool === value}
            onClick={() => setTool(value)}
          >
            <Icon />
          </Button>
        ))}
        <span className="mx-1 h-4 w-px bg-border" />
        {MARKUP_COLORS.map((value) => (
          <button
            key={value}
            type="button"
            aria-label={`Colour ${value}`}
            aria-pressed={color === value}
            onClick={() => setColor(value)}
            className={cn(
              "size-5 cursor-pointer rounded-full border border-border",
              color === value && "ring-2 ring-ring ring-offset-1 ring-offset-background",
            )}
            style={{ background: value }}
          />
        ))}
        <span className="mx-1 h-4 w-px bg-border" />
        <Button
          size="icon-xs"
          variant="ghost"
          aria-label="Undo (Ctrl+Z)"
          title="Undo (Ctrl+Z)"
          disabled={shapes.length === 0}
          onClick={() => setShapes((all) => all.slice(0, -1))}
        >
          <Undo2Icon />
        </Button>
        <Button
          size="icon-xs"
          variant="ghost"
          aria-label="Clear all marks"
          title="Clear all marks"
          disabled={shapes.length === 0}
          onClick={() => setShapes([])}
        >
          <Trash2Icon />
        </Button>
      </div>

      <div
        ref={stageRef}
        className="relative flex min-h-0 flex-1 items-center justify-center overflow-hidden bg-muted/40 p-2"
      >
        {failed ? (
          <p className="text-sm text-muted-foreground">This picture could not be opened.</p>
        ) : (
          <canvas
            ref={canvasRef}
            aria-label={`Markup of ${props.name}`}
            className={cn(
              "block max-h-full max-w-full touch-none shadow-sm",
              tool === "text" ? "cursor-text" : "cursor-crosshair",
            )}
            onPointerDown={onPointerDown}
            onPointerMove={onPointerMove}
            onPointerUp={onPointerUp}
            onPointerCancel={onPointerUp}
          />
        )}
        {typing ? (
          <input
            ref={textRef}
            value={typed}
            placeholder="Type, then Enter"
            onChange={(event) => setTyped(event.target.value)}
            onBlur={commitText}
            onKeyDown={(event) => {
              if (event.key === "Enter") commitText();
              if (event.key === "Escape") {
                setTyping(null);
                setTyped("");
              }
            }}
            className="absolute min-w-40 rounded border bg-background/95 px-1.5 py-0.5 text-sm shadow"
            style={{ left: typing.left, top: typing.top, color }}
          />
        ) : null}
      </div>

      <div className="flex flex-wrap items-center gap-2 border-t px-2 py-1.5">
        {props.commentLine !== undefined ? (
          <div className="w-full truncate text-xs text-muted-foreground">
            For the Page line: <span className="text-foreground">{props.commentLine}</span>
          </div>
        ) : null}
        <input
          value={note}
          onChange={(event) => setNote(event.target.value)}
          placeholder={
            props.commentLine !== undefined
              ? "What's wrong or what to change"
              : "Note for the Page (optional)"
          }
          className="h-7 min-w-40 flex-1 rounded-md border bg-background px-2 text-sm"
        />
        {props.commentLine !== undefined ? (
          <Button
            size="xs"
            disabled={!picture || status.kind === "busy"}
            onClick={() => void deliver("comment")}
          >
            Add to comment
          </Button>
        ) : null}
        <Button
          size="xs"
          variant={props.commentLine !== undefined ? "outline" : "default"}
          disabled={!picture || status.kind === "busy"}
          onClick={() => void deliver("chat")}
        >
          Send to chat
        </Button>
        <Button
          size="xs"
          variant="outline"
          disabled={!picture || status.kind === "busy"}
          onClick={() => void deliver("page")}
        >
          Add to Page
        </Button>
        <Button
          size="xs"
          variant="outline"
          disabled={!picture || status.kind === "busy"}
          onClick={() => void deliver("copy")}
        >
          Copy
        </Button>
        {status.kind === "done" || status.kind === "error" ? (
          <span
            role="status"
            className={cn(
              "w-full text-xs",
              status.kind === "error" ? "text-destructive" : "text-muted-foreground",
            )}
          >
            {status.text}
          </span>
        ) : null}
      </div>
    </div>
  );
}
