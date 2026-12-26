// Rigo reads asks as a manager. A terminal command or a file path belongs only in the
// steps of a setup checklist that also says why an agent can't run it.

const COMMAND = [
  [/&&|\|\|/, "a chained command (&&)"],
  [/(^|\s)\$\s+\S/, "a shell prompt ($ …)"],
  [/`[^`\n]+`/, "a backticked command"],
  [/~\//, "a home-folder path (~/…)"],
  [/(^|[\s"'(])\/(home|etc|usr|var|opt|tmp|root|mnt|srv)\//, "a file path"],
  [/\b[A-Za-z]:\\/, "a Windows path"],
  [/(^|[\s/])\.ssh\b/, "an SSH folder"],
  [/\bssh-(ed25519|rsa|dss)\b|-----BEGIN /, "a key"],
  [
    /\b(sudo|mkdir|chmod|chown|ssh-keygen|ssh-copy-id|wget|curl|npm|npx|pnpm|apt-get|apt|brew|pip3?|systemctl|doppler|wsl)\s+[-\w./~]/,
    "a terminal command",
  ],
  [/(^|\s)--[a-z][a-z-]{2,}\b/, "a command-line option (--…)"],
];

/** What looks like a terminal command or path in `text`, or null. */
export function commandIn(text) {
  const said = String(text ?? "");
  for (const [pattern, what] of COMMAND) {
    const match = pattern.exec(said);
    if (match) return { what, sample: match[0].trim().slice(0, 40) };
  }
  return null;
}

const choiceTexts = (body) => [
  ...(Array.isArray(body?.options) ? body.options : []),
  ...(Array.isArray(body?.choices)
    ? body.choices.flatMap((c) => (typeof c === "string" ? [c] : [c?.label, c?.does]))
    : []),
];

/**
 * With the flag on: why this ask isn't plain language, or null. Checks the question, its choices,
 * why, recommendation, what it changes and background; steps may carry commands only with
 * `agentCant` (why an agent can't do them).
 */
export function plainAskGap(body) {
  const said = [
    ["The question", [body?.text]],
    ["A choice", choiceTexts(body)],
    ["--why", [body?.why]],
    ["--rec", [body?.rec]],
    ["--changes", [body?.changes]],
    ["--background", Array.isArray(body?.background) ? body.background : [body?.background]],
  ];
  for (const [where, texts] of said) {
    for (const text of texts) {
      const found = commandIn(text);
      if (found)
        return `${where} has ${found.what} ("${found.sample}"). Ask in plain words what Rigo decides; an agent runs commands. If only he can run it, put it in --steps of a setup checklist with --agent-cant "<why an agent can't do it>".`;
    }
  }
  const steps = Array.isArray(body?.steps) ? body.steps : [];
  const commanded = steps.find((step) => commandIn(step?.text));
  const agentCant = String(body?.agentCant ?? "").trim();
  if (commanded && !agentCant)
    return `A step has ${commandIn(commanded.text).what}: say why an agent can't do it with --agent-cant "<why>" (e.g. "it needs your password on your own machine"), or do it yourself.`;
  if (commanded && commandIn(agentCant))
    return "--agent-cant says why in plain words, without commands.";
  return null;
}

/** Whether this write files an ask Rigo reads (question, approval, block, rewrite). */
export function isAskWrite(body) {
  if (body?.type === "info") return false;
  if (body?.op === "ask-general") return body.fromChat !== true;
  if (body?.op === "reask") return true;
  if (body?.op === "comment") return body.kind === "question";
  if (body?.op === "block") return body.clear !== true;
  return false;
}
