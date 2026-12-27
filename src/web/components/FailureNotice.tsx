import type { RestartInfo } from "@shared/types";
import type { RequestFailure } from "../utils/asyncState";
import { Button } from "./Button";

interface FailureNoticeProps {
  /** What failed, as a sentence. */
  title: string;
  error: RequestFailure;
  restart: RestartInfo;
  retryLabel: string;
  retrying: boolean;
  onRetry: () => void;
}

/** A request that failed while the review is on screen. No dismiss button: the
 *  review may be only in this tab, so it stays until a request succeeds. */
export default function FailureNotice({
  title,
  error,
  restart,
  retryLabel,
  retrying,
  onRetry,
}: FailureNoticeProps) {
  return (
    <div
      role="alert"
      className="flex max-sm:flex-col items-start gap-x-4 gap-y-2 px-3 py-2 bg-panel border-b border-hair flex-shrink-0 text-xs text-muted"
    >
      <div className="flex-1 min-w-0 max-sm:w-full space-y-1.5">
        <p className="text-text">
          <span className="font-medium text-danger">{title}</span> Your changes are still in this
          tab: don't reload it.
        </p>
        {error.unreachable ? (
          <>
            <p className="wrap-anywhere">
              The server is not answering. Restart it from{" "}
              <span className="text-text select-all">{restart.cwd}</span> with this command, then
              retry:
            </p>
            <code className="block px-2 py-1.5 bg-track rounded-md font-mono text-text whitespace-pre-wrap wrap-anywhere select-all">
              {restart.command}
            </code>
          </>
        ) : (
          <p className="wrap-anywhere">{error.message}</p>
        )}
      </div>
      <Button onClick={onRetry} disabled={retrying}>
        {retryLabel}
      </Button>
    </div>
  );
}
