// The hub's own load: the parsed notes kept per saved version (re-parsing the whole document on
// every call was most of the hub's CPU), call times per route, and a Needs you entry when the
// hub's CPU or call times stay high, or its memory runs high.

export const HUB_LOAD_THREAD = "hub:load";
/** How long the CPU or call times must stay high before Rigo hears of it. */
export const LOAD_ALERT_MS = 10 * 60_000;
export const CPU_HIGH = 0.7;
export const CALL_HIGH_MS = 3000;
/** Shares of Node's heap limit in real use: warn, clear the warning, restart before a crash. */
export const MEMORY_HIGH = 0.7;
export const MEMORY_EASED = 0.6;
export const MEMORY_FULL = 0.85;
/** The hub restarts itself at most this often. */
export const RESTART_EVERY_MS = 30 * 60_000;
/** How long a restart waits for the saves in progress (a database statement ends within 15 s). */
export const RESTART_WAIT_MS = 20_000;
const WINDOW_MS = 15 * 60_000;
const MAX_CALLS = 5000;

const deepFreeze = (value) => {
  if (value && typeof value === "object" && !Object.isFrozen(value)) {
    Object.freeze(value);
    for (const child of Object.values(value)) deepFreeze(child);
  }
  return value;
};

/**
 * The notes document parsed once per saved version. `read()` gives the record
 * ({ version, document } with the document as text). The object is shared: callers only read it
 * (a change that edits a preview takes `fresh()`). `freeze` makes a stray edit throw (preview);
 * `prepare` fills what readers would otherwise add on the fly, before it is shared.
 */
export function notesCache(read, { freeze = false, prepare = (doc) => doc } = {}) {
  let version = null;
  let text = null;
  let parsed = {};
  const parse = (record) => {
    try {
      return record?.document ? JSON.parse(record.document) : {};
    } catch {
      return {};
    }
  };
  return {
    get() {
      const record = read();
      if (record?.version !== version || record?.document !== text) {
        version = record?.version ?? null;
        text = record?.document ?? null;
        parsed = prepare(parse(record));
        if (freeze) deepFreeze(parsed);
      }
      return parsed;
    },
    fresh: () => parse(read()),
  };
}

/** A route's name for the timings: ids and long segments folded so the table stays short. */
export function routeName(method, pathname) {
  const parts = String(pathname || "/")
    .split("/")
    .slice(0, 4)
    .map((part) => (part.length > 24 || /\d{3,}|[:%]/.test(part) ? "*" : part));
  return `${method} ${parts.join("/")}`;
}

const p95 = (values) => {
  if (values.length === 0) return 0;
  const sorted = [...values].sort((a, b) => a - b);
  return sorted[Math.min(sorted.length - 1, Math.floor(sorted.length * 0.95))];
};

/**
 * The heap in real use against its limit. `heapUsed` alone counts garbage too, so the size right
 * after the last major collection caps it. `sample` answers true when the hub should restart now:
 * never soon after a start, nor when this run never had room (a restart wouldn't give any), so it
 * can't restart over and over. It warns and stays up instead.
 */
export function memoryMonitor({ limit, startedAt = Date.now() }) {
  let hadRoom = false;
  let afterCollection = Infinity;
  let used = 0;
  let highSince = null;
  return {
    collected: (heapUsed) => void (afterCollection = heapUsed),
    sample(heapUsed, at = Date.now()) {
      used = Math.min(heapUsed, afterCollection);
      const share = used / limit;
      if (share >= MEMORY_HIGH) highSince ??= at;
      else if (share < MEMORY_EASED) {
        highSince = null;
        hadRoom = true;
      }
      return share >= MEMORY_FULL && hadRoom && at - startedAt >= RESTART_EVERY_MS;
    },
    view: () => ({ used, limit, highSince: highSince ? new Date(highSince).toISOString() : null }),
    /** One Needs you entry while memory is high; it clears by itself once it eases. */
    needs() {
      if (highSince === null) return [];
      const since = new Date(highSince).toISOString();
      return [
        hubNeed(
          `${HUB_LOAD_THREAD}:memory:${since}`,
          `The hub's memory is ${Math.round((used / limit) * 100)}% full (since ${since.slice(11, 16)}Z). The hub may restart, a few seconds' pause. This clears by itself once memory eases.`,
          since,
        ),
      ];
    },
  };
}

/**
 * The writes being answered, so a restart can finish them first. `enter` refuses a new write (503)
 * once the restart began; `leave` waits for the open ones, then for `close` (the store's own
 * queue), then calls `exit`. A write that hangs holds it up for `waitMs` at most.
 */
