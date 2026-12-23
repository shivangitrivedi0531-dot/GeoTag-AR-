import { assertARCapabilities } from './capabilities';
import { GeoTagARError, toGeoTagARError } from './errors';
import { IconRegistry } from './iconRegistry';
import { LocationService } from './location';
import {
  DEFAULT_HIT_FRESHNESS_MS,
  computeControlledWorldScale,
  evaluateFocusState,
  isAccidentalDuplicatePlacement,
  isReliableHit,
  smoothHitPose,
  type FocusState,
} from './placement';
import { applyPermanentStamp } from './photoStamp';
import type {
  ARCapabilities,
  ARCategoryDefinition,
  ARIconDefinition,
  ARSessionConfig,
  ARSessionSnapshot,
  ARSubcategoryDefinition,
  CaptureLocationStamp,
  CaptureOptions,
  CaptureResult,
  GeoTagARAdapter,
  HitTestResult,
  PlacedAnchor,
  ScreenPoint,
  StampCompositor,
  TrackingStatus,
} from './types';

export interface GeoTagARSessionListeners {
  onStateChange?: (snapshot: ARSessionSnapshot) => void;
  onTrackingChange?: (status: TrackingStatus) => void;
  onError?: (error: GeoTagARError) => void;
}

/**
 * Platform-agnostic controller managing runtime capabilities, icon selection,
 * tracking state transitions, spatial placement, repositioning, removal, and capture.
 */
export class GeoTagARSession {
  private readonly adapter: GeoTagARAdapter;
  private readonly registry: IconRegistry;
  private readonly requireFullWorldTracking: boolean;
  private readonly locationService: LocationService | null;
  private readonly stampCompositor: StampCompositor | null;
  private readonly requireLocationDefault: boolean;
  private readonly requireStampDefault: boolean;
  private readonly stateListeners = new Set<(snapshot: ARSessionSnapshot) => void>();
  private readonly trackingListeners = new Set<(status: TrackingStatus) => void>();
  private readonly errorListeners = new Set<(error: GeoTagARError) => void>();

  private active = false;
  private capabilities: ARCapabilities | null = null;
  private tracking: TrackingStatus = {
    state: 'idle',
    reason: 'none',
    updatedAtIso: new Date().toISOString(),
  };
  private previewEnabled = false;
  private previewPose: HitTestResult | null = null;
  private focusedHit: HitTestResult | null = null;
  private focusState: FocusState = 'unavailable';
  private focusInFlight = false;
  private placementInFlight = false;
  private lastFocusLatencyMs: number | null = null;
  private lastPlacementLatencyMs: number | null = null;
  private lastCaptureLatencyMs: number | null = null;
  private readonly anchors = new Map<string, PlacedAnchor>();
  private lastError: { code: GeoTagARError['code']; message: string } | null = null;

  constructor(adapter: GeoTagARAdapter, config: ARSessionConfig) {
    this.adapter = adapter;
    this.registry = new IconRegistry(config.icons, config.initialIconId, config.categories);
    this.requireFullWorldTracking = config.requireFullWorldTracking ?? true;
    this.locationService = config.locationProvider
      ? new LocationService({
          provider: config.locationProvider,
          reverseGeocoder: config.reverseGeocoder,
          maxAccuracyMeters: config.maxLocationAccuracyMeters,
          maxAgeMs: config.maxLocationAgeMs,
          locationTimeoutMs: config.locationTimeoutMs,
          geocodingTimeoutMs: config.geocodingTimeoutMs,
        })
      : null;
    this.stampCompositor = config.stampCompositor ?? null;
    this.requireLocationDefault = config.requireLocation ?? Boolean(this.locationService);
    this.requireStampDefault = config.requireStamp ?? Boolean(this.stampCompositor);
  }

  subscribe(listeners: GeoTagARSessionListeners): () => void {
    if (listeners.onStateChange) this.stateListeners.add(listeners.onStateChange);
    if (listeners.onTrackingChange) this.trackingListeners.add(listeners.onTrackingChange);
    if (listeners.onError) this.errorListeners.add(listeners.onError);

    return () => {
      if (listeners.onStateChange) this.stateListeners.delete(listeners.onStateChange);
      if (listeners.onTrackingChange) this.trackingListeners.delete(listeners.onTrackingChange);
      if (listeners.onError) this.errorListeners.delete(listeners.onError);
    };
  }

  getIcons(): readonly ARIconDefinition[] {
    return this.registry.list();
  }

  getCategories(): readonly ARCategoryDefinition[] {
    return this.registry.getCategories();
  }

