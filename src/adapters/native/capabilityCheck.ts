import { Platform as RNPlatform } from 'react-native';
import { isARSupportedOnDevice } from '@reactvision/react-viro';
import { createUnsupportedCapabilities } from '../../core/capabilities';
import type { ARCapabilities, Platform } from '../../core/types';
import type { ViroSupportProbe } from './viroTypes';

function detectNativePlatform(): Platform {
  if (RNPlatform.OS === 'ios') return 'ios';
  if (RNPlatform.OS === 'android') return 'android';
  return 'web';
}

/**
 * Runtime AR capability check across manufacturers and OS versions.
 * Uses ViroReact's native `isARSupportedOnDevice()` (ARCore / ARKit).
 */
export async function checkNativeARCapabilities(options?: {
  platform?: Platform;
  probeSupport?: ViroSupportProbe;
}): Promise<ARCapabilities> {
  const platform = options?.platform ?? detectNativePlatform();

  if (platform !== 'android' && platform !== 'ios') {
    return createUnsupportedCapabilities(
      platform,
      `Native ViroReact adapter does not run on platform '${platform}'.`,
    );
  }

  const probe = options?.probeSupport ?? isARSupportedOnDevice;

  try {
    const response = await probe();
    if (!response.isARSupported) {
      return createUnsupportedCapabilities(
        platform,
        platform === 'android'
          ? 'Device is not ARCore-supported or Google Play Services for AR is unavailable.'
          : 'Device does not support ARKit world tracking.',
      );
    }

    return {
      platform,
      supported: true,
      tracking: '6dof-world',
      markerlessTracking: true,
      hitTesting: true,
      compositeCapture: true,
    };
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    return createUnsupportedCapabilities(
      platform,
      `Failed to verify native AR support: ${message}`,
    );
  }
}
