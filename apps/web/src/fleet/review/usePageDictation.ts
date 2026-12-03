import type { ScopedThreadRef } from "@t3tools/contracts";
import { type RefObject, useEffect, useRef } from "react";

import { useEnvironmentSpeechInput } from "~/speech/useEnvironmentSpeechInput";
import { useStableCallback } from "~/hooks/useStableCallback";

interface Target {
  readonly key: string;
  readonly text: string;
  readonly start: number;
  readonly end: number;
}

/**
 * Fleet fork: dictation for the Page's comment boxes. The Page is a same-origin frame, so its mic
 * asks this side to record ("t3-fleet:dictate"), with the same voice setup as the chat box, and
 * the words go back into that box ("t3-fleet:dictated"). The frame shows the state it is sent.
 */
export function usePageDictation(
  frame: RefObject<HTMLIFrameElement | null>,
  threadRef: ScopedThreadRef,
) {
  const target = useRef<Target | null>(null);
  const post = useStableCallback((message: Record<string, unknown>) => {
    frame.current?.contentWindow?.postMessage(message, window.location.origin);
  });
  const speech = useEnvironmentSpeechInput({
    environmentId: threadRef.environmentId,
    ownerKey: `fleet-page:${threadRef.threadId}`,
    label: "Page comment",
    readDraft: () => ({
      text: target.current?.text ?? "",
      selection: { start: target.current?.start ?? 0, end: target.current?.end ?? 0 },
    }),
    commitDraft: (text, selection) => {
      const current = target.current;
      if (!current) return;
      target.current = { ...current, text, start: selection.start, end: selection.end };
      post({
        type: "t3-fleet:dictated",
        key: current.key,
        text,
        start: selection.start,
        end: selection.end,
      });
    },
  });

  const onMessage = useStableCallback((event: MessageEvent) => {
    if (event.origin !== window.location.origin) return;
    if (event.source !== frame.current?.contentWindow) return;
    const data = event.data as Partial<Target> & { type?: unknown };
    if (data?.type !== "t3-fleet:dictate" || typeof data.key !== "string") return;
    const recording = speech.state.phase === "recording";
    if (recording && target.current?.key === data.key) {
      void speech.stop();
      return;
    }
    const text = typeof data.text === "string" ? data.text : "";
    const start = typeof data.start === "number" ? data.start : text.length;
    const end = typeof data.end === "number" ? data.end : start;
    target.current = { key: data.key, text, start, end };
    void speech.start();
  });
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- listens for the Page frame's mic requests while it is shown
  useEffect(() => {
    window.addEventListener("message", onMessage);
    return () => window.removeEventListener("message", onMessage);
  }, [onMessage]);

  const phase = speech.state.phase;
  const preview = speech.preview
    ? `${speech.preview.committed}${speech.preview.tentative}`.trim()
    : "";
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- tells the Page frame whether its mic is recording, and what it heard so far
  useEffect(() => {
    post({
      type: "t3-fleet:dictation",
      key: target.current?.key ?? null,
      phase,
      preview,
      error: speech.state.error,
      available: speech.available,
    });
  }, [phase, preview, speech.state.error, speech.available, post]);
}
