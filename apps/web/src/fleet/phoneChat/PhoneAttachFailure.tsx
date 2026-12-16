import type { EnvironmentId } from "@t3tools/contracts";
import { useMessages } from "gt-react";

import { Button } from "~/components/ui/button";
import type {
  ComposerFileAttachment,
  ComposerImageAttachment,
  ComposerThreadTarget,
} from "~/composerDraftStore";
import { retryAttachmentUpload, useAttachmentUploadStore } from "~/lib/attachmentUploadQueue";
import { attachmentUploadFailureText } from "~/lib/attachmentUploadState";

export const PHONE_ATTACH_FLAG = "b708cd98811b";

/**
 * Fleet fork: the composer's tiles give a failed upload's reason in a hover tip, which a
 * phone never shows, and the closed composer has no tiles. This says it, with a retry.
 */
export function PhoneAttachFailure(props: {
  readonly attachments: ReadonlyArray<ComposerImageAttachment | ComposerFileAttachment>;
  readonly environmentId: EnvironmentId;
  readonly draftTarget: ComposerThreadTarget;
}) {
  const messages = useMessages();
  const uploads = useAttachmentUploadStore((state) => state.uploadsByImageId);
  const failed = props.attachments.flatMap((attachment) => {
    const upload = uploads[attachment.id];
    return upload?.status === "failed" && upload.environmentId === props.environmentId
      ? [{ attachment, reason: attachmentUploadFailureText(upload, messages) }]
      : [];
  });
  const first = failed[0];
  if (!first) return null;
  return (
    <div role="alert" className="flex items-center gap-2 px-3 pb-2 text-xs text-destructive">
      <span className="min-w-0 flex-1 break-words">
        {failed.length === 1
          ? `${first.attachment.name} didn't upload: ${first.reason}`
          : `${failed.length} files didn't upload: ${first.reason}`}
      </span>
      <Button
        type="button"
        variant="outline"
        size="sm"
        onPointerDown={(event) => event.preventDefault()}
        onClick={() => {
          for (const { attachment } of failed)
            retryAttachmentUpload({
              environmentId: props.environmentId,
              image: attachment,
              draftTarget: props.draftTarget,
            });
        }}
      >
        Try again
      </Button>
    </div>
  );
}
