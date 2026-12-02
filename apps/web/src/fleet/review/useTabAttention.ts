import { useEffect, useRef } from "react";

const BADGE_ID = "t3-fleet-attention-icon";

function setBadge(on: boolean) {
  const existing = document.getElementById(BADGE_ID);
  if (!on) {
    existing?.remove();
    return;
  }
  if (existing) return;
  const canvas = document.createElement("canvas");
  canvas.width = 32;
  canvas.height = 32;
  const context = canvas.getContext("2d");
  if (!context) return;
  context.fillStyle = "#16a34a";
  context.beginPath();
  context.arc(16, 16, 14, 0, Math.PI * 2);
  context.fill();
  context.strokeStyle = "#fff";
  context.lineWidth = 4;
  context.beginPath();
  context.moveTo(9, 17);
  context.lineTo(14, 22);
  context.lineTo(23, 10);
  context.stroke();
  const link = document.createElement("link");
  link.id = BADGE_ID;
  link.rel = "icon";
  link.type = "image/png";
  link.href = canvas.toDataURL("image/png");
  document.head.append(link);
}

const MARK = "\u2713 ";

/**
 * Fleet fork: when the chat finishes (or stops to ask you something) while its tab is in the
 * background, the tab title gains a check mark, the tab icon turns into a green check and, when
 * the browser allows it, a notification shows. Coming back to the tab (or sending the next
 * message) clears all of it.
 */
export function useTabAttention(input: {
  readonly enabled: boolean;
  readonly working: boolean;
  readonly needsInput: boolean;
  readonly title: string;
}): void {
  const { enabled, working, needsInput, title } = input;
  const wasBusy = useRef(false);
  const marked = useRef(false);

  const clear = useRef(() => {
    if (!marked.current) return;
    marked.current = false;
    if (document.title.startsWith(MARK)) document.title = document.title.slice(MARK.length);
    setBadge(false);
  });

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- the tab title, icon and notification live outside React
  useEffect(() => {
    if (!enabled) return;
    const busy = working;
    const finished = wasBusy.current && !busy;
    wasBusy.current = busy;
    if (busy) {
      clear.current();
      return;
    }
    if (!(finished || needsInput) || (!document.hidden && document.hasFocus())) return;
    if (!marked.current) {
      marked.current = true;
      if (!document.title.startsWith(MARK)) document.title = `${MARK}${document.title}`;
      setBadge(true);
      try {
        if (typeof Notification !== "undefined" && Notification.permission === "granted") {
          const notice = new Notification(needsInput ? "Waiting on you" : "Chat finished", {
            body: title,
          });
          notice.onclick = () => window.focus();
        }
      } catch {
        // Notifications are blocked here; the tab mark still shows.
      }
    }
  }, [enabled, working, needsInput, title]);

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- clears the tab mark when you return to the tab
  useEffect(() => {
    if (!enabled) return;
    const onBack = () => {
      if (!document.hidden) clear.current();
    };
    // Asking once, on a click, is the only time a browser will show the permission prompt.
    const ask = () => {
      if (typeof Notification !== "undefined" && Notification.permission === "default") {
        void Notification.requestPermission();
      }
      window.removeEventListener("pointerdown", ask);
    };
    document.addEventListener("visibilitychange", onBack);
    window.addEventListener("focus", onBack);
    window.addEventListener("pointerdown", ask);
    return () => {
      document.removeEventListener("visibilitychange", onBack);
      window.removeEventListener("focus", onBack);
      window.removeEventListener("pointerdown", ask);
      clear.current();
    };
  }, [enabled]);
}
