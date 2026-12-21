import { GeoTagARError, toGeoTagARError } from '../../core/errors';
import type {
  ARAdapterCallbacks,
  ARCapabilities,
  ARIconDefinition,
  CaptureAssetMetadata,
  CaptureOptions,
  CaptureResult,
  GeoTagARAdapter,
  HitTestResult,
  PlacedAnchor,
  ScreenPoint,
  TrackingLossReason,
  TrackingState,
  TrackingStatus,
} from '../../core/types';
import { checkWebARCapabilities, type WebCapabilityEnvironment } from './capabilityCheck';

export interface WebCanvasLike {
  width: number;
  height: number;
  clientWidth?: number;
  clientHeight?: number;
  getContext(type: 'webgl2', options?: { preserveDrawingBuffer?: boolean; alpha?: boolean }): unknown;
  toDataURL(mimeType?: string, quality?: number): string;
}

export interface WebSceneApiLike {
  getRootNode(): number;
  getNodeWorldPosition?(node: number): number[];
  createNode(): number;
  setNodePosition(node: number, x: number, y: number, z: number): void;
  setNodeRotation?(node: number, x: number, y: number, z: number): void;
  setNodeScale(node: number, x: number, y: number, z: number): void;
  setNodeVisible(node: number, visible: boolean): void;
  setNodeGeometry(node: number, geometry: number): void;
  setNodeBillboard(node: number, axis: number | null): void;
  addChildNode(parent: number, child: number): void;
  removeNodeFromParent(node: number): void;
  destroyNode(node: number): void;
  createSurface(width: number, height: number): number;
  createText(
    text: string,
    width: number,
    height: number,
    fontSize: number,
    hAlign: number,
    vAlign: number,
    lineBreak: number,
    clipMode: number,
    maxLines: number,
    color: { r: number; g: number; b: number; a: number },
  ): number;
  setGeometryMaterials(geometry: number, materials: number[]): boolean;
  createMaterial(): number;
  setMaterialDiffuseColor(material: number, r: number, g: number, b: number, a: number): void;
  setMaterialLightingModel?(material: number, model: number): void;
  setMaterialBlendMode?(material: number, mode: number): void;
  setMaterialCullMode?(material: number, mode: number): void;
  createTextureRGBA(pixels: Uint8Array, width: number, height: number, sRGB: boolean): number;
  setTextureFilter?(texture: number, min: number, mag: number, mip: number): void;
  setMaterialTexture(material: number, channel: number, texture: number): void;
}

export interface WebRendererLike {
  readonly scene: WebSceneApiLike;
  readonly canvasSize: { width: number; height: number };
  resize?(width?: number, height?: number): void;
  dispose(): void;
}

export interface WebArHitResultLike {
  anchorId: string;
  position: [number, number, number];
  normal: [number, number, number];
  distance: number;
  kind?: 'plane' | 'featurePoint';
}

export interface WebArSessionLike {
  start(): Promise<void>;
  stop(): void;
  hitTest(screenX: number, screenY: number, viewportW: number, viewportH: number): WebArHitResultLike[];
  getPlanes?(): unknown[];
  readonly cameraPose?: {
    position: readonly [number, number, number];
    quaternion: readonly [number, number, number, number];
  };
}

export interface WebIconPixels {
  pixels: Uint8Array;
  width: number;
  height: number;
}

export interface WebARDiagnostics {
  sessionActive: boolean;
  motionPermission: 'unknown' | 'granted' | 'denied' | 'not-required';
  orientationPermission: 'unknown' | 'granted' | 'denied' | 'not-required';
  wasmLoaded: boolean;
  trackingState: TrackingState;
  trackingReason: TrackingLossReason;
  rawConfidence: number | null;
  rawQuality: number | null;
  planeCount: number;
  lastHit: string;
  lastIconStatus: string;
  previewNodeHandle: number | null;
  previewIconId: string | null;
  previewAttachedToRoot: boolean;
  anchorCount: number;
  translationCapable: boolean;
  metricScaleLocked: boolean;
  cameraPos: readonly [number, number, number] | null;
  cameraQuat: readonly [number, number, number, number] | null;
  rawHitPos: readonly [number, number, number] | null;
  committedAnchorPos: readonly [number, number, number] | null;
  renderedAnchorPos: readonly [number, number, number] | null;
  numericDriftMeters: number | null;
  originJumpCount: number;
  lastHitTestMs: number | null;
  lastTextureLoadMs: number | null;
  textureCacheHits: number;
  sharedResourcesCreated: number;
  lastError: string | null;
}

export interface ViroWebARAdapterOptions {
  /** Target WebGL2 canvas where camera background and 3D AR assets are composited. */
  canvas: WebCanvasLike;
  /** Optional override directory serving `tinyvio-slam.js` and `tinyvio-slam.wasm`. */
  slamBaseUrl?: string;
  /** Optional override for capability detection (primarily for unit tests). */
  capabilityEnvironment?: WebCapabilityEnvironment;
  /** Optional custom icon decoder turning `ARIconDefinition.source` into RGBA pixels. */
  loadIconPixels?: (icon: ARIconDefinition) => Promise<WebIconPixels>;
  /** Optional runtime factories for testing or custom bundling. */
  createRenderer?: (canvas: WebCanvasLike) => Promise<WebRendererLike>;
  createArSession?: (
    renderer: WebRendererLike,
    callbacks: {
      onStatus: (state: number, quality: number, detail?: { confidence: number; reason: number }) => void;
      onError: (error: Error) => void;
    },
  ) => WebArSessionLike;
  requestMotionPermission?: () => Promise<boolean>;
}

