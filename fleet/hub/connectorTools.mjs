// The claude.ai connector's tools: Rigo's repo pages (About, Objectives, backlog, tickets) as
// tools, so a claude.ai chat or the phone app can read where work stands and add to it. Every
// change goes through the same functions as the hub's pages (projects.mjs).
import * as NodeCrypto from "node:crypto";

import {
  addBacklogItem,
  addTicket,
  homeView,
  projectList,
  projectView,
  ticketList,
  updateBacklogItem,
  updateProject,
  updateTicket,
} from "./projects.mjs";

const LANES = ["now", "next", "later", "parked", "done"];
const KINDS = ["error", "update", "feedback", "idea"];
const TICKET_TYPES = ["hotfix", "question", "issue", "request"];
const CHANNELS = ["teams", "email", "app", "phone", "in person"];
const TYPE_NAMES = { hotfix: "Hot fix", question: "Question", issue: "Issue", request: "Request" };

const itemLine = (item) =>
  `- [${item.id}] ${item.title} (${item.kind}${item.count > 1 ? `, seen ${item.count}x` : ""}${item.agent ? `, ${item.agent} has it` : ""})${item.link ? ` ${item.link}` : ""}`;
const ticketLine = (t) =>
  `- [${t.id}] ${TYPE_NAMES[t.type] ?? t.type} · ${t.app} · ${t.title} — ${t.state}${t.waitingFor ? ` (${t.waitingFor})` : ""}${t.who ? ` · from ${t.who}` : ""}`;