  getCategory(categoryId: string): ARCategoryDefinition | undefined {
    return this.registry.getCategory(categoryId);
  }

  getSubcategories(categoryId: string): readonly ARSubcategoryDefinition[] {
    return this.registry.getSubcategories(categoryId);
  }

  getIconsByCategory(categoryId: string): readonly ARIconDefinition[] {
    return this.registry.getIconsByCategory(categoryId);
  }

  getIconsBySubcategory(categoryId: string, subcategoryId: string): readonly ARIconDefinition[] {
    return this.registry.getIconsBySubcategory(categoryId, subcategoryId);
  }

  getSnapshot(): ARSessionSnapshot {
    const currentFocusState = this.active
      ? evaluateFocusState(this.tracking, this.focusedHit)
      : 'unavailable';
    this.focusState = currentFocusState;

    return {
      active: this.active,
      capabilities: this.capabilities,
      tracking: this.tracking,
      selectedIconId: this.registry.getSelectedId(),
      previewEnabled: this.previewEnabled,
      previewPose: this.previewPose,
      focusState: currentFocusState,
      focusedHit: currentFocusState === 'ready' ? this.focusedHit : null,
      anchors: Array.from(this.anchors.values()),
      lastError: this.lastError,
    };
  }

  async checkCapabilities(): Promise<ARCapabilities> {
    const caps = await this.adapter.checkCapabilities();
    this.capabilities = caps;
    this.emitState();
    return caps;
  }

  async start(): Promise<ARSessionSnapshot> {
    if (this.active) {
      throw this.recordAndReturnError(
        new GeoTagARError('SESSION_ALREADY_ACTIVE', 'AR session is already active.'),
      );
    }

    try {
      const caps = await this.adapter.checkCapabilities();
      this.capabilities = caps;
      assertARCapabilities(caps, { requireFullWorldTracking: this.requireFullWorldTracking });

      this.tracking = {
        state: 'initializing',
        reason: 'initializing',
        updatedAtIso: new Date().toISOString(),
      };
      this.lastError = null;

      await this.adapter.startSession({
        onTrackingChanged: (status) => this.handleTrackingChange(status),
        onError: (err) => {
          this.recordAndReturnError(toGeoTagARError(err));
        },
      });

      this.active = true;
      this.syncPreviewIcon();
      this.emitState();
      return this.getSnapshot();
    } catch (error) {
      throw this.recordAndReturnError(toGeoTagARError(error));
    }
  }

  async stop(): Promise<void> {
    if (!this.active) {
      return;
    }

    try {
      await this.adapter.stopSession();
    } finally {
      this.active = false;
      this.previewPose = null;
      this.focusedHit = null;
      this.focusState = 'unavailable';
      this.anchors.clear();
      this.tracking = {
        state: 'idle',
        reason: 'none',
        updatedAtIso: new Date().toISOString(),
      };
      this.emitState();
    }
  }

  selectIcon(iconId: string): ARIconDefinition {
    try {
      const icon = this.registry.select(iconId);
      this.syncPreviewIcon();
      this.emitState();
      return icon;
    } catch (error) {
      throw this.recordAndReturnError(toGeoTagARError(error));
    }
  }

  setPreviewEnabled(enabled: boolean): void {
    this.previewEnabled = enabled;
    if (!enabled) {
      this.previewPose = null;
    }
    this.syncPreviewIcon();
    this.emitState();
  }

  getMetrics(): {
    lastFocusLatencyMs: number | null;
    lastPlacementLatencyMs: number | null;
    lastCaptureLatencyMs: number | null;
  } {
    return {
      lastFocusLatencyMs: this.lastFocusLatencyMs,
      lastPlacementLatencyMs: this.lastPlacementLatencyMs,
      lastCaptureLatencyMs: this.lastCaptureLatencyMs,
    };
  }