const VIRO_TRACKING_NORMAL = 3;
const VIRO_TRACKING_LIMITED = 2;
const VIRO_BILLBOARD_Y = 1;
const VIRO_LIGHTING_CONSTANT = 0;
const VIRO_BLEND_ALPHA = 1;
const VIRO_CULL_NONE = 2;
const VIRO_FILTER_LINEAR = 2;
const VIRO_FILTER_NONE = 0;

/**
 * Synchronously triggers iOS Safari DeviceMotion + DeviceOrientation permission prompts
 * inside a user-gesture handler BEFORE any `await` or dynamic import breaks gesture context.
 */
export function requestWebMotionPermissionsNow(): Promise<{
  motion: 'granted' | 'denied' | 'not-required';
  orientation: 'granted' | 'denied' | 'not-required';
}> {
  const g = globalThis as {
    DeviceMotionEvent?: { requestPermission?: () => Promise<string> };
    DeviceOrientationEvent?: { requestPermission?: () => Promise<string> };
  };

  let orientationPromise: Promise<'granted' | 'denied' | 'not-required'> = Promise.resolve('not-required');
  if (typeof g.DeviceOrientationEvent?.requestPermission === 'function') {
    orientationPromise = g.DeviceOrientationEvent.requestPermission()
      .then((res): 'granted' | 'denied' => (res === 'granted' ? 'granted' : 'denied'))
      .catch((): 'denied' => 'denied');
  }

  let motionPromise: Promise<'granted' | 'denied' | 'not-required'>;
  if (!g.DeviceMotionEvent) {
    motionPromise = Promise.resolve('denied');
  } else if (typeof g.DeviceMotionEvent.requestPermission === 'function') {
    motionPromise = g.DeviceMotionEvent.requestPermission()
      .then((res): 'granted' | 'denied' => (res === 'granted' ? 'granted' : 'denied'))
      .catch((): 'denied' => 'denied');
  } else {
    motionPromise = Promise.resolve('not-required');
  }

  return Promise.all([motionPromise, orientationPromise]).then(([motion, orientation]) => ({
    motion,
    orientation,
  }));
}

function mapWebTracking(
  state: number,
  detail?: { confidence: number; reason: number },
): { state: TrackingState; reason: TrackingLossReason } {
  // tinyvio TrackingReason: 0 None, 1 NoGravity, 2 InsufficientParallax, 3 InsufficientFeatures,
  // 4 InsufficientLight, 5 ExcessiveMotion, 6 PoseSolveFailed
  let reason: TrackingLossReason = 'none';
  switch (detail?.reason) {
    case 1:
      reason = 'initializing';
      break;
    case 2:
    case 3:
      reason = 'insufficient-features';
      break;
    case 4:
      reason = 'insufficient-light';
      break;
    case 5:
      reason = 'excessive-motion';
      break;
    case 6:
      reason = 'relocalizing';
      break;
    default:
      reason = 'none';
  }

  // Only claim full 'tracking' when engine reaches Normal AND has metric 6DoF scale (PoseConfidence.Full = 3).
  // Both RotationOnly (1) and PositionNoScale (2) cause sliding/scale drift and must remain 'limited'.
  if (state === VIRO_TRACKING_NORMAL) {
    if (detail && detail.confidence < 3) {
      return { state: 'limited', reason: reason === 'none' ? 'initializing' : reason };
    }
    return { state: 'tracking', reason: 'none' };
  }
  if (state === VIRO_TRACKING_LIMITED) {
    return { state: 'limited', reason };
  }
  return { state: 'lost', reason: reason === 'none' ? 'unknown' : reason };
}

function resolveIconUrl(icon: ARIconDefinition): string | null {
  if (typeof icon.source === 'object' && icon.source && typeof icon.source.uri === 'string') {
    return icon.source.uri;
  }
  if (typeof icon.source === 'string') {
    return icon.source;
  }
  return null;
}

async function defaultLoadIconPixels(icon: ARIconDefinition): Promise<WebIconPixels> {
  const uri = resolveIconUrl(icon);
  if (!uri || typeof document === 'undefined' || typeof Image === 'undefined') {
    throw new GeoTagARError(
      'INVALID_ICON',
      `Web icon '${icon.name}' requires a browser-loadable URI source or a custom loadIconPixels decoder.`,
    );
  }

  return new Promise<WebIconPixels>((resolve, reject) => {
    const img = new Image();
    img.crossOrigin = 'anonymous';
    img.onload = () => {
      const w = img.naturalWidth || img.width;
      const h = img.naturalHeight || img.height;
      const off = document.createElement('canvas');
      off.width = w;
      off.height = h;
      const ctx = off.getContext('2d');
      if (!ctx) {
        reject(new GeoTagARError('ADAPTER_ERROR', 'Unable to create 2D context to decode icon pixels.'));
        return;
      }
      ctx.drawImage(img, 0, 0, w, h);
      const imageData = ctx.getImageData(0, 0, w, h);
      resolve({
        pixels: new Uint8Array(imageData.data.buffer),
        width: w,
        height: h,
      });
    };
    img.onerror = () =>
      reject(new GeoTagARError('INVALID_ICON', `Failed to load icon image '${uri}'.`));
    img.src = uri;
  });
}

