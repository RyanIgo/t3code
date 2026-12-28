import type { ScopedThreadRef } from "@t3tools/contracts";
import { useRouter } from "@tanstack/react-router";
import { ChevronLeftIcon, EllipsisIcon, LockIcon, PlusIcon, XIcon } from "lucide-react";
import { useState, type MouseEvent as ReactMouseEvent, type ReactNode } from "react";

import { Button } from "~/components/ui/button";
import { Dialog, DialogPopup } from "~/components/ui/dialog";
import { Input } from "~/components/ui/input";
import { Menu, MenuItem, MenuPopup, MenuTrigger } from "~/components/ui/menu";
import { toastManager } from "~/components/ui/toast";
import { cn } from "~/lib/utils";

import { itemHref, linkClick } from "../fleetLinks";
import { SignInDialog } from "../signIn/SignInButton";
import { Tip, TipButton } from "../TipButton";
import {
  artifactSections,
  CHARTER_EXITS,
  CHARTER_STEPS,
  NOTE_STEPS,
  noteName,
  STATUS_LABELS,
  STATUS_TIPS,
  WRITEUP_EXITS,
  WRITEUP_STEPS,
  type ArtifactPage,
  type ArtifactRow,
  type ChatArtifacts,
  type MyNote,
} from "./chatArtifacts.logic";
import { askForArtifact, saveMyNote, setArtifactStatus } from "./chatArtifactsData";
import { CharterView, PageView } from "./ArtifactViews";
import { MyNoteView } from "./MyNoteView";
import { useArtifactLinkMenu } from "./useArtifactLinkMenu";

type Open =
  | { readonly kind: "charter"; readonly number: number }
  | { readonly kind: "page"; readonly id: string }
  | { readonly kind: "note"; readonly id: string };

const pageHref = (id: string) => `/a/${id}`;

/**
 * The chat's artifacts over the chat (it stays underneath): Active and Inactive, grouped Long
 * term, Short term and My notes. A card opens here; ⋯ (or a right-click on a link) gives the chat's
 * link menu. Closes with ×, Esc or a click outside.
 */
export function ArtifactsPopup(props: {
  readonly open: boolean;
  readonly onClose: () => void;
  readonly threadRef: ScopedThreadRef;
  readonly artifacts: ChatArtifacts;
  readonly notes: ReadonlyArray<MyNote>;
  readonly notesRefused: boolean;
  readonly onNotesChanged: () => void;
}) {
  return (
    <Dialog open={props.open} onOpenChange={(next) => !next && props.onClose()}>
      <DialogPopup
        showCloseButton={false}
        bottomStickOnMobile={false}
        data-artifacts-popup=""
        // Held to the left half of the window: the right is the side panel (fleet screens rule).
        className="flex h-[85dvh] w-full flex-col overflow-hidden justify-self-start sm:ms-4 sm:max-w-xl"
      >
        {props.open ? <PopupBody {...props} /> : null}
      </DialogPopup>
    </Dialog>
  );
}

/**
 * The list on its own, for a tab of the chat's doc panel: Pages (charters, write-ups and
 * other pages) or My notes, with their Active and Inactive switch and + New.
 */
export function ArtifactsList(
  props: Omit<Parameters<typeof ArtifactsPopup>[0], "open" | "onClose"> & {
    readonly scope: "pages" | "notes";
  },
) {
  return <PopupBody {...props} open onClose={() => undefined} />;
}

