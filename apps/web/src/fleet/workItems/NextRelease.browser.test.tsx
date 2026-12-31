import { expect, it, vi } from "vite-plus/test";
import { page } from "vite-plus/test/browser";

import "../../index.css";

import { render } from "../../../test/render";
import { NextReleaseView } from "./NextRelease";
import { parseItemsMeta, parseWorkItems } from "./workItems";

const NOW = new Date("2026-12-16T19:00:00.000Z");
const TITLES: Record<number, string> = {
  140: "Pinned chats show their repo and type",
  176: "The phone list opens on the item you tapped",
  181: "Deploys view updates by itself while a release runs",
  190: "Search finds closed tickets",
  191: "New column for the ticket's due date",
};
const ITEMS = parseWorkItems({
  items: Object.entries(TITLES).map(([number, title]) => ({
    id: `wi_${number}`,
    number: Number(number),
    title,
    status: "done",
    flagged: true,
    comments: [],
  })),
});
const HISTORY = {
  batches: [
    { id: "b47", number: 47, status: "used", items: [181], summary: "Live view", deploy: "d66" },
    { id: "b51", number: 51, status: "withdrawn", items: [190], summary: "Search" },
  ],
  deploys: [
    {
      id: "d66",
      number: 66,
      status: "done",
      requestedAt: "2026-12-16T12:30:00.000Z",
      finishedAt: "2026-12-16T12:50:00.000Z",
      items: [181],
      requestBatch: "b47",
    },
  ],
};
const show = (next: Record<string, unknown>, body: Record<string, unknown> = HISTORY) => {
  const meta = parseItemsMeta({ ...body, nextRelease: { number: 72, ...next } });
  const on = {
    onPress: vi.fn(async () => undefined),
    onUndo: vi.fn(async () => undefined),
    onLeaveOut: vi.fn(async () => undefined),
    onPutBack: vi.fn(async () => undefined),
    onAdd: vi.fn(async () => undefined),
    onMoveToNext: vi.fn(async () => undefined),
  };
  const screen = render(
    <NextReleaseView
      next={meta.nextRelease!}
      deploys={meta.deploys}
      batches={meta.batches}
      items={ITEMS}
      now={NOW}
      onOpenItem={() => undefined}
      {...on}
    />,
    { router: false },
  );
  return { screen, ...on };
};

it.each([
  ["computer", 900],
  ["phone", 390],
])("one press on the %s sends exactly the number and items on screen", async (_name, width) => {
  await page.viewport(width, 900);
  const { screen: shown, onPress } = show({ items: [140, 176], out: [190] });
  await using screen = await shown;
  await expect.element(screen.getByText("Next: Release 72")).toBeVisible();
  await expect.element(screen.getByText(`#140 ${TITLES[140]}`)).toBeVisible();
  const deploy = screen.getByRole("button", { name: "Deploy", exact: true });
  await expect.element(deploy).toBeInViewport();
  await deploy.click();
  expect(onPress).toHaveBeenCalledWith({ release: 72, items: [140, 176] });
});

it("leaves an item out and puts it back", async () => {
  const { screen: shown, onLeaveOut, onPutBack } = show({ items: [140], out: [190] });
  await using screen = await shown;
  await screen.getByRole("button", { name: "Leave out #140" }).click();
  expect(onLeaveOut).toHaveBeenCalledWith(140);
  await screen.getByRole("button", { name: "Put back #190" }).click();
  expect(onPutBack).toHaveBeenCalledWith(190);
});

it("folds what passed earlier into one line, with Add", async () => {
  const { screen: shown, onAdd } = show({ items: [], earlier: [140, 190] });
  await using screen = await shown;
  await screen.getByText("2 passed earlier, not in this release").click();
  await screen.getByRole("button", { name: "Add #140" }).click();
  expect(onAdd).toHaveBeenCalledWith(140);
});

it("says why Deploy is gray, and ships anyway only what he ticks", async () => {
  const { screen: shown, onPress } = show({
    items: [140],
    blocked: [{ item: 191, why: "still needs your Pass", carry: true }],
  });
  await using screen = await shown;
  await expect.element(screen.getByText("#191 still needs your Pass.")).toBeVisible();
  await expect.element(screen.getByRole("button", { name: "Deploy", exact: true })).toBeDisabled();
  await screen.getByRole("button", { name: "Deploy anyway…" }).click();
  const confirm = screen.getByRole("button", { name: "Deploy anyway", exact: true });
  await expect.element(confirm).toBeDisabled();
  await screen.getByRole("checkbox").click();
  await confirm.click();
  expect(onPress).toHaveBeenCalledWith({
    release: 72,
    items: [140],
    anyway: { reason: null, carry: [191] },
  });
});

