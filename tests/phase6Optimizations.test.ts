import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  createCachedReverseGeocoder,
  parseNominatimResponse,
} from '../src/core/location';
import {
  isAccidentalDuplicatePlacement,
  smoothHitPose,
} from '../src/core/placement';
import { formatStampLines } from '../src/core/photoStamp';
import { GeoTagARSession } from '../src/core/session';
import { ViroWebARAdapter } from '../src/adapters/web/ViroWebARAdapter';
import type { ARIconDefinition, HitTestResult } from '../src/core/types';

describe('Phase 6 placement smoothing & duplicate protection', () => {
  it('smooths small hit-test jitter and snaps cleanly on large jumps', () => {
    const prev: HitTestResult = {
      type: 'plane',
      position: [0, 0, -2.0],
      rotation: [0, 0, 0],
      distanceMeters: 2.0,
    };
    const jitter: HitTestResult = {
      type: 'plane',
      position: [0.06, 0, -2.0],
      rotation: [0, 0, 0],
      distanceMeters: 2.0,
    };
    const smoothed = smoothHitPose(prev, jitter, 0.35, 0.35);
    assert.ok(smoothed.position[0] > 0.01 && smoothed.position[0] < 0.04);

    const farJump: HitTestResult = {
      type: 'plane',
      position: [1.5, 0, -3.0],
      rotation: [0, 0, 0],
      distanceMeters: 3.35,
    };
    const snapped = smoothHitPose(prev, farJump, 0.35, 0.35);
    assert.deepEqual(snapped.position, [1.5, 0, -3.0]);
  });

  it('blocks rapid accidental double-taps while permitting intentional multi-asset placement', () => {
    const now = Date.now();
    const existing = [
      {
        iconId: 'energy/core/dtr',
        position: [0.1, 0, -1.5] as const,
        createdAtIso: new Date(now - 300).toISOString(),
      },
    ];
    // Same icon, same spot, within 1.5s -> blocked
    assert.equal(
      isAccidentalDuplicatePlacement(existing, 'energy/core/dtr', [0.12, 0, -1.5], now),
      true,
    );
    // Different icon, same spot -> allowed
    assert.equal(
      isAccidentalDuplicatePlacement(existing, 'roads/bridge/flyover', [0.12, 0, -1.5], now),
      false,
    );
    // Same icon, moved spot -> allowed
    assert.equal(
      isAccidentalDuplicatePlacement(existing, 'energy/core/dtr', [0.8, 0, -1.5], now),
      false,
    );
    // Same icon, same spot, after window -> allowed
    assert.equal(
      isAccidentalDuplicatePlacement(existing, 'energy/core/dtr', [0.1, 0, -1.5], now + 2000),
      false,
    );
  });
});

describe('Phase 6 dynamic reverse geocoding & local timezone stamp', () => {
  it('parses Nominatim addressdetails cleanly into structured India/global fields', () => {
    const parsed = parseNominatimResponse({
      name: 'Kartavya Path',
      display_name: 'Kartavya Path, Raisina Hill, New Delhi, Delhi, 110001, India',
      address: {
        road: 'Kartavya Path',
        suburb: 'Raisina Hill',
        city: 'New Delhi',
        state_district: 'New Delhi',
        state: 'Delhi',
        postcode: '110001',
        country: 'India',
      },
    });
    assert.equal(parsed.locationName, 'Kartavya Path');
    assert.equal(parsed.addressDetails?.street, 'Kartavya Path');
    assert.equal(parsed.addressDetails?.postalCode, '110001');
    assert.equal(parsed.addressDetails?.country, 'India');
    assert.ok(parsed.address?.includes('Delhi'));
    assert.ok(parsed.address?.includes('110001'));
  });

  it('caches nearby reverse-geocode lookups safely and never reuses across distinct locations', async () => {
    let calls = 0;
    const cached = createCachedReverseGeocoder({
      reverseGeocode: async (lat) => {
        calls += 1;
        return { locationName: `Place ${lat.toFixed(4)}`, address: `Addr ${calls}` };
      },
    });

    const a1 = await cached.reverseGeocode(23.02251, 72.57131);
    const a2 = await cached.reverseGeocode(23.02252, 72.57132); // same ~11m cell
    assert.equal(calls, 1);
    assert.equal(a1.locationName, a2.locationName);

    const b1 = await cached.reverseGeocode(28.6139, 77.209); // completely different location
    assert.equal(calls, 2);
    assert.notEqual(b1.locationName, a1.locationName);
  });

  it('prints local capture time with timezone on the photo stamp while keeping UTC metadata separate', () => {
    const lines = formatStampLines({
      latitude: 28.6139,
      longitude: 77.209,
      accuracyMeters: 4.5,
      locationName: 'Site Gate',
      address: 'Road 1, New Delhi, 110001, India',
      locationTimestampIso: '2026-12-21T09:30:00.000Z',
      capturedAtIso: '2026-12-21T09:30:05.000Z',
      localCapturedAt: '2026-12-21 15:00:05 UTC+05:30',
      timezone: 'Asia/Kolkata (UTC+05:30)',
      coordinateSource: 'device-gps',
      locationStatus: 'verified',
      geocodingStatus: 'resolved',
    });
    assert.equal(lines[2], 'Date/Time: 2026-12-21 15:00:05 UTC+05:30');
  });
});

