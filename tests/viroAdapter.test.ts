import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { GeoTagARError } from '../src/core/errors';
import { ViroARAdapter } from '../src/adapters/native/ViroARAdapter';
import type { TrackingStatus } from '../src/core/types';
import type { ViroARHitTestResult } from '../src/adapters/native/viroTypes';

describe('ViroARAdapter', () => {
  it('detects supported and unsupported devices via injected probe', async () => {
    const supported = new ViroARAdapter({
      platform: 'android',
      probeSupport: async () => ({ isARSupported: true }),
    });
    const capsOk = await supported.checkCapabilities();
    assert.equal(capsOk.supported, true);
    assert.equal(capsOk.tracking, '6dof-world');
    assert.equal(capsOk.compositeCapture, true);

    const unsupported = new ViroARAdapter({
      platform: 'ios',
      probeSupport: async () => ({ isARSupported: false }),
    });
    const capsNo = await unsupported.checkCapabilities();
    assert.equal(capsNo.supported, false);
    assert.equal(capsNo.tracking, 'unsupported');
  });

  it('maps Viro tracking constants and reasons accurately', async () => {
    const adapter = new ViroARAdapter({
      platform: 'android',
      probeSupport: async () => ({ isARSupported: true }),
    });
    const events: TrackingStatus[] = [];
    await adapter.startSession({ onTrackingChanged: (s) => events.push(s) });

    adapter.handleTrackingUpdated(3, 1); // NORMAL / NONE
    adapter.handleTrackingUpdated(2, 2); // LIMITED / EXCESSIVE_MOTION
    adapter.handleTrackingUpdated(1, 4); // UNAVAILABLE / INSUFFICIENT_LIGHT

    assert.equal(events[0]?.state, 'tracking');
    assert.equal(events[0]?.reason, 'none');
    assert.equal(events[1]?.state, 'limited');
    assert.equal(events[1]?.reason, 'excessive-motion');
    assert.equal(events[2]?.state, 'lost');
    assert.equal(events[2]?.reason, 'insufficient-light');
  });

  it('prioritizes plane hits, preserves anchor coordinates, and carries full asset metadata', async () => {
    const adapter = new ViroARAdapter({
      platform: 'android',
      probeSupport: async () => ({ isARSupported: true }),
    });
    await adapter.startSession({});

    const fakeHits: ViroARHitTestResult[] = [
      {
        type: 'FeaturePoint',
        hasDepthData: false,
        transform: { position: [9, 9, 9], rotation: [0, 0, 0], scale: [1, 1, 1] },
      },
      {
        type: 'ExistingPlaneUsingExtent',
        hasDepthData: true,
        depthValue: 1.8,
        transform: { position: [0.2, -0.5, -1.8], rotation: [0, 10, 0], scale: [1, 1, 1] },
      },
    ];

    adapter.attachScene({
      performARHitTestWithPoint: async () => fakeHits,
    });
    adapter.attachNavigator({
      takeScreenshot: async (fileName) => ({
        success: true,
        url: `file:///cache/${fileName}.png`,
      }),
      resetARSession: () => {},
    });

    const hit = await adapter.performHitTest({ x: 0.5, y: 0.5 });
    assert.equal(hit?.type, 'plane');
    assert.deepEqual(hit?.position, [0.2, -0.5, -1.8]);
    assert.equal(hit?.distanceMeters, 1.8);

    const anchor = await adapter.createAnchor(
      {
        id: 'communication-infrastructure/communication-towers-structures/mobile-tower',
        name: 'Mobile Tower',
        subtitle: '(Lattice Tower)',
        label: 'Mobile Tower',
        categoryId: 'communication-infrastructure',
        categoryName: 'Communication Infrastructure Asset Icons',
        subcategoryId: 'communication-towers-structures',
        subcategoryName: 'Communication Towers & Structures',
        source: { uri: 'asset://mobile-tower.png' },
      },
      hit!,
    );
    assert.equal(anchor.iconName, 'Mobile Tower');
    assert.equal(anchor.categoryId, 'communication-infrastructure');
    assert.equal(anchor.subcategoryId, 'communication-towers-structures');

    // Mutating returned hit must not corrupt stored anchor transform
    (hit!.position as number[])[0] = 999;
    assert.deepEqual(adapter.getPlacedAnchors()[0]?.position, [0.2, -0.5, -1.8]);

    const shot = await adapter.captureFrame({ fileName: 'tower_shot' });
    assert.equal(shot.assets.length, 1);
    assert.equal(shot.assets[0]?.iconName, 'Mobile Tower');
    assert.equal(shot.assets[0]?.categoryName, 'Communication Infrastructure Asset Icons');
    assert.equal(shot.assets[0]?.subcategoryName, 'Communication Towers & Structures');
  });

  it('throws SCENE_NOT_READY when hit-testing or capturing before view mounts', async () => {
    const adapter = new ViroARAdapter({
      platform: 'android',
      probeSupport: async () => ({ isARSupported: true }),
    });
    await assert.rejects(
      () => adapter.performHitTest({ x: 0.5, y: 0.5 }),
      (err: unknown) => err instanceof GeoTagARError && err.code === 'SCENE_NOT_READY',
    );
    await assert.rejects(
      () => adapter.captureFrame(),
      (err: unknown) => err instanceof GeoTagARError && err.code === 'SCENE_NOT_READY',
    );
  });

  it('handles screenshot failure and resets native AR session on stop', async () => {
    let resetCalled = false;
    const adapter = new ViroARAdapter({
      platform: 'android',
      probeSupport: async () => ({ isARSupported: true }),
    });
    await adapter.startSession({});
    adapter.attachNavigator({
      takeScreenshot: async () => ({ success: false, errorCode: 2 }),
      resetARSession: () => {},
    });
    await assert.rejects(
      () => adapter.captureFrame({ fileName: 'bad' }),
      (err: unknown) => err instanceof GeoTagARError && err.code === 'CAPTURE_FAILED',
    );

    adapter.attachNavigator({
      takeScreenshot: async () => ({ success: true, url: 'file:///x.png' }),
      resetARSession: () => {
        resetCalled = true;
      },
    });
    await adapter.stopSession();
    assert.equal(resetCalled, true);
  });
});
