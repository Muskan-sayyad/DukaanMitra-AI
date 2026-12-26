import React from 'react';

interface StatCardProps {
  label: string;
  value: string;
  subtitle?: string;
  icon: React.ReactNode;
  tone?: 'emerald' | 'saffron' | 'amber' | 'slate';
  onClick?: () => void;
}

const TONE_CLASSES: Record<NonNullable<StatCardProps['tone']>, { iconBg: string; ring: string }> = {
  emerald: { iconBg: 'bg-[#e6f2ef] text-[#0f5f51]', ring: 'hover:border-[#0f5f51]/40' },
  saffron: { iconBg: 'bg-[#fff2e8] text-[#ea580c]', ring: 'hover:border-[#ea580c]/40' },
  amber: { iconBg: 'bg-[#fef6e4] text-[#b45309]', ring: 'hover:border-[#d97706]/40' },
  slate: { iconBg: 'bg-[#eef0ee] text-[#3a4742]', ring: 'hover:border-[#5a6761]/40' },
};

export const StatCard: React.FC<StatCardProps> = ({
  label,
  value,
  subtitle,
  icon,
  tone = 'emerald',
  onClick,
}) => {
  const cls = TONE_CLASSES[tone];
  const baseClass =
    'flex flex-col gap-3 rounded-2xl border border-[#e4e1d8] bg-white p-4 shadow-[0_1px_2px_rgba(16,24,20,0.03)] transition sm:p-5';

  const content = (
    <>
      <div className="flex items-start justify-between gap-2">
        <span className="text-xs font-semibold uppercase tracking-wide text-[#5a6761]">
          {label}
        </span>
        <div className={`flex h-9 w-9 shrink-0 items-center justify-center rounded-xl ${cls.iconBg}`}>
          {icon}
        </div>
      </div>
      <div>
        <div className="text-2xl font-extrabold tracking-tight text-[#18221e] sm:text-[26px]">
          {value}
        </div>
        {subtitle && <p className="mt-1 text-xs font-medium text-[#5a6761]">{subtitle}</p>}
      </div>
    </>
  );

  if (onClick) {
    return (
      <button
        type="button"
        onClick={onClick}
        className={`${baseClass} ${cls.ring} w-full cursor-pointer text-left hover:shadow-sm`}
      >
        {content}
      </button>
    );
  }

  return <div className={baseClass}>{content}</div>;
};
