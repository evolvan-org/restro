'use client';

import dynamic from 'next/dynamic';
import { Component, type ReactNode, useEffect, useRef, useState } from 'react';

import { BG } from './tokens';
import { cx } from './ui';

// three.js + fiber need WebGL, so they load on the client after the page is interactive.
const RestaurantScene = dynamic(() => import('./RestaurantScene'), { ssr: false });

/**
 * Whether this browser can give three.js a usable WebGL2 context (three r163+ has no WebGL1 path).
 * False when hardware acceleration is off or the GPU is blocklisted, and also for software
 * rendering (`failIfMajorPerformanceCaveat`), where this decorative scene would only burn CPU.
 * Probing first keeps three from logging "A WebGL context could not be created" and R3F from
 * throwing.
 */
function canRenderWebGL(): boolean {
  try {
    const gl = document
      .createElement('canvas')
      .getContext('webgl2', { failIfMajorPerformanceCaveat: true });
    // Hand the probe context back now; browsers cap how many can be live at once.
    gl?.getExtension('WEBGL_lose_context')?.loseContext();
    return gl !== null;
  } catch {
    return false;
  }
}

/** The scene is decoration: if it throws anyway (context lost, shader failure), drop it silently. */
class SceneBoundary extends Component<{ children: ReactNode }, { failed: boolean }> {
  override state = { failed: false };

  static getDerivedStateFromError(): { failed: boolean } {
    return { failed: true };
  }

  override render(): ReactNode {
    return this.state.failed ? null : this.props.children;
  }
}

/**
 * The masked 3D restaurant behind the right half of the hero (full width and faded on smaller
 * screens). Decorative, so without WebGL the hero shows its plain background instead. Rendering
 * pauses while the hero is scrolled out of view.
 */
export default function HeroStage() {
  const ref = useRef<HTMLDivElement>(null);
  const [visible, setVisible] = useState(true);
  const [webgl, setWebgl] = useState(false);
  const [ready, setReady] = useState(false);

  useEffect(() => {
    setWebgl(canRenderWebGL());
  }, []);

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
      className="absolute bottom-[150px] left-[40%] right-0 top-[110px] -z-[2] max-[1100px]:left-0 max-[1100px]:opacity-35 max-[640px]:hidden"
      style={{
        maskImage: BG.stageMask,
        WebkitMaskImage: BG.stageMask,
        maskComposite: 'intersect',
        WebkitMaskComposite: 'source-in',
      }}
    >
      {webgl && (
        // Fades in once the scene has drawn its first frame, so it eases in behind the hero text
        // instead of popping in whenever three.js finishes loading. Opacity only: R3F sizes the
        // canvas from getBoundingClientRect, which a scale animation would throw off.
        <div
          className={cx(
            'size-full transition-opacity duration-[2200ms] ease-in-out',
            ready ? 'opacity-100' : 'opacity-0',
          )}
        >
          <SceneBoundary>
            <RestaurantScene active={visible} onReady={() => setReady(true)} />
          </SceneBoundary>
        </div>
      )}
    </div>
  );
}
