import React from 'react';

interface ToggleSwitchProps {
  checked: boolean;
  onClick?: () => void;
  disabled?: boolean;
  ariaLabel: string;
  /** 'orange' for app settings, 'emerald' for granted permissions. */
  tone?: 'orange' | 'emerald';
  /** Larger switch for the permission wizard's main action. */
  size?: 'md' | 'lg';
}

/**
 * On/off toggle-switch icon button. Replaces Enable/Disable text buttons:
 * the switch position shows the state, tapping runs the same action the
 * old text button ran.
 */
export const ToggleSwitch: React.FC<ToggleSwitchProps> = ({
  checked,
  onClick,
  disabled = false,
  ariaLabel,
  tone = 'orange',
  size = 'md',
}) => {
  const trackOn = tone === 'emerald' ? 'bg-emerald-500' : 'bg-orange-500';
  const trackSize = size === 'lg' ? 'w-16 h-9' : 'w-12 h-7';
  const knobSize = size === 'lg' ? 'w-7 h-7' : 'w-5 h-5';
  const knobShift = size === 'lg' ? 'translate-x-7' : 'translate-x-5';

  return (
    <button
      type="button"
      role="switch"
      aria-checked={checked}
      aria-label={ariaLabel}
      disabled={disabled}
      onClick={onClick}
      className={`min-h-[40px] min-w-[56px] px-1 flex items-center justify-center shrink-0 rounded-full transition-all ${
        disabled ? 'opacity-50 cursor-default' : 'cursor-pointer active:scale-[0.97]'
      }`}
    >
      <span
        className={`${trackSize} rounded-full p-1 flex items-center transition-colors ${
          checked ? trackOn : 'bg-zinc-300 dark:bg-zinc-700'
        }`}
      >
        <span
          className={`${knobSize} rounded-full bg-white shadow transition-transform ${
            checked ? knobShift : 'translate-x-0'
          }`}
        />
      </span>
    </button>
  );
};
