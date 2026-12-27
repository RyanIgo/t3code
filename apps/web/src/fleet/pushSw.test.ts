import { afterEach, beforeEach, expect, it, vi } from "vite-plus/test";

import source from "../../public/fleet-push-sw.js?raw";

type Shown = { title: string; tag: string | undefined; body: string | undefined };
type Options = { tag?: string; body?: string };

const NOW = Date.parse("2026-12-28T17:31:00.000Z");
beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(NOW);
});
afterEach(() => {
  vi.useRealTimers();
});

/** Runs the phone's service worker on one push, with /fleet/needs answering `data`. */
async function push(data: unknown): Promise<Shown[]> {
  const shown: Shown[] = [];
  const handlers: Record<string, (event: unknown) => void> = {};
  const self = {
    addEventListener: (type: string, handler: (event: unknown) => void) => {
      handlers[type] = handler;
    },
    registration: {
      showNotification: async (title: string, options: Options) => {
        shown.push({ title, tag: options.tag, body: options.body });
      },
    },
    skipWaiting: () => undefined,
    clients: { claim: () => undefined },
  };
  const fetch = async () => ({ ok: true, json: async () => data });
  new Function("self", "fetch", source)(self, fetch);
  let done: unknown;
  handlers.push?.({ waitUntil: (promise: unknown) => (done = promise) });
  await done;
  return shown;
}

const at = () => new Date(NOW).toISOString();
const NEED = {
  id: "a",
  when: "now",
  at: at(),
  text: "Need the Procore key",
  app: "Precon",
  item: null,
};
const checkIn = (lastAlert: unknown) => ({
  times: ["09:00", "12:30", "16:00"],
  checkin: 2,
  minutes: 2,
  summary: "2 questions",
  carriedOver: 0,
  lastAlert,
});

it("with the milestone flag off, shows exactly the check-in or Now notice as before", async () => {
  expect(await push({ needs: [NEED], checkIn: checkIn({ kind: "now", at: at() }) })).toEqual([
    { title: "Something needs you", tag: "fleet-needs", body: "Precon\nNeed the Procore key" },
  ]);
  expect(
    await push({ needs: [NEED], checkIn: checkIn({ kind: "checkin", time: "12:30", at: at() }) }),
  ).toEqual([
    {
      title: "T3 · 12:30 check-in",
      tag: "fleet-checkin",
      body: "2 for you, about 2 min: 2 questions",
    },
  ]);
});

it("an early finish comes as its own notice, alone when nothing else is new", async () => {
  const early = {
    id: "t:m4",
    item: { number: 231, title: "M4 Milestone check-ins" },
    milestone: "M4",
    charter: { number: 226 },
    checkIn: { time: "12:30" },
  };
  const shown = await push({
    needs: [NEED],
    checkIn: checkIn({ kind: "now", at: at(), early: [early], earlyOnly: true }),
  });
  expect(shown).toEqual([
    {
      title: "T3 · M4 finished early",
      tag: "fleet-early-t:m4",
      body: "#231 M4 Milestone check-ins\nCharter #226 · ready before the 12:30 check-in",
    },
  ]);
});
