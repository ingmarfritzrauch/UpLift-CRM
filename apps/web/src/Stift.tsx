/** Stift-Symbol zum Bearbeiten (ersetzt den Text-Knopf „Bearbeiten“). */
export function StiftKnopf({ onClick }: { onClick: () => void }) {
  return (
    <button type="button" className="stift" onClick={onClick} aria-label="Bearbeiten" title="Bearbeiten">
      <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 20h4L19 9l-4-4L4 16z" /><path d="M13 7l4 4" /></svg>
    </button>
  );
}
