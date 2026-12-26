import { ImagePlusIcon, LockIcon, Trash2Icon, XIcon } from "lucide-react";
import { useState, type ReactNode } from "react";

import { Button } from "~/components/ui/button";
import { Input } from "~/components/ui/input";
import { Textarea } from "~/components/ui/textarea";
import { toastManager } from "~/components/ui/toast";

import { TipButton } from "../TipButton";
import { picturesOf, type MyNote } from "./chatArtifacts.logic";
import { deleteMyNote, noteImageUrl, saveMyNote, uploadNoteImage } from "./chatArtifactsData";

const MAX_PICTURES = 12;

/**
 * One of Rigo's notes: text and pasted or dropped screenshots, kept on the hub for his signed-in
 * page only. Saved when he presses Save or leaves a field.
 */
export function MyNoteView(props: {
  readonly note: MyNote;
  readonly strip: ReactNode;
  readonly onChanged: () => void;
  readonly onDeleted: () => void;
}) {
  const { note } = props;
  const [title, setTitle] = useState(note.title);
  const [text, setText] = useState(note.text);
  const [images, setImages] = useState<ReadonlyArray<string>>(note.images);
  const [saving, setSaving] = useState(false);
  const [dragging, setDragging] = useState(false);
  const dirty = title !== note.title || text !== note.text || images.join() !== note.images.join();

  const save = async (next?: { readonly images?: ReadonlyArray<string> }) => {
    setSaving(true);
    try {
      await saveMyNote({ id: note.id, title, text, images: next?.images ?? images });
      props.onChanged();
    } catch (error) {
      toastManager.add({
        type: "error",
        title: "Note not saved",
        description: error instanceof Error ? error.message : String(error),
      });
    }
    setSaving(false);
  };

  const addPictures = async (files: Iterable<File>) => {
    const taken = picturesOf(files, MAX_PICTURES - images.length);
    if (taken.length === 0) return;
    try {
      const ids = await Promise.all(taken.map((file) => uploadNoteImage(file)));
      const next = [...images, ...ids];
      setImages(next);
      await save({ images: next });
    } catch (error) {
      toastManager.add({
        type: "error",
        title: "Screenshot not added",
        description: error instanceof Error ? error.message : String(error),
      });
    }
  };

  return (
    <div
      className="flex flex-col gap-2 p-3"
      onDragOver={(event) => {
        if (!event.dataTransfer.types.includes("Files")) return;
        event.preventDefault();
        setDragging(true);
      }}
      onDragLeave={() => setDragging(false)}
      onDrop={(event) => {
        event.preventDefault();
        setDragging(false);
        void addPictures(event.dataTransfer.files);
      }}
    >
      <p className="flex items-center gap-1.5 text-xs text-muted-foreground">
        <LockIcon className="size-3" /> Only you see this note. Agents and chats never do.
      </p>
      {props.strip}
      <Input
        size="sm"
        aria-label="Note title"
        placeholder="Title (optional)"
        value={title}
        onChange={(event) => setTitle(event.target.value)}
        onBlur={() => dirty && void save()}
      />
      <Textarea
        aria-label="Note"
        placeholder="Your notes on this chat's items. Paste or drop screenshots here."
        className="min-h-40"
        value={text}
        onChange={(event) => setText(event.target.value)}
        onBlur={() => dirty && void save()}
        onPaste={(event) => {
          const files = picturesOf(event.clipboardData.files, MAX_PICTURES - images.length);
          if (files.length === 0) return;
          event.preventDefault();
          void addPictures(files);
        }}
      />
      {dragging ? (
        <p className="rounded-md border border-dashed p-3 text-center text-xs text-muted-foreground">
          Drop screenshots to add them
        </p>
      ) : null}
      {images.length ? (
        <div className="grid grid-cols-2 gap-2 sm:grid-cols-3">
          {images.map((id) => (
            <figure key={id} className="group relative overflow-hidden rounded-md border">
              <a href={noteImageUrl(id)} target="_blank" rel="noreferrer">
                <img
                  src={noteImageUrl(id)}
                  alt="Screenshot in your note"
                  className="aspect-video w-full object-cover"
                />
              </a>
              <TipButton
                size="icon-xs"
                variant="secondary"
                label="Remove screenshot"
                className="absolute end-1 top-1"
                onClick={() => {
                  const next = images.filter((image) => image !== id);
                  setImages(next);
                  void save({ images: next });
                }}
              >
                <XIcon />
              </TipButton>
            </figure>
          ))}
        </div>
      ) : null}
      <div className="flex items-center gap-2">
        <Button size="sm" disabled={!dirty || saving} onClick={() => void save()}>
          {saving ? "Saving…" : dirty ? "Save" : "Saved"}
        </Button>
        <Button
          size="sm"
          variant="outline"
          disabled={images.length >= MAX_PICTURES}
          render={<label />}
        >
          <ImagePlusIcon /> Add screenshot
          <input
            type="file"
            accept="image/png,image/jpeg,image/gif,image/webp"
            multiple
            className="sr-only"
            onChange={(event) => {
              if (event.target.files) void addPictures(event.target.files);
              event.target.value = "";
            }}
          />
        </Button>
        <span className="flex-1" />
        <Button
          size="sm"
          variant="ghost-destructive"
          onClick={async () => {
            if (!window.confirm("Delete this note and its screenshots for good?")) return;
            try {
              await deleteMyNote(note.id);
              props.onDeleted();
            } catch (error) {
              toastManager.add({
                type: "error",
                title: "Note not deleted",
                description: String(error),
              });
            }
          }}
        >
          <Trash2Icon /> Delete
        </Button>
      </div>
    </div>
  );
}