describe('Phase 6 WebAR texture & material caching', () => {
  it('reuses decoded pixels, GPU textures, and shared materials across repeated placements', async () => {
    let decodeCalls = 0;
    let texCreates = 0;
    let matCreates = 0;
    let seq = 1;

    const scene = {
      getRootNode: () => 9999,
      createNode: () => seq++,
      setNodePosition: () => {},
      setNodeRotation: () => {},
      setNodeScale: () => {},
      setNodeVisible: () => {},
      setNodeGeometry: () => {},
      setNodeBillboard: () => {},
      addChildNode: () => {},
      removeNodeFromParent: () => {},
      destroyNode: () => {},
      createSurface: () => seq++,
      createText: () => seq++,
      setGeometryMaterials: () => true,
      createMaterial: () => {
        matCreates += 1;
        return seq++;
      },
      setMaterialDiffuseColor: () => {},
      createTextureRGBA: () => {
        texCreates += 1;
        return seq++;
      },
      setMaterialTexture: () => {},
    };

    const adapter = new ViroWebARAdapter({
      canvas: {
        width: 1170,
        height: 2532,
        getContext: () => ({}),
        toDataURL: () => 'data:image/png;base64,X',
      },
      capabilityEnvironment: {
        isSecureContext: true,
        hasWebGL2: true,
        hasWebAssembly: true,
        hasCameraApi: true,
        hasDeviceMotion: true,
      },
      requestMotionPermission: async () => true,
      loadIconPixels: async () => {
        decodeCalls += 1;
        return { pixels: new Uint8Array(160 * 160 * 4), width: 160, height: 160 };
      },
      createRenderer: async () => ({
        scene,
        canvasSize: { width: 1170, height: 2532 },
        dispose: () => {},
      }),
      createArSession: (_r, cbs) => ({
        start: async () => {
          cbs.onStatus(3, 0.9, { confidence: 3, reason: 0 });
        },
        stop: () => {},
        hitTest: () => [
          { anchorId: 'p1', position: [0.1, -0.3, -1.5], normal: [0, 1, 0], distance: 1.5, kind: 'plane' },
        ],
      }),
    });

    const icon: ARIconDefinition = {
      id: 'a/b/c',
      name: 'DTR',
      label: 'DTR',
      categoryId: 'a',
      categoryName: 'A',
      subcategoryId: 'b',
      subcategoryName: 'B',
      source: { uri: '/x.png' },
    };

    const session = new GeoTagARSession(adapter, { icons: [icon] });
    await session.start();
    for (let i = 0; i < 10; i++) {
      await adapter.createAnchor(icon, {
        type: 'plane',
        position: [i * 0.25, -0.3, -1.5],
        rotation: [0, 0, 0],
        distanceMeters: 1.5,
      });
    }

    // Compare against Phase 5 baseline (decodeCalls=10, texCreates=10, matCreates=30)
    assert.equal(decodeCalls, 1);
    assert.equal(texCreates, 1);
    assert.equal(matCreates, 4); // 1 card + 1 label + 1 base-pin + 1 icon material
    assert.equal(adapter.getDiagnostics().textureCacheHits, 9);
    await session.stop();
  });
});
