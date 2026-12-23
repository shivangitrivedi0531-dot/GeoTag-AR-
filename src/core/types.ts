export type Platform = 'android' | 'ios' | 'web';

export type ARCapabilityTier = '6dof-world' | 'limited' | 'unsupported';

export type TrackingState = 'idle' | 'initializing' | 'tracking' | 'limited' | 'lost';

export type TrackingLossReason =
  | 'none'
  | 'initializing'
  | 'excessive-motion'
  | 'insufficient-features'
  | 'insufficient-light'
  | 'relocalizing'
  | 'unknown';

export type Vector3 = readonly [number, number, number];

export type GeoTagARErrorCode =
  | 'AR_UNSUPPORTED'
  | 'CAMERA_PERMISSION_DENIED'
  | 'SESSION_NOT_ACTIVE'
  | 'SESSION_ALREADY_ACTIVE'
  | 'SCENE_NOT_READY'
  | 'TRACKING_UNAVAILABLE'
  | 'ICON_NOT_FOUND'
  | 'INVALID_ICON'
  | 'HIT_TEST_FAILED'
  | 'NO_SURFACE_FOUND'
  | 'ANCHOR_NOT_FOUND'
  | 'CAPTURE_FAILED'
  | 'LOCATION_PERMISSION_DENIED'
  | 'LOCATION_DISABLED'
  | 'LOCATION_UNAVAILABLE'
  | 'LOCATION_INACCURATE'
  | 'LOCATION_STALE'
  | 'LOCATION_TIMEOUT'
  | 'GEOCODING_FAILED'
  | 'STAMP_FAILED'
  | 'ADAPTER_ERROR';

export interface ARCapabilities {
  platform: Platform;
  supported: boolean;
  tracking: ARCapabilityTier;
  markerlessTracking: boolean;
  hitTesting: boolean;
  compositeCapture: boolean;
  reason?: string;
}

export interface ARSubcategoryDefinition {
  id: string;
  name: string;
}

export interface ARCategoryDefinition {
  id: string;
  name: string;
  subcategories: readonly ARSubcategoryDefinition[];
}

export interface ARIconDefinition {
  id: string;
  /** Original asset display name matching the reference sheet (stored separately from the image). */
  name: string;
  /** Optional parenthetical subtitle from the reference sheet, e.g. "(Ring Main Unit)". */
  subtitle?: string;
  /** Alias of `name` kept for backwards compatibility. */
  label: string;
  categoryId: string;
  categoryName: string;
  subcategoryId: string;
  subcategoryName: string;
  /** Metro static asset number (`require('./icon.png')`) or URI string. */
  source: number | { uri: string };
  /** Default physical size in meters when placed on a surface. */
  defaultScale?: Vector3;
}

export interface ScreenPoint {
  /** Normalized or pixel X coordinate understood by the active adapter. */
  x: number;
  /** Normalized or pixel Y coordinate understood by the active adapter. */
  y: number;
  /** Coordinate space hint. Default: `'normalized'` (0..1). */
  space?: 'normalized' | 'pixels';
}

export interface HitTestResult {
  type: 'plane' | 'feature-point' | 'estimated-surface';
  position: Vector3;
  rotation: Vector3;
  distanceMeters?: number;
  /** Epoch milliseconds when this raycast hit was acquired (used for freshness checks). */
  acquiredAtMs?: number;
}

export interface PlacedAnchor {
  anchorId: string;
  iconId: string;
  iconName: string;
  iconSubtitle?: string;
  categoryId: string;
  categoryName: string;
  subcategoryId: string;
  subcategoryName: string;
  position: Vector3;
  rotation: Vector3;
  scale: Vector3;
  surfaceType: HitTestResult['type'];
  createdAtIso: string;
  updatedAtIso: string;
}

export interface CaptureAssetMetadata {
  anchorId: string;
  categoryId: string;
  categoryName: string;
  subcategoryId: string;
  subcategoryName: string;
  iconId: string;
  iconName: string;
  iconSubtitle?: string;
}

export type CoordinateSource = 'device-gps';

export type LocationStatus =
  | 'verified'
  | 'inaccurate'
  | 'stale'
  | 'unavailable';

export type GeocodingStatus =
  | 'resolved'
  | 'unavailable'
  | 'failed'
  | 'timeout'
  | 'skipped';

export type ProcessingStatus = 'raw' | 'stamped' | 'failed';

export interface GeocodingAddressDetails {
  street?: string;
  locality?: string;
  city?: string;
  district?: string;
  state?: string;
  postalCode?: string;
  country?: string;
}

export interface CaptureLocationStamp {
  latitude: number;
  longitude: number;
  accuracyMeters: number;
  /** Human-readable place / landmark name from reverse geocoding, if resolved. */
  locationName?: string;
  /** Formatted full address from reverse geocoding, if resolved. */
  address?: string;
  /** Structured address components from reverse geocoding, when available. */
  addressDetails?: GeocodingAddressDetails;
  /** ISO-8601 UTC timestamp when the GPS fix was acquired by the device. */
  locationTimestampIso: string;
  /** ISO-8601 UTC timestamp when the photo was captured. */
  capturedAtIso: string;
  /** Local human-readable capture date and time including timezone offset. */
  localCapturedAt?: string;
  /** IANA timezone or offset label used for local display (e.g. `Asia/Kolkata (+05:30)`). */
  timezone?: string;
  coordinateSource: CoordinateSource;
  locationStatus: LocationStatus;
  geocodingStatus: GeocodingStatus;
}

export interface TrackingStatus {
  state: TrackingState;
  reason: TrackingLossReason;
  updatedAtIso: string;
}

