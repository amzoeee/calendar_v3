import { PHONE_ICON_BUTTON } from './phoneIconButton';

/** A calendar page showing today's date, as in Google Calendar. */
export default function PhoneTodayButton({ today, onClick }: { today: string; onClick: () => void }) {
  return (
    <button type="button" onClick={onClick} aria-label="Today" className={PHONE_ICON_BUTTON}>
      <svg
        viewBox="0 0 24 24"
        className="h-5.5 w-5.5"
        fill="none"
        stroke="currentColor"
        strokeWidth="1.9"
        strokeLinecap="round"
        strokeLinejoin="round"
        aria-hidden="true"
      >
        <path d="M5 4h14a2 2 0 0 1 2 2v13a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V6a2 2 0 0 1 2-2zM8 2v3M16 2v3" />
        <text x="12" y="16.6" textAnchor="middle" fontSize="9.5" fontWeight="600" fill="currentColor" stroke="none">
          {Number(today.slice(8))}
        </text>
      </svg>
    </button>
  );
}
