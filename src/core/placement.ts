import type { ARProjectionContext, HitTestResult, TrackingStatus, Vector3 } from './types';

export const MIN_HIT_DISTANCE_METERS = 0.4;
export const MAX_HIT_DISTANCE_METERS = 15.0;
export const DEFAULT_HIT_FRESHNESS_MS = 1500;
/** Readable fallback world-space scale when hit distance is unavailable or unreliable. */
export const DEFAULT_WORLD_ICON_SIZE_METERS = 0.28;
export const MIN_WORLD_ICON_SIZE_METERS = 0.08;
export const MAX_WORLD_ICON_SIZE_METERS = 1.6;
/** Shared local icon quad width across Web and Native renderers (0.96 local units). */
export const ICON_QUAD_LOCAL_WIDTH = 0.96;
/**
 * Medium-sized engineering marker target (~22% of viewport width at placement).
 * Matches the verified readable baseline (~0.28 scale at 2.0 m on portrait phones)
 * using one physically grounded projection formula across all 358+ assets.
 */
export const DEFAULT_ICON_VIEWPORT_WIDTH_FRACTION = 0.22;
/** Default vertical FOV matching measured modern mobile rear wide cameras (~70°). */
export const DEFAULT_VERTICAL_FOV_DEG = 70;
/** Default mobile portrait aspect ratio when an adapter does not report viewport dimensions. */
const DEFAULT_REFERENCE_ASPECT = 9 / 16;
/** Physical horizontal span bounds at z = -1 preventing extreme distortion on ultra-wide crops. */
const MIN_UNIT_WIDTH_FACTOR = 0.55;
const MAX_UNIT_WIDTH_FACTOR = 1.45;

export type FocusState = 'unavailable' | 'searching' | 'ready';

/**
 * Estimates visible horizontal world width at 1 m depth from viewport dimensions and FOV.
 * Clamps extreme landscape crops to realistic mobile rear-camera horizontal FOV (~70°).
 */
export function estimateViewportWidthAtUnitDepth(
  projection?: ARProjectionContext | null,
): number {
  const aspect =
    projection &&
    Number.isFinite(projection.viewportWidth) &&
    Number.isFinite(projection.viewportHeight) &&
    projection.viewportWidth > 0 &&
    projection.viewportHeight > 0
      ? projection.viewportWidth / projection.viewportHeight
      : DEFAULT_REFERENCE_ASPECT;

  const vFovDeg =
    projection?.verticalFovDeg !== undefined && Number.isFinite(projection.verticalFovDeg)
      ? Math.min(120, Math.max(20, projection.verticalFovDeg))
      : DEFAULT_VERTICAL_FOV_DEG;

  const rawWidthFactor = 2 * Math.tan((vFovDeg * Math.PI) / 360) * aspect;
  return Math.min(MAX_UNIT_WIDTH_FACTOR, Math.max(MIN_UNIT_WIDTH_FACTOR, rawWidthFactor));
}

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
 * Computes a consistent, fixed world-space scale ONCE at anchor creation time using
 * reliable hit distance and active camera projection so every asset occupies ~10–15%
 * of the viewport width at placement and scales naturally with 3D perspective afterward.
 * Falls back safely if distance is missing, non-finite, or outside reliable bounds.
 */
export function computeControlledWorldScale(
  distanceMeters?: number,
  fallbackScale?: Vector3,
  projection?: ARProjectionContext | null,
  viewportWidthFraction: number = DEFAULT_ICON_VIEWPORT_WIDTH_FRACTION,
): Vector3 {
  if (
    distanceMeters !== undefined &&
    Number.isFinite(distanceMeters) &&
    distanceMeters >= MIN_HIT_DISTANCE_METERS &&
    distanceMeters <= MAX_HIT_DISTANCE_METERS
  ) {
    const unitWidthFactor = estimateViewportWidthAtUnitDepth(projection);
    const targetFraction = Math.min(0.28, Math.max(0.12, viewportWidthFraction));
    const targetIconWidthMeters = distanceMeters * unitWidthFactor * targetFraction;
    const rawScale = targetIconWidthMeters / ICON_QUAD_LOCAL_WIDTH;
    const size = Math.min(
      MAX_WORLD_ICON_SIZE_METERS,
      Math.max(MIN_WORLD_ICON_SIZE_METERS, Math.round(rawScale * 1000) / 1000),
    );
    return [size, size, size];
  }
  if (fallbackScale && Number.isFinite(fallbackScale[0]) && fallbackScale[0] > 0) {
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
