import {
  ChevronRightIcon,
  ExternalLinkIcon,
  FlaskConicalIcon,
  ListChecksIcon,
  PencilRulerIcon,
  SheetIcon,
  XIcon,
} from "lucide-react";
import { useState } from "react";

import { Button } from "~/components/ui/button";
import { Dialog, DialogPopup } from "~/components/ui/dialog";
import { Textarea } from "~/components/ui/textarea";
import { toastManager } from "~/components/ui/toast";
import { cn } from "~/lib/utils";

import { RepoBadge, useOpenItem } from "../desktopHome/desktopParts";
import type { ReviewRow } from "../needs/needsData";
import { failToast } from "../phoneNow/phoneParts";
import { TESTING_FLAG } from "../itemView/testing.logic";
import { useReleaseFlag } from "../releaseFlags";
import { TipButton } from "../TipButton";
import { CardScreen, EXACT_SCREEN_FLAG } from "../workItems/CardScreen";
import { RichText } from "../workItems/LinkedText";
import { changeWorkItems } from "../workItems/workItemsStore";
import {
  cardLines,
  daysWaiting,
  filterRows,
  KIND_LABEL,
  kindChips,
  OLD_DAYS,
  oneReviewPerItem,
  opensInside,
  type ReviewFilter,
  type ReviewKind,
  type ReviewWhere,
  reviewGroups,
  useReviewRows,
  waitingLabel,
  whereCounts,
} from "./reviewQueueData";
import { useScreenNow } from "../useScreenNow";
import { usePhoneFixes } from "../phoneTabs/phoneFixes";

const KIND_ICON = { test: FlaskConicalIcon, mockup: PencilRulerIcon, sheet: SheetIcon } as const;
const KIND_TONE: Record<ReviewKind, string> = {
  test: "bg-info/12 text-info-foreground",
  mockup: "bg-primary/12 text-primary",
  sheet: "bg-success/12 text-success-foreground",
};

/** How many rows the phone shows before "All n". */
const PHONE_FIRST = 3;

/**
 * Fleet fork: "For your review", the review queue under Needs you on Home, on the
 * computer's left column and the phone's Home. Test cards, mockups and sheets waiting on Rigo,
 * grouped by chat; a row opens in a pop-up, and finishing it returns to the list.
 */
