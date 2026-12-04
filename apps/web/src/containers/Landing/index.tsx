import '@fontsource/inter/400.css';
import '@fontsource/inter/500.css';
import '@fontsource/inter/600.css';
import '@fontsource/inter/700.css';
import '@fontsource/inter/800.css';
import '@fontsource/noto-sans-devanagari/400.css';
import '@fontsource/noto-sans-devanagari/500.css';
import '@fontsource/noto-sans-devanagari/600.css';

import { MotionProvider } from './motion';
import AiAtWork from './sections/AiAtWork';
import { Cta, Offline, Platform } from './sections/Closing';
import FloorBoard from './sections/FloorBoard';
import { Hero, Marquee } from './sections/Hero';
import Questions from './sections/Questions';
import { LIGHT } from './tokens';

/**
 * Public marketing landing page (REST-100), built from the approved design "F · Final".
 * Styling is Tailwind (landing colours exposed as `*-rs-*` utilities in globals.css), animation is
 * Motion, and the hero's 3D dining room is React Three Fiber. Fonts are self-hosted (@fontsource).
 */
export default function Landing() {
  return (
    <MotionProvider>
      <div
        data-landing
        className="min-h-screen overflow-clip bg-rs-bg font-rs text-rs-fg antialiased [font-feature-settings:'cv11']"
        style={LIGHT}
      >
        <Hero />
        <Marquee />
        <main>
          <FloorBoard />
          <AiAtWork />
          <Questions />
          <Platform />
          <Offline />
        </main>
        <Cta />
      </div>
    </MotionProvider>
  );
}
