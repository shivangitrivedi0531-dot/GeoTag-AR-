import { createNavigatorGeolocationProvider } from '../../core/location';
import { createCanvasStampCompositor, type CanvasStampCompositorOptions } from '../../core/photoStamp';
import type { ReverseGeocoder } from '../../core/types';
import { ViroWebARAdapter, type ViroWebARAdapterOptions } from './ViroWebARAdapter';

/**
 * Ready-to-use WebAR session defaults wiring `@reactvision/viro-web-renderer`,
 * browser geolocation, permanent Canvas stamping, and optional host reverse geocoder.
 */
export function createWebCaptureDefaults(
  options: ViroWebARAdapterOptions & {
    canvasCompositor?: CanvasStampCompositorOptions;
    reverseGeocoder?: ReverseGeocoder;
    maxLocationAccuracyMeters?: number;
    maxLocationAgeMs?: number;
  },
) {
  const adapter = new ViroWebARAdapter(options);
  const locationProvider = createNavigatorGeolocationProvider();
  const stampCompositor = options.canvasCompositor
    ? createCanvasStampCompositor(options.canvasCompositor)
    : undefined;

  return {
    adapter,
    locationProvider,
    stampCompositor,
    reverseGeocoder: options.reverseGeocoder,
    maxLocationAccuracyMeters: options.maxLocationAccuracyMeters,
    maxLocationAgeMs: options.maxLocationAgeMs,
    requireLocation: true,
    requireStamp: Boolean(stampCompositor),
  };
}

export { checkWebARCapabilities, type WebCapabilityEnvironment } from './capabilityCheck';
export {
  ViroWebARAdapter,
  requestWebMotionPermissionsNow,
  type ViroWebARAdapterOptions,
  type WebARDiagnostics,
  type WebArHitResultLike,
  type WebArSessionLike,
  type WebCanvasLike,
  type WebIconPixels,
  type WebRendererLike,
  type WebSceneApiLike,
} from './ViroWebARAdapter';
