import { cn } from "~/lib/utils";

import { NEED_TYPE_LABEL, type NeedType } from "./needsData";

/** Fleet fork: the grey tag naming a Needs you row's type. */
export function NeedTypeBadge(props: { readonly type: NeedType; readonly className?: string }) {
  return (
    <span
      data-need-type={props.type}
      className={cn(
        "shrink-0 rounded-full bg-muted px-1.5 text-2xs leading-4 font-medium text-muted-foreground",
        props.className,
      )}
    >
      {NEED_TYPE_LABEL[props.type]}
    </span>
  );
}

/** The agent's why and recommendation under an ask, when it gave them. */
export function NeedWhyRec(props: {
  readonly why?: string | undefined;
  readonly rec?: string | undefined;
}) {
  if (!props.why && !props.rec) return null;
  return (
    <span className="flex flex-col text-xs leading-snug text-muted-foreground">
      {props.why ? <span>Why: {props.why}</span> : null}
      {props.rec ? <span>Recommended: {props.rec}</span> : null}
    </span>
  );
}

/**
 * Entry rules: what each choice does, what the answer changes, and the other chats that asked the
 * same question (one answer goes to all). Nothing when the hub sent none of them.
 */
export function NeedChoices(props: {
  readonly choices?:
    | ReadonlyArray<{ readonly label: string; readonly does?: string | undefined }>
    | undefined;
  readonly changes?: string | undefined;
  readonly alsoFrom?:
    | ReadonlyArray<{
        readonly id: string;
        readonly chat?: string | null | undefined;
        readonly agent?: string | null | undefined;
      }>
    | undefined;
}) {
  const choices = (props.choices ?? []).filter((choice) => choice.does);
  const twins = props.alsoFrom ?? [];
  if (choices.length === 0 && !props.changes && twins.length === 0) return null;
  return (
    <span
      data-entry-rules
      className="flex flex-col gap-0.5 text-xs leading-snug text-muted-foreground"
    >
      {props.changes ? <span>Changes: {props.changes}</span> : null}
      {choices.map((choice) => (
        <span key={choice.label}>
          <span className="font-medium text-foreground">{choice.label}</span>: {choice.does}
        </span>
      ))}
      {twins.length > 0 ? (
        <span>
          Also asked by {twins.map((twin) => twin.agent ?? twin.chat ?? "another chat").join(", ")};
          your answer goes to each.
        </span>
      ) : null}
    </span>
  );
}

/** Every item a press of Deploy ships, in full: nothing goes out that this list didn't show. */
export function NeedRelease(props: {
  readonly release?:
    | {
        readonly items: ReadonlyArray<{ readonly number: number; readonly title: string }>;
      }
    | undefined;
}) {
  if (!props.release) return null;
  return (
    <ul aria-label="What ships" className="flex flex-col gap-0.5 text-sm leading-snug">
      {props.release.items.map((item) => (
        <li key={item.number}>
          #{item.number} {item.title}
        </li>
      ))}
    </ul>
  );
}