  /**
   * Focus-first continuous raycast at the targeting reticle without rendering
   * the selected asset prematurely in the camera view.
   * Deduplicates overlapping async calls and smooths hit-test jitter.
   */
  async updateFocusAtScreenPoint(point: ScreenPoint): Promise<{
    focusState: FocusState;
    hit: HitTestResult | null;
  }> {
    this.assertSessionActive();

    if (this.tracking.state !== 'tracking') {
      const changed = this.focusState !== 'unavailable' || this.focusedHit !== null;
      this.focusedHit = null;
      this.focusState = 'unavailable';
      if (changed) this.emitState();
      return { focusState: 'unavailable', hit: null };
    }

    if (this.focusInFlight) {
      return { focusState: this.focusState, hit: this.focusedHit };
    }

    this.focusInFlight = true;
    const t0 = performance.now();
    try {
      const rawHit = await this.adapter.performHitTest(point);
      this.lastFocusLatencyMs = Math.round((performance.now() - t0) * 100) / 100;
      const nowMs = Date.now();
      const validHit: HitTestResult | null =
        rawHit && isReliableHit(rawHit)
          ? {
              ...rawHit,
              rotation: [0, 0, 0], // Keep icons strictly upright in world space
              acquiredAtMs: rawHit.acquiredAtMs ?? nowMs,
            }
          : null;

      const smoothedHit = validHit
        ? smoothHitPose(this.focusedHit, validHit, 0.35, 0.35)
        : null;

      const nextState = evaluateFocusState(
        this.tracking,
        smoothedHit,
        nowMs,
        DEFAULT_HIT_FRESHNESS_MS,
      );
      const stateChanged = nextState !== this.focusState;
      this.focusedHit = smoothedHit;
      this.focusState = nextState;
      if (this.previewEnabled) {
        this.previewPose = smoothedHit;
      }
      if (stateChanged || smoothedHit !== null) {
        this.emitState();
      }
      return { focusState: this.focusState, hit: smoothedHit };
    } catch (error) {
      this.focusedHit = null;
      this.focusState = 'unavailable';
      throw this.recordAndReturnError(toGeoTagARError(error, 'HIT_TEST_FAILED'));
    } finally {
      this.focusInFlight = false;
    }
  }

  /**
   * Places the currently selected asset at the latest fresh, reliable focused hit.
   * Refuses placement when tracking is insufficient, hit is stale/missing, or when
   * triggered by an accidental rapid double-tap on the same spot.
   */
  async applyFocusedAsset(): Promise<PlacedAnchor> {
    this.assertSessionActive();
    this.assertFullTrackingReady();

    if (this.placementInFlight) {
      throw this.recordAndReturnError(
        new GeoTagARError('ADAPTER_ERROR', 'Asset placement already in progress.'),
      );
    }

    const selectedIcon = this.registry.getSelected();
    if (!selectedIcon) {
      throw this.recordAndReturnError(
        new GeoTagARError('ICON_NOT_FOUND', 'Select an icon before applying it in AR.'),
      );
    }

    const nowMs = Date.now();
    if (evaluateFocusState(this.tracking, this.focusedHit, nowMs, DEFAULT_HIT_FRESHNESS_MS) !== 'ready' || !this.focusedHit) {
      throw this.recordAndReturnError(
        new GeoTagARError(
          'NO_SURFACE_FOUND',
          'Focus reticle does not have a fresh, reliable placement point yet.',
        ),
      );
    }

    if (
      isAccidentalDuplicatePlacement(
        Array.from(this.anchors.values()),
        selectedIcon.id,
        this.focusedHit.position,
        nowMs,
      )
    ) {
      throw this.recordAndReturnError(
        new GeoTagARError(
          'ADAPTER_ERROR',
          'Duplicate placement ignored — move the reticle slightly to place another copy.',
        ),
      );
    }

    this.placementInFlight = true;
    const t0 = performance.now();
    try {
      // Place directly at the steady focused point shown by the green reticle
      // (avoids capturing unsmoothed thumb-tap jitter at the instant the button is pressed)
      const controlledScale = computeControlledWorldScale(
        this.focusedHit.distanceMeters,
        selectedIcon.defaultScale,
        this.adapter.getProjectionContext?.(),
      );
      const anchor = await this.adapter.createAnchor(
        { ...selectedIcon, defaultScale: controlledScale },
        { ...this.focusedHit, rotation: [0, 0, 0] },
      );
      this.lastPlacementLatencyMs = Math.round((performance.now() - t0) * 100) / 100;
      this.anchors.set(anchor.anchorId, anchor);
      this.lastError = null;
      this.emitState();
      return anchor;
    } catch (error) {
      throw this.recordAndReturnError(toGeoTagARError(error, 'ADAPTER_ERROR'));
    } finally {
      this.placementInFlight = false;
    }
  }

