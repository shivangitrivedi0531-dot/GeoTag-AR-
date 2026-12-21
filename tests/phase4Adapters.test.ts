import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { GeoTagARError } from '../src/core/errors';
import { GeoTagARSession } from '../src/core/session';
import { createCanvasStampCompositor } from '../src/core/photoStamp';
import { createNativeLocationProvider } from '../src/adapters/native/nativeLocationProvider';
import { createNativeStampCompositor } from '../src/adapters/native/nativeStampCompositor';
import { checkWebARCapabilities } from '../src/adapters/web/capabilityCheck';
import { ViroWebARAdapter, type WebSceneApiLike } from '../src/adapters/web/ViroWebARAdapter';
import type { ARIconDefinition, TrackingStatus } from '../src/core/types';

const SAMPLE_ICON: ARIconDefinition = {
  id: 'energy-infrastructure/core-energy-assets/dtr',
  name: 'DTR',
  subtitle: '(Distribution Transformer)',
  label: 'DTR',
  categoryId: 'energy-infrastructure',
  categoryName: 'Energy Infrastructure Asset Icons',
  subcategoryId: 'core-energy-assets',
  subcategoryName: 'Energy Infrastructure Asset Icons',
  source: { uri: 'https://example.test/icons/dtr.png' },
};

describe('createNativeLocationProvider', () => {
  it('requests Android permission, configures RN geolocation, and fetches fresh GPS fix', async () => {
    let configCalled = false;
    let permRequested = false;
    let seenMaxAge = -1;

    const provider = createNativeLocationProvider({
      platform: 'android',
      requestAndroidPermission: async () => {
        permRequested = true;
        return true;
      },
      geolocation: {
        setRNConfiguration: () => {
          configCalled = true;
        },
        getCurrentPosition: (ok, _err, opts) => {
          seenMaxAge = opts?.maximumAge ?? -1;
          ok({
            coords: { latitude: 23.0225, longitude: 72.5713, accuracy: 4.1 },
            timestamp: Date.now(),
          });
        },
      },
    });

    const fix = await provider.getCurrentPosition({
      enableHighAccuracy: true,
      timeoutMs: 5000,
      maximumAgeMs: 10_000,
    });

    assert.equal(configCalled, true);
    assert.equal(permRequested, true);
    assert.equal(seenMaxAge, 0);
    assert.equal(fix.latitude, 23.0225);
  });

  it('throws LOCATION_PERMISSION_DENIED when Android denies location', async () => {
    const provider = createNativeLocationProvider({
      platform: 'android',
      requestAndroidPermission: async () => false,
      geolocation: { getCurrentPosition: () => {} },
    });

    await assert.rejects(
      () =>
        provider.getCurrentPosition({
          enableHighAccuracy: true,
          timeoutMs: 3000,
          maximumAgeMs: 0,
        }),
      (e: unknown) => e instanceof GeoTagARError && e.code === 'LOCATION_PERMISSION_DENIED',
    );
  });

  it('requests authorization on iOS and maps GPS disabled error', async () => {
    let iosAuthCalled = false;
    const provider = createNativeLocationProvider({
      platform: 'ios',
      geolocation: {
        requestAuthorization: (ok) => {
          iosAuthCalled = true;
          ok?.();
        },
        getCurrentPosition: (_ok, err) => {
          err?.({ code: 2, message: 'Location services disabled' });
        },
      },
    });

    await assert.rejects(
      () =>
        provider.getCurrentPosition({
          enableHighAccuracy: true,
          timeoutMs: 3000,
          maximumAgeMs: 0,
        }),
      (e: unknown) => e instanceof GeoTagARError && e.code === 'LOCATION_DISABLED',
    );
    assert.equal(iosAuthCalled, true);
  });
});

