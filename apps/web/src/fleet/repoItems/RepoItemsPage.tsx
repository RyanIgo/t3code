import { useRouter } from "@tanstack/react-router";
import {
  ArrowLeftIcon,
  ChevronLeftIcon,
  ChevronRightIcon,
  ExternalLinkIcon,
  FlaskConicalIcon,
  MonitorIcon,
  SmartphoneIcon,
} from "lucide-react";
import { type ReactNode, useEffect, useEffectEvent, useRef, useState } from "react";

import { Button } from "~/components/ui/button";
import { Input } from "~/components/ui/input";
import { SidebarInset, useSidebar } from "~/components/ui/sidebar";
import { toastManager } from "~/components/ui/toast";
import { WorkspacePageHeader } from "~/components/WorkspacePageHeader";
import { isElectron } from "~/env";
import { useMediaQuery } from "~/hooks/useMediaQuery";
import { workspaceAreaProps } from "~/lib/workspaceFocus";
import { cn } from "~/lib/utils";

import { HOME_CRUMB, PlaceCrumbs } from "../chatPage/PlaceCrumbs";
import { HomeItems } from "../desktopHome/ChatItemsPane";
import { type RepoItemRow, repoWorkItems } from "../desktopHome/desktopRepoData";
import { RepoBadge } from "../desktopHome/desktopParts";
import { linkClick } from "../fleetLinks";
import { type HomeChat, useItemsHome } from "../home/itemsHomeData";
import { failToast } from "../phoneNow/phoneParts";
import { refreshHubHome, useHubHome, useHubHomeStatus } from "../phoneRepos/phoneReposData";
import { RepoAddressPage } from "../RepoAddressPage";
import { useReleaseFlag } from "../releaseFlags";
import { appForName } from "../repoAddress";
import { useRepoHref } from "../useRepoLinks";
import { AgentDot, StatusPill } from "../workItems/ItemStatusPicker";
import { ItemsBrowserPane, type PreviewSize } from "../workItems/ItemsBrowserPane";
import { type WorkItem } from "../workItems/workItems";
import { changeWorkItems, useWorkItems } from "../workItems/workItemsStore";
import {
  chatSettled,
  filterRepoItems,
  findRow,
  firstToOpen,
  groupFolded,
  groupRepoItems,
  ITEMS_TIDY_FLAG,
  justTested,
  nextToTest,
  numberShared,
  openTests,
  previewFor,
  REPO_ITEMS_FLAG,
  type RepoItemsGroup,
  type RepoItemsGroupId,
  type RepoItemsSearch,
  type RepoItemsShow,
  repoItemsAddressOf,
  rowKeyOf,
  showChips,
  showOf,
  stepRow,
  waitsForTest,
} from "./repoItemsData";

/**
 * Fleet fork: a repo's Work Items on a page of its own, `/repos/<name>/items[/<n>]`,
 * behind its release flag. Every open item of the repo's chats in one list, the open item with
 * its test cards run in place, and its preview beside it (one click away in a smaller window and
 * on the phone). With the flag off the address opens the repo page as before.
 */
export function RepoItemsAddressPage(props: {
  readonly name: string;
  readonly item: number | null;
  readonly search: RepoItemsSearch;
}) {
  const on = useReleaseFlag(REPO_ITEMS_FLAG);
  const repos = useHubHome().repos;
  const { loaded, error } = useHubHomeStatus();
  if (!on) return <RepoAddressPage name={props.name} ticket={null} />;
  const app = appForName(repos, props.name);
  return (
    <SidebarInset
      {...workspaceAreaProps("fleet-hub", 1)}
      className="h-dvh min-h-0 overflow-hidden overscroll-y-none"
    >
      {app ? (
        <RepoItemsPage key={app} app={app} item={props.item} search={props.search} />
      ) : (
        <div className="flex flex-col gap-3 p-6 text-sm text-muted-foreground">
          {loaded
            ? `No repo page is called “${props.name}”.`
            : error
              ? `Can't read the hub's list of repos (${error}).`
              : "Opening the Work Items…"}
          {!loaded && error ? (
            <Button
              size="sm"
              variant="outline"
              className="w-fit"
              onClick={() => void refreshHubHome()}
            >
              Retry
            </Button>
          ) : null}
        </div>
      )}
    </SidebarInset>
  );
}

