import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { IconRegistry } from '../src/core/iconRegistry';
import { LocationService } from '../src/core/location';
import { createCanvasStampCompositor, formatStampLines } from '../src/core/photoStamp';
import { GeoTagARSession } from '../src/core/session';
import { ViroWebARAdapter } from '../src/adapters/web/ViroWebARAdapter';
import type { ARIconDefinition, GeoPositionFix } from '../src/core/types';

// Resolve repo root safely whether executed from repo root or node_modules/.cache/geotag-test
function findRepoRoot(): string {
  let dir = process.cwd();
  for (let i = 0; i < 6; i++) {
    if (fs.existsSync(path.join(dir, 'src/assets/icons/catalog.ts'))) {
      return dir;
    }
    const parent = path.dirname(dir);
    if (parent === dir) break;
    dir = parent;
  }
  throw new Error('Unable to locate repository root.');
}

const REPO_ROOT = findRepoRoot();

function readSourceFiles(relDir: string): Array<{ file: string; text: string }> {
  const full = path.join(REPO_ROOT, relDir);
  return fs
    .readdirSync(full)
    .filter((f) => f.endsWith('.ts') || f.endsWith('.tsx'))
    .map((f) => ({
      file: `${relDir}/${f}`,
      text: fs.readFileSync(path.join(full, f), 'utf-8'),
    }));
}

