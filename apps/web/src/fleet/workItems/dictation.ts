import { useRef, useState } from "react";

/** The browser's speech recognition (Chrome and Edge), typed just enough for dictation. */
interface Recognition {
  continuous: boolean;
  interimResults: boolean;
  lang: string;
  onresult:
    | ((event: { resultIndex: number; results: ArrayLike<RecognitionResult> }) => void)
    | null;
  onend: (() => void) | null;
  onerror: ((event: { error: string }) => void) | null;
  start(): void;
  stop(): void;
}
interface RecognitionResult {
  readonly isFinal: boolean;
  readonly 0: { readonly transcript: string };
}

function recognitionClass(): (new () => Recognition) | null {
  if (typeof window === "undefined") return null;
  const host = window as unknown as Record<string, unknown>;
  const found = host.SpeechRecognition ?? host.webkitSpeechRecognition;
  return typeof found === "function" ? (found as new () => Recognition) : null;
}

/** Dictation into a box: each finished phrase goes to `onText`. Hidden where unsupported. */
export function useDictation(onText: (text: string) => void) {
  const [listening, setListening] = useState(false);
  const current = useRef<Recognition | null>(null);
  const supported = recognitionClass() !== null;
  const stop = () => {
    current.current?.stop();
    current.current = null;
    setListening(false);
  };
  const start = () => {
    const Ctor = recognitionClass();
    if (!Ctor) return;
    const recognition = new Ctor();
    recognition.continuous = true;
    recognition.interimResults = false;
    recognition.lang = navigator.language || "en-US";
    recognition.onresult = (event) => {
      for (let index = event.resultIndex; index < event.results.length; index += 1) {
        const result = event.results[index];
        if (result?.isFinal) onText(result[0].transcript.trim());
      }
    };
    recognition.onend = () => {
      if (current.current === recognition) stop();
    };
    recognition.onerror = () => stop();
    current.current = recognition;
    recognition.start();
    setListening(true);
  };
  return { supported, listening, stop, toggle: () => (listening ? stop() : start()) };
}