/** One chat's items, read live, handed up with whether they have loaded. */
function ChatItems(props: {
  readonly threadId: string;
  readonly render: (
    items: ReadonlyArray<WorkItem>,
    loaded: boolean,
    error: string | null,
  ) => ReactNode;
}) {
  const { items, loaded, error } = useWorkItems(props.threadId);
  return <>{props.render(items, loaded, error)}</>;
}

interface Collected {
  readonly threadId: string;
  readonly environmentId: string | null;
  readonly chat: string | null;
  readonly items: ReadonlyArray<WorkItem>;
}

/** Every chat of the repo, read live: one store per chat, nested, then drawn together. */
function WithRepoItems(props: {
  readonly chats: ReadonlyArray<HomeChat>;
  /** A chat whose read failed counts as read, so the list doesn't wait on it. */
  readonly settleOnError: boolean;
  readonly render: (rows: ReadonlyArray<RepoItemRow>, loaded: boolean) => ReactNode;
}) {
  const collect = (at: number, acc: ReadonlyArray<Collected>, loaded: boolean): ReactNode => {
    const chat = props.chats[at];
    if (!chat) return props.render(repoWorkItems(acc), loaded);
    return (
      <ChatItems
        threadId={chat.threadId}
        render={(items, chatLoaded, chatError) =>
          collect(
            at + 1,
            [
              ...acc,
              {
                threadId: chat.threadId,
                environmentId: chat.environmentId,
                chat: chat.chat,
                items,
              },
            ],
            loaded &&
              (props.settleOnError
                ? chatSettled({ loaded: chatLoaded, error: chatError })
                : chatLoaded),
          )
        }
      />
    );
  };
  return <>{collect(0, [], true)}</>;
}

function RepoItemsPage(props: {
  readonly app: string;
  readonly item: number | null;
  readonly search: RepoItemsSearch;
}) {
  const home = useItemsHome();
  const chats = home?.repos.find((repo) => repo.app === props.app)?.chats ?? [];
  const tidy = useReleaseFlag(ITEMS_TIDY_FLAG);
  return (
    <WithRepoItems
      chats={chats}
      settleOnError={tidy}
      render={(rows, loaded) => (
        <ItemsBody {...props} chats={chats} rows={rows} loaded={home !== null && loaded} />
      )}
    />
  );
}

/** What the right side shows in a smaller window and on the phone: the card or the preview. */
type Side = "card" | "preview";