function clearWebGLCanvas(canvas: WebCanvasLike): void {
  try {
    const gl = canvas.getContext('webgl2', { preserveDrawingBuffer: true, alpha: false }) as {
      clearColor?(r: number, g: number, b: number, a: number): void;
      clear?(mask: number): void;
      COLOR_BUFFER_BIT?: number;
      DEPTH_BUFFER_BIT?: number;
    } | null;
    if (gl && typeof gl.clearColor === 'function' && typeof gl.clear === 'function') {
      gl.clearColor(0, 0, 0, 1);
      gl.clear((gl.COLOR_BUFFER_BIT ?? 0) | (gl.DEPTH_BUFFER_BIT ?? 0));
    }
  } catch {
    // Non-fatal cleanup helper
  }
}

/**
 * Shared WebAR adapter backed by `@reactvision/viro-web-renderer` (`tinyvio` 6DoF SLAM).
 * Renders the live camera feed directly onto the WebGL2 canvas so `captureFrame()`
 * produces a true composite image containing both real-world camera and anchored assets.
 */
export class ViroWebARAdapter implements GeoTagARAdapter {
  readonly platform = 'web' as const;

  private readonly canvas: WebCanvasLike;
  private readonly slamBaseUrl?: string;
  private readonly capabilityEnv?: WebCapabilityEnvironment;
  private readonly loadIconPixels: (icon: ARIconDefinition) => Promise<WebIconPixels>;
  private readonly createRendererOverride?: ViroWebARAdapterOptions['createRenderer'];
  private readonly createArSessionOverride?: ViroWebARAdapterOptions['createArSession'];
  private readonly requestMotionPermissionOverride?: () => Promise<boolean>;

  private renderer: WebRendererLike | null = null;
  private arSession: WebArSessionLike | null = null;
  private callbacks: ARAdapterCallbacks = {};
  private sessionActive = false;

  private previewIcon: ARIconDefinition | null = null;
  private previewNodeHandle: number | null = null;
  private previewNodeIconId: string | null = null;
  private previewAttachedToRoot = false;
  private previewBuildInFlight = false;
  private lastPreviewPosition: [number, number, number] | null = null;

  private readonly anchors = new Map<string, PlacedAnchor>();
  private readonly anchorNodeHandles = new Map<string, number>();
  private readonly nodeChildren = new Map<number, number[]>();
  private readonly iconPixelCache = new Map<string, WebIconPixels>();
  private readonly iconMaterialCache = new Map<string, number>();
  private readonly iconTextureCache = new Map<string, number>();
  private sharedCardMaterial: number | null = null;
  private sharedLabelMaterial: number | null = null;
  private sharedPinMaterial: number | null = null;
  private sharedCardSurface: number | null = null;
  private sharedLabelSurface: number | null = null;
  private sharedPinSurface: number | null = null;
  private lastCameraPos: [number, number, number] | null = null;
  private lastRawHitPos: [number, number, number] | null = null;
  private anchorSeq = 0;

  private diagnostics: WebARDiagnostics = {
    sessionActive: false,
    motionPermission: 'unknown',
    orientationPermission: 'unknown',
    wasmLoaded: false,
    trackingState: 'idle',
    trackingReason: 'none',
    rawConfidence: null,
    rawQuality: null,
    planeCount: 0,
    lastHit: 'none',
    lastIconStatus: 'none',
    previewNodeHandle: null,
    previewIconId: null,
    previewAttachedToRoot: false,
    anchorCount: 0,
    translationCapable: false,
    metricScaleLocked: false,
    cameraPos: null,
    cameraQuat: null,
    rawHitPos: null,
    committedAnchorPos: null,
    renderedAnchorPos: null,
    numericDriftMeters: null,
    originJumpCount: 0,
    lastHitTestMs: null,
    lastTextureLoadMs: null,
    textureCacheHits: 0,
    sharedResourcesCreated: 0,
    lastError: null,
  };

  constructor(options: ViroWebARAdapterOptions) {
    this.canvas = options.canvas;
    this.slamBaseUrl = options.slamBaseUrl;
    this.capabilityEnv = options.capabilityEnvironment;
    this.loadIconPixels = options.loadIconPixels ?? defaultLoadIconPixels;
    this.createRendererOverride = options.createRenderer;
    this.createArSessionOverride = options.createArSession;
    this.requestMotionPermissionOverride = options.requestMotionPermission;
  }

