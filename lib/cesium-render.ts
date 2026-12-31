/**
 * Sharp rendering for Cesium viewers on big and high scaling screens.
 *
 * By default Cesium draws at the browser's CSS pixel size and lets the
 * browser stretch it, so with Windows display scaling or a 4K TV every line
 * looks soft. This draws at the screen's real pixel count instead, turns on
 * multisample anti-aliasing where WebGL 2 allows it, and loads slightly finer
 * imagery tiles. To keep big screens smooth it never draws more than about a
 * 4K frame; past that it scales down evenly.
 */
const MAX_PIXELS = 3840 * 2160;

export function applySharpRendering(viewer: any, Cesium: any): () => void {
  const scene = viewer.scene;
  viewer.useBrowserRecommendedResolution = false;

  const update = () => {
    if (viewer.isDestroyed()) return;
    const dpr = window.devicePixelRatio || 1;
    const w = viewer.canvas.clientWidth || window.innerWidth;
    const h = viewer.canvas.clientHeight || window.innerHeight;
    const pixels = w * h * dpr * dpr;
    viewer.resolutionScale = pixels > MAX_PIXELS ? Math.sqrt(MAX_PIXELS / pixels) : 1;
  };
  update();

  if (scene.msaaSupported) {
    scene.msaaSamples = 4;
    if (scene.postProcessStages?.fxaa) scene.postProcessStages.fxaa.enabled = false;
  } else if (scene.postProcessStages?.fxaa) {
    scene.postProcessStages.fxaa.enabled = true;
  }
  // Default is 2; lower means sharper imagery and terrain tiles at each zoom
  scene.globe.maximumScreenSpaceError = 1.5;

  // devicePixelRatio changes when the window moves to another screen or the zoom changes
  window.addEventListener('resize', update);
  const ro = typeof ResizeObserver !== 'undefined' ? new ResizeObserver(update) : null;
  ro?.observe(viewer.container);
  void Cesium;
  return () => {
    window.removeEventListener('resize', update);
    ro?.disconnect();
  };
}
