// The Dev Desk as a remote MCP connector for Claude, on its own port that `tailscale funnel`
// publishes. It is its own OAuth server for Claude (registration, PKCE, refresh) and sends people
// to Microsoft Entra to sign in; only HUB_OWNERS get in, and the Microsoft and GitHub tokens
// never leave the hub.
import * as NodeCrypto from "node:crypto";
import * as NodeFSP from "node:fs/promises";
import * as NodePath from "node:path";

import { createTools } from "./connectorTools.mjs";

const TX_TTL_MS = 10 * 60_000;
const CODE_TTL_MS = 60_000;
const ACCESS_TTL_MS = 60 * 60_000;
const REFRESH_TTL_MS = 30 * 24 * 60 * 60_000;
const MAX_BODY = 256 * 1024;
const PROTOCOL_VERSIONS = ["2025-06-18", "2025-03-26", "2024-11-05"];
const MAX_TOKENS = 200;

// Claude's own callbacks, and loopback for desktop clients; nothing else may receive a code.
function isAllowedRedirect(uri) {
  let url;
  try {
    url = new URL(uri);
  } catch {
    return false;
  }
  if (url.protocol === "https:") {
    return (
      (url.hostname === "claude.ai" || url.hostname === "claude.com") &&
      url.pathname === "/api/mcp/auth_callback"
    );
  }
  return url.protocol === "http:" && (url.hostname === "localhost" || url.hostname === "127.0.0.1");
}

