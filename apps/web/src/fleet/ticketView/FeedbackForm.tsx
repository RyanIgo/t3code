import { useState } from "react";

import { Button } from "~/components/ui/button";
import { Textarea } from "~/components/ui/textarea";

import { failToast } from "../phoneNow/phoneParts";
import { FEEDBACK_SHORTS, type FeedbackShort } from "./waiting.logic";

/** Fleet fork: feedback on how something was asked: one tap sends it, with whatever note is typed. */
export function FeedbackForm(props: {
  readonly onSend: (short: FeedbackShort | null, note: string) => Promise<void>;
  readonly onCancel: () => void;
}) {
  const [note, setNote] = useState("");
  const [busy, setBusy] = useState(false);
  const send = (short: FeedbackShort | null) => {
    setBusy(true);
    void props
      .onSend(short, note)
      .catch(failToast)
      .finally(() => setBusy(false));
  };
  return (
    <section aria-label="Feedback" className="flex flex-col gap-2">
      <Textarea
        aria-label="Feedback note"
        rows={2}
        value={note}
        placeholder="Add a note if you want, then tap what fits"
        onChange={(event) => setNote(event.target.value)}
      />
      <div className="flex flex-wrap items-center gap-1.5">
        {FEEDBACK_SHORTS.map((short) => (
          <Button
            key={short.label}
            size="sm"
            variant="outline"
            disabled={busy}
            onClick={() => send(short)}
          >
            {short.label}
          </Button>
        ))}
        <span className="flex-1" />
        <Button size="sm" variant="ghost" onClick={props.onCancel}>
          Cancel
        </Button>
        <Button size="sm" disabled={busy || note.trim() === ""} onClick={() => send(null)}>
          Send the note
        </Button>
      </div>
    </section>
  );
}
