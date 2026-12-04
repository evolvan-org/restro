/** Restro brand mark (rounded square + cloche), drawn in the Espresso palette. */
export default function BrandMark({ className }: { className?: string }) {
  return (
    <svg viewBox="0 0 512 512" aria-hidden="true" className={className ?? 'size-8'}>
      <rect width="512" height="512" rx="112" fill="var(--ember)" />
      <circle cx="256" cy="150" r="22" fill="var(--cream)" />
      <path d="M108 340a148 148 0 0 1 296 0Z" fill="var(--cream)" />
      <path
        d="M158 300a100 100 0 0 1 56-80"
        fill="none"
        stroke="var(--ember)"
        strokeWidth="14"
        strokeLinecap="round"
        opacity=".55"
      />
      <rect x="84" y="360" width="344" height="30" rx="15" fill="var(--cream)" />
    </svg>
  );
}
