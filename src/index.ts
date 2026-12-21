// Pure cross-platform SDK core (zero React Native, Viro, or DOM runtime imports).
// Import platform-specific entrypoints via:
//   - '@geotag-ar/core/native'  (Android & iOS)
//   - '@geotag-ar/core/web'     (WebAR)
//   - '@geotag-ar/core/icons'   (Engineering asset library)
export {
  GeoTagARError,
  toGeoTagARError,
} from './core/errors';
export {
  assertARCapabilities,
  canPlaceSpatially,
  createUnsupportedCapabilities,
} from './core/capabilities';
export { IconRegistry } from './core/iconRegistry';
export {
  DEFAULT_HIT_FRESHNESS_MS,
  DEFAULT_WORLD_ICON_SIZE_METERS,
  MAX_HIT_DISTANCE_METERS,
  MAX_WORLD_ICON_SIZE_METERS,
  MIN_HIT_DISTANCE_METERS,
  MIN_WORLD_ICON_SIZE_METERS,
  computeControlledWorldScale,
  evaluateFocusState,
  isAccidentalDuplicatePlacement,
  isReliableHit,
  smoothHitPose,
  type FocusState,
} from './core/placement';
export {
  GeoTagARSession,
  type GeoTagARSessionListeners,
} from './core/session';
export {
  DEFAULT_GEOCODING_TIMEOUT_MS,
  DEFAULT_LOCATION_TIMEOUT_MS,
  DEFAULT_MAX_ACCURACY_METERS,
  DEFAULT_MAX_AGE_MS,
  LocationService,
  createCachedReverseGeocoder,
  createHttpReverseGeocoder,
  createNavigatorGeolocationProvider,
  createNominatimReverseGeocoder,
  formatAddressDetails,
  parseNominatimResponse,
  validatePositionFix,
  type HttpReverseGeocoderConfig,
  type LocationServiceOptions,
  type PositionValidationOptions,
} from './core/location';
export {
  STAMP_DEFAULT_STYLE,
  applyPermanentStamp,
  createCanvasStampCompositor,
  formatCaptureTimestamp,
  formatStampLines,
  type Canvas2DContextLike,
  type CanvasLike,
  type CanvasStampCompositorOptions,
  type LoadedImageLike,
} from './core/photoStamp';
export type {
  ARAdapterCallbacks,
  ARCapabilities,
  ARCapabilityTier,
  ARCategoryDefinition,
  ARIconDefinition,
  ARSessionConfig,
  ARSessionSnapshot,
  ARSubcategoryDefinition,
  CaptureAssetMetadata,
  CaptureLocationStamp,
  CaptureOptions,
  CaptureResult,
  CoordinateSource,
  GeoPositionFix,
  GeoTagARAdapter,
  GeoTagARErrorCode,
  GeocodingAddressDetails,
  GeocodingResult,
  GeocodingStatus,
  HitTestResult,
  LocationProvider,
  LocationProviderOptions,
  LocationStatus,
  PlacedAnchor,
  Platform,
  ProcessingStatus,
  ReverseGeocoder,
  ScreenPoint,
  StampComposeOutput,
  StampCompositor,
  StampRenderInput,
  TrackingLossReason,
  TrackingState,
  TrackingStatus,
  Vector3,
} from './core/types';
