import { GeoTagARError } from './errors';
import type { ARCapabilities, Platform } from './types';

/**
 * Creates a conservative unsupported capability record.
 * Never claims 6DoF spatial anchoring when the runtime has not verified it.
 */
export function createUnsupportedCapabilities(
  platform: Platform,
  reason: string,
): ARCapabilities {
  return {
    platform,
    supported: false,
    tracking: 'unsupported',
    markerlessTracking: false,
    hitTesting: false,
    compositeCapture: false,
    reason,
  };
}

/**
 * Evaluates whether detected capabilities satisfy session startup requirements.
 * Throws a structured, non-recoverable `GeoTagARError` when unsupported.
 */
export function assertARCapabilities(
  capabilities: ARCapabilities,
  options?: { requireFullWorldTracking?: boolean },
): void {
  if (!capabilities.supported || capabilities.tracking === 'unsupported') {
    throw new GeoTagARError(
      'AR_UNSUPPORTED',
      capabilities.reason ?? `AR tracking is not supported on platform '${capabilities.platform}'.`,
      { recoverable: false, details: { capabilities } },
    );
  }

  if (options?.requireFullWorldTracking && capabilities.tracking !== '6dof-world') {
    throw new GeoTagARError(
      'AR_UNSUPPORTED',
      capabilities.reason ??
        `Full 6DoF world tracking is required, but platform '${capabilities.platform}' reported '${capabilities.tracking}'.`,
      { recoverable: false, details: { capabilities } },
    );
  }

  if (!capabilities.compositeCapture) {
    throw new GeoTagARError(
      'AR_UNSUPPORTED',
      `Composite camera + AR capture is unavailable on platform '${capabilities.platform}'.`,
      { recoverable: false, details: { capabilities } },
    );
  }
}

export function canPlaceSpatially(capabilities: ARCapabilities): boolean {
  return capabilities.supported && capabilities.markerlessTracking && capabilities.hitTesting;
}
