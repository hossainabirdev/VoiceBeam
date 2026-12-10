import React from 'react';

export const VoiceBeamMark: React.FC<{ className?: string }> = ({
  className = 'w-6 h-6',
}) => (
  <svg
    viewBox="0 0 32 32"
    fill="none"
    xmlns="http://www.w3.org/2000/svg"
    className={className}
    aria-hidden="true"
  >
    <rect
      x="1.5"
      y="1.5"
      width="29"
      height="29"
      rx="9"
      fill="#18181b"
      stroke="#27272a"
      strokeWidth="1.5"
    />
    <path
      d="M9.5 11.5C7.6 13.9 7.6 18.1 9.5 20.5"
      stroke="#f97316"
      strokeWidth="2"
      strokeLinecap="round"
      opacity="0.7"
    />
    <path
      d="M22.5 11.5C24.4 13.9 24.4 18.1 22.5 20.5"
      stroke="#f97316"
      strokeWidth="2"
      strokeLinecap="round"
      opacity="0.7"
    />
    <path
      d="M12.5 13.5C11.4 15 11.4 17 12.5 18.5"
      stroke="#fb923c"
      strokeWidth="2"
      strokeLinecap="round"
    />
    <path
      d="M19.5 13.5C20.6 15 20.6 17 19.5 18.5"
      stroke="#fb923c"
      strokeWidth="2"
      strokeLinecap="round"
    />
    <circle cx="16" cy="16" r="2.75" fill="#f97316" />
  </svg>
);

const METER_WEIGHTS = [0.42, 0.65, 0.88, 1.0, 0.78, 0.94, 0.84, 0.98, 0.72, 0.9, 0.6, 0.4];

export const AcousticMeter: React.FC<{
  level: number;
  active: boolean;
}> = ({ level, active }) => {
  const clamped = Math.max(0.08, Math.min(1, level));

  return (
    <div
      className="flex items-center justify-center gap-1 h-6"
      aria-hidden="true"
    >
      {METER_WEIGHTS.map((weight, idx) => {
        const scale = active
          ? Math.max(0.18, Math.min(1, 0.16 + clamped * weight * 1.15))
          : 0.16;
        return (
          <span
            key={idx}
            className={`w-1 h-full rounded-full origin-center transition-transform duration-75 ${
              active ? 'bg-orange-500 dark:bg-orange-400' : 'bg-zinc-300 dark:bg-zinc-700'
            }`}
            style={{ transform: `scaleY(${scale.toFixed(2)})` }}
          />
        );
      })}
    </div>
  );
};