const random = (bytes = 32) => NodeCrypto.randomBytes(bytes).toString("base64url");
const sha256 = (value) => NodeCrypto.createHash("sha256").update(value).digest("base64url");
const safeEqual = (a, b) => {
  const x = Buffer.from(String(a));
  const y = Buffer.from(String(b));
  return x.length === y.length && NodeCrypto.timingSafeEqual(x, y);
};
const escapeHtml = (text) =>
  String(text).replace(
    /[&<>"']/g,
    (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c],
  );

function readCookies(header) {
  const cookies = new Map();
  for (const part of String(header ?? "").split(";")) {
    const at = part.indexOf("=");
    if (at > 0) cookies.set(part.slice(0, at).trim(), part.slice(at + 1).trim());
  }
  return cookies;
}

async function readRaw(req) {
  const chunks = [];
  let size = 0;
  for await (const chunk of req) {
    size += chunk.length;
    if (size > MAX_BODY) throw Object.assign(new Error("Request too large."), { status: 413 });
    chunks.push(chunk);
  }
  return Buffer.concat(chunks).toString("utf8");
}

function page(title, body) {
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${escapeHtml(title)}</title>
<style>body{font:15px/1.5 system-ui,sans-serif;max-width:30rem;margin:12vh auto;padding:0 16px;color:#18181b}
h1{font-size:20px}button{font:inherit;padding:8px 16px;border-radius:8px;border:1px solid #18181b;background:#18181b;color:#fff;cursor:pointer}
button.secondary{background:#fff;color:#18181b;margin-left:8px}p.muted{color:#71717a;font-size:13px}
@media (prefers-color-scheme:dark){body{background:#18181b;color:#fafafa}button{background:#fafafa;color:#18181b;border-color:#fafafa}button.secondary{background:#18181b;color:#fafafa}}</style>
</head><body>${body}</body></html>`;
}

/** A small JSON file in the hub's data folder, written private. */
function jsonFile(path, empty) {
  let cache = null;
  return {
    async read() {
      if (cache) return cache;
      try {
        cache = JSON.parse(await NodeFSP.readFile(path, "utf8"));
      } catch {
        cache = structuredClone(empty);
      }
      return cache;
    },
    async write(value) {
      cache = value;
      await NodeFSP.writeFile(path, JSON.stringify(value), { mode: 0o600 });
    },
  };
}

export function createConnector({
  dataRoot,
  owners,
  readSetting,
  readNotes,
  changeNotes,
  liveChat,
  log,
}) {
  const clients = jsonFile(NodePath.join(dataRoot, "connector-clients.json"), {});
  const tokens = jsonFile(NodePath.join(dataRoot, "connector-tokens.json"), {});
  const pending = new Map(); // login transactions and auth codes, in memory only
  const settings = () => ({
    origin: readSetting("connector-origin", "HUB_CONNECTOR_ORIGIN").replace(/\/$/, ""),
    tenant: readSetting("entra-tenant-id", "HUB_ENTRA_TENANT_ID"),
    clientId: readSetting("entra-client-id", "HUB_ENTRA_CLIENT_ID"),
    clientSecret: readSetting("entra-client-secret", "HUB_ENTRA_CLIENT_SECRET"),
  });
  const configured = (s) => Boolean(s.origin && s.tenant && s.clientId && s.clientSecret);

  function sweep() {
    const now = Date.now();
    for (const [key, entry] of pending) if (entry.expires < now) pending.delete(key);
  }

  async function issueTokens(login, clientId) {
    const all = await tokens.read();
    const now = Date.now();
    for (const [hash, entry] of Object.entries(all)) if (entry.expires < now) delete all[hash];
    const access = random();
    const refresh = random();
    all[sha256(access)] = { kind: "access", login, clientId, expires: now + ACCESS_TTL_MS };
    all[sha256(refresh)] = { kind: "refresh", login, clientId, expires: now + REFRESH_TTL_MS };
    const entries = Object.entries(all).sort((a, b) => b[1].expires - a[1].expires);
    await tokens.write(Object.fromEntries(entries.slice(0, MAX_TOKENS)));
    return {
      access_token: access,
      token_type: "Bearer",
      expires_in: ACCESS_TTL_MS / 1000,
      refresh_token: refresh,
    };
  }

  async function loginFor(req) {
    const header = String(req.headers.authorization ?? "");
    if (!header.startsWith("Bearer ")) return null;
    const entry = (await tokens.read())[sha256(header.slice(7).trim())];
    if (!entry || entry.kind !== "access" || entry.expires < Date.now()) return null;
    return owners.has(entry.login) ? entry.login : null;
  }

  function metadata(s) {
    return {
      resource: {
        resource: `${s.origin}/mcp`,
        authorization_servers: [s.origin],
        bearer_methods_supported: ["header"],
        scopes_supported: ["desk"],
        resource_name: "Dev Desk",
      },
      server: {
        issuer: s.origin,
        authorization_endpoint: `${s.origin}/oauth/authorize`,
        token_endpoint: `${s.origin}/oauth/token`,
        registration_endpoint: `${s.origin}/oauth/register`,
        response_types_supported: ["code"],
        response_modes_supported: ["query"],
        grant_types_supported: ["authorization_code", "refresh_token"],
        code_challenge_methods_supported: ["S256"],
        token_endpoint_auth_methods_supported: ["none"],
        scopes_supported: ["desk"],
      },
    };
  }

  async function register(body, reply) {
    const uris = Array.isArray(body?.redirect_uris) ? body.redirect_uris.map(String) : [];
    if (uris.length === 0 || !uris.every(isAllowedRedirect)) {
      return reply(400, { error: "invalid_redirect_uri" });
    }
    const all = await clients.read();
    if (Object.keys(all).length >= 100) return reply(400, { error: "too_many_clients" });
    const clientId = random(16);
    all[clientId] = {
      redirectUris: uris.slice(0, 5),
      name: String(body?.client_name ?? "").slice(0, 80),
      createdAt: new Date().toISOString(),
    };
    await clients.write(all);
    return reply(201, {
      client_id: clientId,
      redirect_uris: all[clientId].redirectUris,
      token_endpoint_auth_method: "none",
      grant_types: ["authorization_code", "refresh_token"],
      response_types: ["code"],
    });
  }

  async function authorize(url, s, res) {
    const q = url.searchParams;
    const client = (await clients.read())[q.get("client_id") ?? ""];
    const redirectUri = q.get("redirect_uri") ?? "";
    if (!client || !client.redirectUris.includes(redirectUri)) {
      return sendHtml(res, 400, page("Can't sign in", "<h1>Unknown app or return address.</h1>"));
    }
    if (q.get("response_type") !== "code" || q.get("code_challenge_method") !== "S256") {
      return sendHtml(res, 400, page("Can't sign in", "<h1>Unsupported sign-in request.</h1>"));
    }
    sweep();
    const tx = random(16);
    const nonce = random();
    const verifier = random();
    pending.set(`tx:${tx}`, {
      expires: Date.now() + TX_TTL_MS,
      clientId: q.get("client_id"),
      redirectUri,
      state: q.get("state") ?? "",
      challenge: q.get("code_challenge") ?? "",
      nonceHash: sha256(nonce),
      verifier,
    });
    const entra = new URL(`https://login.microsoftonline.com/${s.tenant}/oauth2/v2.0/authorize`);
    entra.search = new URLSearchParams({
      client_id: s.clientId,
      response_type: "code",
      redirect_uri: `${s.origin}/oauth/callback`,
      response_mode: "query",
      scope: "openid profile email",
      state: tx,
      code_challenge: sha256(verifier),
      code_challenge_method: "S256",
      prompt: "select_account",
    }).toString();
    res.writeHead(302, {
      location: entra.toString(),
      // Binds the login to this browser: the callback and consent need the same cookie.
      "set-cookie": `__Host-desk_login_${tx}=${nonce}; Path=/; HttpOnly; Secure; SameSite=Lax; Max-Age=600`,
      "cache-control": "no-store",
    });
    res.end();
  }

  async function callback(url, req, s, res) {
    const tx = url.searchParams.get("state") ?? "";
    const entry = pending.get(`tx:${tx}`);
    const nonce = readCookies(req.headers.cookie).get(`__Host-desk_login_${tx}`);
    if (
      !entry ||
      entry.expires < Date.now() ||
      !nonce ||
      !safeEqual(sha256(nonce), entry.nonceHash)
    ) {
      return sendHtml(
        res,
        400,
        page("Sign-in expired", "<h1>This sign-in expired. Start again from Claude.</h1>"),
      );
    }
    if (url.searchParams.get("error")) {
      pending.delete(`tx:${tx}`);
      return sendHtml(
        res,
        400,
        page("Sign-in cancelled", "<h1>Microsoft sign-in didn't finish.</h1>"),
      );
    }
    const response = await fetch(
      `https://login.microsoftonline.com/${s.tenant}/oauth2/v2.0/token`,
      {
        method: "POST",
        headers: { "content-type": "application/x-www-form-urlencoded" },
        body: new URLSearchParams({
          client_id: s.clientId,
          client_secret: s.clientSecret,
          grant_type: "authorization_code",
          code: url.searchParams.get("code") ?? "",
          redirect_uri: `${s.origin}/oauth/callback`,
          code_verifier: entry.verifier,
        }),
        signal: AbortSignal.timeout(15_000),
      },
    );
    const answer = await response.json().catch(() => null);
    // The ID token comes straight from Microsoft's token endpoint over TLS, so its claims are
    // read without a signature check (OpenID Connect Core 3.1.3.7).
    const claims = (() => {
      try {
        return JSON.parse(
          Buffer.from(String(answer?.id_token).split(".")[1], "base64url").toString(),
        );
      } catch {
        return null;
      }
    })();
    const login = String(claims?.preferred_username ?? claims?.email ?? "").toLowerCase();
    if (!response.ok || !claims || claims.tid !== s.tenant || !owners.has(login)) {
      pending.delete(`tx:${tx}`);
      log("connector login refused", { login: login || null, status: response.status });
      return sendHtml(
        res,
        403,
        page(
          "No access",
          `<h1>No access</h1><p>${escapeHtml(login || "This account")} can't use the Dev Desk connector.</p>`,
        ),
      );
    }
    entry.login = login;
    const client = (await clients.read())[entry.clientId];
    const csrf = NodeCrypto.createHmac("sha256", nonce).update(tx).digest("base64url");
    return sendHtml(
      res,
      200,
      page(
        "Allow Claude",
        `<h1>Allow Claude to use your Dev Desk?</h1>
<p>Signed in as <b>${escapeHtml(login)}</b>. ${escapeHtml(client?.name || "Claude")} will be able to read your development work and file or update items in your GitHub project.</p>
<form method="post" action="/oauth/consent"><input type="hidden" name="tx" value="${escapeHtml(tx)}"><input type="hidden" name="csrf" value="${csrf}">
<button name="decision" value="allow">Allow</button><button class="secondary" name="decision" value="deny">Deny</button></form>
<p class="muted">You can disconnect any time in Claude's connector settings.</p>`,
      ),
    );
  }

  async function consent(form, req, res) {
    const tx = form.get("tx") ?? "";
    const entry = pending.get(`tx:${tx}`);
    const nonce = readCookies(req.headers.cookie).get(`__Host-desk_login_${tx}`);
    if (!entry && nonce === undefined) {
      return sendHtml(
        res,
        200,
        page(
          "Already done",
          "<h1>Already done</h1><p>This sign-in already finished. Go back to Claude.</p>",
        ),
      );
    }
    const expected = nonce
      ? NodeCrypto.createHmac("sha256", nonce).update(tx).digest("base64url")
      : "";
    if (
      !entry?.login ||
      entry.expires < Date.now() ||
      !nonce ||
      !safeEqual(form.get("csrf") ?? "", expected)
    ) {
      return sendHtml(
        res,
        400,
        page("Sign-in expired", "<h1>This sign-in expired. Start again from Claude.</h1>"),
      );
    }
    pending.delete(`tx:${tx}`);
    const back = new URL(entry.redirectUri);
    if (form.get("decision") !== "allow") {
      back.searchParams.set("error", "access_denied");
    } else {
      const code = random();
      pending.set(`code:${sha256(code)}`, {
        expires: Date.now() + CODE_TTL_MS,
        clientId: entry.clientId,
        redirectUri: entry.redirectUri,
        challenge: entry.challenge,
        login: entry.login,
      });
      back.searchParams.set("code", code);
    }
    if (entry.state) back.searchParams.set("state", entry.state);
    res.writeHead(302, {
      location: back.toString(),
      "set-cookie": `__Host-desk_login_${tx}=; Path=/; HttpOnly; Secure; SameSite=Lax; Max-Age=0`,
      "cache-control": "no-store",
    });
    res.end();
  }

  async function token(form, reply) {
    const grant = form.get("grant_type");
    const clientId = form.get("client_id") ?? "";
    if (grant === "authorization_code") {
      const key = `code:${sha256(form.get("code") ?? "")}`;
      const entry = pending.get(key);
      pending.delete(key);
      if (
        !entry ||
        entry.expires < Date.now() ||
        entry.clientId !== clientId ||
        entry.redirectUri !== form.get("redirect_uri") ||
        !safeEqual(sha256(form.get("code_verifier") ?? ""), entry.challenge)
      ) {
        return reply(400, { error: "invalid_grant" });
      }
      return reply(200, await issueTokens(entry.login, clientId));
    }
    if (grant === "refresh_token") {
      const all = await tokens.read();
      const hash = sha256(form.get("refresh_token") ?? "");
      const entry = all[hash];
      if (
        !entry ||
        entry.kind !== "refresh" ||
        entry.expires < Date.now() ||
        entry.clientId !== clientId ||
        !owners.has(entry.login)
      ) {
        return reply(400, { error: "invalid_grant" });
      }
      delete all[hash]; // rotate
      await tokens.write(all);
      return reply(200, await issueTokens(entry.login, clientId));
    }
    return reply(400, { error: "unsupported_grant_type" });
  }

  const tools = createTools({ readNotes, changeNotes, liveChat });

  async function mcp(message, login) {
    const { id, method, params } = message ?? {};
    const result = (value) => ({ jsonrpc: "2.0", id, result: value });
    const failure = (code, text) => ({ jsonrpc: "2.0", id, error: { code, message: text } });
    if (method === "initialize") {
      const asked = params?.protocolVersion;
      return result({
        protocolVersion: PROTOCOL_VERSIONS.includes(asked) ? asked : PROTOCOL_VERSIONS[0],
        capabilities: { tools: {} },
        serverInfo: { name: "dev-desk", title: "Dev Desk", version: "2.0.0" },
        instructions:
          "Rigo's development work, by repo, from the repo pages on his T3 fleet hub. Each repo (app) has a page: About, Objectives (Now / Next / Later), where it left off, one backlog (errors, updates, feedback, ideas in lanes Now, Next, Later, Parked, Done) and tickets (hot fixes, questions, issues, requests someone is waiting on). Start with repos_overview; use repo_page for one repo. Put anything Rigo wants noted on a repo's backlog with backlog_add. Write titles in plain words a manager reads. Nothing here contacts anyone outside. A ticket carries short summaries (the issue, the resolution, one for Procore), never a drafted reply.",
      });
    }
    if (method === "ping") return result({});
    if (method === "tools/list") return result({ tools: tools.list });
    if (method === "tools/call") {
      const tool = tools.byName.get(params?.name);
      if (!tool) return failure(-32602, `Unknown tool ${params?.name}`);
      try {
        const text = await tool.run(params?.arguments ?? {}, login);
        return result({ content: [{ type: "text", text }] });
      } catch (error) {
        return result({
          content: [{ type: "text", text: String(error.message ?? error) }],
          isError: true,
        });
      }
    }
    if (id === undefined) return null; // notifications
    return failure(-32601, `Method not found: ${method}`);
  }

  function sendHtml(res, status, html) {
    res.writeHead(status, {
      "content-type": "text/html; charset=utf-8",
      "cache-control": "no-store",
      "content-security-policy":
        "default-src 'none'; style-src 'unsafe-inline'; form-action 'self' https://claude.ai https://claude.com http://localhost:* http://127.0.0.1:*; frame-ancestors 'none'",
      "x-frame-options": "DENY",
    });
    res.end(html);
  }

  return async function handle(req, res) {
    // One line per request (no query strings or tokens) to see what reaches the connector.
    res.on("finish", () =>
      log("connector request", {
        method: req.method,
        path: String(req.url).split("?")[0],
        status: res.statusCode,
        agent: String(req.headers["user-agent"] ?? "").slice(0, 60),
      }),
    );
    const s = settings();
    const url = new URL(req.url, s.origin || "http://connector");
    const reply = (status, body, headers = {}) => {
      res.writeHead(status, {
        "content-type": "application/json",
        "cache-control": "no-store",
        "access-control-allow-origin": "*",
        ...headers,
      });
      res.end(body === null ? "" : JSON.stringify(body));
    };
    try {
      if (req.method === "OPTIONS") {
        res.writeHead(204, {
          "access-control-allow-origin": "*",
          "access-control-allow-methods": "GET, POST, OPTIONS",
          "access-control-allow-headers": "authorization, content-type, mcp-protocol-version",
          "access-control-max-age": "600",
        });
        return res.end();
      }
      if (!configured(s))
        return reply(503, { error: "The Dev Desk connector isn't set up on the hub yet." });
      const path = url.pathname;
      if (path.startsWith("/.well-known/oauth-protected-resource"))
        return reply(200, metadata(s).resource);
      if (path === "/.well-known/oauth-authorization-server") return reply(200, metadata(s).server);
      if (path === "/oauth/register" && req.method === "POST") {
        return register(JSON.parse((await readRaw(req)) || "{}"), reply);
      }
      if (path === "/oauth/authorize" && req.method === "GET") return authorize(url, s, res);
      if (path === "/oauth/callback" && req.method === "GET") return callback(url, req, s, res);
      if (path === "/oauth/consent" && req.method === "POST") {
        return consent(new URLSearchParams(await readRaw(req)), req, res);
      }
      if (path === "/oauth/token" && req.method === "POST") {
        const raw = await readRaw(req);
        const form = String(req.headers["content-type"]).includes("json")
          ? new URLSearchParams(JSON.parse(raw || "{}"))
          : new URLSearchParams(raw);
        return token(form, reply);
      }
      if (path === "/mcp") {
        const login = await loginFor(req);
        if (!login) {
          return reply(
            401,
            { error: "invalid_token" },
            {
              "www-authenticate": `Bearer realm="dev-desk", resource_metadata="${s.origin}/.well-known/oauth-protected-resource/mcp"`,
            },
          );
        }
        if (req.method !== "POST") return reply(405, { error: "Use POST." }, { allow: "POST" });
        const message = JSON.parse((await readRaw(req)) || "null");
        if (Array.isArray(message)) {
          const answers = (await Promise.all(message.map((entry) => mcp(entry, login)))).filter(
            Boolean,
          );
          return answers.length ? reply(200, answers) : reply(202, null);
        }
        const answer = await mcp(message, login);
        return answer ? reply(200, answer) : reply(202, null);
      }
      if (path === "/") {
        return sendHtml(
          res,
          200,
          page(
            "Dev Desk",
            "<h1>Dev Desk connector</h1><p>Add this address with /mcp at the end as a custom connector in Claude.</p>",
          ),
        );
      }
      return reply(404, { error: "not_found" });
    } catch (error) {
      log("connector error", { error: String(error?.message ?? error) });
      if (!res.headersSent) reply(error?.status ?? 400, { error: "bad_request" });
      else res.destroy();
    }
  };
}
