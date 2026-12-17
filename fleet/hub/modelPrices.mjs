// @ts-check
// What agent runs cost at list prices. The price rules are T3's own (the Usage page's
// usagePricing.ts) and so is the price list; this only fetches the list for the hub, keeps it a
// day, and turns a run's token counts into the shape those rules take.

import * as NodeFSP from "node:fs/promises";

const PRICES_URL =
  "https://raw.githubusercontent.com/BerriAI/litellm/main/model_prices_and_context_window.json";
const KEEP_MS = 24 * 60 * 60_000;
const RETRY_MS = 60_000;
const FETCH_TIMEOUT_MS = 10_000;

/** @typedef {Record<string, number>} Tokens input (cache reads and writes included), cachedInput, cacheCreation, output, reasoning */
/** @typedef {(model: string | null, tokens: Tokens) => number | null} CostOf */

/** T3's price rules: the copy a deploy puts beside the hub (writePricing.mjs), or the source here. */
export async function loadPricing() {
  for (const where of ["./usagePricing.mjs", "../../apps/server/src/usage/usagePricing.ts"])
    try {
      return await import(new URL(where, import.meta.url).href);
    } catch {
      // Next place.
    }
  return null;
}

/**
 * The cost in dollars of a model's tokens; null for a model without a known price.
 * @param {any} pricing T3's price rules
 * @param {any} table a price list it parsed
 * @returns {CostOf}
 */
export function costWith(pricing, table) {
  return (model, tokens) => {
    if (!model) return null;
    const { costUsd, costSource } = pricing.priceUsage(table, {
      model,
      speed: "standard",
      reportedCostUsd: null,
      // A run adds up many requests, and how many isn't kept: never the long-context price, which
      // goes by the size of one request.
      modelCalls: Number.POSITIVE_INFINITY,
      totals: {
        uncachedInputTokens: Math.max(0, tokens.input - tokens.cachedInput - tokens.cacheCreation),
        cachedInputTokens: tokens.cachedInput,
        cacheCreationTokens: tokens.cacheCreation,
        outputTokens: tokens.output,
        reasoningTokens: tokens.reasoning,
      },
    });
    return costSource === "unpriced" ? null : costUsd;
  };
}

/**
 * The price list, fetched when first asked for and once a day after, with a copy on disk. A day-old
 * list answers at once while the new one is fetched.
 * @param {{ file: string, log?: (message: string, fields?: object) => void,
 *   fetch?: typeof globalThis.fetch, now?: () => number }} options
 */
export function modelPrices({ file, log = () => {}, fetch = globalThis.fetch, now = Date.now }) {
  /** @type {Promise<any> | null} */
  let pricing = null;
  /** @type {CostOf | null} */
  let costs = null;
  let fetchedAt = 0;
  let failedAt = Number.NEGATIVE_INFINITY;
  /** @type {Promise<void> | null} */
  let fetching = null;
  /** @type {Promise<void> | null} */
  let saved = null;

  function use(
    /** @type {any} */ rules,
    /** @type {unknown} */ document,
    /** @type {number} */ at,
  ) {
    const table = rules.parseRateTable(document);
    if (table.size === 0) throw new Error("the price list is empty");
    costs = costWith(rules, table);
    fetchedAt = at;
  }
  async function readSaved(/** @type {any} */ rules) {
    try {
      const copy = JSON.parse(await NodeFSP.readFile(file, "utf8"));
      use(rules, copy.document, Number(copy.fetchedAt));
    } catch {
      // None yet, or not readable: fetched below.
    }
  }
  async function refresh(/** @type {any} */ rules) {
    try {
      const response = await fetch(PRICES_URL, { signal: AbortSignal.timeout(FETCH_TIMEOUT_MS) });
      if (!response.ok) throw new Error(`HTTP ${response.status}`);
      const document = await response.json();
      use(rules, document, now());
      await NodeFSP.writeFile(`${file}.new`, JSON.stringify({ fetchedAt, document }));
      await NodeFSP.rename(`${file}.new`, file);
    } catch (error) {
      failedAt = now();
      log("model prices not fetched", { error: String(error) });
    }
  }
  return {
    /** Prices runs, or null when no price list could be had. */
    async costOf() {
      pricing ??= loadPricing();
      const rules = await pricing;
      if (!rules) return null;
      await (saved ??= readSaved(rules));
      if (now() - fetchedAt >= KEEP_MS && now() - failedAt >= RETRY_MS) {
        fetching ??= refresh(rules).finally(() => {
          fetching = null;
        });
        if (!costs) await fetching;
      }
      return costs;
    },
  };
}
