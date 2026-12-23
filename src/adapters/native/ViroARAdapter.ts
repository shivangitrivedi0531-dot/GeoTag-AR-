import { createUnsupportedCapabilities } from '../../core/capabilities';
import { GeoTagARError } from '../../core/errors';
import type {
  ARAdapterCallbacks,
  ARCapabilities,
  ARIconDefinition,
  ARProjectionContext,
  CaptureAssetMetadata,
  CaptureOptions,
  CaptureResult,
  GeoTagARAdapter,
  HitTestResult,
  PlacedAnchor,
  Platform,
  ScreenPoint,
  TrackingLossReason,
  TrackingState,
  TrackingStatus,
} from '../../core/types';
import type {
  ViroARHitTestResult,
  ViroNavigatorHandle,
  ViroSceneHandle,
  ViroSupportProbe,
  ViroTrackingReason,
  ViroTrackingState,
} from './viroTypes';

const HIT_PRIORITY: readonly ViroARHitTestResult['type'][] = [
  'ExistingPlaneUsingExtent',
  'ExistingPlane',
  'DepthPoint',
  'EstimatedHorizontalPlane',
  'FeaturePoint',
];

function mapHitType(viroType: ViroARHitTestResult['type']): HitTestResult['type'] {
  if (viroType === 'ExistingPlaneUsingExtent' || viroType === 'ExistingPlane') {
    return 'plane';
  }
  if (viroType === 'EstimatedHorizontalPlane' || viroType === 'DepthPoint') {
    return 'estimated-surface';
  }
  return 'feature-point';
}

function mapTrackingState(state: ViroTrackingState): TrackingState {
  // ViroTrackingStateConstants: 1 = UNAVAILABLE, 2 = LIMITED, 3 = NORMAL
  if (state === 3) return 'tracking';
  if (state === 2) return 'limited';
  return 'lost';
}

function mapTrackingReason(reason: ViroTrackingReason): TrackingLossReason {
  // ViroARTrackingReasonConstants: 1 = NONE, 2 = EXCESSIVE_MOTION, 3 = INSUFFICIENT_FEATURES, 4 = INSUFFICIENT_LIGHT
  switch (reason) {
    case 1:
      return 'none';
    case 2:
      return 'excessive-motion';
    case 3:
      return 'insufficient-features';
    case 4:
      return 'insufficient-light';
    default:
      return 'unknown';
  }
}

export interface ViroARAdapterOptions {
  platform?: 'android' | 'ios';
  probeSupport?: ViroSupportProbe;
  /** Optional custom capability resolver used by native factory helpers. */
  checkNativeCapabilities?: () => Promise<ARCapabilities>;
  /** Optional listener notified whenever placed anchors or preview icon change (for React view sync). */
  onSceneStateChange?: () => void;
}

/**
 * Shared Android (ARCore) and iOS (ARKit) adapter backed by ViroReact.
 * Keeps native refs decoupled from `GeoTagARSession` so all logic stays testable.
 */
export class ViroARAdapter implements GeoTagARAdapter {
  readonly platform: Platform;
  private readonly probeSupport?: ViroSupportProbe;
  private readonly checkNativeCapabilities?: () => Promise<ARCapabilities>;
  private readonly onSceneStateChange?: () => void;

  private navigatorHandle: ViroNavigatorHandle | null = null;
  private sceneHandle: ViroSceneHandle | null = null;
  private callbacks: ARAdapterCallbacks = {};
  private sessionActive = false;
  private previewIcon: ARIconDefinition | null = null;
  private viewportSize: { width: number; height: number } | null = null;
  private readonly anchors = new Map<string, PlacedAnchor>();
  private anchorSeq = 0;

  constructor(options?: ViroARAdapterOptions) {
    this.platform = options?.platform ?? 'android';
    this.probeSupport = options?.probeSupport;
    this.checkNativeCapabilities = options?.checkNativeCapabilities;
    this.onSceneStateChange = options?.onSceneStateChange;
  }

  attachNavigator(handle: ViroNavigatorHandle | null): void {
    this.navigatorHandle = handle;
  }

  attachScene(handle: ViroSceneHandle | null): void {
    this.sceneHandle = handle;
  }

