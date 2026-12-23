import {
  createCachedReverseGeocoder,
  createNominatimReverseGeocoder,
} from '../../src/core/location';
import { GeoTagARSession } from '../../src/core/session';
import type { ARCategoryDefinition, ARIconDefinition, CaptureResult } from '../../src/core/types';
import { checkWebARCapabilities } from '../../src/adapters/web/capabilityCheck';
import { createWebCaptureDefaults, requestWebMotionPermissionsNow } from '../../src/adapters/web/index';

interface CatalogPayload {
  categories: ARCategoryDefinition[];
  icons: Array<Omit<ARIconDefinition, 'source'> & { url: string }>;
}

const ALL_SUBCATEGORIES = '__all__';
/** Matches CSS `#reticle { top: 45% }` — closer to optical center to cut off-axis focal error. */
const RETICLE_POINT = { x: 0.5, y: 0.45, space: 'normalized' as const };

const el = <T extends HTMLElement>(id: string): T => document.getElementById(id) as T;

async function main(): Promise<void> {
  const canvas = el<HTMLCanvasElement>('ar-canvas');
  const reticle = el('reticle');
  const reticleLabel = el('reticle-label');
  const trackStatus = el('track-status');
  const msgStatus = el('msg-status');
  const catSelect = el<HTMLSelectElement>('cat-select');
  const subSelect = el<HTMLSelectElement>('sub-select');
  const iconCount = el('icon-count');
  const iconStrip = el('icon-strip');
  const assetDrawer = el('asset-drawer');
  const btnStart = el<HTMLButtonElement>('btn-start');
  const btnStop = el<HTMLButtonElement>('btn-stop');
  const btnApply = el<HTMLButtonElement>('btn-apply');
  const btnMove = el<HTMLButtonElement>('btn-move');
  const btnRemove = el<HTMLButtonElement>('btn-remove');
  const btnCapture = el<HTMLButtonElement>('btn-capture');
  const btnAssets = el<HTMLButtonElement>('btn-assets');
  const btnDiag = el<HTMLButtonElement>('btn-diag');
  const btnCloseCapture = el<HTMLButtonElement>('btn-close-capture');
  const diagPanel = el('diag-panel');
  const captureBox = el('capture-box');
  const capturePreview = el<HTMLImageElement>('capture-preview');
  const captureMeta = el('capture-meta');

  const buildId =
    document.querySelector('meta[name="geotag-build"]')?.getAttribute('content') ?? 'dev';

  const caps = checkWebARCapabilities();
  if (!caps.supported) {
    msgStatus.textContent = `WebAR unsupported: ${caps.reason ?? 'Missing browser capability'}`;
  }

  const res = await fetch('/api/catalog');
  if (!res.ok) {
    msgStatus.textContent = `Failed to load catalog (${res.status})`;
    return;
  }
  const catalog = (await res.json()) as CatalogPayload;
  const icons: ARIconDefinition[] = catalog.icons.map((ic) => ({
    ...ic,
    source: { uri: ic.url },
  }));

  // Dynamic reverse geocoding via the test-harness proxy (keeps User-Agent / future API keys off browser JS)
  const reverseGeocoder = createCachedReverseGeocoder(
    createNominatimReverseGeocoder({
      endpointBaseUrl: '/api/reverse-geocode',
      minIntervalMs: 1100,
    }),
    { maxEntries: 50, ttlMs: 5 * 60_000 },
  );

  const defaults = createWebCaptureDefaults({
    canvas,
    slamBaseUrl: '/viro-web/slam',
    reverseGeocoder,
    canvasCompositor: {
      loadImage: (uri) =>
        new Promise((resolve, reject) => {
          const img = new Image();
          img.crossOrigin = 'anonymous';
          img.onload = () => resolve(img);
          img.onerror = () => reject(new Error(`Failed to decode captured frame: ${uri}`));
          img.src = uri;
        }),
      createCanvas: (w, h) => {
        const c = document.createElement('canvas');
        c.width = w;
        c.height = h;
        return c;
      },
    },
  });

  const session = new GeoTagARSession(defaults.adapter, {
    categories: catalog.categories,
    icons,
    initialIconId: icons[0]?.id,
    locationProvider: defaults.locationProvider,
    reverseGeocoder: defaults.reverseGeocoder,
    stampCompositor: defaults.stampCompositor,
    requireLocation: true,
    requireStamp: true,
  });

  let movingAnchorId: string | null = null;
  let focusTimer: number | null = null;
  let diagTimer: number | null = null;
  let diagOpen = false;
  let lastDiagErr: string | null = null;

  // Lightweight FPS sampler active only while AR runs & diagnostics are open
  let rafMonitorId: number | null = null;
  let fpsFrameCount = 0;
  let fpsWindowStart = 0;
  let measuredFps = 0;
  let measuredFrameMs = 0;

  const stopFpsMonitor = () => {
    if (rafMonitorId !== null) {
      window.cancelAnimationFrame(rafMonitorId);
      rafMonitorId = null;
    }
  };

  const startFpsMonitor = () => {
    if (rafMonitorId !== null) return;
    fpsFrameCount = 0;
    fpsWindowStart = performance.now();
    const tick = (now: number) => {
      if (!diagOpen || !session.getSnapshot().active) {
        rafMonitorId = null;
        return;
      }
      fpsFrameCount += 1;
      const elapsed = now - fpsWindowStart;
      if (elapsed >= 500) {
        measuredFps = Math.round((fpsFrameCount * 1000) / elapsed);
        measuredFrameMs = Math.round((elapsed / fpsFrameCount) * 10) / 10;
        fpsFrameCount = 0;
        fpsWindowStart = now;
      }
      rafMonitorId = window.requestAnimationFrame(tick);
    };
    rafMonitorId = window.requestAnimationFrame(tick);
  };

  const updateReticleUi = () => {
    const snap = session.getSnapshot();
    reticle.className = '';
    reticleLabel.className = '';

    if (!snap.active) {
      reticle.classList.add('unavailable');
      reticleLabel.classList.add('unavailable');
      reticleLabel.textContent = 'Tap Start AR';
      return;
    }

    if (snap.focusState === 'ready') {
      reticle.classList.add('ready');
      reticleLabel.classList.add('ready');
      const d = snap.focusedHit?.distanceMeters;
      const surfaceTag = snap.focusedHit?.type === 'plane' ? 'Plane' : 'Point';
      reticleLabel.textContent = movingAnchorId
        ? `Move to ${surfaceTag}${d ? ` (${d.toFixed(1)}m)` : ''}`
        : `${surfaceTag}${d ? ` ${d.toFixed(1)}m` : ''} — tap Apply`;
    } else if (snap.focusState === 'searching') {
      reticleLabel.textContent = 'Scanning surface…';
    } else {
      reticle.classList.add('unavailable');
      reticleLabel.classList.add('unavailable');
      reticleLabel.textContent =
        snap.tracking.state === 'lost'
          ? 'Tracking lost — hold steady'
          : 'Move phone gently to track';
    }
  };

  const syncButtons = () => {
    const snap = session.getSnapshot();
    const hasAnchor = snap.anchors.length > 0;
    const canApply = snap.active && Boolean(snap.selectedIconId) && snap.focusState === 'ready';

    btnStart.disabled = snap.active || !caps.supported;
    btnStop.disabled = !snap.active;
    btnApply.disabled = !canApply;
    btnApply.textContent = movingAnchorId ? 'Apply Move' : 'Apply Asset';
    btnMove.disabled = !snap.active || !hasAnchor;
    btnMove.textContent = movingAnchorId ? 'Cancel' : 'Move';
    btnRemove.disabled = !snap.active || !hasAnchor;
    btnCapture.disabled = !snap.active;
  };

  const fmtVec = (v: readonly number[] | null, digits = 2): string =>
    v ? `[${v.map((n) => n.toFixed(digits)).join(',')}]` : '-';

  const renderDiagnostics = () => {
    if (!diagOpen) return;
    const d = defaults.adapter.getDiagnostics();
    const snap = session.getSnapshot();
    const m = session.getMetrics();
    const mode = d.metricScaleLocked
      ? '6DoF-metric'
      : d.translationCapable
        ? 'pos-no-scale'
        : 'rot-only/none';
    const driftLabel =
      d.numericDriftMeters !== null ? `${(d.numericDriftMeters * 1000).toFixed(1)}mm` : '-';
    diagPanel.textContent = [
      `fps: ${measuredFps || '-'} (${measuredFrameMs || '-'} ms/frame) | wasm: ${d.wasmLoaded ? 'OK' : 'no'}`,
      `motion: ${d.motionPermission} | orient: ${d.orientationPermission} | planes: ${d.planeCount}`,
      `track: ${snap.tracking.state} (${snap.tracking.reason}) mode=${mode} conf=${d.rawConfidence ?? '-'} jumps=${d.originJumpCount}`,
      `flips=${d.stateFlipCount} lost=${d.lostTransitionCount} confDips=${d.confDipCount} hist=${d.confHistory} maxStep=${d.maxCamStepMeters}m`,
      `cam: pos=${fmtVec(d.cameraPos)} q=${fmtVec(d.cameraQuat)}`,
      `rawHit: ${fmtVec(d.rawHitPos)} | focus: ${snap.focusState}`,
      `anchor: ${fmtVec(d.committedAnchorPos)} (${d.anchorSurfaceType ?? '-'} d=${d.anchorDistMeters ?? '-'}m)`,
      `rendered: ${fmtVec(d.renderedAnchorPos)} | numDrift: ${driftLabel} (transform only)`,
      `ms: hit=${d.lastHitTestMs ?? '-'} tex=${d.lastTextureLoadMs ?? '-'} place=${m.lastPlacementLatencyMs ?? '-'}`,
      `cache: texHits=${d.textureCacheHits} shared=${d.sharedResourcesCreated} anchors=${d.anchorCount}`,
      `err: ${d.lastError ?? lastDiagErr ?? 'none'}`,
    ].join('\n');
  };

  const renderIcons = () => {
    const catId = catSelect.value;
    const subId = subSelect.value;
    const list =
      !subId || subId === ALL_SUBCATEGORIES
        ? session.getIconsByCategory(catId)
        : session.getIconsBySubcategory(catId, subId);
    const selectedId = session.getSnapshot().selectedIconId;

    iconCount.textContent = `Showing ${list.length} ${list.length === 1 ? 'icon' : 'icons'}`;
    iconStrip.innerHTML = '';
    const frag = document.createDocumentFragment();
    for (const icon of list) {
      const card = document.createElement('div');
      card.className = `icon-card${icon.id === selectedId ? ' active' : ''}`;
      const img = document.createElement('img');
      img.src = (icon.source as { uri: string }).uri;
      img.alt = icon.name;
      img.loading = 'lazy';
      const lbl = document.createElement('span');
      lbl.className = 'icon-name';
      lbl.textContent = icon.name;
      card.append(img, lbl);
      if (icon.subtitle) {
        const sub = document.createElement('span');
        sub.className = 'icon-subtitle';
        sub.textContent = icon.subtitle;
        card.append(sub);
      }
      card.onclick = () => {
        session.selectIcon(icon.id);
        movingAnchorId = null;
        msgStatus.textContent = `Selected: ${icon.name}. Focus reticle & tap Apply Asset.`;
        renderIcons();
        syncButtons();
        updateReticleUi();
      };
      frag.appendChild(card);
    }
    iconStrip.appendChild(frag);
  };

  const renderSubcategories = () => {
    const subs = session.getSubcategories(catSelect.value);
    subSelect.innerHTML = '';
    const allOpt = document.createElement('option');
    allOpt.value = ALL_SUBCATEGORIES;
    allOpt.textContent = 'All Subcategories';
    subSelect.appendChild(allOpt);
    for (const sub of subs) {
      const opt = document.createElement('option');
      opt.value = sub.id;
      opt.textContent = sub.name;
      subSelect.appendChild(opt);
    }
    subSelect.value = ALL_SUBCATEGORIES;
    renderIcons();
  };

  for (const cat of session.getCategories()) {
    const opt = document.createElement('option');
    opt.value = cat.id;
    opt.textContent = cat.name;
    catSelect.appendChild(opt);
  }
  catSelect.onchange = renderSubcategories;
  subSelect.onchange = renderIcons;
  renderSubcategories();

  btnAssets.onclick = () => {
    assetDrawer.classList.toggle('open');
  };
  btnCloseCapture.onclick = () => {
    captureBox.classList.remove('visible');
  };
  btnDiag.onclick = () => {
    diagOpen = !diagOpen;
    diagPanel.classList.toggle('visible', diagOpen);
    if (diagOpen) {
      renderDiagnostics();
      if (session.getSnapshot().active) startFpsMonitor();
    } else {
      stopFpsMonitor();
    }
  };

  const resizeCanvas = () => {
    // Do NOT resize the WebGL2 backing store mid-session on transient mobile Safari resize events,
    // because tinyvio locks its stream/capture canvas and camera intrinsics at session start.
    if (session.getSnapshot().active) {
      return;
    }
    canvas.width = window.innerWidth;
    canvas.height = window.innerHeight;
  };
  resizeCanvas();
  window.addEventListener('resize', resizeCanvas);

  let lastTrackLabel = '';
  const updateTrackStatus = (snap: ReturnType<typeof session.getSnapshot>) => {
    const nextTrack = `Build ${buildId} | Tracking: ${snap.tracking.state} (${snap.tracking.reason}) | Focus: ${snap.focusState} | Anchors: ${snap.anchors.length}`;
    if (nextTrack !== lastTrackLabel) {
      lastTrackLabel = nextTrack;
      trackStatus.textContent = nextTrack;
    }
  };
  updateTrackStatus(session.getSnapshot());
  session.subscribe({
    onStateChange: (snap) => {
      updateTrackStatus(snap);
      syncButtons();
      updateReticleUi();
      if (diagOpen) renderDiagnostics();
    },
    onError: (err) => {
      lastDiagErr = `${err.code}: ${err.message}`;
      msgStatus.textContent = lastDiagErr;
      if (diagOpen) renderDiagnostics();
    },
  });

  syncButtons();
  updateReticleUi();

  btnStart.onclick = async () => {
    lastDiagErr = null;
    try {
      // Request motion/orientation synchronously inside user gesture before any await
      const permPromise = requestWebMotionPermissionsNow();
      const t0 = performance.now();
      const perm = await permPromise;
      defaults.adapter.setMotionPermissionStatus(perm);

      if (perm.motion === 'denied') {
        lastDiagErr = 'DeviceMotion denied. Enable Motion & Orientation Access in Safari Settings.';
        msgStatus.textContent = lastDiagErr;
        if (diagOpen) renderDiagnostics();
        return;
      }

      await session.start();
      assetDrawer.classList.remove('open');
      msgStatus.textContent = `AR active (${Math.round(performance.now() - t0)} ms). Move gently until reticle turns green.`;
      if (diagOpen) {
        startFpsMonitor();
        renderDiagnostics();
      }

      diagTimer = window.setInterval(() => {
        if (diagOpen) renderDiagnostics();
      }, 600);
      focusTimer = window.setInterval(() => {
        const snap = session.getSnapshot();
        if (snap.active) {
          void session.updateFocusAtScreenPoint(RETICLE_POINT).catch((err: unknown) => {
            lastDiagErr = err instanceof Error ? err.message : String(err);
            if (diagOpen) renderDiagnostics();
          });
        }
      }, 250);
    } catch (err) {
      lastDiagErr = err instanceof Error ? err.message : String(err);
      msgStatus.textContent = lastDiagErr;
      if (diagOpen) renderDiagnostics();
    }
  };

  btnStop.onclick = async () => {
    if (focusTimer !== null) {
      window.clearInterval(focusTimer);
      focusTimer = null;
    }
    if (diagTimer !== null) {
      window.clearInterval(diagTimer);
      diagTimer = null;
    }
    stopFpsMonitor();
    movingAnchorId = null;
    await session.stop();
    assetDrawer.classList.add('open');
    msgStatus.textContent = 'Session stopped & camera released';
    updateReticleUi();
    syncButtons();
    if (diagOpen) renderDiagnostics();
  };

  btnApply.onclick = async () => {
    try {
      const t0 = performance.now();
      if (movingAnchorId) {
        const moved = await session.repositionAnchorToFocus(movingAnchorId);
        movingAnchorId = null;
        msgStatus.textContent = `Moved ${moved.iconName} (${Math.round(performance.now() - t0)} ms)`;
      } else {
        const placed = await session.applyFocusedAsset();
        msgStatus.textContent = `Anchored ${placed.iconName} (${Math.round(performance.now() - t0)} ms)`;
      }
      syncButtons();
      updateReticleUi();
    } catch {
      // Displayed via onError
    }
  };

  btnMove.onclick = () => {
    if (movingAnchorId) {
      movingAnchorId = null;
      msgStatus.textContent = 'Reposition cancelled';
    } else {
      const latest = session.getSnapshot().anchors[session.getSnapshot().anchors.length - 1];
      if (!latest) return;
      movingAnchorId = latest.anchorId;
      msgStatus.textContent = `Focus reticle on new spot for ${latest.iconName}, then tap Apply Move.`;
    }
    syncButtons();
    updateReticleUi();
  };

  btnRemove.onclick = async () => {
    const anchors = session.getSnapshot().anchors;
    const latest = anchors[anchors.length - 1];
    if (!latest) return;
    try {
      await session.removeAnchor(latest.anchorId);
      if (movingAnchorId === latest.anchorId) movingAnchorId = null;
      msgStatus.textContent = `Removed ${latest.iconName}`;
      syncButtons();
      updateReticleUi();
    } catch {
      // Displayed via onError
    }
  };

  btnCapture.onclick = async () => {
    try {
      const t0 = performance.now();
      const result: CaptureResult = await session.capturePhoto({ saveToCameraRoll: false });
      const latencyMs = Math.round(performance.now() - t0);
      capturePreview.src = result.imageUri;
      captureMeta.textContent = JSON.stringify(
        {
          latencyMs,
          fileName: result.fileName,
          mimeType: result.mimeType,
          width: result.width,
          height: result.height,
          stamped: result.stamped,
          locationStamp: result.locationStamp,
          assets: result.assets,
        },
        null,
        2,
      );
      captureBox.classList.add('visible');
      msgStatus.textContent = `Stamped (${latencyMs} ms) — ${result.locationStamp?.geocodingStatus ?? 'n/a'}`;
    } catch {
      // Displayed via onError
    }
  };
}

void main();
