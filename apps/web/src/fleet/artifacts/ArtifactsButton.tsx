import type { ScopedThreadRef } from "@t3tools/contracts";

import { ChatDocButton } from "./ChatDocButton";

type ButtonProps = {
  readonly threadRef: ScopedThreadRef;
  /** "outline": a bordered button of its own, beside Items in the narrow chat header. */
  readonly look?: "tab" | "outline";
  /** The doc opens beside the chat: show the chat if Work Items fill the view. */
  readonly onBeside?: () => void;
};

/** The chat's button left of Work Items: its living doc's button (Pages before it has one). */
export function ArtifactsButton(props: ButtonProps) {
  return <ChatDocButton {...props} />;
}
