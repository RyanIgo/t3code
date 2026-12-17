import { useReleaseFlag } from "../releaseFlags";
import { Linked } from "./LinkedText";
import type { AgentFinding, FindingState } from "./workItems";

/** Auditor findings go to the agent they're about, shown on its chat, never on Rigo's list. */
const FINDINGS_FLAG = "72ae20d850af";
const NONE: ReadonlyArray<AgentFinding> = [];

/** The findings to show here; none while the flag is off. */
export function useAgentFindings(
  findings: ReadonlyArray<AgentFinding> | undefined,
): ReadonlyArray<AgentFinding> {
  return useReleaseFlag(FINDINGS_FLAG) ? (findings ?? NONE) : NONE;
}

/** The Agent asks row's line about them. */
export const findingsLine = (findings: ReadonlyArray<AgentFinding>): string =>
  `${findings.length} finding${findings.length === 1 ? "" : "s"} with the agent`;

const SEVERITY: Record<string, string> = {
  "contract-break": "Contract break",
  "false-claim": "False claim",
  "unkept-promise": "Unkept promise",
  drift: "Rule drift",
  note: "Note",
};
const STATE: Record<FindingState, string> = {
  "with-agent": "The agent hasn't answered yet",
  "sent-back": "The auditor sent it back to the agent",
  answered: "Answered; the auditor re-checks it",
};

/** What the auditor found about this chat and where each stands. Nothing here waits on Rigo. */
export function AgentFindings(props: { readonly findings: ReadonlyArray<AgentFinding> }) {
  if (props.findings.length === 0) return null;
  return (
    <section>
      <h3 className="mb-1.5 text-2xs font-semibold tracking-wide text-muted-foreground uppercase">
        Auditor findings, with the agent
      </h3>
      <ul className="flex max-w-2xl flex-col gap-1.5">
        {props.findings.map((finding) => (
          <li key={finding.id} className="min-w-0 rounded-lg border px-3 py-2 wrap-anywhere">
            <div className="text-xs text-muted-foreground">
              {SEVERITY[finding.severity] ?? finding.severity} · {STATE[finding.state]}
            </div>
            <Linked text={finding.claim} />
            {finding.reply ? (
              <div className="mt-1 text-xs">
                {finding.reply.outcome === "fixed" ? "Fixed: " : "Disputed: "}
                <Linked text={finding.reply.text} />
              </div>
            ) : finding.sentBack ? (
              <div className="mt-1 text-xs">
                Auditor: <Linked text={finding.sentBack} />
              </div>
            ) : null}
            <details className="mt-1 text-xs text-muted-foreground">
              <summary className="cursor-pointer">Evidence</summary>
              <pre className="mt-1 font-mono whitespace-pre-wrap">{finding.evidence}</pre>
            </details>
          </li>
        ))}
      </ul>
    </section>
  );
}