function PopupBody(
  props: Parameters<typeof ArtifactsPopup>[0] & { readonly scope?: "pages" | "notes" },
) {
  const { threadRef, artifacts, notes, scope } = props;
  const [tab, setTab] = useState<"active" | "inactive">("active");
  const [open, setOpen] = useState<Open | null>(null);
  const [signIn, setSignIn] = useState(false);
  const [naming, setNaming] = useState<"charter" | "writeup" | null>(null);
  const linkMenu = useArtifactLinkMenu(threadRef);
  const inScope = (list: ReturnType<typeof artifactSections>) =>
    scope === undefined
      ? list
      : list.filter((section) => (section.title === "My notes") === (scope === "notes"));
  const active = inScope(artifactSections(artifacts, notes, true));
  const inactive = inScope(artifactSections(artifacts, notes, false));
  const count = (sections: typeof active) =>
    sections.reduce((total, section) => total + section.rows.length, 0);
  const sections = tab === "active" ? active : inactive;

  const newNote = async () => {
    if (props.notesRefused) return setSignIn(true);
    try {
      const note = await saveMyNote({ thread: threadRef.threadId, text: "" });
      props.onNotesChanged();
      setOpen({ kind: "note", id: note.id });
    } catch (error) {
      toastManager.add({
        type: "error",
        title: "Couldn't start a note",
        description: String(error),
      });
    }
  };

  const charter =
    open?.kind === "charter" ? artifacts.charters.find((c) => c.number === open.number) : null;
  const page = open?.kind === "page" ? artifacts.artifacts.find((p) => p.id === open.id) : null;
  const note = open?.kind === "note" ? notes.find((n) => n.id === open.id) : null;
  const back = () => setOpen(null);

  return (
    <>
      <div className="flex shrink-0 items-center gap-2 border-b px-3 py-1.5">
        {open ? (
          <Button size="xs" variant="ghost" onClick={back}>
            <ChevronLeftIcon /> Artifacts
          </Button>
        ) : (
          <>
            {scope ? null : <h2 className="text-sm font-semibold">Artifacts</h2>}
            <div
              role="tablist"
              aria-label="Active or Inactive"
              className="flex gap-0.5 rounded-md bg-muted p-0.5"
            >
              {(
                [
                  ["active", `Active · ${count(active)}`],
                  ["inactive", `Inactive · ${count(inactive)}`],
                ] as const
              ).map(([value, label]) => (
                <button
                  key={value}
                  type="button"
                  role="tab"
                  aria-selected={tab === value}
                  onClick={() => setTab(value)}
                  className={cn(
                    "cursor-pointer rounded px-2 py-0.5 text-xs font-medium",
                    tab === value
                      ? "bg-background text-foreground shadow-xs"
                      : "text-muted-foreground hover:text-foreground",
                  )}
                >
                  {label}
                </button>
              ))}
            </div>
          </>
        )}
        <span className="min-w-0 flex-1" />
        {open ? null : (
          <Menu>
            <MenuTrigger render={<Button size="xs" variant="outline" />}>
              <PlusIcon /> New
            </MenuTrigger>
            <MenuPopup align="end">
              {scope === "notes" ? null : (
                <>
                  <MenuItem onClick={() => setNaming("charter")}>
                    <span className="flex flex-col">
                      <span>Charter</span>
                      <span className="text-xs text-muted-foreground">
                        Long term: charter, plan, schedule, definitions
                      </span>
                    </span>
                  </MenuItem>
                  <MenuItem onClick={() => setNaming("writeup")}>
                    <span className="flex flex-col">
                      <span>Feature write-up</span>
                      <span className="text-xs text-muted-foreground">
                        Short term: agree on a feature set before it's built
                      </span>
                    </span>
                  </MenuItem>
                </>
              )}
              {scope === "pages" ? null : (
                <MenuItem onClick={() => void newNote()}>
                  <span className="flex flex-col">
                    <span>Note</span>
                    <span className="text-xs text-muted-foreground">Only you see it</span>
                  </span>
                </MenuItem>
              )}
            </MenuPopup>
          </Menu>
        )}
        {scope ? null : (
          <TipButton size="icon-sm" variant="ghost" label="Close (Esc)" onClick={props.onClose}>
            <XIcon />
          </TipButton>
        )}
      </div>
      {naming ? (
        <NameNew
          kind={naming}
          onCancel={() => setNaming(null)}
          onDone={async (name) => {
            const number = await askForArtifact(threadRef.threadId, naming, name);
            setNaming(null);
            toastManager.add({
              type: "success",
              title: `#${number ?? ""} added for the agent to write`,
            });
          }}
        />
      ) : null}
      <div className="min-h-0 flex-1 overflow-y-auto">
        {charter ? (
          <CharterView
            charter={charter}
            threadRef={threadRef}
            linkMenu={linkMenu}
            strip={
              <StatusStrip row={{ kind: "charter", key: "", charter }} threadRef={threadRef} />
            }
          />
        ) : page ? (
          <PageView
            page={page}
            linkMenu={linkMenu}
            strip={<StatusStrip row={{ kind: "page", key: page.id, page }} threadRef={threadRef} />}
          />
        ) : note ? (
          <MyNoteView
            note={note}
            onChanged={props.onNotesChanged}
            onDeleted={() => {
              props.onNotesChanged();
              back();
            }}
            strip={
              <StatusStrip
                row={{ kind: "note", key: note.id, note }}
                threadRef={threadRef}
                onNote={props.onNotesChanged}
              />
            }
          />
        ) : (
          <div className="flex flex-col gap-4 p-3">
            {sections.length === 0 && !(scope === "notes" && props.notesRefused) ? (
              <p className="text-sm text-muted-foreground">
                {scope === "notes"
                  ? tab === "active"
                    ? "No notes in this chat yet. + New starts one; only you see it."
                    : "No archived notes."
                  : tab === "active"
                    ? scope === "pages"
                      ? "No pages in this chat yet. Review pages and other pages published from it show here."
                      : "Nothing active in this chat yet. Use + New for a charter, a feature write-up or a note."
                    : "Nothing inactive yet. Reviewed write-ups, finished charters and archived notes go here."}
              </p>
            ) : null}
            {sections.map((section) => (
              <section key={section.title} className="flex flex-col gap-2">
                <h3 className="text-xs font-semibold tracking-wide text-muted-foreground uppercase">
                  {section.title}
                </h3>
                {section.rows.map((row) => (
                  <ArtifactCard
                    key={row.key}
                    row={row}
                    threadRef={threadRef}
                    onOpen={() =>
                      setOpen(
                        row.kind === "charter"
                          ? { kind: "charter", number: row.charter.number }
                          : row.kind === "page"
                            ? { kind: "page", id: row.page.id }
                            : { kind: "note", id: row.note.id },
                      )
                    }
                    onMenu={linkMenu}
                    onNote={props.onNotesChanged}
                  />
                ))}
              </section>
            ))}
            {props.notesRefused && scope !== "pages" ? (
              <p className="flex items-center gap-1.5 text-xs text-muted-foreground">
                <LockIcon className="size-3" /> Your notes show once you're signed in to the hub.
                <button
                  type="button"
                  className="cursor-pointer underline hover:text-foreground"
                  onClick={() => setSignIn(true)}
                >
                  Sign in
                </button>
              </p>
            ) : null}
          </div>
        )}
      </div>
      {signIn ? (
        <SignInDialog
          onClose={() => {
            setSignIn(false);
            props.onNotesChanged();
          }}
        />
      ) : null}
    </>
  );
}

