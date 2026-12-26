import type { ScopedThreadRef } from "@t3tools/contracts";
import { CameraIcon, MicIcon, PenToolIcon, XIcon } from "lucide-react";
import { useEffect, useId, useRef, useState } from "react";

import { pendingMarkup, setMarkupTarget } from "../markup/markupImage";
import { uploadPicture } from "../markup/markupOutput";

import { Button } from "~/components/ui/button";
import { Kbd } from "~/components/ui/kbd";
import { Input } from "~/components/ui/input";
import { Label } from "~/components/ui/label";
import { Textarea } from "~/components/ui/textarea";
import { toastManager } from "~/components/ui/toast";
import { Tooltip, TooltipPopup, TooltipTrigger } from "~/components/ui/tooltip";
import { cn, isMacPlatform } from "~/lib/utils";
import { TextFieldSpeechControls, useTextFieldSpeech } from "~/speech/useTextFieldSpeech";

import { useDictation } from "./dictation";
import { MarkupPrompt } from "./MarkupPrompt";
import { emptyDraft, imageUrl, ITEM_TYPES, type ItemDraft, parseShorthand } from "./workItems";
import { markUpBrowser, picturesFrom, screenshotBrowser, takePendingMarkup } from "./pictures";
import { changeWorkItems } from "./workItemsStore";
import { Tip } from "../TipButton";
import { settle } from "../settle";

const joinNote = (current: string, added: string) =>
  [current.trim(), added.trim()].filter(Boolean).join("\n");

/** The shortcut key shown on the buttons: Cmd on a Mac, Ctrl elsewhere. */
const MOD = typeof navigator !== "undefined" && isMacPlatform(navigator.platform) ? "⌘" : "Ctrl ";

/**
 * Fleet fork: Create a work item (the "Create" button or Alt+N), in the card's place on the left so
 * the browser stays usable. Only the title is required; Ctrl/Alt+Enter creates from any field. A
 * pasted picture, a screenshot of the browser, or a markup of it is attached.
 */
