import { GeoTagARError, toGeoTagARError } from './errors';
import type {
  CaptureLocationStamp,
  CaptureResult,
  StampCompositor,
  StampComposeOutput,
  StampRenderInput,
} from './types';

export const STAMP_DEFAULT_STYLE = {
  barBackgroundRgba: 'rgba(15, 23, 42, 0.78)',
  textColor: '#FFFFFF',
  subTextColor: '#E2E8F0',
  minFontSizePx: 14,
} as const;

export function formatCaptureTimestamp(isoString: string, localOverride?: string): string {
  if (localOverride && localOverride.trim()) {
    return localOverride.trim();
  }
  const date = new Date(isoString);
  if (Number.isNaN(date.getTime())) {
    return isoString;
  }
  const pad = (n: number) => String(n).padStart(2, '0');
  const offsetMin = -date.getTimezoneOffset();
  const sign = offsetMin >= 0 ? '+' : '-';
  const absMin = Math.abs(offsetMin);
  const offH = pad(Math.floor(absMin / 60));
  const offM = pad(absMin % 60);
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())} ${pad(date.getHours())}:${pad(date.getMinutes())}:${pad(date.getSeconds())} UTC${sign}${offH}:${offM}`;
}

/**
 * Formats the exact permanent bottom stamp lines from verified capture location data.
 * Uses local date/time with timezone on the image (UTC remains in structured metadata).
 * Never fabricates a place name or address when reverse geocoding is unavailable.
 */
export function formatStampLines(location: CaptureLocationStamp): readonly string[] {
  const heading = location.locationName?.trim() || '';
  const addr = location.address?.trim() || '';

  let locationLine: string;
  if (heading && addr && !addr.toLowerCase().startsWith(heading.toLowerCase())) {
    locationLine = `${heading} — ${addr}`;
  } else if (heading || addr) {
    locationLine = addr || heading;
  } else {
    locationLine = `Address unavailable (${location.geocodingStatus})`;
  }

  const coordsLine = `Lat: ${location.latitude.toFixed(6)}, Lon: ${location.longitude.toFixed(6)}`;
  const timeLine = `Date/Time: ${formatCaptureTimestamp(location.capturedAtIso, location.localCapturedAt)}`;
  const accuracyLine = `GPS Accuracy: ±${Math.round(location.accuracyMeters * 10) / 10} m`;

  return [locationLine, coordsLine, timeLine, accuracyLine];
}

export interface CanvasLike {
  width: number;
  height: number;
  getContext(type: '2d'): Canvas2DContextLike | null;
  toDataURL(mimeType?: string, quality?: number): string;
}

export interface Canvas2DContextLike {
  fillStyle: string | unknown;
  font: string;
  textBaseline: string;
  drawImage(image: unknown, dx: number, dy: number, dw: number, dh: number): void;
  fillRect(x: number, y: number, w: number, h: number): void;
  fillText(text: string, x: number, y: number, maxWidth?: number): void;
}

export interface LoadedImageLike {
  width: number;
  height: number;
}

export interface CanvasStampCompositorOptions {
  loadImage: (uri: string) => Promise<LoadedImageLike>;
  createCanvas: (width: number, height: number) => CanvasLike;
  quality?: number;
}

/**
 * Cross-platform HTML5 Canvas / OffscreenCanvas compositor (used on Web and in tests).
 * Draws the original frame at native resolution/aspect ratio/orientation, then permanently
 * renders a dark semi-transparent bottom strip containing the location stamp lines.
 * Native Android/iOS host apps can pass an equivalent `StampCompositor` (e.g., Skia / native Bitmap).
 */
export function createCanvasStampCompositor(
  options: CanvasStampCompositorOptions,
): StampCompositor {
  const quality = options.quality ?? 0.92;

  return {
    async composeStamp(input: StampRenderInput): Promise<StampComposeOutput> {
      const image = await options.loadImage(input.sourceImageUri);
      const width = image.width || input.width || 0;
      const height = image.height || input.height || 0;

      if (width <= 0 || height <= 0) {
        throw new GeoTagARError(
          'STAMP_FAILED',
          'Cannot stamp image with invalid dimensions.',
          { details: { width, height } },
        );
      }

      const canvas = options.createCanvas(width, height);
      canvas.width = width;
      canvas.height = height;

      const ctx = canvas.getContext('2d');
      if (!ctx) {
        throw new GeoTagARError('STAMP_FAILED', 'Unable to acquire 2D canvas context for stamping.');
      }

      // Preserve exact source image resolution, aspect ratio, and orientation
      ctx.drawImage(image, 0, 0, width, height);

      const fontSize = Math.max(input.style.minFontSizePx, Math.round(height * 0.022));
      const lineHeight = Math.round(fontSize * 1.35);
      const padX = Math.max(12, Math.round(width * 0.025));
      const padY = Math.max(10, Math.round(height * 0.018));
      const barHeight = Math.min(height, padY * 2 + lineHeight * input.lines.length);
      const barY = height - barHeight;

      ctx.fillStyle = input.style.barBackgroundRgba;
      ctx.fillRect(0, barY, width, barHeight);

      ctx.textBaseline = 'top';
      const maxTextWidth = Math.max(1, width - padX * 2);
      input.lines.forEach((line, idx) => {
        ctx.fillStyle = idx === 0 ? input.style.textColor : input.style.subTextColor;
        ctx.font =
          idx === 0
            ? `700 ${fontSize}px sans-serif`
            : `500 ${Math.max(12, Math.round(fontSize * 0.92))}px sans-serif`;
        ctx.fillText(line, padX, barY + padY + idx * lineHeight, maxTextWidth);
      });

      const outputMime = input.mimeType === 'image/jpeg' ? 'image/jpeg' : 'image/png';
      const outputUri = canvas.toDataURL(outputMime, quality);
      if (!outputUri || typeof outputUri !== 'string') {
        throw new GeoTagARError('STAMP_FAILED', 'Canvas compositor returned an empty image URI.');
      }

      return {
        imageUri: outputUri,
        width,
        height,
        mimeType: outputMime,
        stamped: true,
      };
    },
  };
}

/**
 * Applies the compositor strictly and refuses to return an unstamped frame as stamped.
 */
export async function applyPermanentStamp(
  capture: CaptureResult,
  location: CaptureLocationStamp,
  compositor: StampCompositor,
): Promise<CaptureResult> {
  const lines = formatStampLines(location);
  const input: StampRenderInput = {
    sourceImageUri: capture.imageUri,
    mimeType: capture.mimeType,
    width: capture.width,
    height: capture.height,
    fileName: capture.fileName,
    location,
    lines,
    style: { ...STAMP_DEFAULT_STYLE },
  };

  let composed: StampComposeOutput;
  try {
    composed = await compositor.composeStamp(input);
  } catch (error) {
    throw toGeoTagARError(error, 'STAMP_FAILED');
  }

  if (!composed || !composed.stamped || !composed.imageUri) {
    throw new GeoTagARError(
      'STAMP_FAILED',
      'Image compositor failed to produce a permanently stamped image.',
    );
  }

  return {
    ...capture,
    imageUri: composed.imageUri,
    width: composed.width,
    height: composed.height,
    mimeType: composed.mimeType,
    stamped: true,
    processingStatus: 'stamped',
    coordinateSource: location.coordinateSource,
    locationStatus: location.locationStatus,
    locationStamp: { ...location },
    placedAnchors: capture.placedAnchors.map((a) => ({ ...a, position: [...a.position] as [number, number, number], rotation: [...a.rotation] as [number, number, number], scale: [...a.scale] as [number, number, number] })),
    assets: capture.assets.map((a) => ({ ...a })),
  };
}
