import { cn } from "~/lib/utils";

import { NEED_TYPE_LABEL, type NeedType } from "./needsData";

/** Fleet fork (flag 87d92b07bf36): the grey tag naming a Needs you row's type. */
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
