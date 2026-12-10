import {
  BugIcon,
  FlameIcon,
  FlaskConicalIcon,
  type LucideIcon,
  MessageCircleQuestionMarkIcon,
  OctagonAlertIcon,
  RocketIcon,
  ShieldCheckIcon,
  TicketIcon,
} from "lucide-react";

import type { Need } from "../needs/needsData";
import type { UrgentRow } from "../phoneNow/phoneNowData";

/**
 * Fleet fork (Work Item #12): every row Rigo sees (For you on the desktop, Now on the phone, a
 * repo's tickets) carries one type, drawn the same everywhere: a label, an icon and a tone.
 */
export type RowType =
  | "hotfix"
  | "approval"
  | "question"
  | "stuck"
  | "issue"
  | "deploy"
  | "deployed"
  | "test"
  | "ticket";

export type RowTone = "red" | "amber" | "purple" | "blue" | "muted";

export interface RowTypeLook {
  readonly label: string;
  readonly icon: LucideIcon;
  readonly tone: RowTone;
}

export const ROW_TYPES: Record<RowType, RowTypeLook> = {
  hotfix: { label: "Hot fix", icon: FlameIcon, tone: "red" },
  approval: { label: "Approval", icon: ShieldCheckIcon, tone: "amber" },
  question: { label: "Question", icon: MessageCircleQuestionMarkIcon, tone: "purple" },
  stuck: { label: "Stuck", icon: OctagonAlertIcon, tone: "red" },
  issue: { label: "Issue", icon: BugIcon, tone: "amber" },
  deploy: { label: "Deploy", icon: RocketIcon, tone: "red" },
  deployed: { label: "Deployed", icon: RocketIcon, tone: "blue" },
  test: { label: "Ready to test", icon: FlaskConicalIcon, tone: "blue" },
  ticket: { label: "Ticket", icon: TicketIcon, tone: "muted" },
};

/** A raised need's type: a failed deploy, a deploy that went live (#84), else its kind. */
export const needType = (need: Pick<Need, "kind" | "deploy" | "deployed">): RowType =>
  need.deploy !== undefined ? "deploy" : need.deployed !== undefined ? "deployed" : need.kind;

/** An Urgent / For-you row's type. */
export function urgentRowType(row: UrgentRow): RowType {
  switch (row.kind) {
    case "need":
      return needType(row.need);
    case "asks":
      return "question";
    case "chat":
      return row.reason;
    case "hotfix":
      return "hotfix";
  }
}

/** A repo ticket's type: hot fixes, questions and issues keep theirs; requests and the rest are Tickets. */
export function ticketType(type: string | undefined): RowType {
  if (type === "hotfix" || type === "question" || type === "issue") return type;
  return "ticket";
}