export function ReviewQueue(props: { readonly phone?: boolean; readonly app?: string }) {
  const everyRow = useReviewRows();
  const testing = useReleaseFlag(TESTING_FLAG);
  const openItem = useOpenItem();
  const scoped = props.app ? everyRow.filter((row) => row.app === props.app) : everyRow;
  const rows = testing ? oneReviewPerItem(scoped) : scoped;
  const nowMs = useScreenNow().getTime();
  const counts = whereCounts(rows);
  // The phone starts on what can be done on the phone, when there is any.
  const [filter, setFilter] = useState<ReviewFilter>(() => ({ kind: null, where: null }));
  const [placeSet, setPlaceSet] = useState(false);
  const where: ReviewWhere | null =
    placeSet || !props.phone ? filter.where : counts.phone > 0 ? "phone" : null;
  const [all, setAll] = useState(false);
  const [open, setOpen] = useState<ReviewRow | null>(null);
  // A row the hub no longer lists (marks sent on its page, a card tested elsewhere) closes.
  const openRow = open && rows.some((row) => row.id === open.id) ? open : null;
  if (rows.length === 0) return null;

  const shown = filterRows(rows, { kind: filter.kind, where });
  const groups = reviewGroups(shown);
  const oldest = Math.max(...rows.map((row) => daysWaiting(row.at, nowMs)));
  // The phone shows the first few rows; "All n" opens the rest in place.
  const limit = props.phone && !all ? PHONE_FIRST : Number.POSITIVE_INFINITY;
  const limited = groups
    .map((group, index) => {
      const before = groups.slice(0, index).reduce((sum, other) => sum + other.rows.length, 0);
      return { ...group, rows: group.rows.slice(0, Math.max(0, limit - before)) };
    })
    .filter((group) => group.rows.length > 0);
  const hidden = shown.length - limited.reduce((sum, group) => sum + group.rows.length, 0);
  const setWhere = (next: ReviewWhere | null) => {
    setPlaceSet(true);
    setFilter({ ...filter, where: next });
  };

  return (
    <section className="flex flex-col gap-2" data-review-queue="">
      <h2 className="flex flex-wrap items-baseline gap-2 text-sm font-semibold">
        For your review
        <span className="rounded-full bg-muted px-1.5 text-xs text-muted-foreground">
          {rows.length}
        </span>
        {oldest >= 1 ? (
          <span className="text-xs font-normal text-muted-foreground">
            oldest {oldest} day{oldest === 1 ? "" : "s"}
          </span>
        ) : null}
      </h2>
      <div className="flex flex-wrap gap-1.5">
        <Chip on={filter.kind === null} onClick={() => setFilter({ ...filter, kind: null })}>
          All
        </Chip>
        {kindChips(rows).map((chip) => (
          <Chip
            key={chip.kind}
            on={filter.kind === chip.kind}
            onClick={() =>
              setFilter({ ...filter, kind: filter.kind === chip.kind ? null : chip.kind })
            }
          >
            {chip.label} {chip.n}
          </Chip>
        ))}
        <Chip on={where === "phone"} onClick={() => setWhere(where === "phone" ? null : "phone")}>
          On the phone {counts.phone}
        </Chip>
        <Chip
          on={where === "computer"}
          onClick={() => setWhere(where === "computer" ? null : "computer")}
        >
          Computer {counts.computer}
        </Chip>
      </div>
      {limited.length === 0 ? (
        <p className="px-1 py-2 text-xs text-muted-foreground">Nothing here for this filter.</p>
      ) : (
        <ul className="flex flex-col gap-2">
          {limited.map((group) => (
            <li key={group.threadId} className="flex flex-col gap-1">
              <div className="flex items-center gap-2 px-1 pt-1">
                <RepoBadge app={group.app ?? "?"} />
                <span className="min-w-0 flex-1">
                  <span className="block truncate text-xs font-semibold">
                    {group.chat ?? "(chat closed)"}
                  </span>
                  <span className="block truncate text-2xs text-muted-foreground">
                    {[group.app, group.machine].filter(Boolean).join(" · ")}
                  </span>
                </span>
              </div>
              <ul className="flex flex-col gap-1.5">
                {group.rows.map((row) => (
                  <li key={row.id}>
                    <ReviewRowButton
                      row={row}
                      nowMs={nowMs}
                      review={testing && row.kind === "test"}
                      onOpen={() =>
                        testing && row.kind === "test"
                          ? openItem(
                              { threadId: row.threadId, environmentId: row.environmentId },
                              row.item.number,
                            )
                          : setOpen(row)
                      }
                    />
                  </li>
                ))}
              </ul>
            </li>
          ))}
        </ul>
      )}
      {hidden > 0 ? (
        <button
          type="button"
          onClick={() => setAll(true)}
          className="flex min-h-10 cursor-pointer items-center justify-center gap-1 rounded-lg border text-sm font-medium active:bg-muted"
        >
          All {shown.length} <ChevronRightIcon className="size-4" />
        </button>
      ) : null}
      <ReviewPopup
        row={openRow}
        onClose={() => setOpen(null)}
        onFinished={(done) => {
          setOpen(null);
          const next = filterRows(rows, { kind: filter.kind, where }).find(
            (row) => row.id !== done.id,
          );
          toastManager.add({
            type: "success",
            title: "Done",
            ...(next
              ? {
                  description: `Next: ${KIND_LABEL[next.kind].toLowerCase()} #${next.item.number} ${next.item.title}`,
                  actionProps: { children: "Open", onClick: () => setOpen(next) },
                }
              : { description: "Nothing else waiting here." }),
          });
        }}
      />
    </section>
  );
}

