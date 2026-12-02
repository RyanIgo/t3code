import { useEffect, useRef } from "react";

import { bareTitle, TAB_MARKS, tabMarkOf, type TabMark } from "./tabMark";

const BADGE_ID = "t3-fleet-attention-icon";

function drawBadge(mark: Exclude<TabMark, null>): string | null {
  const { color, glyph } = TAB_MARKS[mark];
  const canvas = document.createElement("canvas");
  canvas.width = 32;
  canvas.height = 32;
  const context = canvas.getContext("2d");
  if (!context) return null;
  context.fillStyle = color;
  context.beginPath();
  context.arc(16, 16, 15, 0, Math.PI * 2);
  context.fill();
  context.fillStyle = "#fff";
  context.strokeStyle = "#fff";
  context.lineWidth = 4;
  context.lineCap = "round";
  if (glyph === "check") {
    context.beginPath();
    context.moveTo(9, 17);
    context.lineTo(14, 22);
    context.lineTo(23, 10);
    context.stroke();
  } else if (glyph === "dots") {
    for (const x of [9, 16, 23]) {
      context.beginPath();
      context.arc(x, 16, 3, 0, Math.PI * 2);
      context.fill();
    }
  } else {
    context.font = "bold 24px system-ui, sans-serif";
    context.textAlign = "center";
    context.textBaseline = "middle";
    context.fillText(glyph, 16, 17);
  }
  return canvas.toDataURL("image/png");
}

function showMark(mark: TabMark) {
  const title = bareTitle(document.title);
  document.title = mark ? `${TAB_MARKS[mark].prefix}${title}` : title;
  const existing = document.getElementById(BADGE_ID);
  if (!mark) {
    existing?.remove();
    return;
  }
  const href = drawBadge(mark);
  if (!href) return;
  const link = existing instanceof HTMLLinkElement ? existing : document.createElement("link");
  link.id = BADGE_ID;
  link.rel = "icon";
  link.type = "image/png";
  link.href = href;
  if (!existing) document.head.append(link);
}

const away = () => document.hidden || !document.hasFocus();

function notify(mark: TabMark, title: string) {
  const notice = mark ? NOTICES[mark] : undefined;
  if (!notice) return;
  try {
    if (typeof Notification !== "undefined" && Notification.permission === "granted") {
      const shown = new Notification(notice, { body: title });
      shown.onclick = () => window.focus();
    }
  } catch {
    // Notifications are blocked here; the tab mark still shows.
  }
}

const NOTICES: Partial<Record<Exclude<TabMark, null>, string>> = {
  needs: "Waiting on you",
  failed: "Chat failed",
  done: "Chat finished",
};

/**
 * Fleet fork: every chat tab's title and icon say where the chat stands: blue dots while it
 * works, an amber ? while it waits on you, a red ! when its last run failed, and a green check
 * once it has stopped. A change into waiting, failed or stopped also raises a browser
 * notification while you are on another tab, when the browser allows it.
 */
export function useTabAttention(input: {
  readonly enabled: boolean;
  readonly working: boolean;
  readonly needsInput: boolean;
  readonly failed: boolean;
  readonly title: string;
}): void {
  const { enabled, working, needsInput, failed, title } = input;
  const mark = useRef<TabMark>(null);

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- the tab title, icon and notification live outside React
  useEffect(() => {
    if (!enabled) return;
    const next = tabMarkOf({ working, needsInput, failed });
    if (next === mark.current) return;
    const first = mark.current === null;
    mark.current = next;
    showMark(next);
    // Opening a tab is not news; a change while you look elsewhere is.
    if (!first && away()) notify(next, title);
  }, [enabled, working, needsInput, failed, title]);

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- asks for notification permission and clears the marks on leaving the chat
  useEffect(() => {
    if (!enabled) return;
    // Asking once, on a click, is the only time a browser will show the permission prompt.
    const ask = () => {
      if (typeof Notification !== "undefined" && Notification.permission === "default") {
        void Notification.requestPermission();
      }
      window.removeEventListener("pointerdown", ask);
    };
    window.addEventListener("pointerdown", ask);
    return () => {
      window.removeEventListener("pointerdown", ask);
      mark.current = null;
      showMark(null);
    };
  }, [enabled]);
}
