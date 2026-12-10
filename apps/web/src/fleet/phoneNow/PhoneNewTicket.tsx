import {
  CameraIcon,
  ClipboardPasteIcon,
  ChevronLeftIcon,
  ChevronRightIcon,
  ImageIcon,
  LoaderIcon,
  MicIcon,
  PaperclipIcon,
  PencilIcon,
  XIcon,
} from "lucide-react";
import { type ReactNode, useRef, useState } from "react";

import { Button } from "~/components/ui/button";
import { Input } from "~/components/ui/input";
import { Textarea } from "~/components/ui/textarea";
import { cn } from "~/lib/utils";
import { useVisibleThreadShells } from "~/state/entities";

import { canvasFile, uploadPicture } from "../markup/markupOutput";
import { hubRepos, useFileTicket, useTicketTarget } from "../quickTicket/QuickTicketButton";
import {
  type HubRepo,
  TICKET_TYPES,
  type TicketType,
  ticketRepo,
} from "../quickTicket/quickTicket";
import { useHubSidebar } from "../sidebar/fleetSidebarData";
import { useDictation } from "../workItems/dictation";
import { PhoneMarkup } from "./PhoneMarkup";
import { titleFromSaid } from "./phoneNowData";
import { failToast } from "./phoneParts";
import { Tip } from "../TipButton";
import { settle } from "../settle";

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
 * Fleet fork (#2): a new ticket on the phone, full screen. Pick the repo (nothing preselected),
 * who asked and what they said (or say it), add a photo, screenshot, file or mark-up, and one
 * button files it and starts its agent. The title fills in from what they said.
 */
/** Full screen on the phone, a panel over the desktop home, or inline in its right-hand area. */
const frameClass = (panel: boolean | "inline" | undefined) =>
  panel === "inline"
    ? "flex min-h-0 flex-1 flex-col bg-background"
    : cn(
        "fixed z-60 flex flex-col bg-background",
        panel ? "inset-y-0 end-0 w-[30rem] max-w-full border-s shadow-xl" : "inset-0",
      );

export function PhoneNewTicket(props: {
  readonly onClose: () => void;
  /**
   * The desktop home (#11): a panel on the right over the page, not the whole screen; "inline"
   * (pass 3) fills the home's right-hand area instead.
   */
  readonly panel?: boolean | "inline";
  /** Opened from a repo page (#56): that repo is already chosen. */
  readonly app?: string;
}) {
  const repos = hubRepos.useValue();
  const [picked, setRepo] = useState<HubRepo | null>(null);
  const repo = ticketRepo(repos, picked, props.app);
  const [picking, setPicking] = useState(false);
  const [type, setType] = useState<TicketType>("issue");
  const [who, setWho] = useState("");
  const [said, setSaid] = useState("");
  const [title, setTitle] = useState<string | null>(null);
  const [pictures, setPictures] = useState<ReadonlyArray<Picture>>([]);
  const [marking, setMarking] = useState<Picture | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const camera = useRef<HTMLInputElement>(null);
  const screenshot = useRef<HTMLInputElement>(null);
  const file = useRef<HTMLInputElement>(null);
  const markNext = useRef(false);
  const { project, template, cantStart } = useTicketTarget(repo);
  const fileTicket = useFileTicket();
  const dictation = useDictation((spoken) =>
    setSaid((current) => (current ? `${current} ${spoken}` : spoken)),
  );
  const shownTitle = title ?? titleFromSaid(said);
  const uploading = pictures.some((picture) => picture.id === null);

  const add = (files: ReadonlyArray<File>) => {
    for (const raw of files) {
      if (!raw.type.startsWith("image/")) {
        setError("Pictures only for now (photos, screenshots, PNG or JPEG).");
        continue;
      }
      const key = `${Date.now()}-${Math.random()}`;
      const preview = URL.createObjectURL(raw);
      const picture = { key, id: null, preview };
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

  const submit = async () => {
    if (!repo) return setError("Choose a repo.");
    if (!shownTitle.trim()) return setError("Give it a short title, or say what they said.");
    setBusy(true);
    setError(null);
    await settle(
      async () => {
        try {
          await fileTicket({
            repo,
            project,
            template,
            type,
            title: shownTitle.trim(),
            who,
            channel: null,
            said,
            images: pictures.flatMap((picture) => (picture.id ? [picture.id] : [])),
          });
          props.onClose();
        } catch (cause) {
          setError(cause instanceof Error ? cause.message : String(cause));
        }
      },
      () => {
        setBusy(false);
      },
    );
  };

  if (picking)
    return (
      <RepoPicker
        repos={repos}
        panel={props.panel ?? false}
        onBack={() => setPicking(false)}
        onPick={(choice) => {
          setRepo(choice);
          setPicking(false);
        }}
      />
    );

  const fileInput = (ref: React.RefObject<HTMLInputElement | null>, capture: boolean) => (
    <input
      ref={ref}
      type="file"
      accept="image/*"
      multiple={!capture}
      {...(capture ? { capture: "environment" as const } : {})}
      className="hidden"
      onChange={(event) => {
        add([...(event.target.files ?? [])]);
        event.target.value = "";
      }}
    />
  );

  return (
    <div
      data-keyboard-avoid
      className={frameClass(props.panel)}
      onPaste={(event) => {
        // #41: a pasted picture joins Pictures; pasted text still lands where it was pasted.
        const images = clipboardImages(event.clipboardData);
        if (images.length === 0) return;
        if (!event.clipboardData.types.includes("text/plain")) event.preventDefault();
        add(images);
      }}
    >
      <div className="border-b pt-safe">
        <header className="flex items-center gap-2 px-2 py-2">
          <Tip tip="Close">
            <Button size="icon-xl" variant="ghost" aria-label="Close" onClick={props.onClose}>
              <XIcon />
            </Button>
          </Tip>
          <h1 className="flex-1 text-base font-semibold">New ticket</h1>
        </header>
      </div>
      <div className="flex min-h-0 flex-1 flex-col gap-4 overflow-y-auto p-4">
        <Field label="Repo">
          <button
            type="button"
            onClick={() => setPicking(true)}
            className="flex h-12 w-full cursor-pointer items-center gap-2 rounded-xl border bg-card px-3 text-left"
          >
            <span className={cn("flex-1 truncate", !repo && "text-muted-foreground")}>
              {repo?.app ?? "Choose a repo"}
            </span>
            <ChevronRightIcon className="size-5 text-muted-foreground" />
          </button>
        </Field>
        <Field label="Type">
          <div className="grid grid-cols-2 gap-2">
            {TICKET_TYPES.map((entry) => (
              <button
                key={entry.id}
                type="button"
                aria-pressed={type === entry.id}
                onClick={() => setType(entry.id)}
                className={cn(
                  "cursor-pointer rounded-xl border-2 px-3 py-2 text-left",
                  type === entry.id ? "border-primary bg-primary/10" : "border-border bg-card",
                )}
              >
                <span className="block text-sm font-semibold">{entry.label}</span>
                <span className="block text-xs text-muted-foreground">{entry.hint}</span>
              </button>
            ))}
          </div>
        </Field>
        <Field label="Who asked">
          <Input
            value={who}
            onChange={(event) => setWho(event.target.value)}
            placeholder="Their name"
            className="h-12"
          />
        </Field>
        <Field label="What they said">
          <div className="flex items-end gap-1.5">
            <Textarea
              value={said}
              onChange={(event) => setSaid(event.target.value)}
              placeholder="Paste or say their message"
              className="min-h-24 flex-1"
            />
            {dictation.supported ? (
              <Tip tip={dictation.listening ? "Stop dictating" : "Dictate"}>
                <Button
                  type="button"
                  size="icon-xl"
                  variant={dictation.listening ? "destructive" : "outline"}
                  aria-label={dictation.listening ? "Stop dictating" : "Dictate"}
                  onClick={dictation.toggle}
                >
                  <MicIcon />
                </Button>
              </Tip>
            ) : null}
          </div>
        </Field>
        <Field label="Pictures">
          <div className="grid grid-cols-5 gap-2">
            <AttachButton
              icon={<CameraIcon />}
              label="Camera"
              onClick={() => camera.current?.click()}
            />
            <AttachButton
              icon={<ImageIcon />}
              label="Photos"
              onClick={() => screenshot.current?.click()}
            />
            <AttachButton
              icon={<ClipboardPasteIcon />}
              label="Paste"
              onClick={() =>
                void readClipboardImages()
                  .then((files) => {
                    if (files === null || files.length === 0)
                      setError(
                        files === null
                          ? "This browser can't read the clipboard: long-press in 'What they said' and paste."
                          : "No picture on the clipboard. Copy a screenshot or photo first.",
                      );
                    else add(files);
                  })
                  .catch(() =>
                    setError(
                      "Couldn't read the clipboard: long-press in 'What they said' and paste.",
                    ),
                  )
              }
            />
            <AttachButton
              icon={<PaperclipIcon />}
              label="File"
              onClick={() => file.current?.click()}
            />
            <AttachButton
              icon={<PencilIcon />}
              label="Mark up"
              onClick={() => {
                const last = pictures.at(-1);
                if (last) setMarking(last);
                else {
                  markNext.current = true;
                  screenshot.current?.click();
                }
              }}
            />
          </div>
          {fileInput(camera, true)}
          {fileInput(screenshot, false)}
          {fileInput(file, false)}
          {pictures.length > 0 ? (
            <ul className="mt-2 flex flex-wrap gap-2">
              {pictures.map((picture) => (
                <li key={picture.key} className="relative">
                  <button
                    type="button"
                    aria-label="Mark up this picture"
                    onClick={() => setMarking(picture)}
                    className="block size-20 cursor-pointer overflow-hidden rounded-lg border"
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
                    onClick={() => setPictures((list) => list.filter((p) => p.key !== picture.key))}
                    className="absolute -top-2 -right-2 flex size-6 cursor-pointer items-center justify-center rounded-full bg-foreground text-background"
                  >
                    <XIcon className="size-3.5" />
                  </button>
                </li>
              ))}
              {/* #41: several camera shots in a row: each tap takes one more. */}
              <li>
                <button
                  type="button"
                  aria-label="Take another photo"
                  onClick={() => camera.current?.click()}
                  className="flex size-20 cursor-pointer flex-col items-center justify-center gap-1 rounded-lg border border-dashed text-xs text-muted-foreground active:bg-muted"
                >
                  <CameraIcon className="size-5" />
                  Another
                </button>
              </li>
            </ul>
          ) : null}
        </Field>
        <Field label="Title">
          <Input
            value={shownTitle}
            onChange={(event) => setTitle(event.target.value)}
            placeholder="What's wrong or wanted, in a few words"
            className="h-12"
          />
          {title === null && shownTitle ? (
            <p className="mt-1 text-xs text-muted-foreground">
              Filled in from what they said. Tap to edit.
            </p>
          ) : null}
        </Field>
        {repo && cantStart ? (
          <p className="text-xs text-muted-foreground">
            It will be filed without starting an agent: {cantStart}
          </p>
        ) : null}
        {error ? <p className="text-sm text-destructive">{error}</p> : null}
      </div>
      <footer className="border-t pb-safe">
        <div className="p-3">
          <Button
            size="lg"
            className="h-12 w-full"
            disabled={busy || uploading || !repo}
            onClick={() => void submit()}
          >
            {busy ? <LoaderIcon className="animate-spin" /> : null}
            {uploading
              ? "Uploading pictures…"
              : repo && cantStart
                ? "File it"
                : "File and start agent"}
          </Button>
        </div>
      </footer>
      {marking ? (
        <PhoneMarkup
          src={marking.preview}
          onCancel={() => setMarking(null)}
          onDone={(marked) => {
            replace(marking, marked);
            setMarking(null);
          }}
        />
      ) : null}
    </div>
  );
}

function Field(props: { readonly label: string; readonly children: ReactNode }) {
  return (
    <div className="flex flex-col gap-1.5">
      <span className="text-xs font-semibold tracking-wide text-muted-foreground uppercase">
        {props.label}
      </span>
      {props.children}
    </div>
  );
}

/** #41: the pictures in a paste (a copied screenshot or photo); text-only pastes give none. */
export function clipboardImages(data: Pick<DataTransfer, "items"> | null): ReadonlyArray<File> {
  if (!data) return [];
  return [...data.items].flatMap((item) => {
    if (item.kind !== "file" || !item.type.startsWith("image/")) return [];
    const file = item.getAsFile();
    return file ? [file] : [];
  });
}

/** #41: the Paste button: reads pictures from the clipboard where the browser allows it. */
async function readClipboardImages(): Promise<ReadonlyArray<File> | null> {
  if (!navigator.clipboard?.read) return null;
  const items = await navigator.clipboard.read();
  const files: File[] = [];
  for (const item of items) {
    const type = item.types.find((entry) => entry.startsWith("image/"));
    if (!type) continue;
    const blob = await item.getType(type);
    files.push(new File([blob], `pasted.${type.split("/")[1] ?? "png"}`, { type }));
  }
  return files;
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
      className="flex cursor-pointer flex-col items-center gap-1 rounded-xl border bg-card py-2.5 text-xs active:bg-muted [&_svg]:size-5"
    >
      {props.icon}
      {props.label}
    </button>
  );
}

const initials = (app: string) =>
  app
    .split(/\s+/)
    .map((word) => word[0])
    .join("")
    .slice(0, 2)
    .toUpperCase();

/** Choose a repo: search, the repos with the latest chats, then all. Nothing picked until a tap. */
function RepoPicker(props: {
  readonly repos: ReadonlyArray<HubRepo>;
  readonly panel: boolean | "inline";
  readonly onBack: () => void;
  readonly onPick: (repo: HubRepo) => void;
}) {
  const [query, setQuery] = useState("");
  const hub = useHubSidebar();
  const threads = useVisibleThreadShells();
  const recent = (() => {
    const latest = new Map<string, string>();
    for (const thread of threads) {
      const app = hub?.threads.find(
        (t) => t.threadId === thread.id && t.environmentId === thread.environmentId,
      )?.app;
      if (app && (latest.get(app) ?? "") < thread.updatedAt) latest.set(app, thread.updatedAt);
    }
    return [...latest.entries()]
      .toSorted((a, b) => b[1].localeCompare(a[1]))
      .slice(0, 3)
      .flatMap(([app]) => props.repos.filter((repo) => repo.app === app));
  })();
  const needle = query.trim().toLowerCase();
  const matches = props.repos.filter(
    (repo) =>
      !needle ||
      repo.app.toLowerCase().includes(needle) ||
      (repo.repo ?? "").toLowerCase().includes(needle),
  );
  const row = (repo: HubRepo) => (
    <li key={repo.app}>
      <button
        type="button"
        onClick={() => props.onPick(repo)}
        className="flex w-full cursor-pointer items-center gap-3 rounded-xl px-2 py-2.5 text-left active:bg-muted"
      >
        <span className="flex size-9 shrink-0 items-center justify-center rounded-lg bg-muted text-xs font-bold">
          {initials(repo.app)}
        </span>
        <span className="min-w-0 flex-1">
          <span className="block truncate text-sm font-medium">{repo.app}</span>
          {repo.repo ? (
            <span className="block truncate text-xs text-muted-foreground">{repo.repo}</span>
          ) : null}
        </span>
      </button>
    </li>
  );
  return (
    <div data-keyboard-avoid className={frameClass(props.panel)}>
      <div className="border-b pt-safe">
        <header className="flex items-center gap-2 px-2 py-2">
          <Tip tip="Back">
            <Button size="icon-xl" variant="ghost" aria-label="Back" onClick={props.onBack}>
              <ChevronLeftIcon />
            </Button>
          </Tip>
          <h1 className="flex-1 text-base font-semibold">Choose a repo</h1>
        </header>
      </div>
      <div className="flex min-h-0 flex-1 flex-col gap-3 overflow-y-auto p-4">
        <Input
          value={query}
          onChange={(event) => setQuery(event.target.value)}
          placeholder="Search repos"
          aria-label="Search repos"
          type="search"
          className="h-12"
        />
        {!needle && recent.length > 0 ? (
          <section>
            <h2 className="mb-1 text-xs font-semibold tracking-wide text-muted-foreground uppercase">
              Recent
            </h2>
            <ul>{recent.map(row)}</ul>
          </section>
        ) : null}
        <section>
          <h2 className="mb-1 text-xs font-semibold tracking-wide text-muted-foreground uppercase">
            {needle ? "Matches" : "All repos"}
          </h2>
          {matches.length === 0 ? (
            <p className="py-4 text-center text-sm text-muted-foreground">No repo matches.</p>
          ) : (
            <ul>{matches.map(row)}</ul>
          )}
        </section>
      </div>
    </div>
  );
}