function Chip(props: {
  readonly on: boolean;
  readonly onClick: () => void;
  readonly children: React.ReactNode;
}) {
  return (
    <button
      type="button"
      aria-pressed={props.on}
      onClick={props.onClick}
      className={cn(
        "cursor-pointer rounded-full border px-2.5 py-0.5 text-xs whitespace-nowrap transition-colors",
        props.on ? "border-primary bg-primary text-primary-foreground" : "bg-card hover:bg-muted",
      )}
    >
      {props.children}
    </button>
  );
}

function ReviewRowButton(props: {
  readonly row: ReviewRow;
  readonly nowMs: number;
  /** an item's review, which opens on the item. */
  readonly review: boolean;
  readonly onOpen: () => void;
}) {
  const { row } = props;
  const Icon = KIND_ICON[row.kind];
  const days = daysWaiting(row.at, props.nowMs);
  const waited = waitingLabel(row.at, props.nowMs);
  const steps = row.kind === "test" ? cardLines(row.text).steps.length : 0;
  return (
    <button
      type="button"
      onClick={props.onOpen}
      className="flex w-full cursor-pointer items-start gap-2.5 rounded-xl border bg-card px-2.5 py-2 text-left transition-colors hover:bg-muted/60 active:bg-muted"
    >
      <span
        aria-hidden
        className={cn(
          "flex size-7 shrink-0 items-center justify-center rounded-lg",
          KIND_TONE[row.kind],
        )}
      >
        <Icon className="size-4" />
      </span>
      <span className="min-w-0 flex-1">
        <span className="block text-2xs font-semibold tracking-wide text-muted-foreground uppercase">
          {props.review ? "Your review · on the item" : KIND_LABEL[row.kind]}
          {steps > 0 && !props.review ? ` · ${steps} steps` : ""}
        </span>
        <span className="block truncate text-sm font-medium">
          #{row.item.number} {row.item.title}
        </span>
        <span className="mt-0.5 flex flex-wrap gap-1">
          {row.where ? <Tag>{row.where === "phone" ? "Phone" : "Computer"}</Tag> : null}
          {row.build ? <Tag>build {row.build.slice(0, 8)}</Tag> : null}
          {waited ? <Tag tone={days >= OLD_DAYS ? "old" : undefined}>{waited}</Tag> : null}
        </span>
      </span>
      <ChevronRightIcon aria-hidden className="mt-2 size-4 shrink-0 text-muted-foreground" />
    </button>
  );
}

function Tag(props: { readonly tone?: "old" | undefined; readonly children: React.ReactNode }) {
  return (
    <span
      className={cn(
        "rounded-full px-1.5 text-2xs whitespace-nowrap",
        props.tone === "old"
          ? "bg-destructive/12 font-semibold text-destructive-foreground"
          : "bg-muted text-muted-foreground",
      )}
    >
      {props.children}
    </span>
  );
}

/**
 * The row open over the list: a test card with its steps and Pass / Fail, or the mockup or
 * sheet page itself with its marks. Finishing closes it; Close leaves the row where it was.
 */