function ItemsBody(props: {
  readonly app: string;
  readonly item: number | null;
  readonly search: RepoItemsSearch;
  readonly chats: ReadonlyArray<HomeChat>;
  readonly rows: ReadonlyArray<RepoItemRow>;
  readonly loaded: boolean;
}) {
  const router = useRouter();
  const repos = useHubHome().repos;
  const repoHref = useRepoHref();
  const { isMobile } = useSidebar();
  const wide = useMediaQuery("(min-width: 1400px)");
  // The right side is only the preview (Pass / Fail stay on the card), with a size switch.
  const tidy = useReleaseFlag(ITEMS_TIDY_FLAG);
  const [previewSize, setPreviewSize] = useState<PreviewSize>("desktop");
  const show = showOf(props.search);
  const listRows = filterRepoItems(props.rows, show);
  const open = props.item === null ? null : findRow(props.rows, props.item, props.search.chat);
  const openKey = open ? rowKeyOf(open) : null;
  const [side, setSide] = useState<Side>("card");
  // A link clicked on the item shows in the preview instead of the item's own preview.
  const [picked, setPicked] = useState<{
    readonly key: string;
    readonly url: string | null;
  } | null>(null);
  const preview = open ? (picked?.key === openKey ? picked.url : previewFor(open.item)) : null;

  const href = (row: RepoItemRow | null, nextShow: RepoItemsShow = show) =>
    repoItemsAddressOf(repos, props.app, row?.item.number ?? null, {
      show: nextShow,
      chat: row && numberShared(props.rows, row) ? row.threadId : null,
    });
  const go = (row: RepoItemRow | null, replace = false) => {
    setSide("card");
    if (replace) router.history.replace(href(row));
    else router.history.push(href(row));
  };

  // The page opens on the first item waiting for a test (the phone opens on the list).
  const first = props.item === null && !isMobile && props.loaded ? firstToOpen(listRows) : null;
  const firstHref = first ? href(first) : null;
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- the bare address moves to the item it opens on, once the list has loaded
  useEffect(() => {
    if (firstHref) router.history.replace(firstHref);
  }, [firstHref, router]);

  // After Pass / Fail on the open item's last card, the next item to test opens by itself.
  const seen = useRef<WorkItem | null>(null);
  const advance = useEffectEvent((before: WorkItem | null, after: WorkItem | null) => {
    if (!justTested(before, after)) return;
    const next = nextToTest(props.rows, openKey);
    if (next) {
      toastManager.add({
        type: "success",
        title: `Tested. Next: #${next.item.number} ${next.item.title}`,
      });
      go(next);
    } else {
      toastManager.add({ type: "success", title: "Tested. Nothing else here waits for a test." });
      setSide("card");
    }
  });
  const openItem = open?.item ?? null;
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- watches the open item's test cards to move on once they are all tested
  useEffect(() => {
    const before = seen.current;
    seen.current = openItem;
    advance(before, openItem);
  }, [openItem, seen]);

  // J / K walk the list; N goes to the next item to test.
  const onKey = useEffectEvent((event: KeyboardEvent) => {
    if (event.metaKey || event.ctrlKey || event.altKey) return;
    const target = event.target as HTMLElement | null;
    if (target?.closest?.("input, textarea, select, [contenteditable=true], [role=dialog], iframe"))
      return;
    const key = event.key.toLowerCase();
    const row =
      key === "j"
        ? stepRow(listRows, openKey, 1)
        : key === "k"
          ? stepRow(listRows, openKey, -1)
          : key === "n"
            ? nextToTest(listRows, openKey)
            : undefined;
    if (row === undefined) return;
    event.preventDefault();
    if (row) go(row);
  });
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- page-wide J / K / N keys
  useEffect(() => {
    const listener = (event: KeyboardEvent) => onKey(event);
    window.addEventListener("keydown", listener);
    return () => window.removeEventListener("keydown", listener);
  }, []);

  const nextTest = nextToTest(listRows, openKey);
  const showList = !isMobile || open === null;
  const showItem = open !== null;
  const besideWide = wide && !isMobile;

  return (
    <div className="flex min-h-0 flex-1 flex-col bg-muted/30" data-repo-items="">
      <WorkspacePageHeader electron={isElectron} className="border-b bg-background">
        {isMobile && open ? (
          <Button
            size="sm"
            variant="ghost"
            render={<a href={href(null)} />}
            onClick={linkClick(() => go(null))}
          >
            <ChevronLeftIcon /> Items
          </Button>
        ) : (
          <RepoBadge app={props.app} large />
        )}
        <h1 className="flex min-w-0 flex-1 text-base leading-tight font-semibold">
          <PlaceCrumbs
            large
            crumbs={[
              ...(isMobile ? [] : [HOME_CRUMB]),
              { label: props.app, href: repoHref.href(props.app) },
              {
                label: "Work Items",
                href: href(null),
                ...(open ? {} : { fit: "keep" as const }),
              },
              ...(open
                ? [
                    {
                      label: `#${open.item.number}`,
                      href: href(open),
                      fit: "keep" as const,
                      title: open.item.title,
                    },
                  ]
                : []),
            ]}
          />
        </h1>
        <Button
          size="sm"
          disabled={nextTest === null}
          onClick={() => nextTest && go(nextTest)}
          title="Next item to test (N)"
        >
          <FlaskConicalIcon /> Next to test
          {isMobile ? null : (
            <kbd className="rounded border border-current/40 px-1 text-2xs">N</kbd>
          )}
        </Button>
      </WorkspacePageHeader>
      <div className="flex min-h-0 flex-1">
        {showList ? (
          <ItemsList
            rows={listRows}
            all={props.rows}
            chats={props.chats}
            show={show}
            openKey={openKey}
            loaded={props.loaded}
            full={isMobile}
            folding={tidy}
            href={href}
            onOpen={(row) => go(row)}
            onShow={(next) => router.history.replace(href(null, next))}
          />
        ) : null}
        {showItem && open ? (
          <div
            className={cn(
              "flex min-h-0 min-w-0 flex-1 flex-col",
              !besideWide && side === "preview" && "[&_[data-work-items]]:hidden",
            )}
          >
            {!besideWide ? (
              <SideSwitch
                side={side}
                onSide={setSide}
                hasPreview={preview !== null}
                testsOpen={openTests(open.item).length}
              />
            ) : null}
            <HomeItems
              key={openKey}
              open={{
                kind: "items",
                threadId: open.threadId,
                environmentId: open.environmentId,
                item: open.item.number,
              }}
              title={open.chat ?? props.app}
              working={false}
              bare
              {...(tidy ? { quietOffline: true } : {})}
              onOpenLink={(url) => {
                setPicked({ key: openKey!, url });
                if (!besideWide) setSide("preview");
              }}
              renderBeside={(threadRef) =>
                besideWide || side === "preview" ? (
                  <div className="flex min-h-0 min-w-0 flex-[1.15] flex-col">
                    {preview ? (
                      <ItemsBrowserPane
                        key={preview}
                        threadRef={threadRef}
                        url={preview}
                        {...(tidy && !isMobile
                          ? { size: previewSize, onSize: setPreviewSize }
                          : {})}
                        onClose={() =>
                          besideWide ? setPicked({ key: openKey!, url: null }) : setSide("card")
                        }
                      />
                    ) : (
                      <NoPreview
                        onBack={besideWide ? null : () => setSide("card")}
                        restore={
                          picked?.key === openKey && picked.url === null && previewFor(open.item)
                            ? () => setPicked(null)
                            : null
                        }
                      />
                    )}
                    {!besideWide && !tidy ? (
                      <ResultBar row={open} onFail={() => setSide("card")} />
                    ) : null}
                  </div>
                ) : null
              }
            />
          </div>
        ) : !isMobile ? (
          <div className="m-auto max-w-sm p-6 text-center text-sm text-muted-foreground">
            {!props.loaded
              ? "Reading the repo's Work Items…"
              : props.item !== null
                ? `#${props.item} isn't open in ${props.app}'s Work Items. It may be done, or belong to another repo.`
                : listRows.length === 0
                  ? "No open Work Items."
                  : "Pick an item."}
          </div>
        ) : null}
      </div>
    </div>
  );
}

