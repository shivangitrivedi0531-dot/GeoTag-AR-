import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  DEFAULT_WORLD_ICON_SIZE_METERS,
  ICON_QUAD_LOCAL_WIDTH,
  computeControlledWorldScale,
  estimateViewportWidthAtUnitDepth,
} from '../src/core/placement';
import { GeoTagARError } from '../src/core/errors';
import { GeoTagARSession } from '../src/core/session';
import { ViroARAdapter } from '../src/adapters/native/ViroARAdapter';
import { ViroWebARAdapter, type WebSceneApiLike } from '../src/adapters/web/ViroWebARAdapter';
import type { ARIconDefinition, TrackingStatus } from '../src/core/types';

const TEST_ICON: ARIconDefinition = {
  id: 'energy-infrastructure/core-energy-assets/dtr',
  name: 'DTR',
  subtitle: '(Distribution Transformer)',
  label: 'DTR',
  categoryId: 'energy-infrastructure',
  categoryName: 'Energy Infrastructure Asset Icons',
  subcategoryId: 'core-energy-assets',
  subcategoryName: 'Energy Infrastructure Asset Icons',
  source: { uri: '/icons/energy-infrastructure/core-energy-assets/dtr.png' },
};

function createTrackedFakeScene() {
  const ROOT = 9999;
  let seq = 1;
  const positions = new Map<number, [number, number, number]>();
  const renderingOrders = new Map<number, number>();
  const depthWrites = new Map<number, boolean>();
  const depthReads = new Map<number, boolean>();
  const worldPositionOverrides = new Map<number, [number, number, number]>();
  const children = new Map<number, number[]>();
  const attachedToRoot: number[] = [];
  let setPosCalls = 0;

  const scene: WebSceneApiLike = {
    getRootNode: () => ROOT,
    getNodeWorldPosition: (node) =>
      worldPositionOverrides.get(node) ?? positions.get(node) ?? [0, 0, 0],
    createNode: () => seq++,
    setNodePosition: (node, x, y, z) => {
      setPosCalls += 1;
      positions.set(node, [x, y, z]);
    },
    setNodeRotation: () => {},
    setNodeScale: () => {},
    setNodeVisible: () => {},
    setNodeGeometry: () => {},
    setNodeBillboard: () => {},
    setNodeRenderingOrder: (node, order) => {
      renderingOrders.set(node, order);
    },
    addChildNode: (parent, child) => {
      if (parent === ROOT) attachedToRoot.push(child);
      const list = children.get(parent) ?? [];
      list.push(child);
      children.set(parent, list);
    },
    removeNodeFromParent: () => {},
    destroyNode: () => {},
    createSurface: () => seq++,
    createText: () => seq++,
    setGeometryMaterials: () => true,
    createMaterial: () => seq++,
    setMaterialDiffuseColor: () => {},
    setMaterialLightingModel: () => {},
    setMaterialBlendMode: () => {},
    setMaterialCullMode: () => {},
    setMaterialWritesToDepthBuffer: (mat, writes) => {
      depthWrites.set(mat, writes);
    },
    setMaterialReadsFromDepthBuffer: (mat, reads) => {
      depthReads.set(mat, reads);
    },
    createTextureRGBA: () => seq++,
    setTextureFilter: () => {},
    setMaterialTexture: () => {},
  };

  return {
    scene,
    positions,
    renderingOrders,
    depthWrites,
    depthReads,
    worldPositionOverrides,
    children,
    attachedToRoot,
    getSetPosCalls: () => setPosCalls,
  };
}

