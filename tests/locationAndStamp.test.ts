import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { GeoTagARError } from '../src/core/errors';
import {
  LocationService,
  createHttpReverseGeocoder,
  createNavigatorGeolocationProvider,
  validatePositionFix,
} from '../src/core/location';
import {
  STAMP_DEFAULT_STYLE,
  applyPermanentStamp,
  createCanvasStampCompositor,
  formatStampLines,
} from '../src/core/photoStamp';
import { GeoTagARSession } from '../src/core/session';
import type {
  ARAdapterCallbacks,
  ARCapabilities,
  ARIconDefinition,
  CaptureAssetMetadata,
  CaptureOptions,
  CaptureResult,
  GeoPositionFix,
  GeoTagARAdapter,
  HitTestResult,
  PlacedAnchor,
  StampCompositor,
} from '../src/core/types';

class FakeARAdapter implements GeoTagARAdapter {
  readonly platform = 'android' as const;
  private callbacks: ARAdapterCallbacks = {};
  private anchors = new Map<string, PlacedAnchor>();
  private seq = 0;
  private frameSeq = 0;

  async checkCapabilities(): Promise<ARCapabilities> {
    return {
      platform: 'android',
      supported: true,
      tracking: '6dof-world',
      markerlessTracking: true,
      hitTesting: true,
      compositeCapture: true,
    };
  }
  async startSession(callbacks: ARAdapterCallbacks): Promise<void> {
    this.callbacks = callbacks;
  }
  setTrackingNormal(): void {
    this.callbacks.onTrackingChanged?.({
      state: 'tracking',
      reason: 'none',
      updatedAtIso: new Date().toISOString(),
    });
  }
  async stopSession(): Promise<void> {
    this.anchors.clear();
  }
  setPreviewIcon(): void {}
  async performHitTest(): Promise<HitTestResult | null> {
    return {
      type: 'plane',
      position: [0.3, -0.5, -2.0],
      rotation: [0, 0, 0],
      distanceMeters: 2.0,
    };
  }
  async createAnchor(icon: ARIconDefinition, hit: HitTestResult): Promise<PlacedAnchor> {
    const now = new Date().toISOString();
    const anchor: PlacedAnchor = {
      anchorId: `anc-${++this.seq}`,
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
    const existing = this.anchors.get(anchorId)!;
    const updated: PlacedAnchor = { ...existing, position: [...hit.position] as [number, number, number] };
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
    const n = ++this.frameSeq;
    return {
      imageUri: `file:///cache/raw_${n}.png`,
      fileName: options?.fileName ?? `raw_${n}`,
      width: 1920,
      height: 1080,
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

describe('location validation & provider errors', () => {
  const NOW = 1_766_300_000_000;

  it('accepts valid, accurate, fresh GPS fixes', () => {
    assert.doesNotThrow(() =>
      validatePositionFix(
        { latitude: 23.022505, longitude: 72.571362, accuracyMeters: 4.5, timestampMs: NOW - 2000 },
        { nowMs: () => NOW, maxAccuracyMeters: 50, maxAgeMs: 30_000 },
      ),
    );
  });

  it('rejects out-of-range coordinates, inaccurate fixes, and stale fixes', () => {
    assert.throws(
      () =>
        validatePositionFix(
          { latitude: 99, longitude: 72, accuracyMeters: 5, timestampMs: NOW },
          { nowMs: () => NOW },
        ),
      (e: unknown) => e instanceof GeoTagARError && e.code === 'LOCATION_UNAVAILABLE',
    );
    assert.throws(
      () =>
        validatePositionFix(
          { latitude: 23, longitude: 72, accuracyMeters: 180, timestampMs: NOW },
          { nowMs: () => NOW, maxAccuracyMeters: 50 },
        ),
      (e: unknown) => e instanceof GeoTagARError && e.code === 'LOCATION_INACCURATE',
    );
    assert.throws(
      () =>
        validatePositionFix(
          { latitude: 23, longitude: 72, accuracyMeters: 5, timestampMs: NOW - 120_000 },
          { nowMs: () => NOW, maxAgeMs: 30_000 },
        ),
      (e: unknown) => e instanceof GeoTagARError && e.code === 'LOCATION_STALE',
    );
  });

  it('maps navigator.geolocation permission denied, disabled, and timeout errors', async () => {
    const permDenied = createNavigatorGeolocationProvider({
      getCurrentPosition: (_ok, err) => err({ code: 1, message: 'Denied by user' }),
    });
    await assert.rejects(
      () => permDenied.getCurrentPosition({ enableHighAccuracy: true, timeoutMs: 1000, maximumAgeMs: 0 }),
      (e: unknown) => e instanceof GeoTagARError && e.code === 'LOCATION_PERMISSION_DENIED',
    );

    const disabled = createNavigatorGeolocationProvider({
      getCurrentPosition: (_ok, err) => err({ code: 2, message: 'GPS off' }),
    });
    await assert.rejects(
      () => disabled.getCurrentPosition({ enableHighAccuracy: true, timeoutMs: 1000, maximumAgeMs: 0 }),
      (e: unknown) => e instanceof GeoTagARError && e.code === 'LOCATION_DISABLED',
    );

    const timedOut = createNavigatorGeolocationProvider({
      getCurrentPosition: (_ok, err) => err({ code: 3, message: 'Timed out' }),
    });
    await assert.rejects(
      () => timedOut.getCurrentPosition({ enableHighAccuracy: true, timeoutMs: 1000, maximumAgeMs: 0 }),
      (e: unknown) => e instanceof GeoTagARError && e.code === 'LOCATION_TIMEOUT',
    );
  });

  it('handles HTTP reverse geocoding success and network failure without fabricating address', async () => {
    const geocoderOk = createHttpReverseGeocoder({
      buildUrl: (lat, lon) => `https://example.test/rev?lat=${lat}&lon=${lon}`,
      parseResponse: (json) => {
        const obj = json as { name?: string; display_name?: string };
        return { locationName: obj.name, address: obj.display_name };
      },
      fetchImpl: async () =>
        ({
          ok: true,
          status: 200,
          json: async () => ({ name: 'Substation A', display_name: 'Plot 12, Industrial Estate' }),
        }) as Response,
    });

    const resolved = await geocoderOk.reverseGeocode(23.0225, 72.5713);
    assert.equal(resolved.locationName, 'Substation A');
    assert.equal(resolved.address, 'Plot 12, Industrial Estate');

    const serviceFail = new LocationService({
      provider: {
        getCurrentPosition: async () => ({
          latitude: 23.0225,
          longitude: 72.5713,
          accuracyMeters: 6,
          timestampMs: NOW,
        }),
      },
      reverseGeocoder: {
        reverseGeocode: async () => {
          throw new Error('Network offline');
        },
      },
      nowMs: () => NOW,
    });

    const loc = await serviceFail.captureLocation(new Date(NOW).toISOString());
    assert.equal(loc.locationStatus, 'verified');
    assert.equal(loc.geocodingStatus, 'failed');
    assert.equal(loc.address, undefined);
    assert.equal(loc.locationName, undefined);
  });
});

describe('photo stamping & repeated captures', () => {
  it('formats stamp lines honestly with location name, address, coords, timestamp, and accuracy', () => {
    const lines = formatStampLines({
      latitude: 23.022505,
      longitude: 72.571362,
      accuracyMeters: 5.4,
      locationName: 'Substation A',
      address: 'Sector 11, Gandhinagar',
      locationTimestampIso: '2026-12-21T06:40:00.000Z',
      capturedAtIso: '2026-12-21T06:40:02.000Z',
      coordinateSource: 'device-gps',
      locationStatus: 'verified',
      geocodingStatus: 'resolved',
    });

    assert.equal(lines.length, 4);
    assert.equal(lines[0], 'Substation A — Sector 11, Gandhinagar');
    assert.equal(lines[1], 'Lat: 23.022505, Lon: 72.571362');
    assert.ok(lines[2]!.startsWith('Date/Time: 2026-12-21 '));
    assert.ok(lines[2]!.includes('UTC'));
    assert.equal(lines[3], 'GPS Accuracy: ±5.4 m');
  });

  it('draws dark semi-transparent bottom strip while preserving resolution, aspect ratio, and orientation', async () => {
    const drawOps: Array<Record<string, unknown>> = [];
    const compositor = createCanvasStampCompositor({
      loadImage: async () => ({ width: 1080, height: 1920 }), // portrait
      createCanvas: (width, height) => ({
        width,
        height,
        getContext: () => ({
          fillStyle: '',
          font: '',
          textBaseline: '',
          drawImage: (_img, dx, dy, dw, dh) => drawOps.push({ op: 'drawImage', dx, dy, dw, dh }),
          fillRect: (x, y, w, h) => drawOps.push({ op: 'fillRect', x, y, w, h }),
          fillText: (text, x, y) => drawOps.push({ op: 'fillText', text, x, y }),
        }),
        toDataURL: (mime) => `data:${mime};base64,STAMPED`,
      }),
    });

    const raw: CaptureResult = {
      imageUri: 'file:///cache/shot.png',
      fileName: 'shot',
      width: 1080,
      height: 1920,
      mimeType: 'image/png',
      savedToCameraRoll: false,
      placedAnchors: [],
      assets: [],
      coordinateSource: 'device-gps',
      locationStatus: 'unavailable',
      processingStatus: 'raw',
      stamped: false,
      capturedAtIso: '2026-12-21T06:40:02.000Z',
    };

    const stamped = await applyPermanentStamp(
      raw,
      {
        latitude: 19.076,
        longitude: 72.8777,
        accuracyMeters: 4,
        locationName: 'Test Site',
        address: 'Road 1',
        locationTimestampIso: '2026-12-21T06:40:00.000Z',
        capturedAtIso: '2026-12-21T06:40:02.000Z',
        coordinateSource: 'device-gps',
        locationStatus: 'verified',
        geocodingStatus: 'resolved',
      },
      compositor,
    );

    assert.equal(stamped.stamped, true);
    assert.equal(stamped.processingStatus, 'stamped');
    assert.equal(stamped.width, 1080);
    assert.equal(stamped.height, 1920);
    assert.equal(drawOps[0]?.op, 'drawImage');
    assert.equal(drawOps[0]?.dw, 1080);
    assert.equal(drawOps[0]?.dh, 1920);
    const bar = drawOps.find((op) => op.op === 'fillRect');
    assert.ok(bar && (bar.y as number) > 1600 && bar.w === 1080);
    const texts = drawOps.filter((op) => op.op === 'fillText');
    assert.equal(texts.length, 4);
    assert.equal(STAMP_DEFAULT_STYLE.barBackgroundRgba, 'rgba(15, 23, 42, 0.78)');
  });

  it('never silently returns an unstamped image when compositor fails or is missing', async () => {
    const adapter = new FakeARAdapter();
    const failingCompositor: StampCompositor = {
      composeStamp: async () => {
        throw new Error('Out of memory');
      },
    };
    const now = Date.now();
    const session = new GeoTagARSession(adapter, {
      icons: [
        {
          id: 'energy/core/dtr',
          name: 'DTR',
          subtitle: '(Distribution Transformer)',
          label: 'DTR',
          categoryId: 'energy',
          categoryName: 'Energy Infrastructure Asset Icons',
          subcategoryId: 'core',
          subcategoryName: 'Core',
          source: { uri: 'asset://dtr.png' },
        },
      ],
      locationProvider: {
        getCurrentPosition: async () => ({
          latitude: 23.0225,
          longitude: 72.5713,
          accuracyMeters: 5,
          timestampMs: now,
        }),
      },
      stampCompositor: failingCompositor,
    });

    await session.start();
    await assert.rejects(
      () => session.capturePhoto(),
      (e: unknown) => e instanceof GeoTagARError && e.code === 'STAMP_FAILED',
    );
  });

  it('keeps repeated captures isolated with fresh GPS, geocoding, and full asset metadata', async () => {
    const fixes: GeoPositionFix[] = [
      { latitude: 23.0225, longitude: 72.5713, accuracyMeters: 4.2, timestampMs: Date.now() },
      { latitude: 28.6139, longitude: 77.209, accuracyMeters: 7.8, timestampMs: Date.now() + 1000 },
    ];
    const places = [
      { locationName: 'Site Alpha', address: 'Plot 1, West' },
      { locationName: 'Site Beta', address: 'Plot 9, North' },
    ];
    let fixIdx = 0;

    const adapter = new FakeARAdapter();
    const session = new GeoTagARSession(adapter, {
      icons: [
        {
          id: 'energy-infrastructure/core-energy-assets/dtr',
          name: 'DTR',
          subtitle: '(Distribution Transformer)',
          label: 'DTR',
          categoryId: 'energy-infrastructure',
          categoryName: 'Energy Infrastructure Asset Icons',
          subcategoryId: 'core-energy-assets',
          subcategoryName: 'Energy Infrastructure Asset Icons',
          source: { uri: 'asset://dtr.png' },
        },
        {
          id: 'roads-highways/bridges-flyovers/flyover',
          name: 'Flyover',
          subtitle: '(Elevated Road)',
          label: 'Flyover',
          categoryId: 'roads-highways',
          categoryName: 'Civil Infrastructure Asset Icons – Roads & Highways',
          subcategoryId: 'bridges-flyovers',
          subcategoryName: 'Bridges & Flyovers',
          source: { uri: 'asset://flyover.png' },
        },
      ],
      locationProvider: {
        getCurrentPosition: async (opts) => {
          assert.equal(opts.maximumAgeMs, 0);
          return fixes[fixIdx]!;
        },
      },
      reverseGeocoder: {
        reverseGeocode: async () => places[fixIdx++]!,
      },
      stampCompositor: createCanvasStampCompositor({
        loadImage: async () => ({ width: 1920, height: 1080 }),
        createCanvas: (w, h) => ({
          width: w,
          height: h,
          getContext: () => ({
            fillStyle: '',
            font: '',
            textBaseline: '',
            drawImage: () => {},
            fillRect: () => {},
            fillText: () => {},
          }),
          toDataURL: (mime) => `data:${mime};base64,IMG_${fixIdx}`,
        }),
      }),
    });

    await session.start();
    adapter.setTrackingNormal();
    const a1 = await session.placeIconAtScreenPoint({ x: 0.5, y: 0.5 });

    const shot1 = await session.capturePhoto({ fileName: 'capture_1' });
    assert.equal(shot1.stamped, true);
    assert.equal(shot1.processingStatus, 'stamped');
    assert.equal(shot1.coordinateSource, 'device-gps');
    assert.equal(shot1.locationStamp?.latitude, 23.0225);
    assert.equal(shot1.locationStamp?.locationName, 'Site Alpha');
    assert.equal(shot1.assets[0]?.iconName, 'DTR');
    assert.equal(shot1.assets[0]?.iconSubtitle, '(Distribution Transformer)');
    assert.equal(shot1.assets[0]?.categoryId, 'energy-infrastructure');
    assert.equal(shot1.assets[0]?.subcategoryId, 'core-energy-assets');

    // Replace anchor and capture again — zero bleed from capture 1
    await session.removeAnchor(a1.anchorId);
    session.selectIcon('roads-highways/bridges-flyovers/flyover');
    await session.placeIconAtScreenPoint({ x: 0.5, y: 0.5 });

    const shot2 = await session.capturePhoto({ fileName: 'capture_2' });
    assert.equal(shot2.stamped, true);
    assert.equal(shot2.locationStamp?.latitude, 28.6139);
    assert.equal(shot2.locationStamp?.locationName, 'Site Beta');
    assert.equal(shot2.locationStamp?.address, 'Plot 9, North');
    assert.equal(shot2.assets.length, 1);
    assert.equal(shot2.assets[0]?.iconName, 'Flyover');
    assert.equal(shot2.assets[0]?.categoryId, 'roads-highways');
    // Confirm capture 1 stayed completely untouched
    assert.equal(shot1.locationStamp?.latitude, 23.0225);
    assert.equal(shot1.assets[0]?.iconName, 'DTR');
  });
});
