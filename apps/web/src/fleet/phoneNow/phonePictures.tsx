import { CameraIcon, ImageIcon, LoaderIcon, PencilIcon, XIcon } from "lucide-react";
import { type ReactNode, useRef, useState } from "react";

import { canvasFile, uploadPicture } from "../markup/markupOutput";
import { PhoneMarkup } from "./PhoneMarkup";
import { failToast } from "./phoneParts";

interface Picture {
  readonly key: string;
  /** The hub's picture id once uploaded. */
  readonly id: string | null;
  readonly preview: string;
}

/** Phone photos run to 10+ MB; the hub takes pictures up to 8 MB. Big ones are scaled down. */
async function shrink(file: File): Promise<File> {
  if (file.size <= 3_000_000) return file;
  const bitmap = await createImageBitmap(file);
  const scale = Math.min(1, 2400 / Math.max(bitmap.width, bitmap.height));
  const canvas = document.createElement("canvas");
  canvas.width = Math.round(bitmap.width * scale);
  canvas.height = Math.round(bitmap.height * scale);
  canvas.getContext("2d")?.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
  bitmap.close();
  return canvasFile(canvas, file.name.replace(/\.[^.]+$/, "") || "photo");
}

/**
 * #99: the pictures of a note or a new ticket, without their buttons: each upload as it's added
 * (scaled down first), mark-up replacing one, and the mark-up screen. `onNotImage` hears of a
 * file that isn't a picture (skipped either way).
 */
export function usePictureUploads(options: { readonly onNotImage?: () => void } = {}) {
  const [pictures, setPictures] = useState<ReadonlyArray<Picture>>([]);
  const [marking, setMarking] = useState<Picture | null>(null);
  const markNext = useRef(false);

  const add = (files: ReadonlyArray<File>) => {
    for (const raw of files) {
      if (!raw.type.startsWith("image/")) {
        options.onNotImage?.();
        continue;
      }
      const key = `${Date.now()}-${Math.random()}`;
      const picture = { key, id: null, preview: URL.createObjectURL(raw) };
      setPictures((list) => [...list, picture]);
      if (markNext.current) {
        markNext.current = false;
        setMarking(picture);
      }
      void shrink(raw)
        .then(uploadPicture)
        .then((id) => setPictures((list) => list.map((p) => (p.key === key ? { ...p, id } : p))))
        .catch((cause) => {
          setPictures((list) => list.filter((p) => p.key !== key));
          failToast(cause);
        });
    }
  };
  const replace = (old: Picture, marked: File) => {
    const key = `${Date.now()}-m`;
    const preview = URL.createObjectURL(marked);
    setPictures((list) => list.map((p) => (p.key === old.key ? { key, id: null, preview } : p)));
    void uploadPicture(marked)
      .then((id) => setPictures((list) => list.map((p) => (p.key === key ? { ...p, id } : p))))
      .catch(failToast);
  };
  const markup = marking ? (
    <PhoneMarkup
      src={marking.preview}
      onCancel={() => setMarking(null)}
      onDone={(marked) => {
        replace(marking, marked);
        setMarking(null);
      }}
    />
  ) : null;

  return {
    pictures,
    add,
    remove: (key: string) => setPictures((list) => list.filter((p) => p.key !== key)),
    /** Opens one picture in mark-up. */
    mark: setMarking,
    /** Mark up the last picture; with none, `pick` opens a picker and the next one added opens. */
    markLast: (pick: () => void) => {
      const last = pictures.at(-1);
      if (last) return setMarking(last);
      markNext.current = true;
      pick();
    },
    ids: pictures.flatMap((picture) => (picture.id ? [picture.id] : [])),
    uploading: pictures.some((picture) => picture.id === null),
    clear: () => setPictures([]),
    markup,
  };
}

/**
 * Fleet fork (#8): Photo, Screenshot and Mark up for a note on the phone (a message to an agent,
 * a failed check), with thumbnails. Pictures upload as they're added; `ids` are the uploaded
 * ones and `uploading` holds the send button.
 */
export function usePhonePictures() {
  const uploads = usePictureUploads();
  const { pictures } = uploads;
  const camera = useRef<HTMLInputElement>(null);
  const library = useRef<HTMLInputElement>(null);

  const input = (ref: React.RefObject<HTMLInputElement | null>, capture: boolean) => (
    <input
      ref={ref}
      type="file"
      accept="image/*"
      multiple={!capture}
      {...(capture ? { capture: "environment" as const } : {})}
      className="hidden"
      onChange={(event) => {
        uploads.add([...(event.target.files ?? [])]);
        event.target.value = "";
      }}
    />
  );

  const buttons = (
    <div className="grid grid-cols-3 gap-2">
      <AttachButton icon={<CameraIcon />} label="Photo" onClick={() => camera.current?.click()} />
      <AttachButton
        icon={<ImageIcon />}
        label="Screenshot"
        onClick={() => library.current?.click()}
      />
      <AttachButton
        icon={<PencilIcon />}
        label="Mark up"
        onClick={() => uploads.markLast(() => library.current?.click())}
      />
      {input(camera, true)}
      {input(library, false)}
    </div>
  );
  const thumbnails =
    pictures.length > 0 ? (
      <ul className="flex flex-wrap gap-2">
        {pictures.map((picture) => (
          <li key={picture.key} className="relative">
            <button
              type="button"
              aria-label="Mark up this picture"
              onClick={() => uploads.mark(picture)}
              className="block size-16 cursor-pointer overflow-hidden rounded-lg border"
            >
              <img src={picture.preview} alt="" className="size-full object-cover" />
            </button>
            {picture.id === null ? (
              <span className="absolute inset-0 flex items-center justify-center rounded-lg bg-black/40">
                <LoaderIcon className="size-5 animate-spin text-white" />
              </span>
            ) : null}
            <button
              type="button"
              aria-label="Remove"
              onClick={() => uploads.remove(picture.key)}
              className="absolute -top-2 -right-2 flex size-6 cursor-pointer items-center justify-center rounded-full bg-foreground text-background"
            >
              <XIcon className="size-3.5" />
            </button>
          </li>
        ))}
      </ul>
    ) : null;
  return {
    ids: uploads.ids,
    uploading: uploads.uploading,
    clear: uploads.clear,
    /** The attach buttons, the thumbnails and the mark-up screen, in that order. */
    buttons,
    thumbnails,
    markup: uploads.markup,
  };
}

function AttachButton(props: {
  readonly icon: ReactNode;
  readonly label: string;
  readonly onClick: () => void;
}) {
  return (
    <button
      type="button"
      onClick={props.onClick}
      className="flex min-h-11 cursor-pointer flex-col items-center gap-1 rounded-xl border bg-card py-2 text-xs active:bg-muted [&_svg]:size-5"
    >
      {props.icon}
      {props.label}
    </button>
  );
}
