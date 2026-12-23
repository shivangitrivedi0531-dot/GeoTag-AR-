import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { createUnsupportedCapabilities } from '../src/core/capabilities';
import { GeoTagARError } from '../src/core/errors';
import { GeoTagARSession } from '../src/core/session';
import type {
  ARAdapterCallbacks,
  ARCapabilities,
  ARIconDefinition,
  CaptureAssetMetadata,
  CaptureOptions,
  CaptureResult,
  GeoTagARAdapter,
  HitTestResult,
  PlacedAnchor,
} from '../src/core/types';

const TEST_ICONS: ARIconDefinition[] = [
  {
    id: 'energy/core/transformer',
    name: 'Transformer',
    label: 'Transformer',
    categoryId: 'energy',
    categoryName: 'Energy Infrastructure Asset Icons',
    subcategoryId: 'core',
    subcategoryName: 'Core',
    source: { uri: 'asset://transformer.png' },
  },
  {
    id: 'water/canal/main-canal',
    name: 'Main Canal',
    subtitle: '(Primary Canal)',
    label: 'Main Canal',
    categoryId: 'water',
    categoryName: 'Water Infrastructure Asset Icons – Canals, Rivers & Dams',
    subcategoryId: 'canal',
    subcategoryName: 'Canal Infrastructure',
    source: { uri: 'asset://main-canal.png' },
  },
];

class MockAdapter implements GeoTagARAdapter {
  readonly platform = 'android' as const;
  caps: ARCapabilities = {
    platform: 'android',
    supported: true,
    tracking: '6dof-world',
    markerlessTracking: true,
    hitTesting: true,
    compositeCapture: true,
  };
  callbacks: ARAdapterCallbacks = {};
  previewIcon: ARIconDefinition | null = null;
  hitResult: HitTestResult | null = {
    type: 'plane',
    position: [0.1, -0.4, -1.5],
    rotation: [0, 0, 0],
    distanceMeters: 1.5,
  };
  anchors = new Map<string, PlacedAnchor>();
  private seq = 0;

  async checkCapabilities(): Promise<ARCapabilities> {
    return this.caps;
  }
  async startSession(callbacks: ARAdapterCallbacks): Promise<void> {
    this.callbacks = callbacks;
  }
  async stopSession(): Promise<void> {
    this.anchors.clear();
    this.previewIcon = null;
  }
  setPreviewIcon(icon: ARIconDefinition | null): void {
    this.previewIcon = icon;
  }
  async performHitTest(): Promise<HitTestResult | null> {
    return this.hitResult;
  }
  async createAnchor(icon: ARIconDefinition, hit: HitTestResult): Promise<PlacedAnchor> {
    const now = new Date().toISOString();
    const anchor: PlacedAnchor = {
      anchorId: `mock-${++this.seq}`,
      iconId: icon.id,
      iconName: icon.name,
      ...(icon.subtitle ? { iconSubtitle: icon.subtitle } : {}),
      categoryId: icon.categoryId,
      categoryName: icon.categoryName,
      subcategoryId: icon.subcategoryId,
      subcategoryName: icon.subcategoryName,
      position: [...hit.position] as [number, number, number],
      rotation: [...hit.rotation] as [number, number, number],
      scale: icon.defaultScale ?? [0.3, 0.3, 0.3],
      surfaceType: hit.type,
      createdAtIso: now,
      updatedAtIso: now,
    };
    this.anchors.set(anchor.anchorId, anchor);
    return anchor;
  }
  async updateAnchor(anchorId: string, hit: HitTestResult): Promise<PlacedAnchor> {
    const existing = this.anchors.get(anchorId);
    if (!existing) throw new GeoTagARError('ANCHOR_NOT_FOUND', 'missing');
    const updated: PlacedAnchor = {
      ...existing,
      position: [...hit.position] as [number, number, number],
      updatedAtIso: new Date().toISOString(),
    };
    this.anchors.set(anchorId, updated);
    return updated;
  }
  async removeAnchor(anchorId: string): Promise<void> {
    this.anchors.delete(anchorId);
  }
  async clearAnchors(): Promise<void> {
    this.anchors.clear();
  }
  async captureFrame(options?: CaptureOptions): Promise<CaptureResult> {
    const placedAnchors = Array.from(this.anchors.values());
    const assets: CaptureAssetMetadata[] = placedAnchors.map((a) => ({
      anchorId: a.anchorId,
      categoryId: a.categoryId,
      categoryName: a.categoryName,
      subcategoryId: a.subcategoryId,
      subcategoryName: a.subcategoryName,
      iconId: a.iconId,
      iconName: a.iconName,
      ...(a.iconSubtitle ? { iconSubtitle: a.iconSubtitle } : {}),
    }));
    return {
      imageUri: 'file:///tmp/test-ar.png',
      fileName: options?.fileName ?? 'test-ar',
      mimeType: 'image/png',
      savedToCameraRoll: options?.saveToCameraRoll ?? false,
      placedAnchors,
      assets,
      coordinateSource: 'device-gps',
      locationStatus: 'unavailable',
      processingStatus: 'raw',
      stamped: false,
      capturedAtIso: new Date().toISOString(),
    };
  }
}