  getDiagnostics(): WebARDiagnostics {
    const camPose = this.arSession?.cameraPose;
    const cameraPos: readonly [number, number, number] | null = camPose
      ? [camPose.position[0], camPose.position[1], camPose.position[2]]
      : null;
    const cameraQuat: readonly [number, number, number, number] | null = camPose
      ? [
          camPose.quaternion[0],
          camPose.quaternion[1],
          camPose.quaternion[2],
          camPose.quaternion[3],
        ]
      : null;

    const anchorEntries = Array.from(this.anchors.values());
    const latestAnchor = anchorEntries[anchorEntries.length - 1] ?? null;
    const latestHandle = latestAnchor ? this.anchorNodeHandles.get(latestAnchor.anchorId) : undefined;
    let renderedAnchorPos: readonly [number, number, number] | null = null;
    let numericDriftMeters: number | null = null;

    if (
      latestAnchor &&
      latestHandle !== undefined &&
      this.renderer?.scene.getNodeWorldPosition
    ) {
      try {
        const wp = this.renderer.scene.getNodeWorldPosition(latestHandle);
        if (Array.isArray(wp) && wp.length >= 3) {
          renderedAnchorPos = [wp[0]!, wp[1]!, wp[2]!];
          numericDriftMeters = Math.hypot(
            renderedAnchorPos[0] - latestAnchor.position[0],
            renderedAnchorPos[1] - latestAnchor.position[1],
            renderedAnchorPos[2] - latestAnchor.position[2],
          );
        }
      } catch {
        renderedAnchorPos = null;
      }
    }

    const conf = this.diagnostics.rawConfidence;
    return {
      ...this.diagnostics,
      sessionActive: this.sessionActive,
      previewNodeHandle: this.previewNodeHandle,
      previewIconId: this.previewNodeIconId,
      previewAttachedToRoot: this.previewAttachedToRoot,
      anchorCount: this.anchors.size,
      translationCapable: conf !== null && conf >= 2,
      metricScaleLocked: conf === 3,
      cameraPos,
      cameraQuat,
      rawHitPos: this.lastRawHitPos,
      committedAnchorPos: latestAnchor ? [...latestAnchor.position] as [number, number, number] : null,
      renderedAnchorPos,
      numericDriftMeters,
      planeCount: this.arSession?.getPlanes ? this.arSession.getPlanes().length : this.diagnostics.planeCount,
    };
  }

  /**
   * Resizes the underlying WebGL2 renderer backing store cleanly so rendering
   * viewport and `hitTest()` frustum stay synchronized across device rotation.
   */
  resize(): void {
    this.renderer?.resize?.();
  }

  /** Allows a UI button handler to store motion permissions requested synchronously on click. */
  setMotionPermissionStatus(result: {
    motion: 'granted' | 'denied' | 'not-required';
    orientation: 'granted' | 'denied' | 'not-required';
  }): void {
    this.diagnostics.motionPermission = result.motion;
    this.diagnostics.orientationPermission = result.orientation;
  }

  async checkCapabilities(): Promise<ARCapabilities> {
    return checkWebARCapabilities(this.capabilityEnv);
  }