/** The list: filter chips, then the groups, what waits for a test first. */
function ItemsList(props: {
  readonly rows: ReadonlyArray<RepoItemRow>;
  readonly all: ReadonlyArray<RepoItemRow>;
  readonly chats: ReadonlyArray<HomeChat>;
  readonly show: RepoItemsShow;
  readonly openKey: string | null;
  readonly loaded: boolean;
  /** The phone: the list is the whole screen. */
  readonly full: boolean;
  /** Each group folds away under its heading. */
  readonly folding: boolean;
  readonly href: (row: RepoItemRow) => string;
  readonly onOpen: (row: RepoItemRow) => void;
  readonly onShow: (show: RepoItemsShow) => void;
}) {
  const groups = groupRepoItems(props.rows);
  const chips = showChips(props.all, props.chats);
  const [chosen, setChosen] = useState<ReadonlyMap<RepoItemsGroupId, boolean>>(new Map());
  const folded = (group: RepoItemsGroup) => groupFolded(group, props.openKey, chosen);
  return (
    <nav
      aria-label="Work Items"
      className={cn(
        "flex min-h-0 flex-col border-e bg-background",
        props.full ? "flex-1" : "w-72 shrink-0",
      )}
    >
      <div className="flex shrink-0 flex-wrap gap-1 border-b p-2">
        {chips.map((chip) => (
          <button
            key={chip.show}
            type="button"
            aria-pressed={props.show === chip.show}
            onClick={() => props.onShow(chip.show)}
            className={cn(
              "max-w-40 cursor-pointer truncate rounded-full border px-2 py-0.5 text-xs",
              props.show === chip.show
                ? "border-foreground bg-foreground text-background"
                : "bg-background hover:bg-muted",
            )}
          >
            {chip.label} {chip.count}
          </button>
        ))}
      </div>
      <div className="min-h-0 flex-1 overflow-y-auto">
        {groups.length === 0 ? (
          <p className="p-3 text-xs text-muted-foreground">
            {props.loaded ? "Nothing here." : "Loading…"}
          </p>
        ) : null}
        {groups.map((group) => (
          <section key={group.id}>
            {props.folding ? (
              <h2>
                <button
                  type="button"
                  aria-expanded={!folded(group)}
                  onClick={() =>
                    setChosen((current) => new Map(current).set(group.id, !folded(group)))
                  }
                  className="flex w-full cursor-pointer items-center gap-1.5 border-b px-2 py-1.5 text-2xs font-semibold tracking-wide text-muted-foreground uppercase hover:bg-muted/60 hover:text-foreground"
                >
                  <ChevronRightIcon
                    aria-hidden
                    className={cn(
                      "size-3.5 shrink-0 transition-transform",
                      !folded(group) && "rotate-90",
                    )}
                  />
                  {group.muted ? <AgentDot /> : null}
                  <span className="flex-1 text-start">{group.label}</span>
                  <span className="tabular-nums">{group.rows.length}</span>
                </button>
              </h2>
            ) : (
              <h2 className="flex items-center gap-1.5 px-3 pt-3 pb-1 text-2xs font-semibold tracking-wide text-muted-foreground uppercase">
                {group.muted ? <AgentDot /> : null}
                {group.label} · {group.rows.length}
              </h2>
            )}
            <ul hidden={props.folding && folded(group)}>
              {group.rows.map((row) => {
                const key = rowKeyOf(row);
                const tests = openTests(row.item);
                const phoneOk = tests.some((test) => test.where === "phone");
                return (
                  <li key={key}>
                    <a
                      href={props.href(row)}
                      onClick={linkClick(() => props.onOpen(row))}
                      aria-current={key === props.openKey ? "page" : undefined}
                      className={cn(
                        "flex items-center gap-2 border-b px-3 py-1.5 text-sm hover:bg-muted/60",
                        key === props.openKey && "border-s-2 border-s-primary bg-primary/8",
                        group.muted && "opacity-60",
                      )}
                    >
                      <span className="w-9 shrink-0 text-xs font-semibold text-muted-foreground">
                        #{row.item.number}
                      </span>
                      <span className="min-w-0 flex-1">
                        <span className="block truncate font-medium">{row.item.title}</span>
                        <span className="flex items-center gap-1 truncate text-2xs text-muted-foreground">
                          {row.chat ?? "chat"}
                          {waitsForTest(row.item)
                            ? ` · ${Math.max(tests.length, row.item.summary.toTest)} check${Math.max(tests.length, row.item.summary.toTest) === 1 ? "" : "s"}`
                            : ""}
                          {tests.length > 0 ? (
                            phoneOk ? (
                              <SmartphoneIcon
                                aria-label="can be tested on the phone"
                                className="size-3"
                              />
                            ) : (
                              <MonitorIcon aria-label="on a computer" className="size-3" />
                            )
                          ) : null}
                        </span>
                      </span>
                      <StatusPill
                        move={row.item.summary.move}
                        wontDo={row.item.summary.wontDo}
                        toTest={row.item.summary.toTest}
                        changeable={false}
                      />
                    </a>
                  </li>
                );
              })}
            </ul>
          </section>
        ))}
      </div>
    </nav>
  );
}