export function createTools({ readNotes, changeNotes, liveChat = () => null }) {
  const read = async () => (await readNotes()) ?? {};
  /** The app a name means: a repo page, or an app the Desk knows; exact first, then contains. */
  const appOf = (doc, name) => {
    const names = [
      ...new Set([...projectList(doc).map((p) => p.app), ...Object.keys(doc.apps ?? {})]),
    ];
    const wanted = String(name ?? "")
      .trim()
      .toLowerCase();
    if (!wanted) throw new Error(`Name a repo. Repos: ${names.join(", ")}`);
    const found =
      names.find((n) => n.toLowerCase() === wanted) ??
      names.find((n) => n.toLowerCase().includes(wanted));
    if (!found) throw new Error(`No repo "${name}". Repos: ${names.join(", ")}`);
    return found;
  };
  /** Runs a change from projects.mjs: refused (and nothing saved) when its preview fails. */
  const change = async (fn) => {
    const preview = fn(structuredClone(await read()), new Date().toISOString());
    if (preview?.error) throw new Error(preview.error);
    let result = preview;
    await changeNotes((doc, at) => {
      result = fn(doc, at);
    });
    return result;
  };
  const newId = () => NodeCrypto.randomUUID().slice(0, 8);

  const list = [];
  const byName = new Map();
  const add = (name, description, inputSchema, run, readOnly = true) => {
    const tool = {
      name,
      description,
      inputSchema: { type: "object", additionalProperties: false, ...inputSchema },
      annotations: { readOnlyHint: readOnly, destructiveHint: false, openWorldHint: false },
    };
    list.push(tool);
    byName.set(name, { ...tool, run });
  };
  const repo = { type: "string", description: "The repo (app), e.g. Precon or BizDev Leads." };

  add(
    "repos_overview",
    "Where things stand across Rigo's repos: what waits on him (tickets first), and per repo its Now objective, backlog counts, open tickets and its three agents. Use first, e.g. 'what needs me today?'.",
    { properties: {} },
    async () => {
      const home = homeView(await read());
      const out = [];
      if (home.waiting.length) {
        out.push("## Waiting on Rigo");
        for (const w of home.waiting)
          out.push(
            w.kind === "ticket"
              ? `- ${TYPE_NAMES[w.type] ?? w.type}${w.who ? ` for ${w.who}` : ""} (${w.app}): ${w.what}`
              : `- ${w.app} ${w.name}: ${w.what ?? "needs him"}`,
          );
      }
      for (const r of home.repos) {
        out.push(`\n## ${r.app}${r.now ? ` — Now: ${r.now}` : ""}`);
        out.push(`Backlog: ${r.open} open, ${r.inNow} in Now.`);
        if (r.tickets.length) out.push("Tickets:", ...r.tickets.map(ticketLine));
        out.push(
          `Agents: ${r.roster.map((a) => `${a.name} ${a.state}${a.on ? ` (on ${a.on})` : ""}`).join(" · ")}`,
        );
      }
      return out.join("\n") || "No repo pages yet.";
    },
  );

  add(
    "repo_page",
    "One repo's page: About (vision, goals), Objectives (Now / Next / Later), where we left off, the backlog's Now, Next and Parked with item ids, open tickets and its agents.",
    { properties: { app: repo }, required: ["app"] },
    async ({ app }) => {
      const doc = await read();
      const v = projectView(doc, appOf(doc, app));
      const out = [`# ${v.app}`];
      if (v.vision) out.push(`Vision: ${v.vision}`);
      if (v.goals) out.push(`Goals: ${v.goals}`);
      for (const lane of ["now", "next", "later"])
        if (v.objectives[lane].length)
          out.push(`Objectives, ${lane}: ${v.objectives[lane].join("; ")}`);
      out.push(`Where we left off: ${v.nextStep ?? "(not set)"}`);
      for (const lane of ["now", "next", "parked"])
        out.push(
          `\nBacklog, ${lane} (${v.backlog[lane].length}):`,
          ...v.backlog[lane].slice(0, 20).map(itemLine),
        );
      const open = v.tickets.filter((t) => t.state !== "closed");
      if (open.length) out.push("\nTickets:", ...open.map(ticketLine));
      out.push(
        `\nAgents: ${v.roster.map((a) => `${a.name} ${a.state}${a.chats.length > 1 ? ` (${a.chats.length} chats)` : ""}${a.on ? ` (on ${a.on})` : ""}`).join(" · ")}`,
        `Home machine: ${v.machine ?? "(not set)"}`,
      );
      return out.join("\n");
    },
  );

  add(
    "backlog_add",
    "Put an error, update, feedback or idea on a repo's backlog. A repeat of an open item raises its count instead of adding a second one. Use whenever Rigo says to note, log, file or remember something for a repo.",
    {
      properties: {
        app: repo,
        title: { type: "string", description: "The outcome, in plain words a manager reads." },
        kind: { type: "string", enum: KINDS },
        lane: { type: "string", enum: ["now", "next", "later"], description: "Default next." },
        source: { type: "string", description: "Who raised it or where it came from." },
        link: { type: "string", description: "A link for it (issue, PR, email, page)." },
      },
      required: ["app", "title"],
    },
    async ({ app, title, kind, lane, source, link }) => {
      const doc = await read();
      const name = appOf(doc, app);
      const id = newId();
      const result = await change((d, at) =>
        addBacklogItem(d, { app: name, title, kind, lane, source, link }, at, id),
      );
      return result.repeated
        ? `Already on ${name}'s backlog as ${result.item.id}; now seen ${result.item.count}x.`
        : `Added to ${name}'s backlog as ${result.item.id} (${result.item.lane}).`;
    },
    false,
  );

  add(
    "backlog_move",
    "Move a backlog item to another lane (now, next, later, parked, done). Ids come from repo_page.",
    {
      properties: { id: { type: "string" }, lane: { type: "string", enum: LANES } },
      required: ["id", "lane"],
    },
    async ({ id, lane }) => {
      const result = await change((d, at) =>
        updateBacklogItem(d, String(id), { lane }, at, liveChat),
      );
      return `${result.item.title} moved to ${lane}.`;
    },
    false,
  );

  add(
    "set_next_step",
    "Set where a repo left off: the one next step for whoever picks it up next.",
    {
      properties: { app: repo, step: { type: "string", description: "The next step." } },
      required: ["app", "step"],
    },
    async ({ app, step }) => {
      const doc = await read();
      const name = appOf(doc, app);
      await change((d, at) => updateProject(d, name, { nextStep: step }, at));
      return `${name}: next step saved.`;
    },
    false,
  );

  add(
    "tickets",
    "Open tickets (hot fixes, questions, issues, requests), waiting-on-Rigo first, with what was said and the agent's summaries (issue, resolution, Procore). Optionally for one repo.",
    { properties: { app: repo } },
    async ({ app }) => {
      const doc = await read();
      const tickets = ticketList(doc, app ? appOf(doc, app) : null).filter(
        (t) => t.state !== "closed",
      );
      if (!tickets.length) return "No open tickets.";
      return tickets
        .map((t) =>
          [
            ticketLine(t),
            ...t.messages
              .filter((m) => m.from !== "draft")
              .map((m) => `    ${m.from === "them" ? (t.who ?? "Them") : "Sent"}: ${m.text}`),
            ...(t.summary?.issue ? [`    Issue: ${t.summary.issue}`] : []),
            ...(t.summary?.resolution ? [`    Resolution: ${t.summary.resolution}`] : []),
            ...(t.summary?.procore ? [`    For Procore: ${t.summary.procore}`] : []),
          ].join("\n"),
        )
        .join("\n");
    },
  );

  add(
    "ticket_open",
    "Open a ticket for someone who needs an answer or a fix ahead of the backlog. Rigo opens every ticket; a T3 chat then works it. The hub never contacts the person.",
    {
      properties: {
        app: repo,
        type: { type: "string", enum: TICKET_TYPES },
        title: { type: "string", description: "Short, plain title." },
        who: { type: "string", description: "Who asked." },
        channel: { type: "string", enum: CHANNELS },
        said: { type: "string", description: "What they said, in their words." },
      },
      required: ["app", "type", "title"],
    },
    async ({ app, type, title, who, channel, said }) => {
      const doc = await read();
      const name = appOf(doc, app);
      const id = newId();
      const result = await change((d, at) =>
        addTicket(d, { app: name, type, title, who, channel, said }, at, id),
      );
      return `Opened ticket ${result.ticket.id} on ${name}. Its start line is on the repo page.`;
    },
    false,
  );

  add(
    "ticket_update",
    "Add the person's reply to a ticket (heard), or close it with how it ended (close). Ids come from tickets.",
    {
      properties: {
        id: { type: "string" },
        heard: { type: "string", description: "Their reply, pasted." },
        close: { type: "string", description: "How it ended; closes the ticket." },
      },
      required: ["id"],
    },
    async ({ id, heard, close }) => {
      if (!heard && !close) throw new Error("Give heard or close.");
      const body = { ...(heard ? { heard } : {}), ...(close ? { close } : {}) };
      const result = await change((d, at) => updateTicket(d, String(id), body, at, newId()));
      return `${result.ticket.title}: ${result.ticket.state}.`;
    },
    false,
  );

  return { list, byName };
}
