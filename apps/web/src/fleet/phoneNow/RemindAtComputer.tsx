import { BellRingIcon, MonitorIcon, XIcon } from "lucide-react";
import { useState } from "react";

import { Button } from "~/components/ui/button";
import { toastManager } from "~/components/ui/toast";

import { clearReminder, type ReminderInput, saveReminder } from "../needs/needsData";
import { refreshPhoneNow, usePhoneNow } from "./phoneNowData";
import { failToast } from "./phoneParts";
import { settle } from "../settle";

/**
 * Fleet fork (#8 stage B): "Remind me at my computer" on something the phone can't do (a check
 * that needs the app, a need raised for a computer). Saved on the hub; it shows in "At your
 * computer" on the web's Now and the desktop's Needs you until it's done or cleared here.
 */
export function RemindAtComputer(props: { readonly reminder: ReminderInput }) {
  const phone = usePhoneNow();
  const [busy, setBusy] = useState(false);
  const set = (phone.reminders ?? []).some((entry) => entry.key === props.reminder.key);
  const change = async (on: boolean) => {
    setBusy(true);
    await settle(
      async () => {
        try {
          await (on ? saveReminder(props.reminder) : clearReminder(props.reminder.key));
          await refreshPhoneNow();
          if (on)
            toastManager.add({
              type: "success",
              title: "Reminder saved",
              description: "It waits under At your computer on Now.",
            });
        } catch (error) {
          failToast(error);
        }
      },
      () => {
        setBusy(false);
      },
    );
  };
  if (set)
    return (
      <div className="flex min-h-11 items-center gap-2 rounded-lg border border-dashed bg-muted/40 ps-3 pe-1 text-sm">
        <BellRingIcon aria-hidden className="size-4 shrink-0 text-muted-foreground" />
        <span className="flex-1">Reminder set for your computer</span>
        <Button
          size="lg"
          variant="ghost"
          className="h-11"
          disabled={busy}
          onClick={() => void change(false)}
        >
          <XIcon /> Clear
        </Button>
      </div>
    );
  return (
    <Button
      size="xl"
      variant="outline"
      className="w-full"
      disabled={busy}
      onClick={() => void change(true)}
    >
      <MonitorIcon /> Remind me at my computer
    </Button>
  );
}