describe('createNativeStampCompositor', () => {
  it('permanently renders dark semi-transparent wrapped bottom banner preserving orientation and resolution', async () => {
    let receivedOptions: {
      backgroundImage: { scale: number; rotate: number };
      watermarkTexts: Array<{
        style: {
          maxWidth: string;
          wrap: string;
          textBackgroundStyle: { type: string; color: string };
        };
      }>;
    } | null = null;
    const compositor = createNativeStampCompositor({
      jpegQuality: 95,
      marker: {
        getImageInfo: async ({ uri }) => ({
          width: 1080,
          height: 1920,
          mimeType: uri.endsWith('.jpg') ? 'image/jpeg' : 'image/png',
        }),
        markText: async (opts) => {
          receivedOptions = opts;
          return {
            uri: 'file:///cache/shot_stamped.jpg',
            mimeType: 'image/jpeg',
          };
        },
      },
    });

    const out = await compositor.composeStamp({
      sourceImageUri: 'file:///cache/shot.jpg',
      mimeType: 'image/jpeg',
      fileName: 'shot',
      lines: [
        'Very Long Engineering Site Name — Industrial Park Phase 4, Sector 12',
        'Lat: 23.022505, Lon: 72.571362',
        'Date/Time: 2026-12-21 06:45:00 UTC',
        'GPS Accuracy: ±4.1 m',
      ],
      location: {
        latitude: 23.022505,
        longitude: 72.571362,
        accuracyMeters: 4.1,
        locationTimestampIso: '2026-12-21T06:45:00.000Z',
        capturedAtIso: '2026-12-21T06:45:00.000Z',
        coordinateSource: 'device-gps',
        locationStatus: 'verified',
        geocodingStatus: 'resolved',
      },
      style: {
        barBackgroundRgba: 'rgba(15, 23, 42, 0.78)',
        textColor: '#FFFFFF',
        subTextColor: '#E2E8F0',
        minFontSizePx: 14,
      },
    });

    assert.equal(out.stamped, true);
    assert.equal(out.width, 1080);
    assert.equal(out.height, 1920);
    assert.equal(out.mimeType, 'image/jpeg');
    assert.ok(receivedOptions);
    const capturedOpts = receivedOptions as {
      backgroundImage: { scale: number; rotate: number };
      watermarkTexts: Array<{
        style: {
          maxWidth: string;
          wrap: string;
          textBackgroundStyle: { type: string; color: string };
        };
      }>;
    };
    assert.equal(capturedOpts.backgroundImage.scale, 1);
    assert.equal(capturedOpts.backgroundImage.rotate, 0);
    const wm = capturedOpts.watermarkTexts[0]!;
    assert.equal(wm.style.maxWidth, '94%');
    assert.equal(wm.style.wrap, 'word');
    assert.equal(wm.style.textBackgroundStyle.type, 'stretchX');
    assert.equal(wm.style.textBackgroundStyle.color, '#0F172AC7');
  });

  it('rejects empty output URI with STAMP_FAILED', async () => {
    const compositor = createNativeStampCompositor({
      marker: {
        getImageInfo: async () => ({ width: 800, height: 600 }),
        markText: async () => ({ uri: '', mimeType: 'image/png' }),
      },
    });

    await assert.rejects(
      () =>
        compositor.composeStamp({
          sourceImageUri: 'file:///cache/a.png',
          mimeType: 'image/png',
          fileName: 'a',
          lines: ['Line 1'],
          location: {
            latitude: 1,
            longitude: 2,
            accuracyMeters: 5,
            locationTimestampIso: '2026-12-21T06:45:00.000Z',
            capturedAtIso: '2026-12-21T06:45:00.000Z',
            coordinateSource: 'device-gps',
            locationStatus: 'verified',
            geocodingStatus: 'skipped',
          },
          style: {
            barBackgroundRgba: 'rgba(15, 23, 42, 0.78)',
            textColor: '#FFFFFF',
            subTextColor: '#E2E8F0',
            minFontSizePx: 14,
          },
        }),
      (e: unknown) => e instanceof GeoTagARError && e.code === 'STAMP_FAILED',
    );
  });
});