/** A smaller window and the phone: the test card or the preview, one click apart. */
function SideSwitch(props: {
  readonly side: Side;
  readonly onSide: (side: Side) => void;
  readonly hasPreview: boolean;
  readonly testsOpen: number;
}) {
  return (
    <div className="flex h-10 shrink-0 items-center gap-2 border-b bg-background px-2">
      {props.side === "preview" ? (
        <Button size="sm" variant="outline" onClick={() => props.onSide("card")}>
          <ArrowLeftIcon /> {props.testsOpen > 0 ? "Test card" : "The item"}
        </Button>
      ) : (
        <Button size="sm" disabled={!props.hasPreview} onClick={() => props.onSide("preview")}>
          <ExternalLinkIcon /> {props.hasPreview ? "Open preview" : "No preview link"}
        </Button>
      )}
    </div>
  );
}

function NoPreview(props: {
  readonly onBack: (() => void) | null;
  readonly restore: (() => void) | null;
}) {
  return (
    <div className="flex min-h-0 flex-1 flex-col items-center justify-center gap-2 border-l bg-background p-6 text-center text-sm text-muted-foreground">
      {props.restore ? "Preview closed." : "This item names no preview. A link on it opens here."}
      {props.restore ? (
        <Button size="sm" variant="outline" onClick={props.restore}>
          Show the preview
        </Button>
      ) : null}
      {props.onBack ? (
        <Button size="sm" variant="outline" onClick={props.onBack}>
          <ArrowLeftIcon /> Back to the item
        </Button>
      ) : null}
    </div>
  );
}