  setViewportSize(width: number, height: number): void {
    if (Number.isFinite(width) && Number.isFinite(height) && width > 0 && height > 0) {
      this.viewportSize = { width, height };
    }
  }

  getProjectionContext(): ARProjectionContext | null {
    if (!this.viewportSize) return null;
    return {
      viewportWidth: this.viewportSize.width,
      viewportHeight: this.viewportSize.height,
      verticalFovDeg: 70,
    };
  }

  getPreviewIcon(): ARIconDefinition | null {
    return this.previewIcon;
  }

  getPlacedAnchors(): readonly PlacedAnchor[] {
    return Array.from(this.anchors.values());
  }

  /**
   * Forward native `ViroARScene.onTrackingUpdated` events into the shared tracking model.
   */
  handleTrackingUpdated(state: ViroTrackingState, reason: ViroTrackingReason): void {
    const status: TrackingStatus = {
      state: mapTrackingState(state),
      reason: mapTrackingReason(reason),
      updatedAtIso: new Date().toISOString(),
    };
    this.callbacks.onTrackingChanged?.(status);
  }

  async checkCapabilities(): Promise<ARCapabilities> {
    if (this.checkNativeCapabilities) {
      return this.checkNativeCapabilities();
    }

    if (this.probeSupport) {
      try {
        const response = await this.probeSupport();
        if (!response.isARSupported) {
          return createUnsupportedCapabilities(
            this.platform,
            this.platform === 'android'
              ? 'Device is not ARCore-supported or Google Play Services for AR is unavailable.'
              : 'Device does not support ARKit world tracking.',
          );
        }
        return {
          platform: this.platform,
          supported: true,
          tracking: '6dof-world',
          markerlessTracking: true,
          hitTesting: true,
          compositeCapture: true,
        };
      } catch (error) {
        const message = error instanceof Error ? error.message : String(error);
        return createUnsupportedCapabilities(
          this.platform,
          `Failed to verify native AR support: ${message}`,
        );
      }
    }

    return createUnsupportedCapabilities(
      this.platform,
      'No native AR support probe configured. Construct the adapter via createNativeARAdapter() or pass probeSupport.',
    );
  }

  async startSession(callbacks: ARAdapterCallbacks): Promise<void> {
    this.callbacks = callbacks;
    this.sessionActive = true;
    this.onSceneStateChange?.();
  }

  async stopSession(): Promise<void> {
    this.sessionActive = false;
    this.previewIcon = null;
    this.anchors.clear();
    if (this.navigatorHandle) {
      this.navigatorHandle.resetARSession(true, true);
    }
    this.callbacks = {};
    this.onSceneStateChange?.();
  }

  setPreviewIcon(icon: ARIconDefinition | null): void {
    this.previewIcon = icon;
    this.onSceneStateChange?.();
  }

  async performHitTest(point: ScreenPoint): Promise<HitTestResult | null> {
    const scene = this.requireSceneHandle();
    const rawResults = await scene.performARHitTestWithPoint(point.x, point.y);

    if (!Array.isArray(rawResults) || rawResults.length === 0) {
      return null;
    }

    const best = this.selectBestHit(rawResults);
    if (!best) return null;

    const { position, rotation } = best.transform;
    return {
      type: mapHitType(best.type),
      position: [position[0], position[1], position[2]],
      rotation: [rotation[0], rotation[1], rotation[2]],
      ...(best.depthValue !== undefined ? { distanceMeters: best.depthValue } : {}),
    };
  }

  async createAnchor(icon: ARIconDefinition, hit: HitTestResult): Promise<PlacedAnchor> {
    if (!this.sessionActive) {
      throw new GeoTagARError('SESSION_NOT_ACTIVE', 'Native AR session is not active.');
    }

    const now = new Date().toISOString();
    const anchorId = `anchor-${++this.anchorSeq}`;
    const anchor: PlacedAnchor = {
      anchorId,
      iconId: icon.id,
      iconName: icon.name,
      ...(icon.subtitle ? { iconSubtitle: icon.subtitle } : {}),
      categoryId: icon.categoryId,
      categoryName: icon.categoryName,
      subcategoryId: icon.subcategoryId,
      subcategoryName: icon.subcategoryName,
      position: [...hit.position] as [number, number, number],
      rotation: [...hit.rotation] as [number, number, number],
      scale: [...(icon.defaultScale ?? [0.3, 0.3, 0.3])] as [number, number, number],
      surfaceType: hit.type,
      createdAtIso: now,
      updatedAtIso: now,
    };

    this.anchors.set(anchorId, anchor);
    this.onSceneStateChange?.();
    return anchor;
  }

