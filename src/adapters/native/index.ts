import type { ReverseGeocoder } from '../../core/types';
import { checkNativeARCapabilities } from './capabilityCheck';
import { createNativeLocationProvider } from './nativeLocationProvider';
import { createNativeStampCompositor } from './nativeStampCompositor';
import { ViroARAdapter, type ViroARAdapterOptions } from './ViroARAdapter';

/**
 * Factory creating a ViroReact adapter wired to the runtime ARCore / ARKit support probe.
 */
export function createNativeARAdapter(
  options?: Omit<ViroARAdapterOptions, 'checkNativeCapabilities'>,
): ViroARAdapter {
  return new ViroARAdapter({
    ...options,
    checkNativeCapabilities: () =>
      checkNativeARCapabilities({
        platform: options?.platform,
        probeSupport: options?.probeSupport,
      }),
  });
}

/**
 * Ready-to-use defaults wiring the native AR adapter, Android/iOS GPS provider,
 * native permanent bitmap stamp compositor, and optional host reverse geocoder.
 */
export function createNativeCaptureDefaults(options?: {
  platform?: 'android' | 'ios';
  reverseGeocoder?: ReverseGeocoder;
  maxLocationAccuracyMeters?: number;
  maxLocationAgeMs?: number;
  jpegQuality?: number;
}) {
  const adapter = createNativeARAdapter({ platform: options?.platform });
  const locationProvider = createNativeLocationProvider({
    platform: options?.platform,
    resolveRuntime: async () => {
      const rn = await import('react-native');
      const geoMod = await import('@react-native-community/geolocation');
      const platform = options?.platform ?? (rn.Platform.OS === 'ios' ? 'ios' : 'android');
      return {
        platform,
        geolocation: geoMod.default,
        requestAndroidPermission: async () => {
          const result = await rn.PermissionsAndroid.request(
            rn.PermissionsAndroid.PERMISSIONS.ACCESS_FINE_LOCATION,
            {
              title: 'Location Permission Required',
              message:
                'GeoTag AR needs precise GPS location to stamp captured site photographs with accurate coordinates.',
              buttonPositive: 'Allow',
              buttonNegative: 'Deny',
            },
          );
          return result === rn.PermissionsAndroid.RESULTS.GRANTED;
        },
      };
    },
  });
  const stampCompositor = createNativeStampCompositor({ jpegQuality: options?.jpegQuality });

  return {
    adapter,
    locationProvider,
    stampCompositor,
    reverseGeocoder: options?.reverseGeocoder,
    maxLocationAccuracyMeters: options?.maxLocationAccuracyMeters,
    maxLocationAgeMs: options?.maxLocationAgeMs,
    requireLocation: true,
    requireStamp: true,
  };
}

export { ViroARAdapter, type ViroARAdapterOptions } from './ViroARAdapter';
export { GeoTagARView, type GeoTagARViewProps } from './GeoTagARView';
export { checkNativeARCapabilities } from './capabilityCheck';
export {
  createNativeLocationProvider,
  type NativeLocationProviderOptions,
  type RNCGeolocationLike,
} from './nativeLocationProvider';
export {
  createNativeStampCompositor,
  type ImageMarkerLike,
  type NativeStampCompositorOptions,
} from './nativeStampCompositor';
export type {
  ViroNavigatorHandle,
  ViroSceneHandle,
  ViroSupportProbe,
} from './viroTypes';
