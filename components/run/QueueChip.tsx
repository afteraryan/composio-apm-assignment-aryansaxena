import { Mark } from "./RunIcons";

/** Shown below the stage strip while a run waits for a free slot. Not a link or a button. */
export function QueueChip({ ahead }: { ahead: number }) {
  const sentence = ahead === 0 ? "In queue. This guide is next." : `In queue. ${ahead} ${ahead === 1 ? "guide is" : "guides are"} ahead of this one.`;
  return (
    <div className="rp-queue" role="status" aria-live="polite">
      <span className="sr-only">{sentence}</span>
      <span aria-hidden="true" style={{ display: "contents" }}>
        <Mark state="live" />
        <span className="lb">In queue</span>
        <span>{ahead === 0 ? "Next" : `${ahead} ahead`}</span>
      </span>
    </div>
  );
}