/**
 * Under the preview in a smaller window and on the phone: Pass / Fail for the first open test
 * card, so the result is recorded without leaving the preview. Fail needs a note.
 */
function ResultBar(props: { readonly row: RepoItemRow; readonly onFail: () => void }) {
  const test = openTests(props.row.item)[0] ?? null;
  const [note, setNote] = useState("");
  const [busy, setBusy] = useState(false);
  if (!test) return null;
  const count = openTests(props.row.item).length;
  const send = (outcome: "pass" | "fail") => {
    if (outcome === "fail" && !note.trim()) {
      toastManager.add({ type: "warning", title: "Say what went wrong in the note first." });
      return;
    }
    setBusy(true);
    void changeWorkItems(props.row.threadId, {
      op: "result",
      item: props.row.item.id,
      test: test.id,
      outcome,
      ...(note.trim() ? { text: note.trim() } : {}),
    })
      .then(() => {
        setNote("");
        if (outcome === "fail") props.onFail();
      })
      .catch(failToast)
      .finally(() => setBusy(false));
  };
  return (
    <div className="flex shrink-0 flex-wrap items-center gap-2 border-t border-l bg-background p-2">
      <span className="min-w-0 flex-1 truncate text-xs text-muted-foreground">
        Check{count > 1 ? ` 1 of ${count}` : ""}: {test.text.split("\n")[0]}
      </span>
      <Input
        value={note}
        onChange={(event) => setNote(event.target.value)}
        placeholder="Note (needed for Fail)"
        className="h-8 w-56 max-w-full"
        size="sm"
      />
      <Button size="sm" variant="outline" disabled={busy} onClick={() => send("fail")}>
        Fail
      </Button>
      <Button size="sm" disabled={busy} onClick={() => send("pass")}>
        Pass
      </Button>
    </div>
  );
}
