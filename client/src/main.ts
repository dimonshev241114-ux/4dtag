import { audio } from './audio/Audio';
import { initRapier } from '@4dtag/shared';
import { App } from './ui/App';

const canvas = document.getElementById('game') as HTMLCanvasElement;

// Rapier's WASM must be ready before any match can create a physics world.
// The menu is not shown until it is, so "Play" can never race the init.
initRapier().then(() => {
  const app = new App(canvas);
  // test/debug hook (used by the multi-session browser tests)
  (window as unknown as Record<string, unknown>).__4dtag = app;
  (window as unknown as Record<string, unknown>).__audio = audio;
}).catch((e) => {
  console.error(e);
  const ui = document.getElementById('ui');
  if (ui) ui.textContent = 'Failed to load the physics engine. Please reload the page.';
});
