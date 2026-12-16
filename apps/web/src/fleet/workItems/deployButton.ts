import { type Deploy, type DeployGate, deployHeldBack, openDeploy } from "./workItems";

/** What the Deploys view offers right now, and the plain words beside a button that can't be pressed. */
export interface DeployButtons {
  /** idle: the two Deploy buttons; next: Deploy next; queued: it goes next, with Undo; asked: waiting for the agent. */
  readonly kind: "idle" | "next" | "queued" | "asked";
  readonly open: Deploy | null;
  readonly queued: Deploy | null;
  readonly canPress: boolean;
  readonly canExpedite: boolean;
  readonly reason: string | null;
}

const list = (numbers: ReadonlyArray<number>) => {
  const names = numbers.map((n) => `#${n}`);
  return names.length > 1 ? `${names.slice(0, -1).join(", ")} and ${names.at(-1)}` : names[0];
};

/** Which items still need his Pass, or null when nothing holds the batch back. */
function heldReason(gate: DeployGate): string | null {
  if (!deployHeldBack(gate)) return null;
  const numbers = [...new Set([...gate.unpassed, ...gate.blockers])];
  return `${list(numbers)} still need${numbers.length === 1 ? "s" : ""} your Pass`;
}

export function deployButtons(input: {
  readonly deploys: ReadonlyArray<Deploy>;
  readonly gate: DeployGate;
  /** How many passed items wait to go out. */
  readonly waiting: number;
}): DeployButtons {
  const { gate } = input;
  const open = openDeploy(input.deploys);
  const queued = input.deploys.findLast((deploy) => deploy.status === "queued") ?? null;
  const base = { open, queued, canPress: false, canExpedite: false };
  if (queued) return { ...base, kind: "queued", reason: null };
  if (open?.status === "requested") {
    const canExpedite = open.urgency === "wait";
    return {
      ...base,
      kind: "asked",
      canExpedite,
      reason: canExpedite
        ? `Deploy #${open.number} is asked for: it starts when the agent is free`
        : `Deploy #${open.number} is asked for: it starts at the agent's next safe point`,
    };
  }
  const held = heldReason(gate);
  const something = gate.batch !== null || input.waiting > 0 || held !== null;
  return {
    ...base,
    kind: open ? "next" : "idle",
    canPress: something,
    reason: something ? held : open ? "Nothing else has passed yet" : "Nothing has passed yet",
  };
}
