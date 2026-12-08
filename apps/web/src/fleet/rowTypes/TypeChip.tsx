import { cn } from "~/lib/utils";

import { ROW_TYPES, type RowTone, type RowType } from "./rowTypes";

const TONE: Record<RowTone, string> = {
  red: "bg-destructive/12 text-destructive",
  amber: "bg-warning/15 text-warning-foreground",
  purple: "bg-guest/15 text-guest-foreground",
  blue: "bg-info/12 text-info-foreground",
  muted: "bg-muted text-muted-foreground",
};

/** Fleet fork (#12): a row's type, its icon and label in its tone. `label` overrides the text. */
export function TypeChip(props: {
  readonly type: RowType;
  readonly label?: string;
  readonly className?: string;
}) {
  const look = ROW_TYPES[props.type];
  const Icon = look.icon;
  return (
    <span
      className={cn(
        "inline-flex shrink-0 items-center gap-1 rounded-full px-1.5 py-px text-2xs font-semibold whitespace-nowrap",
        TONE[look.tone],
        props.className,
      )}
    >
      <Icon className="size-3" aria-hidden />
      {props.label ?? look.label}
    </span>
  );
}

/** Just the type's icon in a round badge, for rows that lead with an icon. */
export function TypeBadge(props: { readonly type: RowType; readonly className?: string }) {
  const look = ROW_TYPES[props.type];
  const Icon = look.icon;
  return (
    <span
      role="img"
      aria-label={look.label}
      className={cn(
        "flex size-6 shrink-0 items-center justify-center rounded-full",
        TONE[look.tone],
        props.className,
      )}
    >
      <Icon className="size-3.5" />
    </span>
  );
}