  async startSession(callbacks: ARAdapterCallbacks): Promise<void> {
    this.callbacks = callbacks;
    this.diagnostics.lastError = null;
    this.diagnostics.wasmLoaded = false;

    try {
      // Request motion permissions BEFORE any await/dynamic import so iOS Safari preserves gesture activation.
      if (this.requestMotionPermissionOverride) {
        const granted = await this.requestMotionPermissionOverride();
        this.diagnostics.motionPermission = granted ? 'granted' : 'denied';
        if (!granted) {
          throw new GeoTagARError(
            'CAMERA_PERMISSION_DENIED',
            'DeviceMotion permission denied; 6DoF WebAR tracking cannot start.',
          );
        }
      } else if (
        this.diagnostics.motionPermission !== 'granted' &&
        this.diagnostics.motionPermission !== 'not-required'
      ) {
        const perm = await requestWebMotionPermissionsNow();
        this.diagnostics.motionPermission = perm.motion;
        this.diagnostics.orientationPermission = perm.orientation;
        if (perm.motion === 'denied') {
          throw new GeoTagARError(
            'CAMERA_PERMISSION_DENIED',
            'DeviceMotion permission denied; enable Motion & Orientation Access in Safari Settings.',
          );
        }
      }

      // Ensure WebGL2 preserves drawing buffer so canvas.toDataURL() captures camera + AR icons.
      this.canvas.getContext('webgl2', { preserveDrawingBuffer: true, alpha: false });

      this.renderer = this.createRendererOverride
        ? await this.createRendererOverride(this.canvas)
        : await (async () => {
            const viroWeb = await import('@reactvision/viro-web-renderer');
            return (await viroWeb.ViroWebRenderer.create({
              canvas: this.canvas as unknown as HTMLCanvasElement,
              maxPixelRatio: 1.5, // Caps iPhone Retina 3x DPR to prevent 9x fragment fill bottlenecks
            })) as unknown as WebRendererLike;
          })();

      this.diagnostics.wasmLoaded = true;

      const statusHandler = (
        state: number,
        quality: number,
        detail?: { confidence: number; reason: number },
      ) => {
        const mapped = mapWebTracking(state, detail);
        this.diagnostics.trackingState = mapped.state;
        this.diagnostics.trackingReason = mapped.reason;
        this.diagnostics.rawQuality = Number.isFinite(quality) ? Math.round(quality * 100) / 100 : null;
        this.diagnostics.rawConfidence = detail?.confidence ?? null;

        // Detect sudden camera pose jumps indicating tracking-origin reset / relocalization
        const pose = this.arSession?.cameraPose;
        if (pose) {
          if (this.lastCameraPos) {
            const jump = Math.hypot(
              pose.position[0] - this.lastCameraPos[0],
              pose.position[1] - this.lastCameraPos[1],
              pose.position[2] - this.lastCameraPos[2],
            );
            if (jump > 0.5) {
              this.diagnostics.originJumpCount += 1;
            }
          }
          this.lastCameraPos = [pose.position[0], pose.position[1], pose.position[2]];
        }

        const status: TrackingStatus = {
          state: mapped.state,
          reason: mapped.reason,
          updatedAtIso: new Date().toISOString(),
        };
        this.callbacks.onTrackingChanged?.(status);
      };

      const errorHandler = (err: Error) => {
        const wrapped = toGeoTagARError(err);
        this.diagnostics.lastError = `${wrapped.code}: ${wrapped.message}`;
        this.callbacks.onError?.(wrapped);
      };

      this.arSession = this.createArSessionOverride
        ? this.createArSessionOverride(this.renderer, {
            onStatus: statusHandler,
            onError: errorHandler,
          })
        : await (async () => {
            const viroWeb = await import('@reactvision/viro-web-renderer');
            return new viroWeb.ViroArSession({
              sceneApi: (this.renderer as unknown as { scene: import('@reactvision/viro-web-renderer').ViroSceneApi }).scene,
              slamBaseUrl: this.slamBaseUrl,
              showCameraBackground: true,
              detectPlanes: true,
              pointCloud: true,
              hideContentWhenLost: true,
              maxFrameRate: 30, // Target stable 30 FPS without mobile thermal throttling
              facingMode: 'environment',
              onStatus: statusHandler,
              onError: errorHandler,
            }) as unknown as WebArSessionLike;
          })();

      await this.arSession.start();
      this.sessionActive = true;
      this.diagnostics.sessionActive = true;
    } catch (error) {
      const wrapped = toGeoTagARError(error, 'ADAPTER_ERROR');
      this.diagnostics.lastError = `${wrapped.code}: ${wrapped.message}`;
      await this.stopSession();
      throw wrapped;
    }
  }

  async stopSession(): Promise<void> {
    this.sessionActive = false;
    this.diagnostics.sessionActive = false;
    this.lastPreviewPosition = null;
    this.destroyPreviewNode();
    await this.clearAnchors();
    this.iconMaterialCache.clear();
    this.iconTextureCache.clear();
    this.iconPixelCache.clear();
    this.sharedCardMaterial = null;
    this.sharedLabelMaterial = null;
    this.sharedPinMaterial = null;
    this.sharedCardSurface = null;
    this.sharedLabelSurface = null;
    this.sharedPinSurface = null;
    this.lastCameraPos = null;
    this.lastRawHitPos = null;
    this.nodeChildren.clear();

    if (this.arSession) {
      this.arSession.stop();
      this.arSession = null;
    }
    if (this.renderer) {
      this.renderer.dispose();
      this.renderer = null;
    }
    // Clear frozen last camera frame kept by preserveDrawingBuffer: true
    clearWebGLCanvas(this.canvas);
    this.callbacks = {};
    this.diagnostics.trackingState = 'idle';
    this.diagnostics.trackingReason = 'none';
  }

  setPreviewIcon(icon: ARIconDefinition | null): void {
    const prevId = this.previewIcon?.id ?? null;
    this.previewIcon = icon;

    if (!icon) {
      this.destroyPreviewNode();
      return;
    }

    if (prevId !== icon.id) {
      this.destroyPreviewNode();
      if (this.sessionActive && this.renderer && this.lastPreviewPosition) {
        void this.syncPreviewNode(icon, this.lastPreviewPosition).catch((err) => {
          const wrapped = toGeoTagARError(err);
          this.diagnostics.lastError = `${wrapped.code}: ${wrapped.message}`;
          this.callbacks.onError?.(wrapped);
        });
      }
    }
  }

