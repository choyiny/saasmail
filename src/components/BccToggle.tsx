/**
 * The small "Bcc" link at the end of a composer's Cc row, Gmail-style. The
 * Bcc row stays hidden until it is pressed (or a draft brings BCC back),
 * so the common case keeps one row less of chrome.
 */
export default function BccToggle({
  onClick,
  testId,
}: {
  onClick: () => void;
  testId?: string;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      data-testid={testId}
      aria-label="Add Bcc recipients"
      className="shrink-0 rounded px-1.5 py-1 text-xs font-medium text-text-secondary transition-colors hover:bg-bg-muted hover:text-text-primary"
    >
      Bcc
    </button>
  );
}