function ReviewPopup(props: {
  readonly row: ReviewRow | null;
  readonly onClose: () => void;
  readonly onFinished: (row: ReviewRow) => void;
}) {
  const { row } = props;
  const openItem = useOpenItem();
  return (
    <Dialog open={row !== null} onOpenChange={(open) => !open && props.onClose()}>
      <DialogPopup
        showCloseButton={false}
        bottomStickOnMobile={false}
        className={cn(
          "flex w-full flex-col overflow-hidden sm:max-w-5xl",
          row && row.kind !== "test" ? "h-[90dvh]" : "max-h-[90dvh]",
        )}
      >
        {row ? (
          <>
            <div className="flex items-center gap-1 border-b px-3 py-1.5">
              <h2 className="min-w-0 flex-1 truncate text-sm font-semibold">
                <span className="me-1.5 font-normal text-muted-foreground">
                  {KIND_LABEL[row.kind]} ·
                </span>
                #{row.item.number} {row.item.title}
              </h2>
              <TipButton
                size="icon-sm"
                variant="ghost"
                label="Open the Work Item"
                onClick={() => {
                  props.onClose();
                  openItem(
                    { threadId: row.threadId, environmentId: row.environmentId },
                    row.item.number,
                  );
                }}
              >
                <ListChecksIcon />
              </TipButton>
              <TipButton size="icon-sm" variant="ghost" label="Close" onClick={props.onClose}>
                <XIcon />
              </TipButton>
            </div>
            {row.kind === "test" ? (
              <TestCardBody row={row} onFinished={() => props.onFinished(row)} />
            ) : (
              <PageBody row={row} onFinished={() => props.onFinished(row)} />
            )}
          </>
        ) : null}
      </DialogPopup>
    </Dialog>
  );
}

function Where(props: { readonly row: ReviewRow }) {
  const { row } = props;
  return (
    <p className="text-xs text-muted-foreground">
      {[
        row.chat ?? "(chat closed)",
        row.where === "phone" ? "on the phone" : row.where === "computer" ? "at a computer" : null,
        row.machine,
        row.build ? `build ${row.build.slice(0, 10)}` : null,
      ]
        .filter(Boolean)
        .join(" · ")}
    </p>
  );
}

function TestCardBody(props: { readonly row: ReviewRow; readonly onFinished: () => void }) {
  const { row } = props;
  const [note, setNote] = useState("");
  const [busy, setBusy] = useState(false);
  const { title, steps } = cardLines(row.text);
  const exactScreen = useReleaseFlag(EXACT_SCREEN_FLAG);
  const send = (outcome: "pass" | "fail") => {
    if (outcome === "fail" && !note.trim()) {
      toastManager.add({ type: "warning", title: "Say what went wrong in the note first." });
      return;
    }
    setBusy(true);
    void changeWorkItems(row.threadId, {
      op: "result",
      item: row.item.id,
      test: row.card,
      outcome,
      ...(note.trim() ? { text: note.trim() } : {}),
    })
      .then(props.onFinished)
      .catch(failToast)
      .finally(() => setBusy(false));
  };
  return (
    <>
      <div className="flex min-h-0 flex-1 flex-col gap-3 overflow-y-auto p-4">
        <Where row={row} />
        <h3 className="text-base font-semibold">{title}</h3>
        {steps.length > 0 ? (
          <ol className="flex list-decimal flex-col gap-1.5 ps-5 text-sm">
            {steps.map((step, index) => (
              // oxlint-disable-next-line react/no-array-index-key -- a card's steps never reorder
              <li key={index}>
                <RichText text={step} />
              </li>
            ))}
          </ol>
        ) : null}
        {row.pass ? (
          <div className="border-s-2 border-success ps-2.5 text-sm text-muted-foreground">
            <span className="font-medium">Passing:</span>
            <RichText text={row.pass} />
          </div>
        ) : null}
        {exactScreen ? (
          <CardScreen
            link={row.link}
            images={row.images ?? []}
            checkedAt={row.checkedAt ?? null}
            unchecked={row.unchecked ?? null}
            live={row.live === true}
            environmentId={row.environmentId}
            large
          />
        ) : row.link ? (
          <a
            href={row.link}
            target="_blank"
            rel="noopener noreferrer"
            className="inline-flex w-fit items-center gap-1 text-sm font-medium text-primary underline"
          >
            Open the preview <ExternalLinkIcon className="size-3.5" />
          </a>
        ) : null}
        <Textarea
          value={note}
          onChange={(event) => setNote(event.target.value)}
          placeholder="Note (needed for Fail)"
          rows={2}
        />
      </div>
      <div className="flex gap-2 border-t p-3">
        <Button
          variant="destructive-outline"
          className="flex-1"
          disabled={busy}
          onClick={() => send("fail")}
        >
          Fail
        </Button>
        <Button className="flex-1" disabled={busy} onClick={() => send("pass")}>
          Pass
        </Button>
      </div>
    </>
  );
}