describe('GeoTagARSession', () => {
  it('fails fast when device lacks AR support', async () => {
    const adapter = new MockAdapter();
    adapter.caps = createUnsupportedCapabilities('android', 'ARCore unsupported');
    const session = new GeoTagARSession(adapter, { icons: TEST_ICONS });

    await assert.rejects(
      () => session.start(),
      (err: unknown) => err instanceof GeoTagARError && err.code === 'AR_UNSUPPORTED',
    );
    assert.equal(session.getSnapshot().active, false);
    assert.equal(session.getSnapshot().lastError?.code, 'AR_UNSUPPORTED');
  });

  it('exposes category-wise retrieval and preserves asset classification in capture metadata', async () => {
    const adapter = new MockAdapter();
    const session = new GeoTagARSession(adapter, { icons: TEST_ICONS });

    assert.equal(session.getCategories().length, 2);
    assert.equal(session.getIconsByCategory('water').length, 1);
    assert.equal(session.getIconsBySubcategory('water', 'canal')[0]?.name, 'Main Canal');

    await session.start();
    assert.equal(session.getSnapshot().active, true);
    // Focus-first default: preview is OFF until explicitly enabled
    assert.equal(session.getSnapshot().previewEnabled, false);
    assert.equal(adapter.previewIcon, null);
    assert.equal(session.getSnapshot().focusState, 'unavailable');

    // Blocks placement while still initializing
    await assert.rejects(
      () => session.applyFocusedAsset(),
      (err: unknown) => err instanceof GeoTagARError && err.code === 'TRACKING_UNAVAILABLE',
    );

    // Tracking becomes normal
    adapter.callbacks.onTrackingChanged?.({
      state: 'tracking',
      reason: 'none',
      updatedAtIso: new Date().toISOString(),
    });

    session.selectIcon('water/canal/main-canal');
    assert.equal(adapter.previewIcon, null);

    // Focus raycast transitions reticle from searching -> ready without spawning 3D icon
    const focus = await session.updateFocusAtScreenPoint({ x: 0.5, y: 0.38 });
    assert.equal(focus.focusState, 'ready');
    assert.equal(session.getSnapshot().focusState, 'ready');

    const anchor = await session.applyFocusedAsset();
    assert.equal(anchor.iconName, 'Main Canal');
    assert.equal(anchor.categoryId, 'water');
    assert.equal(anchor.subcategoryId, 'canal');
    assert.deepEqual(anchor.position, [0.1, -0.4, -1.5]);
    assert.deepEqual(anchor.rotation, [0, 0, 0]);
    // Projection-based scale at 1.5m (default 9:16 portrait, 70° vFOV, 22% viewport width):
    // 1.5 * (2 * tan(35°) * 9/16) * 0.22 / 0.96 = 0.271
    assert.deepEqual(anchor.scale, [0.271, 0.271, 0.271]);

    // Reposition anchor via focus-first workflow (preserves calculated world-space scale)
    adapter.hitResult = {
      type: 'estimated-surface',
      position: [0.5, -0.2, -2.0],
      rotation: [0, 15, 0],
      distanceMeters: 2.0,
    };
    await session.updateFocusAtScreenPoint({ x: 0.5, y: 0.38 });
    const moved = await session.repositionAnchorToFocus(anchor.anchorId);
    assert.deepEqual(moved.position, [0.5, -0.2, -2.0]);
    assert.deepEqual(moved.scale, [0.271, 0.271, 0.271]);

    // Rejects hits that are too close (< 0.4 m) to prevent oversized blurry icons
    adapter.hitResult = {
      type: 'feature-point',
      position: [0, 0, -0.2],
      rotation: [0, 0, 0],
      distanceMeters: 0.2,
    };
    const tooClose = await session.updateFocusAtScreenPoint({ x: 0.5, y: 0.38 });
    assert.equal(tooClose.focusState, 'searching');
    await assert.rejects(
      () => session.applyFocusedAsset(),
      (err: unknown) => err instanceof GeoTagARError && err.code === 'NO_SURFACE_FOUND',
    );

    // Capture includes structured category/subcategory/icon metadata
    const photo = await session.capturePhoto({ fileName: 'poc_shot' });
    assert.equal(photo.fileName, 'poc_shot');
    assert.equal(photo.assets.length, 1);
    assert.equal(photo.assets[0]?.categoryId, 'water');
    assert.equal(photo.assets[0]?.subcategoryId, 'canal');
    assert.equal(photo.assets[0]?.iconName, 'Main Canal');
    assert.equal(photo.assets[0]?.iconSubtitle, '(Primary Canal)');

    // Tracking loss blocks new placements
    adapter.callbacks.onTrackingChanged?.({
      state: 'lost',
      reason: 'insufficient-light',
      updatedAtIso: new Date().toISOString(),
    });
    await assert.rejects(
      () => session.placeIconAtScreenPoint({ x: 0.5, y: 0.5 }),
      (err: unknown) => err instanceof GeoTagARError && err.code === 'TRACKING_UNAVAILABLE',
    );

    // Remove anchor and stop
    await session.removeAnchor(anchor.anchorId);
    assert.equal(session.getSnapshot().anchors.length, 0);

    await session.stop();
    assert.equal(session.getSnapshot().active, false);
    assert.equal(session.getSnapshot().tracking.state, 'idle');
  });

  it('reports NO_SURFACE_FOUND when hit test misses', async () => {
    const adapter = new MockAdapter();
    adapter.hitResult = null;
    const session = new GeoTagARSession(adapter, { icons: TEST_ICONS });
    await session.start();
    adapter.callbacks.onTrackingChanged?.({
      state: 'tracking',
      reason: 'none',
      updatedAtIso: new Date().toISOString(),
    });

    await assert.rejects(
      () => session.placeIconAtScreenPoint({ x: 0.5, y: 0.5 }),
      (err: unknown) => err instanceof GeoTagARError && err.code === 'NO_SURFACE_FOUND',
    );
  });
});
