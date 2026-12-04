import React, { Suspense, useState } from 'react';
import { isAutobattlerPreviewSearch, isAutobattlerStudioSearch } from './presentation/autobattler/previewRoute';
import ExpeditionMenu from './presentation/autobattler/play/ExpeditionMenu';

const Preview = React.lazy(() => import('./presentation/autobattler/AutobattlerPreview'));
const Studio = React.lazy(() => import('./presentation/autobattler/studio/ABStudio'));
const Expedition = React.lazy(() => import('./presentation/autobattler/play/Demo'));
// Only dedicated Vite dev servers used by historical browser tests can mount
// this code. Production builds eliminate the condition and the import.
const LegacyFPS = import.meta.env.DEV && import.meta.env.MODE === 'legacy-fps-qa'
  ? React.lazy(() => import('./LegacyFPSApp'))
  : undefined;

export default function App() {
  const [expedition, setExpedition] = useState(false);
  const search = typeof window !== 'undefined' ? window.location.search : '';
  if (isAutobattlerPreviewSearch(search)) {
    return <Suspense fallback={<main className="ab-shell" aria-live="polite">Preparing fixture preview…</main>}><Preview /></Suspense>;
  }
  if (isAutobattlerStudioSearch(search)) {
    return <Suspense fallback={<main className="ab-shell" aria-live="polite">Preparing Development Studio…</main>}><Studio /></Suspense>;
  }
  if (expedition) {
    return <Suspense fallback={<main aria-live="polite">Entering the labyrinth…</main>}><Expedition onExit={() => setExpedition(false)}/></Suspense>;
  }
  if (LegacyFPS) {
    return <Suspense fallback={<main aria-live="polite">Preparing historical test fixture…</main>}><LegacyFPS onDemo={() => setExpedition(true)} /></Suspense>;
  }
  return <ExpeditionMenu onStart={() => setExpedition(true)} />;
}