export interface CaptureOptions {
  /** Optional base filename without extension. */
  fileName?: string;
  /** Whether the native adapter should also save a copy to the device gallery. */
  saveToCameraRoll?: boolean;
  /** Override whether fresh GPS location acquisition is required for this capture. */
  requireLocation?: boolean;
  /** Override whether permanent bottom location stamping is required for this capture. */
  requireStamp?: boolean;
}

export interface CaptureResult {
  imageUri: string;
  fileName: string;
  width?: number;
  height?: number;
  mimeType: string;
  savedToCameraRoll: boolean;
  placedAnchors: readonly PlacedAnchor[];
  assets: readonly CaptureAssetMetadata[];
  coordinateSource: CoordinateSource;
  locationStatus: LocationStatus;
  processingStatus: ProcessingStatus;
  stamped: boolean;
  /** Dynamically retrieved GPS + reverse-geocoded location data (never hardcoded). */
  locationStamp?: CaptureLocationStamp;
  capturedAtIso: string;
}

export interface GeoPositionFix {
  latitude: number;
  longitude: number;
  accuracyMeters: number;
  /** Epoch milliseconds when the OS acquired this fix. */
  timestampMs: number;
}

export interface LocationProviderOptions {
  timeoutMs: number;
  maximumAgeMs: number;
  enableHighAccuracy: boolean;
}

/**
 * Platform-compatible GPS provider contract (implemented by RN/Expo/Web providers).
 */
export interface LocationProvider {
  getCurrentPosition(options: LocationProviderOptions): Promise<GeoPositionFix>;
}

export interface GeocodingResult {
  locationName?: string;
  address?: string;
  addressDetails?: GeocodingAddressDetails;
}

/**
 * Configurable reverse-geocoding contract allowing host apps to plug in their existing service.
 */
export interface ReverseGeocoder {
  reverseGeocode(
    latitude: number,
    longitude: number,
    options?: { timeoutMs?: number; signal?: AbortSignal },
  ): Promise<GeocodingResult>;
}

export interface StampRenderInput {
  sourceImageUri: string;
  mimeType: string;
  width?: number;
  height?: number;
  fileName: string;
  location: CaptureLocationStamp;
  lines: readonly string[];
  style: {
    barBackgroundRgba: string;
    textColor: string;
    subTextColor: string;
    minFontSizePx: number;
  };
}

export interface StampComposeOutput {
  imageUri: string;
  width: number;
  height: number;
  mimeType: string;
  stamped: true;
}

/**
 * Image compositor contract that permanently burns the bottom location stamp
 * onto the captured AR image while preserving resolution, aspect ratio, and orientation.
 */
export interface StampCompositor {
  composeStamp(input: StampRenderInput): Promise<StampComposeOutput>;
}

export interface ARSessionConfig {
  icons: readonly ARIconDefinition[];
  categories?: readonly ARCategoryDefinition[];
  initialIconId?: string;
  /** Optional callback fired before native session startup to fail fast on unsupported devices. */
  requireFullWorldTracking?: boolean;
  /** Optional dynamic GPS + reverse-geocoding providers invoked fresh on every capture. */
  locationProvider?: LocationProvider;
  reverseGeocoder?: ReverseGeocoder;
  maxLocationAccuracyMeters?: number;
  maxLocationAgeMs?: number;
  locationTimeoutMs?: number;
  geocodingTimeoutMs?: number;
  /** Require fresh valid GPS before completing photo capture (default: true when `locationProvider` is set). */
  requireLocation?: boolean;
  /** Permanent photo stamp compositor. Never silently returns an unstamped image when set. */
  stampCompositor?: StampCompositor;
  /** Explicitly require permanent stamping on capture (default: true when `stampCompositor` is set). */
  requireStamp?: boolean;
}

export interface ARSessionSnapshot {
  active: boolean;
  capabilities: ARCapabilities | null;
  tracking: TrackingStatus;
  selectedIconId: string | null;
  /** Default `false` for focus-first placement (do not render icon before Apply Asset). */
  previewEnabled: boolean;
  previewPose: HitTestResult | null;
  /** Focus-first reticle state evaluated continuously from tracking + fresh reliable hit. */
  focusState: 'unavailable' | 'searching' | 'ready';
  /** Latest fresh reliable hit-test result at the focus reticle position. */
  focusedHit: HitTestResult | null;
  anchors: readonly PlacedAnchor[];
  lastError: { code: GeoTagARErrorCode; message: string } | null;
}

export interface ARAdapterCallbacks {
  onTrackingChanged?: (status: TrackingStatus) => void;
  onError?: (error: unknown) => void;
}

export interface ARProjectionContext {
  viewportWidth: number;
  viewportHeight: number;
  /** Optional vertical FOV in degrees (defaults to 60° when not supplied by the engine). */
  verticalFovDeg?: number;
}

/**
 * Common cross-platform AR contract implemented by native (Android/iOS via ViroReact)
 * and future verified WebAR adapters.
 */
export interface GeoTagARAdapter {
  readonly platform: Platform;
  checkCapabilities(): Promise<ARCapabilities>;
  startSession(callbacks: ARAdapterCallbacks): Promise<void>;
  stopSession(): Promise<void>;
  setPreviewIcon(icon: ARIconDefinition | null): void;
  performHitTest(point: ScreenPoint): Promise<HitTestResult | null>;
  createAnchor(icon: ARIconDefinition, hit: HitTestResult): Promise<PlacedAnchor>;
  updateAnchor(anchorId: string, hit: HitTestResult): Promise<PlacedAnchor>;
  removeAnchor(anchorId: string): Promise<void>;
  clearAnchors(): Promise<void>;
  captureFrame(options?: CaptureOptions): Promise<CaptureResult>;
  /** Optional active camera viewport/FOV info used for projection-aware world-space sizing. */
  getProjectionContext?(): ARProjectionContext | null;
}
