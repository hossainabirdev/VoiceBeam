import React from 'react';

export const VoiceBeamMark: React.FC<{ className?: string }> = ({
  className = 'w-6 h-6',
}) => (
  <img
    src="/pwa-192x192.png"
    alt=""
    aria-hidden="true"
    draggable={false}
    className={`${className} rounded-[22%] object-cover select-none`}
  />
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
