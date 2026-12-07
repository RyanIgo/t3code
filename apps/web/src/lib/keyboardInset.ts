/**
 * Fleet fork (#5): iOS Safari ignores `interactive-widget=resizes-content`, so its keyboard covers
 * bottom-pinned send buttons. While it does, mark <html> with the visible height and the inset
 * fixed layers need (index.css uses them), and scroll the focused field and its submit into view.
 */

/** A height change smaller than this is browser chrome (URL bar), not a keyboard. */
const KEYBOARD_THRESHOLD = 150;

export const KEYBOARD_OVERLAY_ATTRIBUTE = "data-keyboard-overlay";

export type ViewportGeometry = {
  readonly height: number;
  readonly offsetTop: number;
  readonly scale: number;
};

export type KeyboardGeometry =
  | { readonly open: false }
  | { readonly open: true; readonly visibleHeight: number; readonly inset: number };

/** What the keyboard covers, from the layout viewport height and the visual viewport. */
export function keyboardGeometry(
  layoutHeight: number,
  viewport: ViewportGeometry | null | undefined,
): KeyboardGeometry {
  // Pinch zoom also shrinks the visual viewport; that is not a keyboard.
  if (!viewport || Math.abs(viewport.scale - 1) > 0.01) return { open: false };
  const covered = layoutHeight - viewport.height;
  if (covered <= KEYBOARD_THRESHOLD) return { open: false };
  return {
    open: true,
    visibleHeight: Math.round(viewport.height),
    // Fixed layers sit on the layout viewport's bottom; the visible area ends at
    // offsetTop + height inside it (iOS also pans the visual viewport down).
    inset: Math.max(0, Math.round(layoutHeight - viewport.height - viewport.offsetTop)),
  };
}

const isTextField = (target: unknown): target is HTMLElement =>
  typeof HTMLElement !== "undefined" &&
  target instanceof HTMLElement &&
  (target.isContentEditable ||
    target.matches(
      "textarea, select, input:not([type=checkbox], [type=radio], [type=button], [type=submit], [type=file], [type=range], [type=color])",
    ));

/** The button that sends what was typed in `field`, if the markup says which one it is. */
function submitFor(field: HTMLElement): HTMLElement | null {
  const scope = field.closest<HTMLElement>("[data-keyboard-scope], form");
  if (!scope) return null;
  return (
    scope.querySelector<HTMLElement>("[data-keyboard-submit]") ??
    scope.querySelector<HTMLElement>("button[type=submit], input[type=submit]")
  );
}

/** Scroll the field's submit button into view, then the field itself (the field wins a tie). */
function revealField(field: HTMLElement) {
  if (!field.isConnected) return;
  const submit = submitFor(field);
  if (submit && submit !== field) submit.scrollIntoView({ block: "nearest", inline: "nearest" });
  field.scrollIntoView({ block: "nearest", inline: "nearest" });
}

type InsetWindow = Pick<
  Window,
  "innerHeight" | "visualViewport" | "scrollTo" | "scrollY" | "setTimeout" | "clearTimeout"
> & { readonly document: Document };

/** Track the keyboard on `win` until the returned function is called. */
export function installKeyboardInset(win: InsetWindow): () => void {
  const viewport = win.visualViewport;
  if (!viewport) return () => {};
  const root = win.document.documentElement;
  let wasOpen = false;
  let revealTimer: number | undefined;

  const reveal = (delay: number) => {
    win.clearTimeout(revealTimer);
    revealTimer = win.setTimeout(() => {
      const field = win.document.activeElement;
      if (isTextField(field)) revealField(field);
    }, delay);
  };

  const sync = () => {
    // Read the live object: tests (and some browsers after rotation) replace it.
    const geometry = keyboardGeometry(win.innerHeight, win.visualViewport);
    if (geometry.open) {
      root.setAttribute(KEYBOARD_OVERLAY_ATTRIBUTE, "");
      root.style.setProperty("--keyboard-viewport-height", `${geometry.visibleHeight}px`);
      root.style.setProperty("--keyboard-inset", `${geometry.inset}px`);
      // The page is now only as tall as the visible area; undo iOS's pan so its top shows.
      if (win.scrollY > 0) win.scrollTo(0, 0);
    } else if (wasOpen) {
      root.removeAttribute(KEYBOARD_OVERLAY_ATTRIBUTE);
      root.style.removeProperty("--keyboard-viewport-height");
      root.style.removeProperty("--keyboard-inset");
    }
    wasOpen = geometry.open;
  };

  // Android resizes the page; iOS resizes the visual viewport. Either way, once the new size has
  // laid out, bring the field and its send button back into view.
  const onResize = () => {
    sync();
    reveal(50);
  };
  const onFocusIn = (event: FocusEvent) => {
    // The keyboard animates in for ~250 ms; reveal again after it has settled.
    if (isTextField(event.target)) reveal(350);
  };

  sync();
  viewport.addEventListener("resize", onResize);
  viewport.addEventListener("scroll", sync);
  win.document.addEventListener("focusin", onFocusIn);
  return () => {
    win.clearTimeout(revealTimer);
    viewport.removeEventListener("resize", onResize);
    viewport.removeEventListener("scroll", sync);
    win.document.removeEventListener("focusin", onFocusIn);
    root.removeAttribute(KEYBOARD_OVERLAY_ATTRIBUTE);
    root.style.removeProperty("--keyboard-viewport-height");
    root.style.removeProperty("--keyboard-inset");
  };
}