describe('Phase 7 spatial anchor stability & metric confidence gating', () => {
  it('blocks placement on RotationOnly (1) and PositionNoScale (2), unlocking only at Full (3)', async () => {
    const fake = createTrackedFakeScene();
    let statusCb: ((s: number, q: number, d?: { confidence: number; reason: number }) => void) | null = null;
    const statuses: TrackingStatus[] = [];

    const adapter = new ViroWebARAdapter({
      canvas: { width: 1080, height: 1920, getContext: () => ({}), toDataURL: () => '' },
      capabilityEnvironment: {
        isSecureContext: true,
        hasWebGL2: true,
        hasWebAssembly: true,
        hasCameraApi: true,
        hasDeviceMotion: true,
      },
      requestMotionPermission: async () => true,
      loadIconPixels: async () => ({ pixels: new Uint8Array(16), width: 2, height: 2 }),
      createRenderer: async () => ({
        scene: fake.scene,
        canvasSize: { width: 1080, height: 1920 },
        dispose: () => {},
      }),
      createArSession: (_r, cbs) => {
        statusCb = cbs.onStatus;
        return {
          start: async () => {},
          stop: () => {},
          hitTest: () => [
            { anchorId: 'p1', position: [0.2, -0.4, -2.0], normal: [0, 1, 0], distance: 2.0, kind: 'plane' },
          ],
        };
      },
    });

    const session = new GeoTagARSession(adapter, { icons: [TEST_ICON] });
    session.subscribe({ onTrackingChange: (s) => statuses.push(s) });
    await session.start();

    // RotationOnly (1) -> limited, not translation-capable, placement blocked
    statusCb!(3, 0.4, { confidence: 1, reason: 2 });
    assert.equal(statuses[statuses.length - 1]?.state, 'limited');
    assert.equal(adapter.getDiagnostics().translationCapable, false);
    assert.equal(adapter.getDiagnostics().metricScaleLocked, false);
    await session.updateFocusAtScreenPoint({ x: 0.5, y: 0.38 });
    assert.equal(session.getSnapshot().focusState, 'unavailable');
    await assert.rejects(
      () => session.applyFocusedAsset(),
      (e: unknown) => e instanceof GeoTagARError && e.code === 'TRACKING_UNAVAILABLE',
    );

    // PositionNoScale (2) -> MUST STILL be limited (unscaled monocular pose causes sliding)
    statusCb!(3, 0.7, { confidence: 2, reason: 0 });
    assert.equal(statuses[statuses.length - 1]?.state, 'limited');
    assert.equal(adapter.getDiagnostics().translationCapable, true);
    assert.equal(adapter.getDiagnostics().metricScaleLocked, false);
    await session.updateFocusAtScreenPoint({ x: 0.5, y: 0.38 });
    assert.equal(session.getSnapshot().focusState, 'unavailable');
    await assert.rejects(
      () => session.applyFocusedAsset(),
      (e: unknown) => e instanceof GeoTagARError && e.code === 'TRACKING_UNAVAILABLE',
    );

    // Full metric 6DoF (3) -> tracking, unlocks placement
    statusCb!(3, 0.92, { confidence: 3, reason: 0 });
    assert.equal(statuses[statuses.length - 1]?.state, 'tracking');
    assert.equal(adapter.getDiagnostics().translationCapable, true);
    assert.equal(adapter.getDiagnostics().metricScaleLocked, true);
    const focus = await session.updateFocusAtScreenPoint({ x: 0.5, y: 0.38 });
    assert.equal(focus.focusState, 'ready');
    const placed = await session.applyFocusedAsset();
    assert.deepEqual(placed.position, [0.2, -0.4, -2.0]);

    await session.stop();
  });

  it('keeps committed anchor coordinates immutable across focus updates, camera movement, and jitter', async () => {
    const fake = createTrackedFakeScene();
    let statusCb: ((s: number, q: number, d?: { confidence: number; reason: number }) => void) | null = null;
    let currentHit: [number, number, number] = [0.5, -0.2, -2.5];
    let camPos: [number, number, number] = [0, 0, 0];

    const adapter = new ViroWebARAdapter({
      canvas: { width: 1080, height: 1920, getContext: () => ({}), toDataURL: () => '' },
      capabilityEnvironment: {
        isSecureContext: true,
        hasWebGL2: true,
        hasWebAssembly: true,
        hasCameraApi: true,
        hasDeviceMotion: true,
      },
      requestMotionPermission: async () => true,
      loadIconPixels: async () => ({ pixels: new Uint8Array(16), width: 2, height: 2 }),
      createRenderer: async () => ({
        scene: fake.scene,
        canvasSize: { width: 1080, height: 1920 },
        dispose: () => {},
      }),
      createArSession: (_r, cbs) => {
        statusCb = cbs.onStatus;
        return {
          start: async () => {
            cbs.onStatus(3, 0.9, { confidence: 3, reason: 0 });
          },
          stop: () => {},
          get cameraPose() {
            return { position: camPos, quaternion: [0, 0, 0, 1] as const };
          },
          hitTest: () => [
            { anchorId: 'p1', position: [...currentHit] as [number, number, number], normal: [0, 1, 0], distance: 2.5, kind: 'plane' },
          ],
        };
      },
    });

    const session = new GeoTagARSession(adapter, { icons: [TEST_ICON] });
    await session.start();
    await session.updateFocusAtScreenPoint({ x: 0.5, y: 0.38 });
    const anchor = await session.applyFocusedAsset();
    const anchorHandle = fake.attachedToRoot[0]!;
    const expectedPos: [number, number, number] = [0.5, -0.2, -2.5];
    assert.deepEqual(anchor.position, expectedPos);
    assert.deepEqual(fake.positions.get(anchorHandle), expectedPos);

    // Move camera smoothly and sweep focus ray across unrelated positions
    const callsAfterPlace = fake.getSetPosCalls();
    camPos = [0.25, 0.05, -0.1];
    statusCb!(3, 0.9, { confidence: 3, reason: 0 });
    currentHit = [1.8, 0.4, -3.2];
    await session.updateFocusAtScreenPoint({ x: 0.5, y: 0.38 });
    currentHit = [-0.9, -0.5, -1.9];
    await session.updateFocusAtScreenPoint({ x: 0.5, y: 0.38 });

    // Committed anchor and scene node position must remain untouched
    assert.equal(fake.getSetPosCalls(), callsAfterPlace, 'Focus updates must never mutate placed anchor nodes');
    assert.deepEqual(session.getSnapshot().anchors[0]?.position, expectedPos);
    assert.deepEqual(fake.positions.get(anchorHandle), expectedPos);

    const d = adapter.getDiagnostics();
    assert.deepEqual(d.rawHitPos, [-0.9, -0.5, -1.9]);
    assert.deepEqual(d.committedAnchorPos, expectedPos);
    assert.deepEqual(d.renderedAnchorPos, expectedPos);
    assert.equal(d.numericDriftMeters, 0);
    assert.equal(d.originJumpCount, 0);

    // Explicit Move updates the anchor node position
    await session.repositionAnchorToFocus(anchor.anchorId);
    assert.equal(fake.getSetPosCalls(), callsAfterPlace + 1);
    assert.notDeepEqual(session.getSnapshot().anchors[0]?.position, expectedPos);

    // Verify numericDriftMeters detects discrepancy reported by scene graph
    fake.worldPositionOverrides.set(anchorHandle, [
      session.getSnapshot().anchors[0]!.position[0] + 0.03,
      session.getSnapshot().anchors[0]!.position[1] + 0.04,
      session.getSnapshot().anchors[0]!.position[2],
    ]);
    assert.ok(Math.abs((adapter.getDiagnostics().numericDriftMeters ?? 0) - 0.05) < 1e-6);

    // Verify originJumpCount increments on > 0.5m camera pose jump
    camPos = [1.5, 0.05, -0.1];
    statusCb!(3, 0.9, { confidence: 3, reason: 0 });
    assert.equal(adapter.getDiagnostics().originJumpCount, 1);

    await session.stop();
  });

  it('anchors base pin at local origin (0,0,0.002) and delegates resize() to renderer', async () => {
    const fake = createTrackedFakeScene();
    let resizeCalls = 0;

    const adapter = new ViroWebARAdapter({
      canvas: { width: 1080, height: 1920, getContext: () => ({}), toDataURL: () => '' },
      capabilityEnvironment: {
        isSecureContext: true,
        hasWebGL2: true,
        hasWebAssembly: true,
        hasCameraApi: true,
        hasDeviceMotion: true,
      },
      requestMotionPermission: async () => true,
      loadIconPixels: async () => ({ pixels: new Uint8Array(16), width: 2, height: 2 }),
      createRenderer: async () => ({
        scene: fake.scene,
        canvasSize: { width: 1080, height: 1920 },
        resize: () => {
          resizeCalls += 1;
        },
        dispose: () => {},
      }),
      createArSession: (_r, cbs) => ({
        start: async () => {
          cbs.onStatus(3, 0.9, { confidence: 3, reason: 0 });
        },
        stop: () => {},
        hitTest: () => [],
      }),
    });

    await adapter.startSession({});
    adapter.resize();
    assert.equal(resizeCalls, 1, 'adapter.resize() must delegate to ViroWebRenderer.resize()');

    await adapter.createAnchor(TEST_ICON, {
      type: 'plane',
      position: [0, 0, -2],
      rotation: [0, 0, 0],
      distanceMeters: 2,
    });

    const anchorRoot = fake.attachedToRoot[0]!;
    const childHandles = fake.children.get(anchorRoot) ?? [];
    assert.equal(childHandles.length, 5, 'Expected pin + labelBg + labelText + card + icon children');

    // Anti-Z-fighting Z-stack: pin (z=0.015, order=1); bg/card (z=0, order=0); text/icon (z=0.03, order=2)
    assert.deepEqual(fake.positions.get(childHandles[0]!), [0, 0, 0.015]);
    assert.equal(fake.renderingOrders.get(childHandles[0]!), 1);
    assert.deepEqual(fake.positions.get(childHandles[1]!), [0, 0.24, 0]);
    assert.equal(fake.renderingOrders.get(childHandles[1]!), 0);
    assert.deepEqual(fake.positions.get(childHandles[2]!), [0, 0.24, 0.03]);
    assert.equal(fake.renderingOrders.get(childHandles[2]!), 2);
    assert.deepEqual(fake.positions.get(childHandles[3]!), [0, 0.96, 0]);
    assert.equal(fake.renderingOrders.get(childHandles[3]!), 0);
    assert.deepEqual(fake.positions.get(childHandles[4]!), [0, 0.96, 0.03]);
    assert.equal(fake.renderingOrders.get(childHandles[4]!), 2);
    // Alpha icon decal reads depth buffer (occlusion preserved) and skips depth write against opaque card
    assert.ok([...fake.depthReads.values()].every((r) => r === true));
    assert.ok([...fake.depthWrites.values()].includes(false));

    await adapter.stopSession();
  });

  it('sizes all assets consistently to ~22% of viewport width using 70° wide-camera projection', () => {
    const portraitIphone = { viewportWidth: 585, viewportHeight: 1266, verticalFovDeg: 70 };
    const unitW = estimateViewportWidthAtUnitDepth(portraitIphone);

    for (const d of [1.0, 2.0, 4.0, 8.0]) {
      const scale = computeControlledWorldScale(d, undefined, portraitIphone);
      assert.equal(scale[0], scale[1]);
      assert.equal(scale[1], scale[2]);
      const iconWidthMeters = scale[0] * ICON_QUAD_LOCAL_WIDTH;
      const viewportShare = iconWidthMeters / (d * unitW);
      assert.ok(
        viewportShare >= 0.2 && viewportShare <= 0.24,
        `Expected ~22% share at ${d}m, got ${(viewportShare * 100).toFixed(1)}%`,
      );
    }

    // Extreme landscape crop is clamped to realistic ~72° hFOV rather than exploding scale
    const landscapeScale = computeControlledWorldScale(2.0, undefined, {
      viewportWidth: 1266,
      viewportHeight: 585,
      verticalFovDeg: 70,
    });
    assert.ok(landscapeScale[0] < 0.7, `Landscape scale too large: ${landscapeScale[0]}`);

    // Unreliable distances fall back safely instead of computing extreme scales
    for (const badDist of [undefined, NaN, -1, 0.1, 25]) {
      const fallback = computeControlledWorldScale(badDist, undefined, portraitIphone);
      assert.deepEqual(fallback, [
        DEFAULT_WORLD_ICON_SIZE_METERS,
        DEFAULT_WORLD_ICON_SIZE_METERS,
        DEFAULT_WORLD_ICON_SIZE_METERS,
      ]);
    }

    // Native adapter exposes matching projection context once layout reports viewport
    const native = new ViroARAdapter({ platform: 'ios' });
    assert.equal(native.getProjectionContext(), null);
    native.setViewportSize(390, 844);
    assert.deepEqual(native.getProjectionContext(), {
      viewportWidth: 390,
      viewportHeight: 844,
      verticalFovDeg: 70,
    });
  });

  it('applies identical projection-based scale across different categories and preserves scale after placement', async () => {
    const fake = createTrackedFakeScene();
    const secondIcon: ARIconDefinition = {
      id: 'water-supply/treatment/wtp',
      name: 'WTP',
      label: 'WTP',
      categoryId: 'water-supply',
      categoryName: 'Water Supply',
      subcategoryId: 'treatment',
      subcategoryName: 'Treatment',
      source: { uri: '/icons/water-supply/treatment/wtp.png' },
      defaultScale: [0.9, 0.9, 0.9], // Should NOT override universal projection sizing at reliable depth
    };

    const adapter = new ViroWebARAdapter({
      canvas: { width: 585, height: 1266, getContext: () => ({}), toDataURL: () => '' },
      capabilityEnvironment: {
        isSecureContext: true,
        hasWebGL2: true,
        hasWebAssembly: true,
        hasCameraApi: true,
        hasDeviceMotion: true,
      },
      requestMotionPermission: async () => true,
      loadIconPixels: async () => ({ pixels: new Uint8Array(16), width: 2, height: 2 }),
      createRenderer: async () => ({
        scene: fake.scene,
        canvasSize: { width: 585, height: 1266 },
        dispose: () => {},
      }),
      createArSession: (_r, cbs) => ({
        start: async () => {
          cbs.onStatus(3, 0.9, { confidence: 3, reason: 0 });
        },
        stop: () => {},
        hitTest: () => [
          { anchorId: 'p1', position: [0, -0.3, -2.0], normal: [0, 1, 0], distance: 2.0, kind: 'plane' },
        ],
      }),
    });

    const session = new GeoTagARSession(adapter, { icons: [TEST_ICON, secondIcon] });
    await session.start();
    await session.updateFocusAtScreenPoint({ x: 0.5, y: 0.38 });
    const a1 = await session.applyFocusedAsset();

    session.selectIcon(secondIcon.id);
    const a2 = await session.applyFocusedAsset();

    assert.deepEqual(a1.scale, a2.scale, 'Universal sizing must match across different categories/icons');
    const unitW = estimateViewportWidthAtUnitDepth(adapter.getProjectionContext());
    const share = (a1.scale[0] * ICON_QUAD_LOCAL_WIDTH) / (2.0 * unitW);
    assert.ok(share >= 0.2 && share <= 0.24, `Expected ~22%, got ${(share * 100).toFixed(1)}%`);

    await session.stop();
  });

  it('places at the steady focused reticle hit without an extra unsmoothed raycast on tap', async () => {
    const fake = createTrackedFakeScene();
    let hitCalls = 0;
    let liveHit: [number, number, number] = [0.0, -0.3, -2.0];

    const adapter = new ViroWebARAdapter({
      canvas: { width: 585, height: 1266, getContext: () => ({}), toDataURL: () => '' },
      capabilityEnvironment: {
        isSecureContext: true,
        hasWebGL2: true,
        hasWebAssembly: true,
        hasCameraApi: true,
        hasDeviceMotion: true,
      },
      requestMotionPermission: async () => true,
      loadIconPixels: async () => ({ pixels: new Uint8Array(16), width: 2, height: 2 }),
      createRenderer: async () => ({
        scene: fake.scene,
        canvasSize: { width: 585, height: 1266 },
        dispose: () => {},
      }),
      createArSession: (_r, cbs) => ({
        start: async () => {
          cbs.onStatus(3, 0.9, { confidence: 3, reason: 0 });
        },
        stop: () => {},
        hitTest: () => {
          hitCalls += 1;
          return [{ anchorId: 'p1', position: liveHit, normal: [0, 1, 0], distance: 2.0, kind: 'plane' }];
        },
      }),
    });

    const session = new GeoTagARSession(adapter, { icons: [TEST_ICON] });
    await session.start();
    await session.updateFocusAtScreenPoint({ x: 0.5, y: 0.45 });
    const callsBeforeTap = hitCalls;

    // Simulate thumb-tap jerk just as Apply Asset is pressed -> must place at steady focused point
    liveHit = [0.18, -0.25, -2.0];
    const placed = await session.applyFocusedAsset();
    assert.equal(hitCalls, callsBeforeTap, 'Apply Asset must not fire an extra unsmoothed tap-time raycast');
    assert.deepEqual(placed.position, [0.0, -0.3, -2.0]);

    await session.stop();
  });

  it('renders unified single-quad composite marker with zero overlapping layers and full depth handling', async () => {
    const fake = createTrackedFakeScene();
    let renderCalls = 0;

    const adapter = new ViroWebARAdapter({
      canvas: { width: 585, height: 1266, getContext: () => ({}), toDataURL: () => '' },
      capabilityEnvironment: {
        isSecureContext: true,
        hasWebGL2: true,
        hasWebAssembly: true,
        hasCameraApi: true,
        hasDeviceMotion: true,
      },
      requestMotionPermission: async () => true,
      loadIconPixels: async () => ({ pixels: new Uint8Array(16), width: 2, height: 2 }),
      renderMarkerPixels: () => {
        renderCalls += 1;
        return { pixels: new Uint8Array(512 * 768 * 4), width: 512, height: 768 };
      },
      createRenderer: async () => ({
        scene: fake.scene,
        canvasSize: { width: 585, height: 1266 },
        dispose: () => {},
      }),
      createArSession: (_r, cbs) => ({
        start: async () => {
          cbs.onStatus(3, 0.9, { confidence: 3, reason: 0 });
        },
        stop: () => {},
        hitTest: () => [],
      }),
    });

    await adapter.startSession({});
    await adapter.createAnchor(TEST_ICON, {
      type: 'plane',
      position: [0.3, -0.2, -2.0],
      rotation: [0, 0, 0],
      distanceMeters: 2.0,
    });
    await adapter.createAnchor(TEST_ICON, {
      type: 'plane',
      position: [0.9, -0.2, -2.0],
      rotation: [0, 0, 0],
      distanceMeters: 2.0,
    });

    // Only 1 child node per anchor (eliminates multi-quad Z-fighting flicker)
    const root1 = fake.attachedToRoot[0]!;
    const root2 = fake.attachedToRoot[1]!;
    assert.equal(fake.children.get(root1)?.length, 1);
    assert.equal(fake.children.get(root2)?.length, 1);
    // Offset puts canvas pin dot (y=728 on 512x768) at exact local X/Y origin (0, 0) with surface Z clearance
    assert.deepEqual(fake.positions.get(fake.children.get(root1)![0]!), [0, 0.86, 0.015]);
    // Depth read stays enabled (occlusion preserved); depth write disabled for clean alpha corners
    assert.ok([...fake.depthReads.values()].every((r) => r === true));
    assert.ok([...fake.depthWrites.values()].every((w) => w === false));
    // Reuses cached GPU texture & material across placements (2 placements -> 1 composite render & 1 material)
    assert.equal(renderCalls, 1);
    assert.equal(adapter.getDiagnostics().sharedResourcesCreated, 1);

    await adapter.stopSession();
  });
});