export function restartGate({ close, exit, waitMs = RESTART_WAIT_MS }) {
  let leaving = false;
  let open = 0;
  let idle = () => {};
  return {
    enter(req, res) {
      if (req.method === "GET" || req.method === "HEAD") return true;
      if (leaving) {
        res.writeHead(503, { "content-type": "application/json", "retry-after": "5" });
        res.end(JSON.stringify({ error: "The hub is restarting; nothing was saved. Try again." }));
        return false;
      }
      open += 1;
      res.once("close", () => {
        open -= 1;
        if (open === 0) idle();
      });
      return true;
    },
    async leave() {
      if (leaving) return;
      leaving = true;
      const finished = new Promise((resolve) => {
        idle = resolve;
        if (open === 0) resolve();
      }).then(close);
      let timer;
      const late = new Promise((resolve) => (timer = setTimeout(resolve, waitMs, "late")));
      const outcome = await Promise.race([finished, late]).catch((error) => String(error));
      clearTimeout(timer);
      exit(outcome === undefined ? null : outcome);
    },
  };
}

const hubNeed = (id, text, at) => ({
  id,
  threadId: HUB_LOAD_THREAD,
  environmentId: null,
  chat: null,
  app: null,
  agent: "Hub",
  machine: null,
  item: null,
  kind: "stuck",
  urgent: true,
  where: "computer",
  text: text.slice(0, 200),
  options: [],
  at,
});

/**
 * Call times and CPU samples over the last 15 minutes, and since when each has stayed high.
 * `cpu(share, at)`: the process's CPU share (0-1) over the last sample interval.
 */
export function loadMonitor() {
  let calls = [];
  let cpu = [];
  let cpuHighSince = null;
  let callsHighSince = null;
  const trim = (at) => {
    calls = calls.filter((entry) => entry.at > at - WINDOW_MS).slice(-MAX_CALLS);
    cpu = cpu.filter((entry) => entry.at > at - WINDOW_MS);
  };
  // p95 over the last minute's calls, so one slow call doesn't count as staying high.
  const recentP95 = (at) => p95(calls.filter((entry) => entry.at > at - 60_000).map((e) => e.ms));
  return {
    call(route, ms, at = Date.now()) {
      calls.push({ route, ms, at });
      if (calls.length > MAX_CALLS * 1.2) trim(at);
    },
    cpu(share, at = Date.now()) {
      cpu.push({ share, at });
      trim(at);
      cpuHighSince = share >= CPU_HIGH ? (cpuHighSince ?? at) : null;
      const slow = recentP95(at) >= CALL_HIGH_MS;
      callsHighSince = slow ? (callsHighSince ?? at) : null;
    },
    view(at = Date.now()) {
      trim(at);
      const routes = new Map();
      for (const entry of calls) {
        const times = routes.get(entry.route);
        if (times) times.push(entry.ms);
        else routes.set(entry.route, [entry.ms]);
      }
      const shares = cpu.map((entry) => entry.share);
      return {
        cpu: {
          now: shares.at(-1) ?? null,
          average: shares.length ? shares.reduce((a, b) => a + b, 0) / shares.length : null,
          highSince: cpuHighSince ? new Date(cpuHighSince).toISOString() : null,
        },
        calls: {
          count: calls.length,
          p95Ms: Math.round(p95(calls.map((entry) => entry.ms))),
          highSince: callsHighSince ? new Date(callsHighSince).toISOString() : null,
          routes: [...routes]
            .map(([route, times]) => ({
              route,
              count: times.length,
              totalMs: Math.round(times.reduce((a, b) => a + b, 0)),
              p95Ms: Math.round(p95(times)),
            }))
            .sort((a, b) => b.totalMs - a.totalMs)
            .slice(0, 15),
        },
      };
    },
    /** Needs you entries: the hub's CPU or call times high for LOAD_ALERT_MS. */
    needs(at = Date.now()) {
      // The common, healthy case answers from the two timestamps alone: no diagnostics rebuilt.
      const longSince = (since) => since !== null && at - since >= LOAD_ALERT_MS;
      if (!longSince(cpuHighSince) && !longSince(callsHighSince)) return [];
      const view = this.view(at);
      const long = (since) => since !== null && at - Date.parse(since) >= LOAD_ALERT_MS;
      const cpuHigh = long(view.cpu.highSince);
      const callsHigh = long(view.calls.highSince);
      if (!cpuHigh && !callsHigh) return [];
      const since = [cpuHigh && view.cpu.highSince, callsHigh && view.calls.highSince]
        .filter(Boolean)
        .sort()[0];
      const what = [
        cpuHigh ? `CPU at ${Math.round((view.cpu.now ?? 0) * 100)}%` : null,
        callsHigh ? `calls taking ${(view.calls.p95Ms / 1000).toFixed(1)} s` : null,
      ].filter(Boolean);
      return [
        hubNeed(
          `${HUB_LOAD_THREAD}:${since}`,
          `The hub is overloaded since ${since.slice(11, 16)}Z: ${what.join(", ")}. The app feels slow until it eases; this clears by itself.`,
          since,
        ),
      ];
    },
  };
}