  async performHitTest(point: ScreenPoint): Promise<HitTestResult | null> {
    if (!this.arSession || !this.renderer) {
      throw new GeoTagARError('SCENE_NOT_READY', 'WebAR session is not initialized yet.');
    }

    const viewportW = this.renderer.canvasSize.width || this.canvas.width;
    const viewportH = this.renderer.canvasSize.height || this.canvas.height;
    const screenX = point.space === 'pixels' ? point.x : point.x * viewportW;
    const screenY = point.space === 'pixels' ? point.y : point.y * viewportH;

    const t0 = performance.now();
    const hits = this.arSession.hitTest(screenX, screenY, viewportW, viewportH);
    this.diagnostics.lastHitTestMs = Math.round((performance.now() - t0) * 100) / 100;
    if (!Array.isArray(hits) || hits.length === 0) {
      this.diagnostics.lastHit = 'miss (no plane/point yet)';
      return null;
    }

    // Prefer detected planes over sparse feature points
    const best = hits.find((h) => h.kind !== 'featurePoint') ?? hits[0]!;
    const hitType: HitTestResult['type'] =
      best.kind === 'featurePoint' ? 'feature-point' : 'plane';

    this.diagnostics.lastHit = `${hitType} d=${best.distance.toFixed(2)}m [${best.position.map((v) => v.toFixed(2)).join(',')}]`;
    this.lastRawHitPos = [best.position[0], best.position[1], best.position[2]];
    this.lastPreviewPosition = [best.position[0], best.position[1], best.position[2]];

    // Focus-first: only render a 3D preview node if explicitly enabled via setPreviewIcon(icon)
    if (this.previewIcon) {
      await this.syncPreviewNode(this.previewIcon, this.lastPreviewPosition);
    }

    return {
      type: hitType,
      position: [best.position[0], best.position[1], best.position[2]],
      rotation: [0, 0, 0], // Keep placed assets strictly upright relative to gravity
      distanceMeters: best.distance,
      acquiredAtMs: Date.now(),
    };
  }

  async createAnchor(icon: ARIconDefinition, hit: HitTestResult): Promise<PlacedAnchor> {
    if (!this.sessionActive || !this.renderer) {
      throw new GeoTagARError('SESSION_NOT_ACTIVE', 'WebAR session is not active.');
    }

    const scale: [number, number, number] = [
      ...(icon.defaultScale ?? [0.3, 0.3, 0.3]),
    ] as [number, number, number];
    const nodeHandle = await this.createAnchoredIconNode(icon, hit.position, scale, 1.0);

    const now = new Date().toISOString();
    const anchorId = `web-anchor-${++this.anchorSeq}`;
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
      scale,
      surfaceType: hit.type,
      createdAtIso: now,
      updatedAtIso: now,
    };