it("shows a queued release with Undo, and grays the one after it", async () => {
  const { screen: shown, onUndo } = show(
    { number: 74, items: [176] },
    {
      batches: [
        { id: "b72", number: 72, status: "approved", items: [181], deploy: "d72" },
        { id: "b73", number: 73, status: "approved", items: [140] },
      ],
      deploys: [
        { id: "d72", number: 72, status: "running", requestBatch: "b72", items: [181] },
        { id: "d73", number: 73, status: "queued", requestBatch: "b73" },
      ],
    },
  );
  await using screen = await shown;
  await expect.element(screen.getByText("Release 73 already goes next.")).toBeVisible();
  await expect.element(screen.getByRole("button", { name: "Deploy next" })).toBeDisabled();
  await screen.getByRole("button", { name: "Undo" }).click();
  expect(onUndo).toHaveBeenCalled();
});

it("keeps old releases findable by either number, and never says batch", async () => {
  const { screen: shown } = show({ items: [] });
  await using screen = await shown;
  await expect.element(screen.getByText("Release 47", { exact: true })).toBeVisible();
  await expect.element(screen.getByText("was deploy #66")).toBeVisible();
  expect(document.body.textContent).not.toMatch(/batch/i);
});

it("with nothing passed, says so plainly and shows no Deploy button (#243)", async () => {
  const { screen: shown } = show({ items: [] });
  await using screen = await shown;
  await expect
    .element(
      screen.getByText("Nothing waiting to go out. Items join here once they pass your checks."),
    )
    .toBeVisible();
  await expect
    .element(screen.getByRole("button", { name: "Deploy", exact: true }))
    .not.toBeInTheDocument();
});

it("shows each past release in one line, with what went in folded under it (#243)", async () => {
  const { screen: shown } = show(
    { items: [] },
    {
      ...HISTORY,
      deploys: [
        {
          ...HISTORY.deploys[0],
          summary: "The live Deploys view",
          prs: ["https://github.com/example/repo/pull/9"],
          followUps: [{ machine: "zbook-host", installedAt: "2026-12-16T13:00:00.000Z" }],
        },
      ],
    },
  );
  await using screen = await shown;
  await expect.element(screen.getByText("The live Deploys view")).toBeVisible();
  const fold = screen.getByText("1 item · 1 of 1 machines installed after");
  await expect.element(fold).toBeVisible();
  await expect.element(screen.getByText(`#181 ${TITLES[181]}`)).not.toBeVisible();
  await fold.click();
  await expect.element(screen.getByText(`#181 ${TITLES[181]}`)).toBeVisible();
  await expect.element(screen.getByText("https://github.com/example/repo/pull/9")).toBeVisible();
});

it("offers Approve and Decline on a release stopped for his go-ahead, even behind a queued one (#252)", async () => {
  const held = parseWorkItems({
    items: [
      {
        id: "wi_235",
        number: 235,
        title: "Living docs in Postgres",
        // Done once its check passed: the go-ahead still shows here.
        status: "done",
        flagged: true,
        comments: [],
        blocked: {
          kind: "approval",
          text: "Go-ahead to deploy: four new database tables",
          at: "2026-12-16T18:00:00.000Z",
          answeredAt: null,
        },
      },
    ],
  });
  const meta = parseItemsMeta({
    batches: [
      { id: "b111", number: 111, status: "approved", items: [235], summary: "Living docs" },
      { id: "b112", number: 112, status: "approved", items: [140], summary: "Hand over" },
    ],
    deploys: [
      {
        id: "d111",
        number: 111,
        status: "running",
        requestedAt: "2026-12-16T17:59:00.000Z",
        startedAt: "2026-12-16T18:00:00.000Z",
        requestBatch: "b111",
        steps: [
          {
            at: "2026-12-16T18:00:00.000Z",
            text: "Waiting for Rigo's go-ahead: four new database tables",
          },
        ],
        waitingFor: { at: "2026-12-16T18:00:00.000Z", text: "four new database tables", item: 235 },
      },
      {
        id: "d112",
        number: 112,
        status: "queued",
        requestedAt: "2026-12-16T18:10:00.000Z",
        requestBatch: "b112",
      },
    ],
    nextRelease: { number: 113, items: [176] },
  });
  const onGoAhead = vi.fn(async () => undefined);
  await using screen = await render(
    <NextReleaseView
      next={meta.nextRelease!}
      deploys={meta.deploys}
      batches={meta.batches}
      items={held}
      now={NOW}
      onPress={async () => undefined}
      onUndo={async () => undefined}
      onLeaveOut={async () => undefined}
      onPutBack={async () => undefined}
      onAdd={async () => undefined}
      onMoveToNext={async () => undefined}
      onOpenItem={() => undefined}
      onGoAhead={onGoAhead}
    />,
    { router: false },
  );
  const bar = screen.getByRole("group", { name: "Your go-ahead" });
  await expect.element(bar.getByText("four new database tables", { exact: false })).toBeVisible();
  await bar.getByRole("button", { name: "Approve" }).click();
  expect(onGoAhead).toHaveBeenCalledWith("wi_235", "Approve");
});
