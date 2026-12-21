import { createUnsupportedCapabilities } from '../../core/capabilities';
import type { ARCapabilities } from '../../core/types';

export interface WebCapabilityEnvironment {
  isSecureContext?: boolean;
  hasWebGL2?: boolean;
  hasWebAssembly?: boolean;
  hasCameraApi?: boolean;
  hasDeviceMotion?: boolean;
  requiresMotionPermission?: boolean;
}

function inspectBrowserEnvironment(): WebCapabilityEnvironment {
  const g = globalThis as {
    isSecureContext?: boolean;
    WebGL2RenderingContext?: unknown;
    WebAssembly?: unknown;
    navigator?: { mediaDevices?: { getUserMedia?: unknown } };
    DeviceMotionEvent?: { requestPermission?: unknown };
  };

  return {
    isSecureContext: Boolean(g.isSecureContext),
    hasWebGL2: typeof g.WebGL2RenderingContext !== 'undefined',
    hasWebAssembly: typeof g.WebAssembly !== 'undefined',
    hasCameraApi: typeof g.navigator?.mediaDevices?.getUserMedia === 'function',
    hasDeviceMotion: typeof g.DeviceMotionEvent !== 'undefined',
    requiresMotionPermission:
      typeof g.DeviceMotionEvent?.requestPermission === 'function',
  };
}

/**
 * Runtime WebAR capability check for `@reactvision/viro-web-renderer` (`tinyvio` 6DoF SLAM).
 * Accurately reports missing HTTPS, WebGL2, WebAssembly, camera, or IMU prerequisites
 * without substituting fake 2D tracking.
 */
export function checkWebARCapabilities(envOverride?: WebCapabilityEnvironment): ARCapabilities {
  const env = envOverride ?? inspectBrowserEnvironment();

  if (!env.isSecureContext) {
    return createUnsupportedCapabilities(
      'web',
      'WebAR requires a secure context (HTTPS or localhost) for camera and motion sensor access.',
    );
  }
  if (!env.hasWebAssembly) {
    return createUnsupportedCapabilities(
      'web',
      'WebAssembly is unavailable; tinyvio 6DoF SLAM and Viro Web renderer cannot start.',
    );
  }
  if (!env.hasWebGL2) {
    return createUnsupportedCapabilities(
      'web',
      'WebGL2 is unavailable on this browser/device.',
    );
  }
  if (!env.hasCameraApi) {
    return createUnsupportedCapabilities(
      'web',
      'Camera streaming API (navigator.mediaDevices.getUserMedia) is unavailable.',
    );
  }
  if (!env.hasDeviceMotion) {
    return createUnsupportedCapabilities(
      'web',
      'DeviceMotion (IMU accelerometer/gyroscope) is unavailable; markerless 6DoF tracking requires IMU input.',
    );
  }

  return {
    platform: 'web',
    supported: true,
    tracking: '6dof-world',
    markerlessTracking: true,
    hitTesting: true,
    compositeCapture: true,
    ...(env.requiresMotionPermission
      ? { reason: 'DeviceMotion permission must be requested from a user gesture (iOS Safari).' }
      : {}),
  };
}
