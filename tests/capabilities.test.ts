import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  assertARCapabilities,
  canPlaceSpatially,
  createUnsupportedCapabilities,
} from '../src/core/capabilities';
import { GeoTagARError } from '../src/core/errors';
import type { ARCapabilities } from '../src/core/types';

const FULL_CAPS: ARCapabilities = {
  platform: 'android',
  supported: true,
  tracking: '6dof-world',
  markerlessTracking: true,
  hitTesting: true,
  compositeCapture: true,
};

describe('capabilities', () => {
  it('builds a conservative unsupported capability record', () => {
    const caps = createUnsupportedCapabilities('web', 'WebXR unavailable');
    assert.equal(caps.supported, false);
    assert.equal(caps.tracking, 'unsupported');
    assert.equal(caps.markerlessTracking, false);
    assert.equal(caps.hitTesting, false);
    assert.equal(caps.compositeCapture, false);
    assert.equal(caps.reason, 'WebXR unavailable');
  });

  it('passes full 6DoF world tracking capability checks', () => {
    assert.doesNotThrow(() => assertARCapabilities(FULL_CAPS, { requireFullWorldTracking: true }));
    assert.equal(canPlaceSpatially(FULL_CAPS), true);
  });

  it('rejects unsupported platforms with structured non-recoverable error', () => {
    const caps = createUnsupportedCapabilities('ios', 'No ARKit');
    assert.throws(
      () => assertARCapabilities(caps),
      (err: unknown) =>
        err instanceof GeoTagARError &&
        err.code === 'AR_UNSUPPORTED' &&
        err.recoverable === false,
    );
  });

  it('rejects limited tracking when full 6DoF world tracking is required', () => {
    const limited: ARCapabilities = { ...FULL_CAPS, tracking: 'limited' };
    assert.throws(
      () => assertARCapabilities(limited, { requireFullWorldTracking: true }),
      (err: unknown) => err instanceof GeoTagARError && err.code === 'AR_UNSUPPORTED',
    );
    assert.doesNotThrow(() =>
      assertARCapabilities(limited, { requireFullWorldTracking: false }),
    );
  });

  it('rejects environments without composite capture support', () => {
    const noCapture: ARCapabilities = { ...FULL_CAPS, platform: 'web', compositeCapture: false };
    assert.throws(
      () => assertARCapabilities(noCapture),
      (err: unknown) => err instanceof GeoTagARError && err.code === 'AR_UNSUPPORTED',
    );
  });
});