function NameNew(props: {
  readonly kind: "charter" | "writeup";
  readonly onCancel: () => void;
  readonly onDone: (name: string) => Promise<void>;
}) {
  const [name, setName] = useState("");
  const [busy, setBusy] = useState(false);
  const submit = async () => {
    if (!name.trim() || busy) return;
    setBusy(true);
    try {
      await props.onDone(name.trim());
    } catch (error) {
      toastManager.add({ type: "error", title: "Couldn't add it", description: String(error) });
      setBusy(false);
    }
  };
  return (
    <form
      className="flex shrink-0 flex-col gap-1.5 border-b bg-muted/40 px-3 py-2"
      onSubmit={(event) => {
        event.preventDefault();
        void submit();
      }}
    >
      <label className="text-xs text-muted-foreground" htmlFor="artifact-new-name">
        {props.kind === "charter"
          ? "What's the charter for? The agent writes it as a Work Item in this chat."
          : "What feature set should the write-up cover? The agent writes it as a Work Item in this chat."}
      </label>
      <div className="flex gap-2">
        <Input
          id="artifact-new-name"
          autoFocus
          size="sm"
          value={name}
          onChange={(event) => setName(event.target.value)}
          placeholder={
            props.kind === "charter"
              ? "Precon split to production"
              : "The new Precon reads its own bids"
          }
        />
        <Button size="sm" type="submit" disabled={!name.trim() || busy}>
          Add
        </Button>
        <Button size="sm" variant="ghost" type="button" onClick={props.onCancel}>
          Cancel
        </Button>
      </div>
    </form>
  );
}

