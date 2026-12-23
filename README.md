# GeoTag AR SDK (`@geotag-ar/core`)

Reusable cross-platform **AR & dynamic geotag photo-stamping module** for React Native (Android/iOS) and Web (Android Chrome / iPhone Safari), packaged as isolated TypeScript entry points with **358 engineering asset icons** across **8 categories** and **64 subcategories**.

> **Scope:** This module handles live AR session lifecycle, focus-first asset placement, active-session spatial anchoring, dynamic GPS + configurable reverse geocoding, permanent photo stamping, and structured capture metadata. Host-app UI, backend storage, database, and map generation remain outside this module.
>
> **Session-only AR:** Closing or stopping an AR session clears **all** placed AR assets so reopening starts fresh. Previously captured stamped photos and returned metadata remain unaffected. Cross-session persistence, VPS, and Cloud Anchors are **not** included.

---

## 1. Feature & Platform Readiness Status

| Component / Platform | Status | Notes |
|---|---|---|
| Core SDK (`src/core/`) | **Verified (unit-tested)** | Pure TypeScript, zero RN/Viro/DOM runtime imports; 54/54 tests passing. |
| Icon Library (`src/assets/icons/`) | **Verified (358/358 PNGs)** | 8 categories, 64 subcategories, uniform `160×160` RGBA PNGs; names stored separately from images. |
| Dynamic GPS + Reverse Geocoding + Stamp Core | **Verified (unit-tested + live Nominatim proxy)** | Fresh fixes (`maximumAgeMs: 0`), local date/time + timezone on stamp, separate UTC timestamps in metadata. |
| Web Adapter — `tinyvio` (`@geotag-ar/core/web`) | **Tested on physical iPhone Safari** | Approved `512×768` unified single-quad marker (`70° / 0.22` sizing), focus-first placement, Canvas stamping, `no-store` dev serving. *See [Platform Limitations](#9-licensing--unresolved-limitations) for known `tinyvio` gyro/intrinsics limits.* |
| Native Adapter — Android ARCore (`@geotag-ar/core/native`) | **Implemented & unit-tested; pending physical APK test** | Uses `@reactvision/react-viro@3.5.1`, `@react-native-community/geolocation@3.4.0`, `react-native-image-marker@2.1.1`. Needs host RN app + ARCore device to run on-device verification. |
| Native Adapter — iOS ARKit (`@geotag-ar/core/native`) | **Implemented & unit-tested; pending macOS/Xcode build** | Cannot be built or device-tested on Windows. Requires macOS + Xcode (`iOS 15.1+`). |
| `harness/eval/8thwall.html` | **Under evaluation (NOT production integration)** | Isolated prototype for `@8thwall/engine-binary@1.0.0` (binaries not committed). |
| `harness/eval/webxr.html` | **Under evaluation (NOT production integration)** | Isolated Android Chrome WebXR prototype (unsupported natively in iOS Safari; camera pixels restricted from `canvas.toDataURL()`). |

---

## 2. Module Entry Points

Defined in `package.json` `exports`:

| Entry Point | Source File | Purpose | Runtime Imports |
|---|---|---|---|
| `@geotag-ar/core` | [src/index.ts](src/index.ts) | Pure core SDK (`GeoTagARSession`, `IconRegistry`, `LocationService`, placement/stamp helpers, types, errors) | None (RN/Viro/DOM-free) |
| `@geotag-ar/core/native` | [src/adapters/native/index.ts](src/adapters/native/index.ts) | Android (ARCore) & iOS (ARKit) adapter, `GeoTagARView`, native GPS provider, native bitmap compositor | React Native, ViroReact, RNC Geolocation, Image Marker |
| `@geotag-ar/core/web` | [src/adapters/web/index.ts](src/adapters/web/index.ts) | WebAR adapter (`@reactvision/viro-web-renderer`), capability check, browser GPS & Canvas stamp defaults | DOM, WebGL2, WASM, Viro Web Renderer |
| `@geotag-ar/core/icons` | [src/assets/icons/index.ts](src/assets/icons/index.ts) | `ENGINEERING_CATEGORIES`, `ENGINEERING_ICONS` (358 assets), `DEFAULT_TEST_ICONS` | Static `require('./...png')` |

---

## 3. Public SDK API Reference

### 3.1 `GeoTagARSession` (`@geotag-ar/core`)

```ts
new GeoTagARSession(adapter: GeoTagARAdapter, config: ARSessionConfig)
```

| Method | Parameters | Return Type | Notes |
|---|---|---|---|
| `subscribe(listeners)` | `{ onStateChange?, onTrackingChange?, onError? }` | `() => void` | Returns unsubscribe function. |
| `checkCapabilities()` | — | `Promise<ARCapabilities>` | Probes runtime AR capability without starting camera. |
| `start()` | — | `Promise<ARSessionSnapshot>` | Checks capabilities, starts adapter session, sets focus-first (`previewEnabled: false`). Throws `AR_UNSUPPORTED` / `SESSION_ALREADY_ACTIVE` / `CAMERA_PERMISSION_DENIED`. |
| `stop()` | — | `Promise<void>` | Stops adapter, releases camera/GL resources, **clears all placed anchors & focus state**. Captured photos/metadata remain intact. |
| `getSnapshot()` | — | `ARSessionSnapshot` | Current `active`, `capabilities`, `tracking`, `selectedIconId`, `previewEnabled`, `previewPose`, `focusState`, `focusedHit`, `anchors`, `lastError`. |
| `getCategories()` | — | `readonly ARCategoryDefinition[]` | All 8 categories with subcategories. |
| `getCategory(categoryId)` | `string` | `ARCategoryDefinition \| undefined` | Single category lookup. |
| `getSubcategories(categoryId)` | `string` | `readonly ARSubcategoryDefinition[]` | Subcategories under a category. |
| `getIcons()` | — | `readonly ARIconDefinition[]` | All registered icons (358). |
| `getIconsByCategory(categoryId)` | `string` | `readonly ARIconDefinition[]` | All icons across subcategories in a category. |
| `getIconsBySubcategory(categoryId, subcategoryId)` | `string, string` | `readonly ARIconDefinition[]` | Filtered icons for one subcategory. |
| `selectIcon(iconId)` | `string` | `ARIconDefinition` | Throws `ICON_NOT_FOUND` if unknown. |
| `setPreviewEnabled(enabled)` | `boolean` | `void` | Default `false` (focus-first: do not show icon before `Apply Asset`). |
| `updateFocusAtScreenPoint(point)` | `ScreenPoint` (`{ x, y, space?: 'normalized' \| 'pixels' }`) | `Promise<{ focusState: FocusState; hit: HitTestResult \| null }>` | Deduplicates overlapping raycasts, validates `[0.4, 15.0] m` range, smooths reticle jitter (`EMA 0.35 / 0.35`). Never modifies already-placed anchors. |
| `applyFocusedAsset()` | — | `Promise<PlacedAnchor>` | Requires `active`, full `'tracking'`, fresh reliable hit (`<= 1500 ms`), blocks rapid accidental duplicates (`< 0.08 m` within `1500 ms`). Locks universal projection-based scale at placement. |
| `repositionAnchorToFocus(anchorId)` | `string` | `Promise<PlacedAnchor>` | Moves an existing anchor to the current fresh focused hit while preserving its world-space scale. |
| `placeIconAtScreenPoint(point)` | `ScreenPoint` | `Promise<PlacedAnchor>` | Direct raycast + place convenience method. |
| `repositionAnchor(anchorId, point)` | `string, ScreenPoint` | `Promise<PlacedAnchor>` | Direct raycast + move convenience method. |
| `removeAnchor(anchorId)` | `string` | `Promise<void>` | Throws `ANCHOR_NOT_FOUND` if missing. |
| `clearAnchors()` | — | `Promise<void>` | Clears all active anchors without stopping camera. |
| `capturePhoto(options?)` | `CaptureOptions?` | `Promise<CaptureResult>` | Captures composite camera + placed assets/names, fetches **fresh** GPS + optional reverse geocoding, permanently stamps image bottom bar. **Never silently returns an unstamped image when `requireStamp` is true.** |
| `getMetrics()` | — | `{ lastFocusLatencyMs, lastPlacementLatencyMs, lastCaptureLatencyMs }` | `number \| null` timings. |

### 3.2 Native Entry Point Factories (`@geotag-ar/core/native`)

- `createNativeARAdapter(options?: Omit<ViroARAdapterOptions, 'checkNativeCapabilities'>): ViroARAdapter`
- `createNativeCaptureDefaults(options?: { platform?: 'android' \| 'ios'; reverseGeocoder?: ReverseGeocoder; maxLocationAccuracyMeters?: number; maxLocationAgeMs?: number; jpegQuality?: number })`
  Returns `{ adapter, locationProvider, stampCompositor, reverseGeocoder, maxLocationAccuracyMeters, maxLocationAgeMs, requireLocation: true, requireStamp: true }`.
- `GeoTagARView` (`React.JSX.Element`): Props `{ session: GeoTagARSession; adapter: ViroARAdapter; style?: StyleProp<ViewStyle>; autofocus?: boolean }`.
- `createNativeLocationProvider(options?)` — Uses `@react-native-community/geolocation` with runtime Android `ACCESS_FINE_LOCATION` / iOS authorization requests and `maximumAge: 0`.
- `createNativeStampCompositor(options?)` — Uses `react-native-image-marker` (`scale: 1`, `rotate: 0`, `maxWidth: '94%'`, `wrap: 'word'`, dark `#0F172AC7` bottom strip).
- `checkNativeARCapabilities(options?)` — Probes ARCore / ARKit availability.

### 3.3 Web Entry Point Factories (`@geotag-ar/core/web`)

- `createWebCaptureDefaults(options: ViroWebARAdapterOptions & { canvasCompositor?: CanvasStampCompositorOptions; reverseGeocoder?: ReverseGeocoder; maxLocationAccuracyMeters?: number; maxLocationAgeMs?: number })`
  Returns `{ adapter, locationProvider, stampCompositor, reverseGeocoder, maxLocationAccuracyMeters, maxLocationAgeMs, requireLocation: true, requireStamp: boolean }`.
- `requestWebMotionPermissionsNow(): Promise<{ motion: 'granted' \| 'denied' \| 'not-required'; orientation: 'granted' \| 'denied' \| 'not-required' }>` — **Must be called synchronously at the start of a user tap handler on iOS Safari before any `await`.**
- `checkWebARCapabilities(env?): ARCapabilities`
- `ViroWebARAdapter` — Includes `setMotionPermissionStatus(result)`, `getProjectionContext()`, `resize()`, and `getDiagnostics(): WebARDiagnostics`.

### 3.4 Location, Geocoding & Stamp Helpers (`@geotag-ar/core`)

- `LocationService` (`DEFAULT_MAX_ACCURACY_METERS = 100`, `DEFAULT_MAX_AGE_MS = 60_000`, `DEFAULT_LOCATION_TIMEOUT_MS = 12_000`, `DEFAULT_GEOCODING_TIMEOUT_MS = 6_000`)
- `validatePositionFix(fix, options?)`
- `createNavigatorGeolocationProvider()`
- `createHttpReverseGeocoder(config)` / `createNominatimReverseGeocoder(options?)` (1 req/sec throttle) / `createCachedReverseGeocoder(inner, { maxEntries?, ttlMs? })` (~11 m grid cell LRU)
- `parseNominatimResponse(json)` / `formatAddressDetails(details)`
- `applyPermanentStamp(capture, location, compositor)` / `createCanvasStampCompositor(options)` / `formatStampLines(location)` / `formatCaptureTimestamp(iso)`

### 3.5 Structured Errors (`GeoTagARError`)

```ts
class GeoTagARError extends Error {
  readonly code: GeoTagARErrorCode;
  readonly recoverable: boolean;
  readonly details?: Record<string, unknown>;
  toJSON(): { name; code; message; recoverable; details? };
}
```

All `GeoTagARErrorCode` values:
`AR_UNSUPPORTED` · `CAMERA_PERMISSION_DENIED` · `SESSION_NOT_ACTIVE` · `SESSION_ALREADY_ACTIVE` · `SCENE_NOT_READY` · `TRACKING_UNAVAILABLE` · `ICON_NOT_FOUND` · `INVALID_ICON` · `HIT_TEST_FAILED` · `NO_SURFACE_FOUND` · `ANCHOR_NOT_FOUND` · `CAPTURE_FAILED` · `LOCATION_PERMISSION_DENIED` · `LOCATION_DISABLED` · `LOCATION_UNAVAILABLE` · `LOCATION_INACCURATE` · `LOCATION_STALE` · `LOCATION_TIMEOUT` · `GEOCODING_FAILED` · `STAMP_FAILED` · `ADAPTER_ERROR`

---

## 4. Capture Response Schema (`CaptureResult`)

```ts
interface CaptureResult {
  imageUri: string;                    // Permanently stamped image URI (file:// on native, data:image/png;base64,... on Web)
  fileName: string;
  width?: number;
  height?: number;
  mimeType: string;                    // 'image/png' or 'image/jpeg'
  savedToCameraRoll: boolean;
  placedAnchors: readonly PlacedAnchor[];
  assets: readonly CaptureAssetMetadata[];
  coordinateSource: 'device-gps';      // Device GPS (not projected 3D anchor coordinates)
  locationStatus: 'verified' | 'inaccurate' | 'stale' | 'unavailable';
  processingStatus: 'raw' | 'stamped' | 'failed';
  stamped: boolean;                    // true only when pixels are permanently stamped
  locationStamp?: CaptureLocationStamp;
  capturedAtIso: string;               // UTC ISO-8601 capture timestamp
}

interface CaptureLocationStamp {
  latitude: number;
  longitude: number;
  accuracyMeters: number;
  locationName?: string;               // Resolved place/landmark name (omitted if unavailable)
  address?: string;                    // Formatted address (never hardcoded)
  addressDetails?: {
    street?: string; locality?: string; city?: string;
    district?: string; state?: string; postalCode?: string; country?: string;
  };
  locationTimestampIso: string;        // UTC ISO-8601 GPS fix timestamp
  capturedAtIso: string;               // UTC ISO-8601 photo capture timestamp
  localCapturedAt?: string;            // Local date/time + TZ offset rendered on image stamp
  timezone?: string;                   // e.g. 'Asia/Kolkata (+05:30)'
  coordinateSource: 'device-gps';
  locationStatus: 'verified' | 'inaccurate' | 'stale' | 'unavailable';
  geocodingStatus: 'resolved' | 'unavailable' | 'failed' | 'timeout' | 'skipped';
}

interface CaptureAssetMetadata {
  anchorId: string;
  categoryId: string;
  categoryName: string;
  subcategoryId: string;
  subcategoryName: string;
  iconId: string;
  iconName: string;                    // Original asset name preserved verbatim
  iconSubtitle?: string;               // Optional subtitle from reference sheets
}

interface PlacedAnchor {
  anchorId: string;
  iconId: string;
  iconName: string;
  iconSubtitle?: string;
  categoryId: string;
  categoryName: string;
  subcategoryId: string;
  subcategoryName: string;
  position: readonly [number, number, number];
  rotation: readonly [number, number, number];
  scale: readonly [number, number, number];
  surfaceType: 'plane' | 'feature-point' | 'estimated-surface';
  createdAtIso: string;
  updatedAtIso: string;
}
```

---

## 5. Session Lifecycle

```mermaid
stateDiagram-v2
  [*] --> idle
  idle --> initializing: session.start()
  initializing --> tracking: Full metric 6DoF lock
  tracking --> limited: Degraded confidence / motion
  limited --> tracking: Recovered
  tracking --> lost: Tracking lost
  lost --> tracking: Recovered
  tracking --> idle: session.stop() [clears ALL anchors]
  limited --> idle: session.stop() [clears ALL anchors]
  lost --> idle: session.stop() [clears ALL anchors]
```

- **Start:** Checks capabilities → requests camera + (iOS Safari) motion permissions → starts live camera → enters `focusState: 'unavailable'` until full tracking locks.
- **Focus & Place:** Host calls `updateFocusAtScreenPoint(reticlePoint)` (~`250 ms` interval). User selects category/subcategory/asset (`previewEnabled` stays `false` until placed). When `focusState === 'ready'`, calling `applyFocusedAsset()` creates an independent world-space anchor with locked projection-based scale.
- **Capture:** `capturePhoto()` captures the live frame containing placed icons + original names (UI reticle/controls excluded), retrieves a **fresh** GPS fix (`maximumAgeMs: 0`), optionally reverse-geocodes via host geocoder, permanently stamps the bottom bar, and returns JSON-serializable `CaptureResult`. Repeated captures never mix prior metadata.
- **Stop / Close:** Calling `session.stop()` stops the camera/SLAM loop, disposes GL textures/materials, and **clears all placed AR assets**. Previously returned `CaptureResult` objects and saved photos are unaffected.

---

## 6. Dependencies, Device Compatibility & Permissions

### Peer Dependencies (`package.json`)

| Package | Version Range | Platform | Purpose |
|---|---|---|---|
| `react` | `>=19.0.0 <20.0.0` | All | UI/view peer |
| `react-native` | `>=0.88.0 <0.89.0` | Android / iOS | Host runtime |
| `@reactvision/react-viro` | `>=3.5.0 <4.0.0` | Android / iOS | Native ARCore / ARKit rendering & tracking |
| `@react-native-community/geolocation` | `>=3.4.0 <4.0.0` | Android / iOS | Fresh high-accuracy GPS |
| `react-native-image-marker` | `>=2.1.0 <3.0.0` | Android / iOS | Permanent native bitmap stamping |
| `@reactvision/viro-web-renderer` | `^1.5.1` | Web | WebGL2 + `tinyvio` WASM 6DoF WebAR |

- **Node.js engine:** `>=22.13.0` (tested on `v24.11.0`).
- **Native toolchain tested on Windows:** JDK 17 LTS (`D:\dev\jdk-17`), Android SDK (`platforms/android-37.0`, `build-tools/37.0.0`, `ndk/27.1.12297006`, `platform-tools/37.0.3`).
- **iOS minimum:** `iOS 15.1+` (`ViroReact.xcframework`, requires macOS + Xcode).
- **Web requirement:** **HTTPS** (or `localhost`), WebGL2, WebAssembly, `getUserMedia`, `DeviceMotionEvent`, and Geolocation API.

### Required Host-App Permissions

- **Android (`AndroidManifest.xml`):**
  - `android.permission.CAMERA`
  - `android.permission.ACCESS_FINE_LOCATION`
  - `android.permission.ACCESS_COARSE_LOCATION`
  - `android.permission.INTERNET` (for reverse geocoding)
  - `<uses-feature android:name="android.hardware.camera.ar" android:required="false" />`
  - `<meta-data android:name="com.google.ar.core" android:value="optional" />`
- **iOS (`Info.plist`):**
  - `NSCameraUsageDescription`
  - `NSLocationWhenInUseUsageDescription`
  - `NSPhotoLibraryAddUsageDescription` *(only if `saveToCameraRoll: true`)*
  - `NSMotionUsageDescription` *(Web/Safari triggers `DeviceMotionEvent.requestPermission()`)*
- **Node.js Backend Proxy (recommended):**
  - Terminate reverse-geocoding requests on your existing Node.js server (e.g., `/api/reverse-geocode?lat=&lon=`) so API keys, rate limits, and `User-Agent` headers stay off browser/mobile clients. See [harness/web/serve.mjs](harness/web/serve.mjs) for the reference Nominatim proxy.

---

## 7. Minimal Integration Examples

### 7.1 React Native (Android & iOS)

```tsx
import React, { useEffect, useMemo, useRef } from 'react';
import { GeoTagARSession, createCachedReverseGeocoder, createHttpReverseGeocoder } from '@geotag-ar/core';
import { GeoTagARView, createNativeCaptureDefaults } from '@geotag-ar/core/native';
import { ENGINEERING_CATEGORIES, ENGINEERING_ICONS } from '@geotag-ar/core/icons';

export function GeoTagScreen() {
  const defaults = useMemo(
    () =>
      createNativeCaptureDefaults({
        reverseGeocoder: createCachedReverseGeocoder(
          createHttpReverseGeocoder({
            buildUrl: (lat, lon) => `https://YOUR_HOST/api/reverse-geocode?lat=${lat}&lon=${lon}`,
            parseResponse: (json: any) => ({
              locationName: json.name,
              address: json.display_name,
            }),
          }),
        ),
      }),
    [],
  );

  const session = useMemo(
    () =>
      new GeoTagARSession(defaults.adapter, {
        categories: ENGINEERING_CATEGORIES,
        icons: ENGINEERING_ICONS,
        initialIconId: ENGINEERING_ICONS[0]?.id,
        locationProvider: defaults.locationProvider,
        reverseGeocoder: defaults.reverseGeocoder,
        stampCompositor: defaults.stampCompositor,
        requireLocation: true,
        requireStamp: true,
      }),
    [defaults],
  );

  useEffect(() => {
    void session.start();
    const timer = setInterval(() => {
      void session.updateFocusAtScreenPoint({ x: 0.5, y: 0.45 });
    }, 250);
    return () => {
      clearInterval(timer);
      void session.stop(); // Clears all placed assets
    };
  }, [session]);

  return <GeoTagARView session={session} adapter={defaults.adapter} />;
}
```

*(Also see the full runnable native validation harness in [harness/GeoTagARHarness.tsx](harness/GeoTagARHarness.tsx).)*

### 7.2 Web (Android Chrome & iPhone Safari)

```ts
import { GeoTagARSession, createCachedReverseGeocoder, createNominatimReverseGeocoder } from '@geotag-ar/core';
import { createWebCaptureDefaults, requestWebMotionPermissionsNow } from '@geotag-ar/core/web';