describe('SDK cross-platform import isolation', () => {
  it('keeps src/index.ts and src/core free of native and web-engine runtime imports', () => {
    const coreFiles = [
      { file: 'src/index.ts', text: fs.readFileSync(path.join(REPO_ROOT, 'src/index.ts'), 'utf-8') },
      ...readSourceFiles('src/core'),
    ];
    const forbidden = [
      'react-native',
      '@reactvision/react-viro',
      '@reactvision/viro-web-renderer',
      '@react-native-community/geolocation',
      'react-native-image-marker',
    ];
    for (const { file, text } of coreFiles) {
      for (const pkg of forbidden) {
        const importPattern = new RegExp(`from ['"]${pkg}['"]|import\\(['"]${pkg}['"]\\)`);
        assert.equal(
          importPattern.test(text),
          false,
          `${file} must not import platform package '${pkg}'`,
        );
      }
    }
  });

  it('keeps native adapter free of WebAR imports and web adapter free of React Native imports', () => {
    for (const { file, text } of readSourceFiles('src/adapters/native')) {
      assert.equal(
        /from ['"]@reactvision\/viro-web-renderer['"]|import\(['"]@reactvision\/viro-web-renderer['"]\)/.test(text),
        false,
        `${file} must not import @reactvision/viro-web-renderer`,
      );
    }
    const nativeOnly = [
      'react-native',
      '@reactvision/react-viro',
      '@react-native-community/geolocation',
      'react-native-image-marker',
    ];
    for (const { file, text } of readSourceFiles('src/adapters/web')) {
      for (const pkg of nativeOnly) {
        const importPattern = new RegExp(`from ['"]${pkg}['"]|import\\(['"]${pkg}['"]\\)`);
        assert.equal(
          importPattern.test(text),
          false,
          `${file} must not import native package '${pkg}'`,
        );
      }
    }
  });
});

describe('358-icon catalog integrity', () => {
  it('loads all 8 categories, 64 subcategories, and 358 valid PNG icons into IconRegistry', () => {
    const raw = fs.readFileSync(path.join(REPO_ROOT, 'src/assets/icons/catalog.ts'), 'utf-8');
    const iconRegex =
      /\{\s*id:\s*("[^"]+"),\s*name:\s*("[^"]+"),(?:\s*subtitle:\s*("[^"]*"),)?\s*label:\s*("[^"]+"),\s*categoryId:\s*("[^"]+"),\s*categoryName:\s*("[^"]+"),\s*subcategoryId:\s*("[^"]+"),\s*subcategoryName:\s*("[^"]+"),\s*source:\s*require\(("[^"]+")\),\s*defaultScale:\s*(\[[^\]]+\]),?\s*\}/g;

    const icons: ARIconDefinition[] = [];
    let match: RegExpExecArray | null;
    while ((match = iconRegex.exec(raw)) !== null) {
      const rel = (JSON.parse(match[9]!) as string).replace(/^\.\//, '');
      const pngPath = path.join(REPO_ROOT, 'src/assets/icons', rel);
      assert.equal(fs.existsSync(pngPath), true, `Missing icon PNG: ${rel}`);
      const header = fs.readFileSync(pngPath).subarray(0, 8);
      assert.equal(header[0], 0x89, `Invalid PNG signature: ${rel}`);
      assert.equal(header[1], 0x50, `Invalid PNG signature: ${rel}`);
      assert.equal(header[2], 0x4e, `Invalid PNG signature: ${rel}`);
      assert.equal(header[3], 0x47, `Invalid PNG signature: ${rel}`);

      icons.push({
        id: JSON.parse(match[1]!) as string,
        name: JSON.parse(match[2]!) as string,
        ...(match[3] ? { subtitle: JSON.parse(match[3]) as string } : {}),
        label: JSON.parse(match[4]!) as string,
        categoryId: JSON.parse(match[5]!) as string,
        categoryName: JSON.parse(match[6]!) as string,
        subcategoryId: JSON.parse(match[7]!) as string,
        subcategoryName: JSON.parse(match[8]!) as string,
        source: { uri: `/icons/${rel}` },
        defaultScale: JSON.parse(match[10]!) as [number, number, number],
      });
    }

    const registry = new IconRegistry(icons);
    assert.equal(registry.list().length, 358);
    assert.equal(registry.getCategories().length, 8);
    const totalSubs = registry
      .getCategories()
      .reduce((acc, cat) => acc + cat.subcategories.length, 0);
    assert.equal(totalSubs, 64);
  });
});

describe('reliability, serialization, honest geocoding & resource cleanup', () => {
  it('reports honest unavailable address when no reverse geocoder is configured', async () => {
    const now = Date.now();
    const svc = new LocationService({
      provider: {
        getCurrentPosition: async () => ({
          latitude: 23.0225,
          longitude: 72.5713,
          accuracyMeters: 6.2,
          timestampMs: now,
        }),
      },
      nowMs: () => now,
    });

    const loc = await svc.captureLocation(new Date(now).toISOString());
    assert.equal(loc.geocodingStatus, 'skipped');
    assert.equal(loc.address, undefined);
    const lines = formatStampLines(loc);
    assert.equal(lines[0], 'Address unavailable (skipped)');
  });

  it('keeps bottom stamp bar within 22% height on both portrait and landscape frames', async () => {
    for (const [width, height] of [
      [1080, 1920],
      [1920, 1080],
    ] as const) {
      let barHeight = 0;
      const compositor = createCanvasStampCompositor({
        loadImage: async () => ({ width, height }),
        createCanvas: (w, h) => ({
          width: w,
          height: h,
          getContext: () => ({
            fillStyle: '',
            font: '',
            textBaseline: '',
            drawImage: () => {},
            fillRect: (_x, _y, _w, bh) => {
              barHeight = bh;
            },
            fillText: () => {},
          }),
          toDataURL: (mime) => `data:${mime};base64,OK`,
        }),
      });
      await compositor.composeStamp({
        sourceImageUri: 'file:///x.png',
        mimeType: 'image/png',
        fileName: 'x',
        lines: ['Address', 'Lat/Lon', 'Time', 'Accuracy'],
        location: {
          latitude: 1,
          longitude: 2,
          accuracyMeters: 4,
          locationTimestampIso: '2026-12-21T06:50:00.000Z',
          capturedAtIso: '2026-12-21T06:50:00.000Z',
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
      const ratio = barHeight / height;
      assert.ok(ratio > 0 && ratio <= 0.22, `Bar too tall for ${width}x${height}: ${(ratio * 100).toFixed(1)}%`);
    }
  });

  it('releases WebAR resources on stop, serializes metadata, and survives 20 isolated captures', async () => {
    let arStopped = false;
    let rendererDisposed = false;
    let captureIdx = 0;
    let seq = 1;

    const fakeScene = {
      getRootNode: () => 9999,
      createNode: () => seq++,
      setNodePosition: () => {},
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
      createMaterial: () => seq++,
      setMaterialDiffuseColor: () => {},
      createTextureRGBA: () => seq++,
      setMaterialTexture: () => {},
    };

    const adapter = new ViroWebARAdapter({
      canvas: {
        width: 1280,
        height: 720,
        getContext: () => ({}),
        toDataURL: (mime) => `data:${mime ?? 'image/png'};base64,FRAME_${captureIdx}`,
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
        pixels: new Uint8Array(16),
        width: 2,
        height: 2,
      }),
      createRenderer: async () => ({
        scene: fakeScene,
        canvasSize: { width: 1280, height: 720 },
        dispose: () => {
          rendererDisposed = true;
        },
      }),
      createArSession: (_r, cbs) => ({
        start: async () => {
          cbs.onStatus(3, 0.95, { confidence: 3, reason: 0 });
        },
        stop: () => {
          arStopped = true;
        },
        hitTest: () => [
          { anchorId: 'p1', position: [0, -0.3, -1.5], normal: [0, 1, 0], distance: 1.5, kind: 'plane' },
        ],
      }),
    });

    const session = new GeoTagARSession(adapter, {
      icons: [
        {
          id: 'water-infrastructure/canal-infrastructure/main-canal',
          name: 'Main Canal',
          subtitle: '(Primary Canal)',
          label: 'Main Canal',
          categoryId: 'water-infrastructure',
          categoryName: 'Water Infrastructure Asset Icons – Canals, Rivers & Dams',
          subcategoryId: 'canal-infrastructure',
          subcategoryName: 'Canal Infrastructure',
          source: { uri: '/icons/water-infrastructure/canal-infrastructure/main-canal.png' },
        },
      ],
      locationProvider: {
        getCurrentPosition: async (): Promise<GeoPositionFix> => ({
          latitude: 23.0 + captureIdx * 0.001,
          longitude: 72.5 + captureIdx * 0.001,
          accuracyMeters: 3.5 + (captureIdx % 5),
          timestampMs: Date.now(),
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
          toDataURL: (mime) => `data:${mime};base64,STAMPED_${captureIdx++}`,
        }),
      }),
    });

    await session.start();
    await session.placeIconAtScreenPoint({ x: 0.5, y: 0.5 });

    const latSamples: number[] = [];
    const results: Awaited<ReturnType<typeof session.capturePhoto>>[] = [];
    for (let i = 0; i < 20; i++) {
      const t0 = performance.now();
      const res = await session.capturePhoto({ fileName: `repeat_${i}` });
      latSamples.push(performance.now() - t0);
      results.push(res);
    }

    // Verify zero cross-capture metadata bleed & full JSON serializability
    for (let i = 0; i < results.length; i++) {
      const r = results[i]!;
      assert.equal(r.locationStamp?.latitude, 23.0 + i * 0.001);
      const roundTripped = JSON.parse(JSON.stringify(r));
      assert.equal(roundTripped.assets[0].iconName, 'Main Canal');
      assert.equal(roundTripped.locationStamp.coordinateSource, 'device-gps');
      assert.equal(roundTripped.processingStatus, 'stamped');
    }

    await session.stop();
    assert.equal(arStopped, true);
    assert.equal(rendererDisposed, true);
    assert.equal(session.getSnapshot().active, false);
    assert.equal(session.getSnapshot().anchors.length, 0);

    const avgMs = latSamples.reduce((a, b) => a + b, 0) / latSamples.length;
    assert.ok(avgMs < 200, `Unexpectedly high capture pipeline overhead: ${avgMs.toFixed(2)} ms`);
  });
});
