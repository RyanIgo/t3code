// The Do form (Board contract, 2026-11-28): the fields a to-do for Rigo must carry.

export const ONLY_YOU = ["sign-in", "phone", "person", "judgement"];

/**
 * The Do form's three gates, as far as a form can check them: self-contained (why, what it
 * unblocks, steps that each say where and when it's done), truly his (why only he can), current
 * (on an item). Returns what's missing, in words an agent can act on.
 */
export function doFormProblems(line) {
  const problems = [];
  if (!line.why) problems.push('add "why" (one sentence: why it matters now)');
  if (!line.unblocks) problems.push('add "unblocks" (what finishing it lets happen)');
  if (!ONLY_YOU.includes(line.onlyYou))
    problems.push(
      `add "onlyYou": one of ${ONLY_YOU.join(", ")} (no agent can do it). If an agent could, it isn't his to-do.`,
    );
  if (!line.itemUrl)
    problems.push('add "item" (the repo#n it belongs to, so it drops off when that ships)');
  if (!line.minutes) problems.push('add "minutes" (about how long it takes him)');
  if (/\b(test sheet|re-?test)\b/i.test(line.text))
    problems.push(
      'a test is not a to-do: publish a hub test sheet and hand it over with next "Rigo: test …"',
    );
  const steps = line.steps ?? [];
  if (steps.length === 0)
    problems.push('add "steps": [{ "text", "goTo": "<https link>", "doneWhen" }], one per action');
  const texts = new Set();
  steps.forEach((step, index) => {
    const n = index + 1;
    if (!step.text) problems.push(`step ${n} needs "text"`);
    if (texts.has(step.text)) problems.push(`step ${n} repeats an earlier step`);
    texts.add(step.text);
    if (!step.doneWhen) problems.push(`step ${n} needs "doneWhen" (what he sees when it worked)`);
    // Links always (Board contract): every step says where it happens.
    if (!step.goTo || !/^(https?:\/\/|mailto:|tel:|msteams:)/.test(step.goTo))
      problems.push(`step ${n} needs "goTo": the link it happens at (https, mailto: or tel:)`);
    if (/\b(one-?time code|verification code|2fa code|otp)\b/i.test(step.text ?? ""))
      problems.push(
        `step ${n} asks him to pass on a one-time code: agents can't use one in time; find another way`,
      );
    if (/^\s*wait (for|until)\b/i.test(step.text ?? ""))
      problems.push(
        `step ${n} is waiting, not doing: leave it off and bring the to-do back when it's ready`,
      );
    if (step.goTo && /github\.com\/[^/]+\/[^/]+\/issues\//.test(step.goTo))
      problems.push(
        `step ${n} links a GitHub issue: issues are for agents; link the page he acts on`,
      );
    if (step.goTo && /claude\.ai\//.test(step.goTo))
      problems.push(`step ${n} links a claude.ai page: publish it on the hub (t3-artifacts)`);
  });

  return problems;
}
