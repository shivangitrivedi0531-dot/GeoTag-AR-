import type {
  ViroARHitTestResult,
  ViroARSupportResponse,
  ViroTrackingReason,
  ViroTrackingState,
} from '@reactvision/react-viro';

/**
 * Minimal runtime surface needed from a mounted `ViroARScene` ref.
 * Abstracting it keeps `ViroARAdapter` testable without a physical device.
 */
export interface ViroSceneHandle {
  performARHitTestWithPoint(x: number, y: number): Promise<ViroARHitTestResult[]>;
}

/**
 * Minimal runtime surface needed from a mounted `ViroARSceneNavigator` ref.
 */
export interface ViroNavigatorHandle {
  takeScreenshot(
    fileName: string,
    saveToCameraRoll: boolean,
  ): Promise<{ success: boolean; url?: string; errorCode?: number }>;
  resetARSession(resetTracking: boolean, removeAnchors: boolean): void;
}

/**
 * Optional callback/async probe signature aligned with ViroReact's `isARSupportedOnDevice`.
 */
export type ViroSupportProbe = () => Promise<ViroARSupportResponse>;

export type { ViroARHitTestResult, ViroARSupportResponse, ViroTrackingReason, ViroTrackingState };
