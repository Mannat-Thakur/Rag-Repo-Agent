import { ErrorMessage } from "@/components/ui/ErrorMessage";

export function OfflineNotice() {
  return (
    <ErrorMessage
      id="offline"
      message="Footnote is not answering right now. This page keeps trying, so you can leave it open."
    />
  );
}
