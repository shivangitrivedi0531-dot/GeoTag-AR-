import { GeoTagARError } from '../../core/errors';
import type { GeoPositionFix, LocationProvider, LocationProviderOptions } from '../../core/types';

export interface RNCGeolocationLike {
  setRNConfiguration?(config: {
    skipPermissionRequests?: boolean;
    authorizationLevel?: 'always' | 'whenInUse' | 'auto';
    enableBackgroundLocationUpdates?: boolean;
    locationProvider?: 'playServices' | 'android' | 'auto';
  }): void;
  requestAuthorization?(
    success?: () => void,
    error?: (err: { code: number; message: string }) => void,
  ): void;
  getCurrentPosition(
    success: (pos: {
      coords: { latitude: number; longitude: number; accuracy: number };
      timestamp: number;
    }) => void,
    error?: (err: { code: number; message: string }) => void,
    options?: {
      timeout?: number;
      maximumAge?: number;
      enableHighAccuracy?: boolean;
    },
  ): void;
}

export interface NativeLocationRuntime {
  platform: 'android' | 'ios';
  geolocation: RNCGeolocationLike;
  requestAndroidPermission: () => Promise<boolean>;
}

export interface NativeLocationProviderOptions {
  /** Override platform detection (primarily for unit tests). */
  platform?: 'android' | 'ios';
  /** Inject a custom geolocation module (defaults to `@react-native-community/geolocation`). */
  geolocation?: RNCGeolocationLike;
  /** Inject an Android runtime permission requester (defaults to `PermissionsAndroid.request`). */
  requestAndroidPermission?: () => Promise<boolean>;
  /** Optional runtime resolver used by `createNativeCaptureDefaults()` so core tests avoid RN Flow imports. */
  resolveRuntime?: () => Promise<NativeLocationRuntime>;
}

function mapGeolocationError(err?: { code: number; message: string }): GeoTagARError {
  const message = err?.message || 'Unable to acquire native GPS location.';
  if (err?.code === 1) {
    return new GeoTagARError('LOCATION_PERMISSION_DENIED', message);
  }
  if (err?.code === 2) {
    return new GeoTagARError('LOCATION_DISABLED', message);
  }
  if (err?.code === 3) {
    return new GeoTagARError('LOCATION_TIMEOUT', message);
  }
  return new GeoTagARError('LOCATION_UNAVAILABLE', message);
}

/**
 * Ready-to-use React Native GPS provider for Android and iOS backed by
 * `@react-native-community/geolocation`. Handles runtime permission requests
 * and always requests fresh high-accuracy coordinates (`maximumAge: 0`).
 */
export function createNativeLocationProvider(
  options?: NativeLocationProviderOptions,
): LocationProvider {
  let configured = false;

  async function resolveRuntime(): Promise<{
    platform: 'android' | 'ios';
    geo: RNCGeolocationLike;
    requestAndroidPermission: () => Promise<boolean>;
  }> {
    if (options?.geolocation && options?.platform) {
      return {
        platform: options.platform,
        geo: options.geolocation,
        requestAndroidPermission: options.requestAndroidPermission ?? (async () => true),
      };
    }

    if (options?.resolveRuntime) {
      const runtime = await options.resolveRuntime();
      return {
        platform: options.platform ?? runtime.platform,
        geo: options.geolocation ?? runtime.geolocation,
        requestAndroidPermission:
          options.requestAndroidPermission ?? runtime.requestAndroidPermission,
      };
    }

    throw new GeoTagARError(
      'LOCATION_UNAVAILABLE',
      'No native geolocation runtime configured. Use createNativeCaptureDefaults() or pass geolocation and platform options.',
      { recoverable: false },
    );
  }

  return {
    async getCurrentPosition(req: LocationProviderOptions): Promise<GeoPositionFix> {
      const { platform, geo, requestAndroidPermission } = await resolveRuntime();

      if (!configured && typeof geo.setRNConfiguration === 'function') {
        geo.setRNConfiguration({
          skipPermissionRequests: false,
          authorizationLevel: 'whenInUse',
          enableBackgroundLocationUpdates: false,
          locationProvider: 'auto',
        });
        configured = true;
      }

      if (platform === 'android') {
        const granted = await requestAndroidPermission();
        if (!granted) {
          throw new GeoTagARError(
            'LOCATION_PERMISSION_DENIED',
            'Android precise location permission (ACCESS_FINE_LOCATION) was denied.',
          );
        }
      } else if (typeof geo.requestAuthorization === 'function') {
        await new Promise<void>((resolve, reject) => {
          geo.requestAuthorization!(
            () => resolve(),
            (err) => reject(mapGeolocationError(err)),
          );
        });
      }

      return new Promise<GeoPositionFix>((resolve, reject) => {
        let settled = false;
        const guardTimer = setTimeout(() => {
          if (settled) return;
          settled = true;
          reject(
            new GeoTagARError(
              'LOCATION_TIMEOUT',
              `Native GPS request timed out after ${req.timeoutMs} ms.`,
            ),
          );
        }, req.timeoutMs + 500);

        geo.getCurrentPosition(
          (pos) => {
            if (settled) return;
            settled = true;
            clearTimeout(guardTimer);
            resolve({
              latitude: pos.coords.latitude,
              longitude: pos.coords.longitude,
              accuracyMeters: pos.coords.accuracy,
              timestampMs: pos.timestamp,
            });
          },
          (err) => {
            if (settled) return;
            settled = true;
            clearTimeout(guardTimer);
            reject(mapGeolocationError(err));
          },
          {
            enableHighAccuracy: req.enableHighAccuracy,
            timeout: req.timeoutMs,
            maximumAge: 0, // Always request a fresh GPS fix on every capture
          },
        );
      });
    },
  };
}
