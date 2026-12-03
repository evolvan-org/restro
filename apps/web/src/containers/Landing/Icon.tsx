import type { CSSProperties } from 'react';

import { ICON, type IconName } from './content';

/** Decorative stroke icon from the landing's icon set (hidden from assistive tech). */
export default function Icon({
  name,
  size = 16,
  className,
  style,
}: {
  name: IconName;
  size?: number;
  className?: string;
  style?: CSSProperties;
}) {
  return (
    <svg
      className={`inline-block flex-none fill-none stroke-current stroke-2 [stroke-linecap:round] [stroke-linejoin:round] ${className ?? ''}`}
      viewBox="0 0 24 24"
      aria-hidden="true"
      style={{ width: size, height: size, ...style }}
    >
      <path d={ICON[name]} />
    </svg>
  );
}