function PageBody(props: { readonly row: ReviewRow; readonly onFinished: () => void }) {
  const { row } = props;
  const [busy, setBusy] = useState(false);
  const inside = opensInside(row.link);
  const done = () => {
    setBusy(true);
    void changeWorkItems(row.threadId, {
      op: "review-done",
      item: row.item.id,
      review: row.card,
      reason: "marked by Rigo",
    })
      .then(props.onFinished)
      .catch(failToast)
      .finally(() => setBusy(false));
  };
  return (
    <>
      <div className="border-b px-3 py-1.5">
        <Where row={row} />
      </div>
      {inside && row.link ? (
        // oxlint-disable-next-line react/iframe-missing-sandbox -- the fleet hub's own page, which saves marks
        <iframe
          src={row.link}
          title={row.item.title}
          className="min-h-0 w-full flex-1 border-0 bg-background"
        />
      ) : (
        <div className="flex flex-1 flex-col gap-2 p-4 text-sm">
          <RichText text={row.text} />
          {row.link ? (
            <a
              href={row.link}
              target="_blank"
              rel="noopener noreferrer"
              className="inline-flex w-fit items-center gap-1 font-medium text-primary underline"
            >
              Open it <ExternalLinkIcon className="size-3.5" />
            </a>
          ) : null}
        </div>
      )}
      <div className="flex items-center gap-2 border-t p-3">
        <span className="min-w-0 flex-1 text-xs text-muted-foreground">
          Send marks on the page and it leaves the list on its own.
        </span>
        <Button variant="outline" disabled={busy} onClick={done}>
          Marked another way
        </Button>
      </div>
    </>
  );
}

/**
 * One line on a repo page: how many of its cards, mockups and sheets wait in the review queue.
 * It opens the same list, this repo only. Draws nothing when none wait.
 */
export function RepoReviewLine(props: { readonly app: string; readonly phone?: boolean }) {
  const rows = useReviewRows().filter((row) => row.app === props.app);
  const [open, setOpen] = useState(false);
  const touch = usePhoneFixes() && props.phone === true;
  if (rows.length === 0) return null;
  const parts = kindChips(rows).map((chip) => `${chip.label.toLowerCase()} ${chip.n}`);
  return (
    <>
      <button
        type="button"
        onClick={() => setOpen(true)}
        data-repo-review=""
        className={cn(
          touch ? "min-h-11 touch-manipulation" : "min-h-10",
          "flex w-full cursor-pointer items-center gap-2 rounded-xl border bg-card px-3 py-2 text-left transition-colors hover:bg-muted/60 active:bg-muted",
        )}
      >
        <ListChecksIcon aria-hidden className="size-4 shrink-0 text-muted-foreground" />
        <span className="min-w-0 flex-1 truncate text-sm">
          <span className="font-semibold">For your review · {rows.length}</span>
          <span className="text-muted-foreground">: {parts.join(", ")}</span>
        </span>
        <ChevronRightIcon aria-hidden className="size-4 shrink-0 text-muted-foreground" />
      </button>
      <Dialog open={open} onOpenChange={setOpen}>
        <DialogPopup bottomStickOnMobile={false} className="max-h-[90dvh] w-full sm:max-w-xl">
          <div className="min-h-0 overflow-y-auto p-4">
            <ReviewQueue app={props.app} {...(props.phone ? { phone: true } : {})} />
          </div>
        </DialogPopup>
      </Dialog>
    </>
  );
}