export function CreateItemForm(props: {
  readonly threadRef: ScopedThreadRef;
  readonly onClose: () => void;
  readonly onCreated: (id: string) => void;
}) {
  const id = useId();
  const threadId = props.threadRef.threadId;
  const [tab, setTab] = useState<"form" | "shorthand">("form");
  const [draft, setDraft] = useState<ItemDraft>(emptyDraft);
  const [shorthand, setShorthand] = useState("");
  const [pictures, setPictures] = useState<ReadonlyArray<string>>([]);
  const [busy, setBusy] = useState(false);
  const [askMarkup, setAskMarkup] = useState<boolean | "another">(false);
  const [error, setError] = useState<string | null>(null);
  const set = <K extends keyof ItemDraft>(key: K, value: ItemDraft[K]) =>
    setDraft((current) => ({ ...current, [key]: value }));
  const dictation = useDictation((heard) => {
    if (tab === "shorthand") setShorthand((current) => joinNote(current, heard));
    else setDraft((current) => ({ ...current, details: joinNote(current.details, heard) }));
  });
  // T3's own voice input (Alt+V) into the box on show when this machine has it; else the browser's.
  const dictateRef = useRef<HTMLTextAreaElement | null>(null);
  const speech = useTextFieldSpeech({
    environmentId: props.threadRef.environmentId,
    ownerKey: JSON.stringify(["work-item-new", threadId]),
    text: tab === "shorthand" ? shorthand : draft.details,
    textareaRef: dictateRef,
    onTextChange: (text) => (tab === "shorthand" ? setShorthand(text) : set("details", text)),
    disabled: busy,
  });
  const target = tab === "shorthand" ? "the quick-way box" : "Details";
  const failed = (failure: unknown) =>
    setError(failure instanceof Error ? failure.message : "Upload failed");

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- Mark up's "Add to new item" attaches the picture to this draft
  useEffect(
    () =>
      setMarkupTarget(threadId, {
        label: "new item",
        deliver: async (file, note) => {
          const picture = await uploadPicture(file);
          setPictures((list) => [...list, picture]);
          if (note.trim())
            setDraft((current) => ({ ...current, details: joinNote(current.details, note) }));
        },
      }),
    [threadId],
  );

  const submit = async (another: boolean, markup?: "attach" | "skip") => {
    const final = tab === "shorthand" ? parseShorthand(shorthand) : draft;
    if (!final.title.trim()) {
      setError("Give it a title.");
      return;
    }
    if (markup === undefined && pendingMarkup(props.threadRef)) {
      setAskMarkup(another ? "another" : true);
      return;
    }
    setAskMarkup(false);
    dictation.stop();
    if (speech.state.phase === "recording") await speech.stop();
    setBusy(true);
    setError(null);
    await settle(
      async () => {
        try {
          const taken = markup === "attach" ? await takePendingMarkup(props.threadRef) : null;
          const { item } = await changeWorkItems(threadId, {
            op: "create",
            ...final,
            details: taken?.note ? joinNote(final.details, taken.note) : final.details,
            images: taken ? [...pictures, taken.id] : pictures,
          });
          toastManager.add({
            type: "success",
            title: `#${item?.number ?? ""} ${final.title.trim()} added`,
          });
          if (item) props.onCreated(item.id);
          if (another) {
            setDraft(emptyDraft());
            setShorthand("");
            setPictures([]);
          } else props.onClose();
        } catch (failure) {
          setError(failure instanceof Error ? failure.message : "That didn't save");
        }
      },
      () => {
        setBusy(false);
      },
    );
  };

  const noBrowser = () => setError("Open a page in the browser on the right first.");
  const screenshot = () => {
    setError(null);
    screenshotBrowser(props.threadRef)
      .then((picture) => (picture ? setPictures((list) => [...list, picture]) : noBrowser()))
      .catch(failed);
  };
  const markUp = () => {
    setError(null);
    markUpBrowser(props.threadRef)
      .then((opened) => opened || noBrowser())
      .catch(failed);
  };

  const mic = speech.available ? (
    <span className="ml-auto flex flex-wrap items-center gap-1">
      <TextFieldSpeechControls speech={speech} disabled={busy} />
    </span>
  ) : dictation.supported ? (
    <Tooltip>
      <TooltipTrigger
        render={
          <button
            type="button"
            aria-label={dictation.listening ? "Stop dictation" : `Dictate into ${target}`}
            aria-pressed={dictation.listening}
            onClick={dictation.toggle}
            className={cn(
              "ml-auto cursor-pointer rounded p-1 text-muted-foreground hover:bg-muted hover:text-foreground",
              dictation.listening && "bg-destructive/10 text-destructive",
            )}
          />
        }
      >
        <MicIcon className="size-3.5" />
      </TooltipTrigger>
      <TooltipPopup>
        {dictation.listening
          ? "Stop dictating (Alt+V)"
          : `Dictate into ${target} (Alt+V, the browser's speech; set up Voice in Settings for T3's)`}
      </TooltipPopup>
    </Tooltip>
  ) : null;

  return (
    <div className="flex max-h-full min-h-0 w-full flex-col self-start overflow-hidden rounded-xl border border-t-4 border-t-primary bg-background shadow-sm">
      <form
        className="flex min-h-0 flex-col"
        onPaste={(event) => {
          picturesFrom(event)
            .then((ids) => ids.length > 0 && setPictures((list) => [...list, ...ids]))
            .catch(failed);
        }}
        onKeyDown={(event) => {
          if (event.key === "Escape" && !busy) props.onClose();
          if (
            !speech.available &&
            dictation.supported &&
            event.altKey &&
            !event.ctrlKey &&
            !event.metaKey &&
            event.code === "KeyV"
          ) {
            event.preventDefault();
            dictation.toggle();
          }
          if (event.key === "Enter" && (event.ctrlKey || event.metaKey || event.altKey)) {
            event.preventDefault();
            void submit(event.shiftKey);
          }
        }}
        onSubmit={(event) => {
          event.preventDefault();
          void submit(false);
        }}
      >
        <div className="flex shrink-0 items-center gap-2 border-b px-3.5 py-2.5">
          <span className="text-base font-semibold">New work item</span>
          <div role="tablist" className="flex gap-0.5 rounded-md bg-muted p-0.5 text-xs">
            {(["form", "shorthand"] as const).map((value) => (
              <button
                key={value}
                type="button"
                role="tab"
                aria-selected={tab === value}
                onClick={() => {
                  if (value === "form" && tab === "shorthand" && shorthand.trim())
                    setDraft(parseShorthand(shorthand));
                  setTab(value);
                }}
                className={cn(
                  "cursor-pointer rounded px-2 py-0.5 font-medium",
                  tab === value ? "bg-background shadow-xs" : "text-muted-foreground",
                )}
              >
                {value === "form" ? "Form" : "Shorthand"}
              </button>
            ))}
          </div>
          <Tip tip="Close without creating">
            <button
              type="button"
              aria-label="Close without creating"
              onClick={props.onClose}
              className="ml-auto cursor-pointer rounded p-1 text-muted-foreground hover:bg-muted hover:text-foreground"
            >
              <XIcon className="size-4" />
            </button>
          </Tip>
        </div>
        <div className="min-h-0 overflow-y-auto px-3.5 py-3">
          {tab === "shorthand" ? (
            <div className="flex flex-col gap-1.5">
              <div className="flex items-center">
                <span className="text-xs text-muted-foreground">Type it the quick way</span>
                {mic}
              </div>
              <Textarea
                ref={dictateRef}
                readOnly={speech.freezesEditor}
                autoFocus
                rows={6}
                value={shorthand}
                onChange={(event) => setShorthand(event.target.value)}
                placeholder={
                  "bug: phone bar covers the keyboard !\n- any chat, tap reply\n> bar hides while typing\nlink https://…"
                }
              />
              <p className="text-xs text-muted-foreground">
                <code>bug:/fix:/feat:</code> type · <code>!</code> urgent · <code>- </code> details
                · <code>&gt; </code> right looks like · <code>link </code>
              </p>
            </div>
          ) : (
            <div className="flex flex-col gap-3">
              <div
                role="radiogroup"
                aria-label="Type"
                className="inline-flex w-fit overflow-hidden rounded-lg border"
              >
                {ITEM_TYPES.map((type) => (
                  <button
                    key={type.id}
                    type="button"
                    role="radio"
                    aria-checked={draft.type === type.id}
                    onClick={() => set("type", type.id)}
                    className={cn(
                      "cursor-pointer border-r px-3 py-1 text-sm last:border-r-0",
                      draft.type === type.id ? "bg-foreground text-background" : "bg-background",
                    )}
                  >
                    {type.label}
                  </button>
                ))}
              </div>
              <div className="flex flex-col gap-1.5">
                <Label htmlFor={`${id}-title`}>Title</Label>
                <Input
                  id={`${id}-title`}
                  autoFocus
                  value={draft.title}
                  onChange={(event) => set("title", event.target.value)}
                  placeholder="What's wrong or wanted (Alt+Enter creates)"
                />
              </div>
              <div className="flex min-w-0 flex-col gap-1.5">
                <div className="flex items-center">
                  <Label htmlFor={`${id}-details`}>
                    Details <span className="font-normal text-muted-foreground">(optional)</span>
                  </Label>
                  {mic}
                </div>
                <Textarea
                  ref={dictateRef}
                  readOnly={speech.freezesEditor}
                  id={`${id}-details`}
                  rows={3}
                  value={draft.details}
                  onChange={(event) => set("details", event.target.value)}
                  placeholder={
                    dictation.listening
                      ? "Listening… press the mic (or Alt+V) again to stop"
                      : "- where it happens\n- what you saw"
                  }
                />
              </div>
              <Optional id={`${id}-link`} label="Link">
                <Input
                  id={`${id}-link`}
                  value={draft.link}
                  onChange={(event) => set("link", event.target.value)}
                  placeholder="the page it's on"
                />
              </Optional>
              <Optional id={`${id}-right`} label="Right looks like">
                <Input
                  id={`${id}-right`}
                  value={draft.right}
                  onChange={(event) => set("right", event.target.value)}
                  placeholder="If blank, the agent proposes the checks"
                />
              </Optional>
              <label className="flex items-center gap-2 text-sm">
                <input
                  type="checkbox"
                  checked={draft.urgent}
                  onChange={(event) => set("urgent", event.target.checked)}
                />
                Urgent
              </label>
            </div>
          )}
          <div className="mt-3 rounded-lg border border-dashed px-3 py-2 text-xs text-muted-foreground">
            <div className="flex flex-wrap items-center gap-1.5">
              <span className="mr-auto">Paste a picture, or take one of the browser.</span>
              <Button type="button" size="xs" variant="outline" onClick={screenshot}>
                <CameraIcon /> Screenshot
              </Button>
              <Button type="button" size="xs" variant="outline" onClick={markUp}>
                <PenToolIcon /> Mark up
              </Button>
            </div>
            {pictures.length > 0 ? (
              <div className="mt-2 flex flex-wrap gap-1.5">
                {pictures.map((picture) => (
                  <span key={picture} className="relative">
                    <img src={imageUrl(picture)} alt="" className="h-14 rounded border" />
                    <Tip tip="Remove picture">
                      <button
                        type="button"
                        aria-label="Remove picture"
                        onClick={() => setPictures((list) => list.filter((p) => p !== picture))}
                        className="absolute -top-1.5 -right-1.5 cursor-pointer rounded-full border bg-background p-0.5"
                      >
                        <XIcon className="size-3" />
                      </button>
                    </Tip>
                  </span>
                ))}
              </div>
            ) : null}
          </div>
          {askMarkup ? (
            <MarkupPrompt
              target="this item"
              onAttach={() => void submit(askMarkup === "another", "attach")}
              onSkip={() => void submit(askMarkup === "another", "skip")}
            />
          ) : null}
          {error ? <p className="mt-2 text-sm text-destructive">{error}</p> : null}
          <div className="mt-3 flex justify-end gap-2">
            <Button
              type="button"
              variant="outline"
              disabled={busy}
              onClick={() => void submit(true)}
            >
              Create + another <Kbd className="ms-1 ipad:hidden">{MOD}⇧↵</Kbd>
            </Button>
            <Button type="submit" disabled={busy}>
              Create <Kbd className="ms-1 ipad:hidden">{MOD}↵</Kbd>
            </Button>
          </div>
        </div>
      </form>
    </div>
  );
}

function Optional(props: {
  readonly id: string;
  readonly label: string;
  readonly children: React.ReactNode;
}) {
  return (
    <div className="flex min-w-0 flex-col gap-1.5">
      <Label htmlFor={props.id}>
        {props.label} <span className="font-normal text-muted-foreground">(optional)</span>
      </Label>
      {props.children}
    </div>
  );
}
