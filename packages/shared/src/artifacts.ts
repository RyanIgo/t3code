/**
 * Fleet fork: artifacts are pages agents publish to the fleet hub (their own HTML: reports,
 * mockups, alignment pages) that people read from a chat, the Review window, a phone or a teammate's browser.
 * Agents publish with fleet/skills/t3-artifacts/artifact.mjs; the hub stores their state. The
 * deploy builds the hub's page theme from here, so they match T3's theme.
 */
import { injectHtmlRenderBootstrap } from "./htmlRender.ts";

export interface ArtifactLink {
  readonly id: string;
  /** The page on the hub, e.g. https://hub.example.ts.net/a/0123456789ab. */
  readonly url: string;
  readonly title: string;
}

const ARTIFACT_URL = /https:\/\/[a-z0-9.-]+\.ts\.net\/a\/[a-f0-9]{12}(?![\w/])/gi;
const MARKDOWN_LINK = /\[([^\]\n]{1,200})\]\((https:\/\/[^)\s]+)\)/g;

/**
 * Hub artifact links in a message, each once, in order. Only https pages at /a/<id> on a
 * tailnet (.ts.net) host count; the frame that shows them is sandboxed either way.
 */
export function extractArtifactLinks(text: string): ArtifactLink[] {
  const titles = new Map<string, string>();
  for (const [, label, url] of text.matchAll(MARKDOWN_LINK)) {
    if (label && url) titles.set(url.toLowerCase(), label.trim());
  }
  const links: ArtifactLink[] = [];
  const seen = new Set<string>();
  for (const [match] of text.matchAll(ARTIFACT_URL)) {
    const url = match.toLowerCase();
    const id = url.slice(-12);
    if (seen.has(id)) continue;
    seen.add(id);
    links.push({ id, url, title: titles.get(url) ?? "Artifact" });
  }
  return links;
}

/** The theme `<style>` and bootstrap `<script>` html_render pages get, for the hub to inject. */
export function artifactThemeHead(): string {
  const page = injectHtmlRenderBootstrap("<head></head>");
  return page.slice(page.indexOf("<head>") + 6, page.lastIndexOf("</head>"));
}