  async updateAnchor(anchorId: string, hit: HitTestResult): Promise<PlacedAnchor> {
    const existing = this.anchors.get(anchorId);
    if (!existing) {
      throw new GeoTagARError('ANCHOR_NOT_FOUND', `Anchor '${anchorId}' not found.`, {
        details: { anchorId },
      });
    }

    const updated: PlacedAnchor = {
      ...existing,
      position: [...hit.position] as [number, number, number],
      rotation: [...hit.rotation] as [number, number, number],
      surfaceType: hit.type,
      updatedAtIso: new Date().toISOString(),
    };

    this.anchors.set(anchorId, updated);
    this.onSceneStateChange?.();
    return updated;
  }

  async removeAnchor(anchorId: string): Promise<void> {
    if (!this.anchors.delete(anchorId)) {
      throw new GeoTagARError('ANCHOR_NOT_FOUND', `Anchor '${anchorId}' not found.`, {
        details: { anchorId },
      });
    }
    this.onSceneStateChange?.();
  }

  async clearAnchors(): Promise<void> {
    this.anchors.clear();
    this.onSceneStateChange?.();
  }

  async captureFrame(options?: CaptureOptions): Promise<CaptureResult> {
    const navigator = this.requireNavigatorHandle();
    const fileName = options?.fileName ?? `geotag_ar_${Date.now()}`;
    const saveToCameraRoll = options?.saveToCameraRoll ?? false;

    const result = await navigator.takeScreenshot(fileName, saveToCameraRoll);
    if (!result || !result.success || !result.url) {
      throw new GeoTagARError(
        'CAPTURE_FAILED',
        `Failed to capture AR composite frame (errorCode: ${String(result?.errorCode ?? 'unknown')}).`,
        { details: { errorCode: result?.errorCode } },
      );
    }

    const placedAnchors = this.getPlacedAnchors();
    const assets: CaptureAssetMetadata[] = placedAnchors.map((anchor) => ({
      anchorId: anchor.anchorId,
      categoryId: anchor.categoryId,
      categoryName: anchor.categoryName,
      subcategoryId: anchor.subcategoryId,
      subcategoryName: anchor.subcategoryName,
      iconId: anchor.iconId,
      iconName: anchor.iconName,
      ...(anchor.iconSubtitle ? { iconSubtitle: anchor.iconSubtitle } : {}),
    }));

    const lowerUrl = result.url.toLowerCase();
    const mimeType =
      lowerUrl.endsWith('.jpg') || lowerUrl.endsWith('.jpeg') ? 'image/jpeg' : 'image/png';

    return {
      imageUri: result.url,
      fileName,
      mimeType,
      savedToCameraRoll: saveToCameraRoll,
      placedAnchors,
      assets,
      coordinateSource: 'device-gps',
      locationStatus: 'unavailable',
      processingStatus: 'raw',
      stamped: false,
      capturedAtIso: new Date().toISOString(),
    };
  }

  private selectBestHit(results: readonly ViroARHitTestResult[]): ViroARHitTestResult | null {
    for (const preferredType of HIT_PRIORITY) {
      const match = results.find((item) => item.type === preferredType);
      if (match) return match;
    }
    return results[0] ?? null;
  }

  private requireSceneHandle(): ViroSceneHandle {
    if (!this.sceneHandle) {
      throw new GeoTagARError(
        'SCENE_NOT_READY',
        'ViroARScene is not mounted yet. Ensure GeoTagARView is rendered before hit-testing.',
      );
    }
    return this.sceneHandle;
  }

  private requireNavigatorHandle(): ViroNavigatorHandle {
    if (!this.navigatorHandle) {
      throw new GeoTagARError(
        'SCENE_NOT_READY',
        'ViroARSceneNavigator is not mounted yet. Ensure GeoTagARView is rendered before capture.',
      );
    }
    return this.navigatorHandle;
  }
}
