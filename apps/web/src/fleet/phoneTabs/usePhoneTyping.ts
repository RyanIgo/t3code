import { useEffect, useState } from "react";

import { useSoftwareKeyboardOpen } from "~/hooks/useSoftwareKeyboardOpen";

/** Whether a field has focus or the keyboard is up: on a phone the keyboard takes the space. */
export function usePhoneTyping(): boolean {
  // Focus inside a hub page's frame never reaches this document; the keyboard itself does (#5).
  const keyboardOpen = useSoftwareKeyboardOpen();
  const [typing, setTyping] = useState(false);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- follows focus in text fields to hide the bar while the phone keyboard is up
  useEffect(() => {
    const isField = (target: EventTarget | null) =>
      target instanceof HTMLElement &&
      (target.isContentEditable || target.matches("input, textarea, select"));
    const onIn = (event: FocusEvent) => setTyping(isField(event.target));
    const onOut = () => setTyping(false);
    document.addEventListener("focusin", onIn);
    document.addEventListener("focusout", onOut);
    return () => {
      document.removeEventListener("focusin", onIn);
      document.removeEventListener("focusout", onOut);
    };
  }, []);
  return typing || keyboardOpen;
}
