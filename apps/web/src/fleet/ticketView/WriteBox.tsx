import { CameraIcon, ImageIcon, MicIcon, XIcon } from "lucide-react";
import { type ReactNode, useRef, useState } from "react";

import { Button } from "~/components/ui/button";
import { Textarea } from "~/components/ui/textarea";

import { uploadPicture } from "../markup/markupOutput";
import { failToast } from "../phoneNow/phoneParts";
import { Tip } from "../TipButton";
import { useDictation } from "../workItems/dictation";
import { picturesFrom } from "../workItems/pictures";
import { imageUrl } from "../workItems/workItems";

export interface Written {
  readonly text: string;
  readonly images: ReadonlyArray<string>;
}
const NOTHING_WRITTEN: Written = { text: "", images: [] };

/**
 * Fleet fork: a box to write to the agent in: type, dictate, or paste or add pictures. What was
 * typed stays until the send worked.
 */
export function WriteBox(props: {
  readonly label: string;
  readonly placeholder: string;
  /** Left out where the screen sends it itself. */
  readonly sendLabel?: string;
  readonly onSend: (text: string, images: ReadonlyArray<string>) => Promise<void>;
  readonly onCancel?: () => void;
  readonly pictures?: boolean;
  /** Takes a picture of the app beside the screen; its picture id, or null when none is open. */
  readonly onScreenshot?: (() => Promise<string | null>) | undefined;
  readonly autoFocus?: boolean;
  readonly disabled?: boolean;
  readonly rows?: number;
  /** What is written so far, when the screen keeps it. */
  readonly draft?: {
    readonly value: Written;
    readonly update: (change: (written: Written) => Written) => void;
  };
  /** More buttons beside its own. */
  readonly children?: ReactNode;
}) {
  const [own, setOwn] = useState(NOTHING_WRITTEN);
  const { text, images } = props.draft?.value ?? own;
  const update = props.draft?.update ?? setOwn;
  const setText = (change: (text: string) => string) =>
    update((written) => ({ ...written, text: change(written.text) }));
  const setImages = (change: (images: ReadonlyArray<string>) => ReadonlyArray<string>) =>
    update((written) => ({ ...written, images: change(written.images) }));
  const [busy, setBusy] = useState(false);
  const picker = useRef<HTMLInputElement>(null);
  const dictation = useDictation((heard) =>
    setText((current) => (current ? `${current.trimEnd()} ${heard}` : heard)),
  );
  const withPictures = props.pictures !== false;
  const ready = !busy && !props.disabled && (text.trim() !== "" || images.length > 0);
  const add = (uploads: Promise<ReadonlyArray<string>>) => {
    setBusy(true);
    void uploads
      .then((ids) => setImages((list) => [...list, ...ids]))
      .catch(failToast)
      .finally(() => setBusy(false));
  };
  const send = () => {
    if (!ready) return;
    dictation.stop();
    setBusy(true);
    void props
      .onSend(text.trim(), images)
      .then(() => {
        if (!props.draft) setOwn(NOTHING_WRITTEN);
      })
      .catch(failToast)
      .finally(() => setBusy(false));
  };
  return (
    <form
      className="flex flex-col gap-2"
      onSubmit={(event) => {
        event.preventDefault();
        send();
      }}
    >
      <Textarea
        aria-label={props.label}
        value={text}
        rows={props.rows ?? 2}
        autoFocus={props.autoFocus}
        disabled={props.disabled}
        placeholder={dictation.listening ? "Listening…" : props.placeholder}
        onChange={(event) => {
          const typed = event.target.value;
          setText(() => typed);
        }}
        onPaste={(event) => {
          if (withPictures && event.clipboardData.files.length > 0) add(picturesFrom(event));
        }}
        onKeyDown={(event) => {
          if (event.key !== "Enter" || !(event.ctrlKey || event.metaKey)) return;
          event.preventDefault();
          send();
        }}
      />
      {images.length > 0 ? (
        <ul className="flex flex-wrap gap-2">
          {images.map((id) => (
            <li key={id} className="relative">
              <img src={imageUrl(id)} alt="Attached" className="h-14 rounded-md border" />
              <button
                type="button"
                aria-label="Remove this picture"
                onClick={() => setImages((list) => list.filter((entry) => entry !== id))}
                className="absolute -end-2 -top-2 flex size-5 cursor-pointer items-center justify-center rounded-full bg-foreground text-background"
              >
                <XIcon className="size-3" />
              </button>
            </li>
          ))}
        </ul>
      ) : null}
      <div className="flex items-center gap-1.5">
        {withPictures ? (
          <Tip tip="Add a picture">
            <Button
              type="button"
              size="icon-sm"
              variant="ghost"
              aria-label="Add a picture"
              disabled={busy || props.disabled}
              onClick={() => picker.current?.click()}
            >
              <ImageIcon />
            </Button>
          </Tip>
        ) : null}
        {withPictures && props.onScreenshot ? (
          <Tip tip="Screenshot the app beside this">
            <Button
              type="button"
              size="icon-sm"
              variant="ghost"
              aria-label="Screenshot the app"
              disabled={busy || props.disabled}
              onClick={() => {
                const taken = props.onScreenshot?.();
                if (!taken) return;
                add(
                  taken.then((id) => {
                    if (!id) throw new Error("Open a page in the browser on the right first.");
                    return [id];
                  }),
                );
              }}
            >
              <CameraIcon />
            </Button>
          </Tip>
        ) : null}
        {dictation.supported ? (
          <Tip tip={dictation.listening ? "Stop dictating" : "Dictate"}>
            <Button
              type="button"
              size="icon-sm"
              variant={dictation.listening ? "destructive" : "ghost"}
              aria-label={dictation.listening ? "Stop dictating" : "Dictate"}
              disabled={props.disabled}
              onClick={dictation.toggle}
            >
              <MicIcon />
            </Button>
          </Tip>
        ) : null}
        <span className="flex-1" />
        {props.onCancel ? (
          <Button type="button" size="sm" variant="ghost" onClick={props.onCancel}>
            Cancel
          </Button>
        ) : null}
        {props.children}
        {props.sendLabel ? (
          <Button type="submit" size="sm" disabled={!ready}>
            {props.sendLabel}
          </Button>
        ) : null}
      </div>
      {withPictures ? (
        <input
          ref={picker}
          type="file"
          accept="image/*"
          multiple
          className="hidden"
          onChange={(event) => {
            add(Promise.all([...(event.target.files ?? [])].map(uploadPicture)));
            event.target.value = "";
          }}
        />
      ) : null}
    </form>
  );
}