// Pass icons loaded from your host/catalog endpoint with { uri } sources
const defaults = createWebCaptureDefaults({
  canvas: document.getElementById('ar-canvas') as HTMLCanvasElement,
  slamBaseUrl: '/viro-web/slam', // Host node_modules/@reactvision/viro-web-renderer/slam
  reverseGeocoder: createCachedReverseGeocoder(
    createNominatimReverseGeocoder({ endpointBaseUrl: '/api/reverse-geocode' }),
  ),
  canvasCompositor: {
    loadImage: (uri) =>
      new Promise((resolve, reject) => {
        const img = new Image();
        img.crossOrigin = 'anonymous';
        img.onload = () => resolve(img);
        img.onerror = reject;
        img.src = uri;
      }),
    createCanvas: (w, h) => Object.assign(document.createElement('canvas'), { width: w, height: h }),
  },
});

const session = new GeoTagARSession(defaults.adapter, {
  categories,
  icons,
  locationProvider: defaults.locationProvider,
  reverseGeocoder: defaults.reverseGeocoder,
  stampCompositor: defaults.stampCompositor,
});

// CRITICAL on iOS Safari: call requestWebMotionPermissionsNow() synchronously inside tap handler
startButton.onclick = async () => {
  const perm = await requestWebMotionPermissionsNow();
  defaults.adapter.setMotionPermissionStatus(perm);
  if (perm.motion === 'denied') return;
  await session.start();
};

