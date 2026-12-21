import type { HitTestResult, TrackingStatus, Vector3 } from './types';

export const MIN_HIT_DISTANCE_METERS = 0.4;
export const MAX_HIT_DISTANCE_METERS = 15.0;
export const DEFAULT_HIT_FRESHNESS_MS = 1500;
export const DEFAULT_WORLD_ICON_SIZE_METERS = 0.22;
export const MIN_WORLD_ICON_SIZE_METERS = 0.16;
export const MAX_WORLD_ICON_SIZE_METERS = 0.42;

export type FocusState = 'unavailable' | 'searching' | 'ready';

/**
 * Checks whether a hit-test result lies within reliable physical distance bounds
 * (rejects too-close face-filling hits and unreliable far-field noise).
 */
export function isReliableHit(hit: HitTestResult | null): boolean {
  if (!hit) return false;
  if (hit.distanceMeters === undefined) return true;
  return (
    Number.isFinite(hit.distanceMeters) &&
    hit.distanceMeters >= MIN_HIT_DISTANCE_METERS &&
    hit.distanceMeters <= MAX_HIT_DISTANCE_METERS
  );
}

/**
 * Evaluates the focus reticle state from current tracking status and latest hit-test result.
 * Never reports 'ready' when tracking is lost, limited, initializing, or when the hit is stale.
 */
export function evaluateFocusState(
  tracking: TrackingStatus,
  hit: HitTestResult | null,
  nowMs: number = Date.now(),
  maxFreshnessMs: number = DEFAULT_HIT_FRESHNESS_MS,
): FocusState {
  if (tracking.state !== 'tracking') {
    return 'unavailable';
  }
  if (!hit || !isReliableHit(hit)) {
    return 'searching';
  }
  if (hit.acquiredAtMs !== undefined && nowMs - hit.acquiredAtMs > maxFreshnessMs) {
    return 'searching';
  }
  return 'ready';
}

/**
 * Computes a controlled, fixed world-space scale ONCE at anchor creation time so icons
 * remain properly sized and sharp (never oversized at close range or microscopic outdoors).
 * Because this scale is fixed on the anchor (not updated per frame), it stays a true 3D object.
 */
export function computeControlledWorldScale(
  distanceMeters?: number,
  fallbackScale?: Vector3,
): Vector3 {
  if (distanceMeters !== undefined && Number.isFinite(distanceMeters) && distanceMeters > 0) {
    const size = Math.min(
      MAX_WORLD_ICON_SIZE_METERS,
      Math.max(MIN_WORLD_ICON_SIZE_METERS, Math.round(distanceMeters * 0.14 * 1000) / 1000),
    );
    return [size, size, size];
  }
  if (fallbackScale) {
    const clamped = Math.min(
      MAX_WORLD_ICON_SIZE_METERS,
      Math.max(MIN_WORLD_ICON_SIZE_METERS, fallbackScale[0]),
    );
    return [clamped, clamped, clamped];
  }
  return [
    DEFAULT_WORLD_ICON_SIZE_METERS,
    DEFAULT_WORLD_ICON_SIZE_METERS,
    DEFAULT_WORLD_ICON_SIZE_METERS,
  ];
}

/**
 * Exponential moving average hit-test smoother to eliminate targeting jitter
 * without introducing noticeable lag. Snaps immediately on large jumps (> snapDistanceMeters)
 * so switching targets feels crisp.
 */
export function smoothHitPose(
  prev: HitTestResult | null,
  next: HitTestResult,
  alpha: number = 0.35,
  snapDistanceMeters: number = 0.35,
): HitTestResult {
  if (!prev) return next;

  const dx = next.position[0] - prev.position[0];
  const dy = next.position[1] - prev.position[1];
  const dz = next.position[2] - prev.position[2];
  const jump = Math.hypot(dx, dy, dz);

  if (!Number.isFinite(jump) || jump > snapDistanceMeters) {
    return next;
  }

  const a = Math.min(1, Math.max(0.05, alpha));
  const position: Vector3 = [
    prev.position[0] + dx * a,
    prev.position[1] + dy * a,
    prev.position[2] + dz * a,
  ];
  const distanceMeters =
    prev.distanceMeters !== undefined && next.distanceMeters !== undefined
      ? prev.distanceMeters + (next.distanceMeters - prev.distanceMeters) * a
      : next.distanceMeters;

  return {
    ...next,
    position,
    ...(distanceMeters !== undefined ? { distanceMeters } : {}),
  };
}

/**
 * Detects accidental rapid duplicate taps placing the exact same icon at virtually
 * the same 3D spot within a short debounce window. Intentional multi-asset placement
 * (different icon, different spot, or later tap) is always allowed.
 */
export function isAccidentalDuplicatePlacement(
  existingAnchors: readonly { iconId: string; position: Vector3; createdAtIso: string }[],
  iconId: string,
  position: Vector3,
  nowMs: number = Date.now(),
  minDistanceMeters: number = 0.08,
  windowMs: number = 1500,
): boolean {
  for (const anchor of existingAnchors) {
    if (anchor.iconId !== iconId) continue;
    const createdMs = Date.parse(anchor.createdAtIso);
    if (!Number.isFinite(createdMs) || nowMs - createdMs > windowMs) continue;
    const dist = Math.hypot(
      anchor.position[0] - position[0],
      anchor.position[1] - position[1],
      anchor.position[2] - position[2],
    );
    if (dist < minDistanceMeters) {
      return true;
    }
  }
  return false;
}