  /**
   * Repositions an existing anchor to the latest fresh, reliable focused hit.
   */
  async repositionAnchorToFocus(anchorId: string): Promise<PlacedAnchor> {
    this.assertSessionActive();
    this.assertFullTrackingReady();

    if (!this.anchors.has(anchorId)) {
      throw this.recordAndReturnError(
        new GeoTagARError('ANCHOR_NOT_FOUND', `Anchor '${anchorId}' does not exist.`, {
          details: { anchorId },
        }),
      );
    }

    const nowMs = Date.now();
    if (evaluateFocusState(this.tracking, this.focusedHit, nowMs, DEFAULT_HIT_FRESHNESS_MS) !== 'ready' || !this.focusedHit) {
      throw this.recordAndReturnError(
        new GeoTagARError(
          'NO_SURFACE_FOUND',
          'Focus reticle does not have a fresh, reliable point to move the asset.',
          { details: { anchorId } },
        ),
      );
    }

    try {
      const updated = await this.adapter.updateAnchor(anchorId, {
        ...this.focusedHit,
        rotation: [0, 0, 0],
      });
      this.anchors.set(anchorId, updated);
      this.lastError = null;
      this.emitState();
      return updated;
    } catch (error) {
      throw this.recordAndReturnError(toGeoTagARError(error, 'ADAPTER_ERROR'));
    }
  }

  async updatePreviewAtScreenPoint(point: ScreenPoint): Promise<HitTestResult | null> {
    const result = await this.updateFocusAtScreenPoint(point);
    return result.hit;
  }

  async placeIconAtScreenPoint(point: ScreenPoint): Promise<PlacedAnchor> {
    this.assertSessionActive();
    this.assertTrackingReady();

    const selectedIcon = this.registry.getSelected();
    if (!selectedIcon) {
      throw this.recordAndReturnError(
        new GeoTagARError('ICON_NOT_FOUND', 'Select an icon before placing it in AR.'),
      );
    }

    try {
      const hit = await this.adapter.performHitTest(point);
      if (!hit || !isReliableHit(hit)) {
        throw new GeoTagARError(
          'NO_SURFACE_FOUND',
          'No valid physical surface or feature point was detected at the selected location.',
        );
      }

      const controlledScale = computeControlledWorldScale(
        hit.distanceMeters,
        selectedIcon.defaultScale,
        this.adapter.getProjectionContext?.(),
      );
      const anchor = await this.adapter.createAnchor(
        { ...selectedIcon, defaultScale: controlledScale },
        { ...hit, rotation: [0, 0, 0], acquiredAtMs: hit.acquiredAtMs ?? Date.now() },
      );
      this.anchors.set(anchor.anchorId, anchor);
      this.focusedHit = { ...hit, rotation: [0, 0, 0], acquiredAtMs: hit.acquiredAtMs ?? Date.now() };
      this.focusState = evaluateFocusState(this.tracking, this.focusedHit);
      if (this.previewEnabled) {
        this.previewPose = this.focusedHit;
      }
      this.lastError = null;
      this.emitState();
      return anchor;
    } catch (error) {
      throw this.recordAndReturnError(toGeoTagARError(error, 'HIT_TEST_FAILED'));
    }
  }

  async repositionAnchor(anchorId: string, point: ScreenPoint): Promise<PlacedAnchor> {
    this.assertSessionActive();
    this.assertTrackingReady();

    if (!this.anchors.has(anchorId)) {
      throw this.recordAndReturnError(
        new GeoTagARError('ANCHOR_NOT_FOUND', `Anchor '${anchorId}' does not exist.`, {
          details: { anchorId },
        }),
      );
    }

    try {
      const hit = await this.adapter.performHitTest(point);
      if (!hit) {
        throw new GeoTagARError(
          'NO_SURFACE_FOUND',
          'No valid surface found to reposition the anchor.',
          { details: { anchorId } },
        );
      }

      const updated = await this.adapter.updateAnchor(anchorId, hit);
      this.anchors.set(anchorId, updated);
      this.lastError = null;
      this.emitState();
      return updated;
    } catch (error) {
      throw this.recordAndReturnError(toGeoTagARError(error, 'HIT_TEST_FAILED'));
    }
  }

  async removeAnchor(anchorId: string): Promise<void> {
    this.assertSessionActive();

    if (!this.anchors.has(anchorId)) {
      throw this.recordAndReturnError(
        new GeoTagARError('ANCHOR_NOT_FOUND', `Anchor '${anchorId}' does not exist.`, {
          details: { anchorId },
        }),
      );
    }

    try {
      await this.adapter.removeAnchor(anchorId);
      this.anchors.delete(anchorId);
      this.emitState();
    } catch (error) {
      throw this.recordAndReturnError(toGeoTagARError(error));
    }
  }

  async clearAnchors(): Promise<void> {
    this.assertSessionActive();
    try {
      await this.adapter.clearAnchors();
      this.anchors.clear();
      this.emitState();
    } catch (error) {
      throw this.recordAndReturnError(toGeoTagARError(error));
    }
  }

