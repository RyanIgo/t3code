import type { ScopedThreadRef } from "@t3tools/contracts";
import {
  AArrowDownIcon,
  AArrowUpIcon,
  CircleIcon,
  MessageSquarePlusIcon,
  MousePointer2Icon,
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
import { toastManager } from "~/components/ui/toast";
import { cn } from "~/lib/utils";

import { useRightPanelStore } from "../../rightPanelStore";
import { useStableCallback } from "../../hooks/useStableCallback";
import { openMarkup, registerPendingMarkup, useMarkupImage, useMarkupTarget } from "./markupImage";
import {
  addMarkupToComment,
  addMarkupToPage,
  canvasFile,
  copyMarkup,
  sendMarkupToChat,
} from "./markupOutput";
import {
  isMeaningful,
  labelInk,
  MARKUP_COLORS,
  markupFont,
  gripOf,
  movedShape,
  nearGrip,
  paintSelection,
  paintShape,
  regripped,
  shapeAt,
  shapeBounds,
  textAt,
  textSizeOf,
  toImagePoint,
  type MarkupPoint,
  type MarkupShape,
  type MarkupTool,
  type TextShape,
} from "./markupShapes";

/** A mark being dragged by its body (move) or its grip (resize). */
interface MarkDrag {
  readonly mode: "move" | "resize";
  readonly index: number;
  readonly start: MarkupPoint;
  readonly origin: MarkupShape;
  readonly before: readonly MarkupShape[];
  moved: boolean;
}

const SIZE_STEP = 1.25;

const TOOLS: ReadonlyArray<{ tool: MarkupTool; label: string; Icon: typeof PencilIcon }> = [
  { tool: "select", label: "Select, move, resize (V)", Icon: MousePointer2Icon },
  { tool: "pen", label: "Pen (P)", Icon: PencilIcon },
  { tool: "arrow", label: "Arrow (A)", Icon: MoveUpRightIcon },
  { tool: "box", label: "Box (B)", Icon: SquareIcon },
  { tool: "circle", label: "Circle (C)", Icon: CircleIcon },
  { tool: "text", label: "Text (T)", Icon: TypeIcon },
];
const TOOL_KEYS: Record<string, MarkupTool> = {
  v: "select",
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
  const workItem = useMarkupTarget(props.threadRef.threadId);
  const [picture, setPicture] = useState<HTMLImageElement | null>(null);
  const [failed, setFailed] = useState(false);
  const [tool, setTool] = useState<MarkupTool>("pen");
  const [color, setColor] = useState(MARKUP_COLORS[0] ?? "#ef4444");
  const [shapes, setShapes] = useState<readonly MarkupShape[]>([]);
  const [draft, setDraft] = useState<MarkupShape | null>(null);
  const [typing, setTyping] = useState<{
    at: MarkupPoint;
    size: number | undefined;
    color: string;
    /** The label being edited, put back if the edit is cancelled. */
    restore?: TextShape | undefined;
    /** Where the text box sits on screen, and screen pixels per image pixel. */
    left: number;
    top: number;
    scale: number;
    /** The font size in image pixels when `size` is unset. */
    base: number;
  } | null>(null);
  const [selected, setSelected] = useState<number | null>(null);
  const [past, setPast] = useState<ReadonlyArray<readonly MarkupShape[]>>([]);
  const [newTextSize, setNewTextSize] = useState<number | undefined>(undefined);
  const dragRef = useRef<MarkDrag | null>(null);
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
    const chosen = selected === null ? undefined : shapes[selected];
    if (chosen)
      paintSelection(
        ctx,
        shapeBounds(ctx, chosen, canvas.width),
        gripOf(ctx, chosen, canvas.width),
        canvas.width,
      );
  }, [picture, shapes, draft, selected]);

  /** Every change to the marks goes through here so Undo steps back through them. */
  const commit = (next: readonly MarkupShape[]) => {
    setPast((all) => [...all, shapes]);
    setShapes(next);
  };
  const undo = () => {
    const previous = past.at(-1);
    if (!previous) return;
    setPast((all) => all.slice(0, -1));
    setShapes(previous);
    setSelected(null);
  };
  const context = () => canvasRef.current?.getContext("2d") ?? null;
  /** Where an image point sits on screen, relative to the stage the text box is placed in. */
  const screenOf = (at: MarkupPoint) => {
    const canvas = canvasRef.current;
    const stage = stageRef.current?.getBoundingClientRect();
    if (!canvas || !stage) return null;
    const rect = canvas.getBoundingClientRect();
    const scale = rect.width / canvas.width;
    return {
      left: rect.left - stage.left + at.x * scale,
      top: rect.top - stage.top + at.y * scale,
      scale,
    };
  };
  const startTyping = (
    at: MarkupPoint,
    size: number | undefined,
    textColor: string,
    restore?: TextShape,
  ) => {
    const canvas = canvasRef.current;
    const spot = screenOf(at);
    if (!canvas || !spot) return;
    const base = textSizeOf({ kind: "text", color: textColor, at, text: "" }, canvas.width);
    setTyping({ at, size, color: textColor, restore, ...spot, base });
  };
  const editText = (index: number) => {
    const shape = shapes[index];
    if (shape?.kind !== "text") return;
    commit(shapes.filter((_, i) => i !== index));
    setSelected(null);
    startTyping(shape.at, shape.size, shape.color, shape);
    setTyped(shape.text);
  };
  const changeSize = (factor: number) => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const chosen = selected === null ? undefined : shapes[selected];
    if (chosen?.kind === "text") {
      const size = Math.round(Math.max(8, textSizeOf(chosen, canvas.width) * factor));
      commit(shapes.map((shape, i) => (i === selected ? { ...chosen, size } : shape)));
      return;
    }
    const base = textSizeOf({ kind: "text", color, at: { x: 0, y: 0 }, text: "" }, canvas.width);
    setNewTextSize(Math.round(Math.max(8, (newTextSize ?? base) * factor)));
    if (typing)
      setTyping({ ...typing, size: Math.round(Math.max(8, (typing.size ?? base) * factor)) });
  };
  /** A note label just below the selected mark, typed in place. */
  const annotate = () => {
    const canvas = canvasRef.current;
    const ctx = context();
    const chosen = selected === null ? undefined : shapes[selected];
    if (!canvas || !ctx || !chosen) return;
    const box = shapeBounds(ctx, chosen, canvas.width);
    setSelected(null);
    startTyping(
      { x: box.x, y: Math.min(canvas.height - 10, box.y + box.h + canvas.width / 150) },
      newTextSize,
      chosen.color,
    );
  };
  const pickColor = (value: string) => {
    setColor(value);
    const chosen = selected === null ? undefined : shapes[selected];
    if (chosen && chosen.color !== value)
      commit(shapes.map((shape, i) => (i === selected ? { ...shape, color: value } : shape)));
    if (typing) setTyping({ ...typing, color: value });
  };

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
      const shape: TextShape = {
        kind: "text",
        color: typing.color,
        at: typing.at,
        text: typed,
        ...(typing.size === undefined ? {} : { size: typing.size }),
      };
      // An edited label keeps its place in the stack; Undo before the edit already holds it.
      if (typing.restore) setShapes((all) => [...all, shape]);
      else commit([...shapes, shape]);
    }
    setTyping(null);
    setTyped("");
  };
  const cancelText = () => {
    const restore = typing?.restore;
    if (restore) setShapes((all) => [...all, restore]);
    setTyping(null);
    setTyped("");
  };

  const onPointerDown = (event: PointerEvent<HTMLCanvasElement>) => {
    const at = pointAt(event);
    const canvas = canvasRef.current;
    const ctx = context();
    if (!at || !canvas || !ctx || event.button !== 0) return;
    // The selected mark's grip resizes it. A label moves under any tool; any mark with Select.
    const chosen = selected === null ? undefined : shapes[selected];
    const grip = !!chosen && nearGrip(at, gripOf(ctx, chosen, canvas.width), canvas.width);
    const hit = grip
      ? selected
      : tool === "select"
        ? shapeAt(ctx, shapes, at, canvas.width)
        : textAt(ctx, shapes, at, canvas.width);
    const target = hit === null ? undefined : shapes[hit];
    if (hit !== null && target) {
      event.preventDefault();
      commitText();
      event.currentTarget.setPointerCapture(event.pointerId);
      pointerRef.current = event.pointerId;
      setSelected(hit);
      dragRef.current = {
        mode: grip ? "resize" : "move",
        index: hit,
        start: at,
        origin: target,
        before: shapes,
        moved: false,
      };
      return;
    }
    setSelected(null);
    if (tool === "text") {
      // Keep focus off the canvas (and the chat composer) so the text box below gets the keys.
      event.preventDefault();
      commitText();
      startTyping(at, newTextSize, color);
      return;
    }
    if (tool === "select") return;
    event.currentTarget.setPointerCapture(event.pointerId);
    pointerRef.current = event.pointerId;
    setDraft(
      tool === "pen"
        ? { kind: "pen", color, points: [at] }
        : { kind: tool, color, from: at, to: at },
    );
  };

  const onPointerMove = (event: PointerEvent<HTMLCanvasElement>) => {
    const at = pointAt(event);
    const canvas = canvasRef.current;
    if (!at || !canvas) return;
    const drag = dragRef.current;
    if (pointerRef.current === null) {
      // Hover: show what a press would do.
      const ctx = context();
      const chosen = selected === null ? undefined : shapes[selected];
      const overGrip =
        !!ctx && !!chosen && nearGrip(at, gripOf(ctx, chosen, canvas.width), canvas.width);
      const over =
        !!ctx &&
        (tool === "select"
          ? shapeAt(ctx, shapes, at, canvas.width)
          : textAt(ctx, shapes, at, canvas.width)) !== null;
      canvas.style.cursor = overGrip ? "nwse-resize" : over ? "move" : "";
      return;
    }
    if (pointerRef.current !== event.pointerId) return;
    if (drag) {
      const dx = at.x - drag.start.x;
      const dy = at.y - drag.start.y;
      drag.moved = drag.moved || Math.hypot(dx, dy) > 1;
      const ctx = context();
      if (!ctx) return;
      const next =
        drag.mode === "move"
          ? movedShape(drag.origin, dx, dy)
          : regripped(ctx, drag.origin, dx, dy, canvas.width);
      setShapes(drag.before.map((shape, i) => (i === drag.index ? next : shape)));
      return;
    }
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
    const drag = dragRef.current;
    if (drag) {
      dragRef.current = null;
      if (drag.moved) setPast((all) => [...all, drag.before]);
      return;
    }
    const canvas = canvasRef.current;
    if (draft && canvas && isMeaningful(draft, canvas.width / 200)) {
      commit([...shapes, draft]);
    }
    setDraft(null);
  };

  const onKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    if (event.target instanceof HTMLInputElement) return;
    if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === "z") {
      event.preventDefault();
      undo();
      return;
    }
    if (selected !== null && (event.key === "Delete" || event.key === "Backspace")) {
      event.preventDefault();
      commit(shapes.filter((_, i) => i !== selected));
      setSelected(null);
      return;
    }
    if (selected !== null && event.key === "Enter") {
      event.preventDefault();
      if (shapes[selected]?.kind === "text") editText(selected);
      else annotate();
      return;
    }
    if (selected !== null && event.key.toLowerCase() === "n") {
      event.preventDefault();
      annotate();
      return;
    }
    if (event.key === "Escape") setSelected(null);
    const next =
      !event.ctrlKey && !event.metaKey && !event.altKey && TOOL_KEYS[event.key.toLowerCase()];
    if (next) setTool(next);
  };

  const [sent, setSent] = useState(false);
  // Back to the page being reviewed once the picture is filed somewhere.
  const finish = () => {
    setSent(true);
    useRightPanelStore.getState().closeSurface(props.threadRef, "markup");
  };
  const flatten = useStableCallback(async () => {
    commitText();
    setSelected(null);
    await new Promise((resolve) => requestAnimationFrame(resolve));
    await new Promise((resolve) => requestAnimationFrame(resolve));
    const canvas = canvasRef.current;
    if (!canvas) throw new Error("The markup is gone");
    return canvasFile(canvas, `${props.name.replace(/\.[a-z0-9]+$/i, "") || "markup"}-markup`);
  });
  const currentNote = useStableCallback(() => note);
  const markSent = useStableCallback(finish);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- lets a feedback box offer to take this unsent markup along
  useEffect(() => {
    if (!picture || sent) return;
    return registerPendingMarkup(props.threadRef, {
      flatten,
      note: currentNote,
      done: markSent,
    });
  }, [picture, sent, props.threadRef, flatten, currentNote, markSent]);

  const deliver = async (to: "chat" | "page" | "copy" | "comment" | "item") => {
    commitText();
    setSelected(null);
    const canvas = canvasRef.current;
    if (!canvas) return;
    setStatus({ kind: "busy" });
    try {
      // Let a just-committed label paint, and the selection outline clear, before flattening.
      await new Promise((resolve) => requestAnimationFrame(resolve));
      await new Promise((resolve) => requestAnimationFrame(resolve));
      if (to === "copy") {
        await copyMarkup(canvas);
        setStatus({ kind: "done", text: "Copied. Paste it anywhere." });
        return;
      }
      const base = props.name.replace(/\.[a-z0-9]+$/i, "") || "markup";
      const file = await canvasFile(canvas, `${base}-markup`);
      if (to === "item" && workItem) {
        await workItem.deliver(file, note);
        toastManager.add({ type: "success", title: `Added to ${workItem.label}` });
        finish();
      } else if (to === "comment" && props.commentLine !== undefined) {
        await addMarkupToComment(props.threadRef.threadId, file, note, props.commentLine);
        setStatus({ kind: "done", text: "Saved as a comment on that Page line" });
        setSent(true);
      } else if (to === "chat") {
        if (!sendMarkupToChat(props.threadRef, file))
          throw new Error("The chat did not take the picture");
        setStatus({ kind: "done", text: "Attached to your next message" });
        setSent(true);
      } else {
        await addMarkupToPage(props.threadRef.threadId, file, note);
        setStatus({ kind: "done", text: "Added under Feedback on the Page" });
        setSent(true);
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
            onClick={() => pickColor(value)}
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
          aria-label="Smaller text"
          title="Smaller text"
          onClick={() => changeSize(1 / SIZE_STEP)}
        >
          <AArrowDownIcon />
        </Button>
        <Button
          size="icon-xs"
          variant="ghost"
          aria-label="Bigger text"
          title="Bigger text"
          onClick={() => changeSize(SIZE_STEP)}
        >
          <AArrowUpIcon />
        </Button>
        <Button
          size="icon-xs"
          variant="ghost"
          aria-label="Add a note to the selected mark (N)"
          title="Add a note to the selected mark (N)"
          disabled={selected === null}
          onClick={annotate}
        >
          <MessageSquarePlusIcon />
        </Button>
        <span className="mx-1 h-4 w-px bg-border" />
        <Button
          size="icon-xs"
          variant="ghost"
          aria-label="Undo (Ctrl+Z)"
          title="Undo (Ctrl+Z)"
          disabled={past.length === 0}
          onClick={undo}
        >
          <Undo2Icon />
        </Button>
        <Button
          size="icon-xs"
          variant="ghost"
          aria-label="Clear all marks"
          title="Clear all marks"
          disabled={shapes.length === 0}
          onClick={() => {
            commit([]);
            setSelected(null);
          }}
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
              tool === "text"
                ? "cursor-text"
                : tool === "select"
                  ? "cursor-default"
                  : "cursor-crosshair",
            )}
            onPointerDown={onPointerDown}
            onPointerMove={onPointerMove}
            onPointerUp={onPointerUp}
            onPointerCancel={onPointerUp}
            onDoubleClick={(event) => {
              const at = pointAt(event);
              const ctx = context();
              const canvas = canvasRef.current;
              const hit = at && ctx && canvas ? textAt(ctx, shapes, at, canvas.width) : null;
              if (hit !== null) editText(hit);
            }}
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
              if (event.key === "Escape") cancelText();
            }}
            className="absolute rounded-md border-0 shadow-md ring-2 ring-primary ring-inset placeholder:opacity-70"
            style={{
              left: typing.left,
              top: typing.top,
              font: markupFont((typing.size ?? typing.base) * typing.scale),
              padding: `${(typing.size ?? typing.base) * typing.scale * 0.4}px`,
              lineHeight: 1,
              minWidth: `${(typing.size ?? typing.base) * typing.scale * 8}px`,
              background: typing.color,
              color: labelInk(typing.color),
            }}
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
              : workItem
                ? `Note for ${workItem.label} (optional)`
                : "Note for the Page (optional)"
          }
          className="h-7 min-w-40 flex-1 rounded-md border bg-background px-2 text-sm"
        />
        {workItem ? (
          <Button
            size="xs"
            disabled={!picture || status.kind === "busy"}
            onClick={() => void deliver("item")}
          >
            Add to {workItem.label}
          </Button>
        ) : null}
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
          variant={props.commentLine !== undefined || workItem ? "outline" : "default"}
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
