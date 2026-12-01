'use client';

import dynamic from 'next/dynamic';
import { useEffect, useRef, useState } from 'react';

import { BG } from './tokens';

// three.js + fiber need WebGL, so they load on the client after the page is interactive.
const RestaurantScene = dynamic(() => import('./RestaurantScene'), { ssr: false });

/**
 * The masked 3D restaurant behind the right half of the hero (full width and faded on smaller
 * screens). Decorative. Rendering pauses while the hero is scrolled out of view.
 */
export default function HeroStage() {
  const ref = useRef<HTMLDivElement>(null);
  const [visible, setVisible] = useState(true);

  useEffect(() => {
    const el = ref.current;
    if (!el || typeof IntersectionObserver === 'undefined') return;
    const io = new IntersectionObserver((entries) =>
      setVisible(entries[0]?.isIntersecting ?? true),
    );
    io.observe(el);
    return () => io.disconnect();
  }, []);

  return (
    <div
      ref={ref}
      aria-hidden="true"
      className="absolute bottom-[150px] left-[40%] right-0 top-[110px] -z-[2] max-[1100px]:left-0 max-[1100px]:opacity-35"
      style={{
        maskImage: BG.stageMask,
        WebkitMaskImage: BG.stageMask,
        maskComposite: 'intersect',
        WebkitMaskComposite: 'source-in',
      }}
    >
      <RestaurantScene active={visible} />
    </div>
  );
}