  async capturePhoto(options?: CaptureOptions): Promise<CaptureResult> {
    this.assertSessionActive();
    const capturedAtIso = new Date().toISOString();
    const mustHaveLocation = options?.requireLocation ?? this.requireLocationDefault;
    const mustStamp = options?.requireStamp ?? this.requireStampDefault;

    try {
      // Always acquire a fresh raw frame containing placed icon(s) and their anchored labels
      const rawCapture = await this.adapter.captureFrame(options);
      let locationStamp: CaptureLocationStamp | undefined;

      if (this.locationService) {
        try {
          locationStamp = await this.locationService.captureLocation(capturedAtIso);
        } catch (locError) {
          if (mustHaveLocation) {
            throw locError;
          }
          // Non-required location failure leaves locationStamp undefined and marks unavailable honestly
        }
      } else if (mustHaveLocation) {
        throw new GeoTagARError(
          'LOCATION_UNAVAILABLE',
          'No LocationProvider is configured for required dynamic GPS stamping.',
        );
      }

      if (mustStamp) {
        if (!this.stampCompositor) {
          throw new GeoTagARError(
            'STAMP_FAILED',
            'Permanent photo stamping is required, but no StampCompositor is configured.',
          );
        }
        if (!locationStamp) {
          throw new GeoTagARError(
            'LOCATION_UNAVAILABLE',
            'Cannot permanently stamp photo without a fresh verified GPS location.',
          );
        }

        const stampedResult = await applyPermanentStamp(
          {
            ...rawCapture,
            capturedAtIso,
          },
          locationStamp,
          this.stampCompositor,
        );
        this.lastError = null;
        this.emitState();
        return stampedResult;
      }

      // Non-stamped raw capture (explicitly marked `stamped: false`, never falsely reported as stamped)
      const freshResult: CaptureResult = {
        ...rawCapture,
        capturedAtIso,
        coordinateSource: 'device-gps',
        locationStatus: locationStamp?.locationStatus ?? 'unavailable',
        processingStatus: 'raw',
        stamped: false,
        ...(locationStamp ? { locationStamp: { ...locationStamp } } : {}),
        placedAnchors: rawCapture.placedAnchors.map((a) => ({
          ...a,
          position: [...a.position] as [number, number, number],
          rotation: [...a.rotation] as [number, number, number],
          scale: [...a.scale] as [number, number, number],
        })),
        assets: rawCapture.assets.map((a) => ({ ...a })),
      };
      this.lastError = null;
      this.emitState();
      return freshResult;
    } catch (error) {
      throw this.recordAndReturnError(toGeoTagARError(error, 'CAPTURE_FAILED'));
    }
  }

  private assertSessionActive(): void {
    if (!this.active) {
      throw this.recordAndReturnError(
        new GeoTagARError('SESSION_NOT_ACTIVE', 'Start the AR session before performing this action.'),
      );
    }
  }

  private assertTrackingReady(): void {
    if (this.tracking.state === 'lost' || this.tracking.state === 'initializing' || this.tracking.state === 'idle') {
      throw this.recordAndReturnError(
        new GeoTagARError(
          'TRACKING_UNAVAILABLE',
          `Spatial tracking is currently '${this.tracking.state}' (reason: ${this.tracking.reason}).`,
          { details: { tracking: this.tracking } },
        ),
      );
    }
  }

  private assertFullTrackingReady(): void {
    if (this.tracking.state !== 'tracking') {
      throw this.recordAndReturnError(
        new GeoTagARError(
          'TRACKING_UNAVAILABLE',
          `Reliable 6DoF tracking is required before placing (current: '${this.tracking.state}', reason: ${this.tracking.reason}).`,
          { details: { tracking: this.tracking } },
        ),
      );
    }
  }

  private syncPreviewIcon(): void {
    if (!this.active) return;
    this.adapter.setPreviewIcon(this.previewEnabled ? this.registry.getSelected() : null);
  }

  private handleTrackingChange(status: TrackingStatus): void {
    this.tracking = status;
    for (const listener of this.trackingListeners) {
      listener(status);
    }
    this.emitState();
  }

  private recordAndReturnError(error: GeoTagARError): GeoTagARError {
    this.lastError = { code: error.code, message: error.message };
    for (const listener of this.errorListeners) {
      listener(error);
    }
    this.emitState();
    return error;
  }

  private emitState(): void {
    const snapshot = this.getSnapshot();
    for (const listener of this.stateListeners) {
      listener(snapshot);
    }
  }
}