    this.anchors.set(anchorId, anchor);
    this.anchorNodeHandles.set(anchorId, nodeHandle);
    return anchor;
  }

  async updateAnchor(anchorId: string, hit: HitTestResult): Promise<PlacedAnchor> {
    const existing = this.anchors.get(anchorId);
    const handle = this.anchorNodeHandles.get(anchorId);
    if (!existing || handle === undefined || !this.renderer) {
      throw new GeoTagARError('ANCHOR_NOT_FOUND', `WebAR anchor '${anchorId}' not found.`);
    }

    this.renderer.scene.setNodePosition(handle, hit.position[0], hit.position[1], hit.position[2]);

    const updated: PlacedAnchor = {
      ...existing,
      position: [...hit.position] as [number, number, number],
      rotation: [...hit.rotation] as [number, number, number],
      surfaceType: hit.type,
      updatedAtIso: new Date().toISOString(),
    };
    this.anchors.set(anchorId, updated);
    return updated;
  }

  async removeAnchor(anchorId: string): Promise<void> {
    const handle = this.anchorNodeHandles.get(anchorId);
    if (!this.anchors.delete(anchorId)) {
      throw new GeoTagARError('ANCHOR_NOT_FOUND', `WebAR anchor '${anchorId}' not found.`);
    }
    if (handle !== undefined && this.renderer) {
      this.destroySceneNode(handle);
    }
    this.anchorNodeHandles.delete(anchorId);
  }

  async clearAnchors(): Promise<void> {
    if (this.renderer) {
      for (const handle of this.anchorNodeHandles.values()) {
        this.destroySceneNode(handle);
      }
    }
    this.anchorNodeHandles.clear();
    this.anchors.clear();
  }

  async captureFrame(options?: CaptureOptions): Promise<CaptureResult> {
    if (!this.sessionActive || !this.renderer) {
      throw new GeoTagARError('SCENE_NOT_READY', 'WebAR renderer is not active for capture.');
    }

    const mimeType = 'image/png';
    const dataUrl = this.canvas.toDataURL(mimeType);
    if (!dataUrl || !dataUrl.startsWith('data:image/')) {
      throw new GeoTagARError(
        'CAPTURE_FAILED',
        'WebAR canvas failed to produce a composite camera + AR image.',
      );
    }

    const placedAnchors = Array.from(this.anchors.values());
    const assets: CaptureAssetMetadata[] = placedAnchors.map((a) => ({
      anchorId: a.anchorId,
      categoryId: a.categoryId,
      categoryName: a.categoryName,
      subcategoryId: a.subcategoryId,
      subcategoryName: a.subcategoryName,
      iconId: a.iconId,
      iconName: a.iconName,
      ...(a.iconSubtitle ? { iconSubtitle: a.iconSubtitle } : {}),
    }));

    return {
      imageUri: dataUrl,
      fileName: options?.fileName ?? `geotag_web_ar_${Date.now()}`,
      width: this.renderer.canvasSize.width || this.canvas.width,
      height: this.renderer.canvasSize.height || this.canvas.height,
      mimeType,
      savedToCameraRoll: false,
      placedAnchors,
      assets,
      coordinateSource: 'device-gps',
      locationStatus: 'unavailable',
      processingStatus: 'raw',
      stamped: false,
      capturedAtIso: new Date().toISOString(),
    };
  }

  private async syncPreviewNode(
    icon: ARIconDefinition,
    position: readonly [number, number, number],
  ): Promise<void> {
    if (!this.renderer || !this.sessionActive) return;

    if (this.previewNodeHandle !== null && this.previewNodeIconId === icon.id) {
      this.renderer.scene.setNodePosition(
        this.previewNodeHandle,
        position[0],
        position[1],
        position[2],
      );
      return;
    }

    if (this.previewBuildInFlight) return;
    this.previewBuildInFlight = true;
    try {
      this.destroyPreviewNode();
      const handle = await this.createAnchoredIconNode(
        icon,
        position,
        icon.defaultScale ?? [0.3, 0.3, 0.3],
        0.72,
      );
      // Guard against stopSession() or icon change completing while image decoded
      if (!this.sessionActive || !this.renderer || this.previewIcon?.id !== icon.id) {
        this.destroySceneNode(handle);
        return;
      }
      this.previewNodeHandle = handle;
      this.previewNodeIconId = icon.id;
      this.previewAttachedToRoot = true;
    } finally {
      this.previewBuildInFlight = false;
    }
  }

  private destroyPreviewNode(): void {
    if (this.previewNodeHandle !== null) {
      this.destroySceneNode(this.previewNodeHandle);
    }
    this.previewNodeHandle = null;
    this.previewNodeIconId = null;
    this.previewAttachedToRoot = false;
  }

  private destroySceneNode(handle: number): void {
    if (!this.renderer) return;
    const children = this.nodeChildren.get(handle);
    if (children) {
      for (const child of children) {
        try {
          this.renderer.scene.removeNodeFromParent(child);
        } catch {
          // Safe if already detached
        }
        this.renderer.scene.destroyNode(child);
      }
      this.nodeChildren.delete(handle);
    }
    try {
      this.renderer.scene.removeNodeFromParent(handle);
    } catch {
      // Safe if already detached
    }
    this.renderer.scene.destroyNode(handle);
  }

  private async getOrDecodeIconPixels(icon: ARIconDefinition): Promise<WebIconPixels> {
    const cached = this.iconPixelCache.get(icon.id);
    if (cached) {
      this.diagnostics.textureCacheHits += 1;
      return cached;
    }
    const t0 = performance.now();
    const decoded = await this.loadIconPixels(icon);
    this.diagnostics.lastTextureLoadMs = Math.round((performance.now() - t0) * 100) / 100;
    this.iconPixelCache.set(icon.id, decoded);
    if (this.iconPixelCache.size > 32) {
      const oldest = this.iconPixelCache.keys().next().value;
      if (oldest !== undefined) this.iconPixelCache.delete(oldest);
    }
    return decoded;
  }

  private ensureSharedResources(scene: WebSceneApiLike): {
    cardMat: number;
    cardSurface: number;
    labelMat: number;
    labelSurface: number;
    pinSurface: number;
  } {
    if (this.sharedCardMaterial === null) {
      const m = scene.createMaterial();
      scene.setMaterialLightingModel?.(m, VIRO_LIGHTING_CONSTANT);
      scene.setMaterialCullMode?.(m, VIRO_CULL_NONE);
      scene.setMaterialDiffuseColor(m, 1, 1, 1, 1);
      this.sharedCardMaterial = m;
      this.diagnostics.sharedResourcesCreated += 1;
    }
    if (this.sharedCardSurface === null) {
      const s = scene.createSurface(1.06, 1.06);
      scene.setGeometryMaterials(s, [this.sharedCardMaterial]);
      this.sharedCardSurface = s;
    }
    if (this.sharedLabelMaterial === null) {
      const m = scene.createMaterial();
      scene.setMaterialLightingModel?.(m, VIRO_LIGHTING_CONSTANT);
      scene.setMaterialCullMode?.(m, VIRO_CULL_NONE);
      scene.setMaterialDiffuseColor(m, 15 / 255, 23 / 255, 42 / 255, 1);
      this.sharedLabelMaterial = m;
      this.diagnostics.sharedResourcesCreated += 1;
    }
    if (this.sharedLabelSurface === null) {
      const s = scene.createSurface(1.42, 0.36);
      scene.setGeometryMaterials(s, [this.sharedLabelMaterial]);
      this.sharedLabelSurface = s;
    }
    if (this.sharedPinMaterial === null) {
      const m = scene.createMaterial();
      scene.setMaterialLightingModel?.(m, VIRO_LIGHTING_CONSTANT);
      scene.setMaterialCullMode?.(m, VIRO_CULL_NONE);
      scene.setMaterialDiffuseColor(m, 34 / 255, 197 / 255, 94 / 255, 1);
      this.sharedPinMaterial = m;
    }
    if (this.sharedPinSurface === null) {
      const s = scene.createSurface(0.12, 0.12);
      scene.setGeometryMaterials(s, [this.sharedPinMaterial]);
      this.sharedPinSurface = s;
    }
    return {
      cardMat: this.sharedCardMaterial,
      cardSurface: this.sharedCardSurface,
      labelMat: this.sharedLabelMaterial,
      labelSurface: this.sharedLabelSurface,
      pinSurface: this.sharedPinSurface,
    };
  }

  private async createAnchoredIconNode(
    icon: ARIconDefinition,
    position: readonly [number, number, number],
    scale: readonly [number, number, number],
    alpha: number,
  ): Promise<number> {
    const scene = this.renderer!.scene;
    const rootNode = scene.getRootNode();
    if (!rootNode) {
      throw new GeoTagARError('SCENE_NOT_READY', 'Viro Web scene root node is unavailable.');
    }

    let decoded: WebIconPixels;
    try {
      decoded = await this.getOrDecodeIconPixels(icon);
      this.diagnostics.lastIconStatus = `loaded ${icon.name} (${decoded.width}x${decoded.height})`;
    } catch (error) {
      const wrapped = toGeoTagARError(error, 'INVALID_ICON');
      this.diagnostics.lastIconStatus = `FAILED ${icon.name}: ${wrapped.message}`;
      throw wrapped;
    }

    const root = scene.createNode();
    scene.setNodePosition(root, position[0], position[1], position[2]);
    // Keep strictly upright (vertical Y axis aligned to gravity, never tilted by plane slope)
    scene.setNodeRotation?.(root, 0, 0, 0);
    scene.setNodeScale(root, scale[0], scale[1], scale[2]);
    scene.setNodeBillboard(root, VIRO_BILLBOARD_Y);

    // Reuse shared card + label surfaces/materials across all anchored assets
    const shared = this.ensureSharedResources(scene);

    // Compute exact aspect-fit icon quad dimensions so non-square icons never stretch or distort
    const aspect = decoded.height > 0 ? decoded.width / decoded.height : 1;
    const maxIconSide = 0.96;
    const iconW = aspect >= 1 ? maxIconSide : maxIconSide * aspect;
    const iconH = aspect >= 1 ? maxIconSide / aspect : maxIconSide;

    // Anchor base pin exactly at local origin (0, 0, 0) = committed physical world hit point.
    // All visuals rise upward above the pin so rotating/tilting never shifts the base off the point.
    const pinNode = scene.createNode();
    scene.setNodePosition(pinNode, 0, 0, 0.002);
    scene.setNodeGeometry(pinNode, shared.pinSurface);
    scene.addChildNode(root, pinNode);

    // Opaque dark slate label backdrop sitting directly above the base pin
    const bgNode = scene.createNode();
    scene.setNodePosition(bgNode, 0, 0.24, 0);
    scene.setNodeGeometry(bgNode, shared.labelSurface);
    scene.addChildNode(root, bgNode);

    // Crisp original icon name text directly below icon inside the same anchored root node
    const textNode = scene.createNode();
    scene.setNodePosition(textNode, 0, 0.24, 0.004);
    const textGeo = scene.createText(
      icon.name,
      1.32,
      0.32,
      14,
      2, // Center
      2, // Center
      0, // WordWrap
      0, // ClipToBounds
      2,
      { r: 1, g: 1, b: 1, a: alpha },
    );
    scene.setNodeGeometry(textNode, textGeo);
    scene.addChildNode(root, textNode);

    // Crisp opaque white card backing rising directly above the label
    const cardNode = scene.createNode();
    scene.setNodePosition(cardNode, 0, 0.96, 0);
    scene.setNodeGeometry(cardNode, shared.cardSurface);
    scene.addChildNode(root, cardNode);

    // Reuse cached GPU texture & material per icon ID (eliminates redundant uploads on multi-place)
    let iconMat = this.iconMaterialCache.get(icon.id);
    if (iconMat === undefined) {
      let tex = this.iconTextureCache.get(icon.id);
      if (tex === undefined) {
        tex = scene.createTextureRGBA(decoded.pixels, decoded.width, decoded.height, true);
        scene.setTextureFilter?.(tex, VIRO_FILTER_LINEAR, VIRO_FILTER_LINEAR, VIRO_FILTER_NONE);
        this.iconTextureCache.set(icon.id, tex);
      }
      iconMat = scene.createMaterial();
      scene.setMaterialLightingModel?.(iconMat, VIRO_LIGHTING_CONSTANT);
      scene.setMaterialBlendMode?.(iconMat, VIRO_BLEND_ALPHA);
      scene.setMaterialCullMode?.(iconMat, VIRO_CULL_NONE);
      scene.setMaterialTexture(iconMat, 0, tex);
      scene.setMaterialDiffuseColor(iconMat, 1, 1, 1, alpha);
      this.iconMaterialCache.set(icon.id, iconMat);
      this.diagnostics.sharedResourcesCreated += 1;
    }

    const iconNode = scene.createNode();
    scene.setNodePosition(iconNode, 0, 0.96, 0.004);
    const iconSurface = scene.createSurface(iconW, iconH);
    scene.setGeometryMaterials(iconSurface, [iconMat]);
    scene.setNodeGeometry(iconNode, iconSurface);
    scene.addChildNode(root, iconNode);

    this.nodeChildren.set(root, [pinNode, bgNode, textNode, cardNode, iconNode]);

    // CRITICAL: attach the group to the active scene root so Viro renders it
    scene.addChildNode(rootNode, root);
    return root;
  }
}