function rowSummary(row: ArtifactRow): string {
  if (row.kind === "charter") {
    const { charter } = row;
    const numbers = charter.milestones.flatMap((m) => (m.number === null ? [] : [m.number]));
    const hours = charter.milestones.reduce(
      (total, m) => total + (Number(m.estimate?.replace(/[^\d.]/g, "")) || 0),
      0,
    );
    return [
      `Work Item #${charter.number}`,
      charter.milestones.length
        ? `${charter.milestones.length} milestones${numbers.length ? ` (#${Math.min(...numbers)}–#${Math.max(...numbers)})` : ""}`
        : null,
      hours ? `~${hours}h` : null,
    ]
      .filter(Boolean)
      .join(" · ");
  }
  if (row.kind === "page") return pageSummary(row.page);
  const pictures = row.note.images.length;
  return `${pictures ? `Text and ${pictures} screenshot${pictures === 1 ? "" : "s"}` : "Text"} · only you see this`;
}

function pageSummary(page: ArtifactPage): string {
  const kind = page.group === "long" ? "Long term page" : "Feature write-up";
  const linked = page.items.length
    ? `linked from Work Item${page.items.length === 1 ? "" : "s"} ${page.items.map((n) => `#${n}`).join(", ")}`
    : null;
  const when = page.updatedAt
    ? `updated ${new Date(page.updatedAt).toLocaleDateString(undefined, { month: "short", day: "numeric" })}`
    : null;
  return [page.status === "reviewed" && page.group === "short" ? "The record" : kind, linked, when]
    .filter(Boolean)
    .join(" · ");
}

function rowTitle(row: ArtifactRow): string {
  if (row.kind === "charter") return `Charter: ${row.charter.title}`;
  if (row.kind === "page") return row.page.title;
  return noteName(row.note);
}

function rowStatus(row: ArtifactRow): string {
  const status =
    row.kind === "charter"
      ? row.charter.status
      : row.kind === "page"
        ? row.page.status
        : row.note.status;
  if (status === null) return "No status";
  if (row.kind === "page" && row.page.group === "short" && status === "reviewed")
    return "Reviewed · the record";
  return STATUS_LABELS[status];
}

/** The page behind a row, for the link menu (a note has none). */
function rowHref(row: ArtifactRow): string | null {
  if (row.kind === "page") return pageHref(row.page.id);
  if (row.kind === "charter" && row.charter.page) return pageHref(row.charter.page);
  return null;
}

function ArtifactCard(props: {
  readonly row: ArtifactRow;
  readonly threadRef: ScopedThreadRef;
  readonly onOpen: () => void;
  readonly onMenu: (href: string, at: { x: number; y: number }) => void;
  readonly onNote: () => void;
}) {
  const { row } = props;
  const href = rowHref(row);
  const menuAt = (event: ReactMouseEvent) => {
    if (!href) return;
    event.preventDefault();
    const box = (event.currentTarget as HTMLElement).getBoundingClientRect();
    props.onMenu(
      href,
      event.type === "contextmenu"
        ? { x: event.clientX, y: event.clientY }
        : { x: box.left, y: box.bottom },
    );
  };
  return (
    <div
      data-artifact-card={row.key}
      className="flex flex-col gap-1.5 rounded-lg border bg-card p-2.5"
      onContextMenu={href ? menuAt : undefined}
    >
      <div className="flex min-w-0 items-start gap-2">
        <button
          type="button"
          onClick={props.onOpen}
          className="min-w-0 flex-1 cursor-pointer text-left text-sm font-medium hover:underline"
        >
          {row.kind === "note" ? (
            <LockIcon className="me-1 inline size-3 text-muted-foreground" />
          ) : null}
          {rowTitle(row)}
        </button>
        <span className="shrink-0 rounded-full border px-1.5 text-2xs leading-4 font-medium text-muted-foreground">
          {rowStatus(row)}
        </span>
        {href ? (
          <TipButton
            size="icon-xs"
            variant="ghost"
            label="Open in…"
            className="ipad:size-11"
            onClick={menuAt}
          >
            <EllipsisIcon />
          </TipButton>
        ) : null}
      </div>
      <RowSummary row={row} threadRef={props.threadRef} />
      <StatusStrip row={row} threadRef={props.threadRef} onNote={props.onNote} compact />
    </div>
  );
}

/** The card's line under its title; a Work Item number opens that item. */
function RowSummary(props: { readonly row: ArtifactRow; readonly threadRef: ScopedThreadRef }) {
  const router = useRouter();
  const { row, threadRef } = props;
  if (row.kind !== "page" || row.page.items.length === 0)
    return <p className="text-xs text-muted-foreground">{rowSummary(row)}</p>;
  const first = row.page.items[0] ?? 0;
  const href = itemHref(threadRef.threadId, threadRef.environmentId, first);
  return (
    <p className="text-xs text-muted-foreground">
      {rowSummary(row)} ·{" "}
      <a
        href={router.history.createHref(href)}
        onClick={linkClick(() => router.history.push(href))}
        className="underline hover:text-foreground"
      >
        Open #{first}
      </a>
    </p>
  );
}

/**
 * Where it stands, as its ladder: every step can be picked (a way out is dashed). Picking one sets
 * it on the hub; Reviewed only takes from Rigo's signed-in page.
 */
function StatusStrip(props: {
  readonly row: ArtifactRow;
  readonly threadRef: ScopedThreadRef;
  readonly onNote?: () => void;
  readonly compact?: boolean;
}) {
  const { row } = props;
  const [busy, setBusy] = useState(false);
  const steps: ReadonlyArray<string> =
    row.kind === "note"
      ? NOTE_STEPS
      : row.kind === "charter" || row.page.group === "long"
        ? CHARTER_STEPS
        : WRITEUP_STEPS;
  const exits: ReadonlyArray<string> =
    row.kind === "note"
      ? []
      : row.kind === "charter" || row.page.group === "long"
        ? CHARTER_EXITS
        : WRITEUP_EXITS;
  const current =
    row.kind === "charter"
      ? row.charter.status
      : row.kind === "page"
        ? row.page.status
        : row.note.status;
  const pick = async (status: string) => {
    if (status === current || busy) return;
    setBusy(true);
    try {
      if (row.kind === "note") {
        await saveMyNote({ id: row.note.id, status: status as MyNote["status"] });
        props.onNote?.();
      } else if (row.kind === "charter")
        await setArtifactStatus(props.threadRef.threadId, { charter: row.charter.number }, status);
      else
        await setArtifactStatus(
          props.threadRef.threadId,
          { artifact: row.page.id, group: row.page.group },
          status,
        );
    } catch (error) {
      toastManager.add({
        type: "error",
        title: "Status not changed",
        description: error instanceof Error ? error.message : String(error),
      });
    }
    setBusy(false);
  };
  const chip = (status: string, exit: boolean): ReactNode => {
    const label =
      row.kind === "page" && row.page.group === "short" && status === "reviewed"
        ? "Reviewed · the record"
        : STATUS_LABELS[status as keyof typeof STATUS_LABELS];
    const tip = STATUS_TIPS[status as keyof typeof STATUS_TIPS] ?? label;
    return (
      <Tip key={status} tip={tip}>
        <button
          type="button"
          aria-pressed={status === current}
          disabled={busy}
          onClick={() => void pick(status)}
          className={cn(
            "cursor-pointer rounded-full border px-1.5 text-2xs leading-4 whitespace-nowrap",
            exit && "border-dashed",
            status === current
              ? "border-primary bg-primary text-primary-foreground"
              : "text-muted-foreground hover:text-foreground",
          )}
        >
          {label}
        </button>
      </Tip>
    );
  };
  return (
    <div
      role="group"
      aria-label="Status"
      className={cn("flex flex-wrap items-center gap-1", !props.compact && "px-3 pt-2")}
    >
      {steps.map((status, index) => (
        <span key={status} className="flex items-center gap-1">
          {index > 0 ? <span className="text-2xs text-muted-foreground/60">›</span> : null}
          {chip(status, false)}
        </span>
      ))}
      {exits.length ? <span className="mx-1 h-3 border-s" /> : null}
      {exits.map((status) => chip(status, true))}
    </div>
  );
}