describe('checkWebARCapabilities', () => {
  it('reports 6dof-world when all tinyvio WebAR requirements are satisfied', () => {
    const caps = checkWebARCapabilities({
      isSecureContext: true,
      hasWebGL2: true,
      hasWebAssembly: true,
      hasCameraApi: true,
      hasDeviceMotion: true,
      requiresMotionPermission: true,
    });
    assert.equal(caps.supported, true);
    assert.equal(caps.tracking, '6dof-world');
    assert.equal(caps.compositeCapture, true);
    assert.ok(caps.reason?.includes('iOS Safari'));
  });

  it('reports unsupported when HTTPS, WebGL2, WASM, camera, or IMU is missing', () => {
    assert.equal(
      checkWebARCapabilities({
        isSecureContext: false,
        hasWebGL2: true,
        hasWebAssembly: true,
        hasCameraApi: true,
        hasDeviceMotion: true,
      }).supported,
      false,
    );
    assert.equal(
      checkWebARCapabilities({
        isSecureContext: true,
        hasWebGL2: true,
        hasWebAssembly: true,
        hasCameraApi: true,
        hasDeviceMotion: false,
      }).supported,
      false,
    );
  });
});

describe('ViroWebARAdapter', () => {
  function createFakeScene(): WebSceneApiLike & {
    rootNode: number;
    nodes: Set<number>;
    attachedToRoot: number[];
    removedFromParent: number[];
    texts: string[];
    destroyed: number[];
    billboards: number[];
    lightingModels: number[];
    blendModes: number[];
  } {
    const ROOT = 9999;
    let seq = 1;
    const nodes = new Set<number>();
    const attachedToRoot: number[] = [];
    const removedFromParent: number[] = [];
    const texts: string[] = [];
    const destroyed: number[] = [];
    const billboards: number[] = [];
    const lightingModels: number[] = [];
    const blendModes: number[] = [];
    return {
      rootNode: ROOT,
      nodes,
      attachedToRoot,
      removedFromParent,
      texts,
      destroyed,
      billboards,
      lightingModels,
      blendModes,
      getRootNode: () => ROOT,
      createNode: () => {
        const id = seq++;
        nodes.add(id);
        return id;
      },
      setNodePosition: () => {},
      setNodeScale: () => {},
      setNodeVisible: () => {},
      setNodeGeometry: () => {},
      setNodeBillboard: (_node, axis) => {
        if (axis !== null) billboards.push(axis);
      },
      addChildNode: (parent, child) => {
        if (parent === ROOT) attachedToRoot.push(child);
      },
      removeNodeFromParent: (node) => {
        removedFromParent.push(node);
      },
      destroyNode: (node) => {
        destroyed.push(node);
        nodes.delete(node);
      },
      createSurface: () => seq++,
      createText: (text) => {
        texts.push(text);
        return seq++;
      },
      setGeometryMaterials: () => true,
      createMaterial: () => seq++,
      setMaterialDiffuseColor: () => {},
      setMaterialLightingModel: (_mat, model) => {
        lightingModels.push(model);
      },
      setMaterialBlendMode: (_mat, mode) => {
        blendModes.push(mode);
      },
      createTextureRGBA: () => seq++,
      setMaterialTexture: () => {},
    };
  }

  it('requests preserveDrawingBuffer, maps RotationOnly honestly, anchors icon+name, and stamps composite capture', async () => {
    let contextOpts: Record<string, unknown> | undefined;
    let cleared = false;
    let statusCb: ((state: number, q: number, detail?: { confidence: number; reason: number }) => void) | null = null;
    const fakeScene = createFakeScene();
    const statuses: TrackingStatus[] = [];

    const adapter = new ViroWebARAdapter({
      canvas: {
        width: 1280,
        height: 720,
        getContext: (_type, opts) => {
          contextOpts = opts;
          return {
            COLOR_BUFFER_BIT: 1,
            DEPTH_BUFFER_BIT: 2,
            clearColor: () => {},
            clear: () => {
              cleared = true;
            },
          };
        },
        toDataURL: (mime) => `data:${mime ?? 'image/png'};base64,WEB_COMPOSITE`,
      },
      capabilityEnvironment: {
        isSecureContext: true,
        hasWebGL2: true,
        hasWebAssembly: true,
        hasCameraApi: true,
        hasDeviceMotion: true,
      },
      requestMotionPermission: async () => true,
      loadIconPixels: async () => ({
        pixels: new Uint8Array(4 * 4 * 4),
        width: 4,
        height: 4,
      }),
      createRenderer: async () => ({
        scene: fakeScene,
        canvasSize: { width: 1280, height: 720 },
        dispose: () => {},
      }),
      createArSession: (_renderer, cbs) => {
        statusCb = cbs.onStatus;
        return {
          start: async () => {},
          stop: () => {},
          hitTest: () => [
            {
              anchorId: 'p1',
              position: [0.1, -0.3, -1.6],
              normal: [0, 1, 0],
              distance: 1.6,
              kind: 'plane',
            },
          ],
        };
      },
    });

    const session = new GeoTagARSession(adapter, {
      icons: [SAMPLE_ICON],
      locationProvider: {
        getCurrentPosition: async () => ({
          latitude: 23.0225,
          longitude: 72.5713,
          accuracyMeters: 5.2,
          timestampMs: Date.now(),
        }),
      },
      reverseGeocoder: {
        reverseGeocode: async () => ({
          locationName: 'Web Test Site',
          address: 'Sector 11',
        }),
      },
      stampCompositor: createCanvasStampCompositor({
        loadImage: async () => ({ width: 1280, height: 720 }),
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
          toDataURL: (mime) => `data:${mime};base64,WEB_STAMPED`,
        }),
      }),
    });

    session.subscribe({ onTrackingChange: (s) => statuses.push(s) });
    await session.start();
    assert.equal(contextOpts?.preserveDrawingBuffer, true);

    // RotationOnly must be reported as 'limited', not full 'tracking'
    statusCb!(3, 0.4, { confidence: 1, reason: 2 });
    assert.equal(statuses[statuses.length - 1]?.state, 'limited');

    // Full metric tracking unlocks placement
    statusCb!(3, 0.9, { confidence: 3, reason: 0 });
    assert.equal(statuses[statuses.length - 1]?.state, 'tracking');

    // Focus-first default: do NOT attach any preview node before Apply Asset
    const focus = await session.updateFocusAtScreenPoint({ x: 0.5, y: 0.38 });
    assert.equal(focus.focusState, 'ready');
    assert.equal(fakeScene.attachedToRoot.length, 0, 'No asset node should render before Apply Asset');
    assert.equal(adapter.getDiagnostics().previewAttachedToRoot, false);

    const anchor = await session.applyFocusedAsset();
    assert.equal(anchor.iconName, 'DTR');
    assert.equal(fakeScene.texts.includes('DTR'), true);
    assert.equal(fakeScene.billboards.includes(1), true);
    assert.equal(fakeScene.attachedToRoot.length, 1, 'Only placed anchor node should attach to scene root');
    assert.ok(fakeScene.lightingModels.includes(0), 'Constant lighting model must be applied for unlit icons');
    assert.ok(fakeScene.blendModes.includes(1), 'Alpha blend mode must be applied for transparent PNG icons');
    assert.equal(adapter.getDiagnostics().anchorCount, 1);

    const shot = await session.capturePhoto({ fileName: 'web_shot' });
    assert.equal(shot.stamped, true);
    assert.equal(shot.processingStatus, 'stamped');
    assert.equal(shot.imageUri, 'data:image/png;base64,WEB_STAMPED');
    assert.equal(shot.locationStamp?.locationName, 'Web Test Site');
    assert.equal(shot.assets[0]?.iconName, 'DTR');
    assert.equal(shot.assets[0]?.categoryId, 'energy-infrastructure');

    await session.removeAnchor(anchor.anchorId);
    assert.ok(fakeScene.removedFromParent.length > 0);
    assert.ok(fakeScene.destroyed.length > 0);
    await session.stop();
    assert.equal(cleared, true, 'WebGL canvas must clear frozen frame on stop');
  });

  it('rejects session start cleanly when iOS DeviceMotion permission is denied', async () => {
    const adapter = new ViroWebARAdapter({
      canvas: {
        width: 640,
        height: 480,
        getContext: () => ({}),
        toDataURL: () => '',
      },
      requestMotionPermission: async () => false,
    });

    await assert.rejects(
      () => adapter.startSession({}),
      (e: unknown) => e instanceof GeoTagARError && e.code === 'CAMERA_PERMISSION_DENIED',
    );
  });
});