// Stop clears all placed assets & releases camera
stopButton.onclick = () => session.stop();

// Capture returns permanently stamped data URL + full structured metadata
captureButton.onclick = async () => {
  const result = await session.capturePhoto({ saveToCameraRoll: false });
  // result.imageUri, result.locationStamp, result.assets, result.placedAnchors
};
```

*(Also see the runnable WebAR harness in [harness/web/app.ts](harness/web/app.ts) and server in [harness/web/serve.mjs](harness/web/serve.mjs).)*

---

## 8. Development & Validation Commands

```bash
npm run typecheck    # TypeScript check across SDK, adapters, and tests
npm run web:build    # Compile WebAR harness (harness/web/tsconfig.web.json)
npm test             # Run all 17 suites / 54 automated tests
npm run web:serve    # Build and serve WebAR harness on port 8443
```

---

## 9. Licensing & Unresolved Limitations

### Third-Party Licensing
- **MIT:** `@reactvision/react-viro`, `@reactvision/viro-web-renderer`, `@react-native-community/geolocation`, `react-native-image-marker`, `react`, `react-native`.
- **OpenStreetMap Nominatim (if used as reverse-geocoding proxy):** Subject to OSM attribution and **1 req/sec** fair-use policy; use a commercial geocoder behind your Node.js proxy for high-volume production traffic.
- **`@8thwall/engine-binary@1.0.0` (EVALUATION ONLY — NOT bundled or integrated):** Distributed under Niantic Spatial's proprietary **XR Engine License Agreement** (closed-source binary, mandatory attribution + license link, revocable on 5 days' notice, Section 1.2 restricts paid products whose value derives substantially from the engine). Review with legal before any production adoption.

### Unresolved Platform Limitations
1. **`tinyvio` WebAR tracking limits (`@reactvision/viro-web-renderer@1.5.1`):** Source code documents (a) up to **16% relative gyroscope axis error** on iOS Safari (`DeviceMotion.rotationRate`), (b) up to **1.6× focal-length variance** without device camera calibration, (c) fixed-at-start capture stream dimensions (do not rotate mid-session), and (d) no loop closure (`tinyvio-slam.wasm` is `298 KB` odometry-style VIO). Expect drift during rapid/360° room rotations and occasional visibility toggling (`LOST_HIDE_FRAMES = 15`) on low-feature/low-light surfaces.
2. **Android Chrome WebXR:** Not natively supported on iOS Safari; standard browser WebXR hides camera passthrough pixels from `canvas.toDataURL()`.
3. **Native device verification pending:** Android debug APK testing (requires physical ARCore device) and iOS Xcode builds (requires macOS) have not yet been executed from this Windows environment.
4. **Device GPS accuracy:** `coordinateSource` is `'device-gps'` (device position at capture, not ray-projected exact coordinates of the distant placed asset).

---

## 10. Files to Share with Host-App Developer

**Share these paths (clean module + validation reference):**
- `package.json` & `tsconfig.json` *(and `package-lock.json` if pinning exact versions)*
- `README.md` *(this handover guide)*
- `src/index.ts`
- `src/core/` *(capabilities, errors, iconRegistry, location, photoStamp, placement, session, types)*
- `src/adapters/native/` *(Android/iOS ViroReact adapter, `GeoTagARView`, GPS provider, stamp compositor)*
- `src/adapters/web/` *(WebAR adapter & capability check)*
- `src/assets/icons/` *(all 358 PNGs across 8 categories / 64 subcategories + `catalog.ts` + `index.ts`)*
- `tests/` *(54 automated contract/integration tests)*
- `harness/GeoTagARHarness.tsx` *(optional native integration reference)*
- `harness/web/` *(optional WebAR integration & Node.js reverse-geocode proxy reference)*

**Do NOT include in host integration bundle:**
- `reference/sheets/` *(original WhatsApp reference JPEGs — archival only)*
- `harness/eval/` *(experimental 8th Wall / WebXR evaluation prototypes — not production)*
- `node_modules/`, `harness/web/dist/`, `.test-dist/`, `*.tsbuildinfo`, temporary tunnels or scratch backups.
