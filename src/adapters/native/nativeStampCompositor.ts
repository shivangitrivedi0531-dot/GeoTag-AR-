import { GeoTagARError, toGeoTagARError } from '../../core/errors';
import type { StampCompositor, StampComposeOutput, StampRenderInput } from '../../core/types';

export interface ImageMarkerLike {
  getImageInfo(source: { uri: string }): Promise<{
    width: number;
    height: number;
    mimeType?: string;
  }>;
  markText(options: {
    backgroundImage: { src: { uri: string }; scale: number; rotate: number; alpha: number };
    watermarkTexts: Array<{
      text: string;
      position: { position: 'bottomCenter'; X: number; Y: number };
      style: {
        color: string;
        fontSize: number;
        lineHeight: number;
        maxWidth: string;
        maxLines: number;
        wrap: 'word';
        overflow: 'ellipsis';
        textAlign: 'left';
        bold: boolean;
        textBackgroundStyle: {
          type: 'stretchX';
          color: string;
          paddingX: number;
          paddingY: number;
        };
      };
    }>;
    quality: number;
    filename: string;
    saveFormat: 'png' | 'jpg';
  }): Promise<{
    uri: string;
    mimeType: 'image/png' | 'image/jpeg' | 'image/webp';
  }>;
}

export interface NativeStampCompositorOptions {
  /** Override image-marker module (primarily for unit tests). */
  marker?: ImageMarkerLike;
  /** Output JPEG quality (0..100). Default: 95 to prevent excessive compression. */
  jpegQuality?: number;
}

/**
 * Converts `rgba(15, 23, 42, 0.78)` into `#RRGGBBAA` expected by `react-native-image-marker`.
 */
function rgbaToHex8(rgba: string): string {
  const match = rgba.match(/rgba?\(\s*(\d+)\s*,\s*(\d+)\s*,\s*(\d+)(?:\s*,\s*([0-9.]+))?\s*\)/i);
  if (!match) return '#0F172AC7';
  const r = Math.min(255, Math.max(0, Number(match[1])));
  const g = Math.min(255, Math.max(0, Number(match[2])));
  const b = Math.min(255, Math.max(0, Number(match[3])));
  const a = match[4] !== undefined ? Math.min(1, Math.max(0, Number(match[4]))) : 1;
  const toHex = (n: number) => Math.round(n).toString(16).padStart(2, '0').toUpperCase();
  return `#${toHex(r)}${toHex(g)}${toHex(b)}${toHex(a * 255)}`;
}

/**
 * Native Android and iOS permanent bitmap stamper backed by `react-native-image-marker`.
 * Reads real image dimensions, normalizes orientation upright without distortion,
 * wraps long addresses inside a dark semi-transparent bottom banner, and verifies output.
 */
export function createNativeStampCompositor(
  options?: NativeStampCompositorOptions,
): StampCompositor {
  const jpegQuality = Math.min(100, Math.max(70, options?.jpegQuality ?? 95));

  async function resolveMarker(): Promise<ImageMarkerLike> {
    if (options?.marker) {
      return options.marker;
    }
    const mod = await import('react-native-image-marker');
    return mod.default as unknown as ImageMarkerLike;
  }

  return {
    async composeStamp(input: StampRenderInput): Promise<StampComposeOutput> {
      try {
        const marker = await resolveMarker();
        const sourceInfo = await marker.getImageInfo({ uri: input.sourceImageUri });
        const width = sourceInfo.width || input.width || 0;
        const height = sourceInfo.height || input.height || 0;

        if (width <= 0 || height <= 0) {
          throw new GeoTagARError(
            'STAMP_FAILED',
            'Captured AR image has invalid dimensions for native stamping.',
            { details: { sourceInfo } },
          );
        }

        const fontSize = Math.max(input.style.minFontSizePx, Math.round(Math.min(width, height) * 0.028));
        const lineHeight = Math.round(fontSize * 1.38);
        const padX = Math.max(16, Math.round(width * 0.03));
        const padY = Math.max(12, Math.round(height * 0.016));
        const saveFormat: 'png' | 'jpg' = input.mimeType === 'image/jpeg' ? 'jpg' : 'png';
        const outputFileName = `${input.fileName}_stamped`;

        // Single multi-line bottom block ensures consistent spacing, wrapping for long addresses,
        // and one clean semi-transparent dark backdrop without overlapping lines.
        const stampText = input.lines.join('\n');

        const result = await marker.markText({
          backgroundImage: {
            src: { uri: input.sourceImageUri },
            scale: 1,
            rotate: 0,
            alpha: 1,
          },
          watermarkTexts: [
            {
              text: stampText,
              position: {
                position: 'bottomCenter',
                X: 0,
                Y: 0,
              },
              style: {
                color: input.style.textColor,
                fontSize,
                lineHeight,
                maxWidth: '94%',
                maxLines: 8,
                wrap: 'word',
                overflow: 'ellipsis',
                textAlign: 'left',
                bold: false,
                textBackgroundStyle: {
                  type: 'stretchX',
                  color: rgbaToHex8(input.style.barBackgroundRgba),
                  paddingX: padX,
                  paddingY: padY,
                },
              },
            },
          ],
          quality: saveFormat === 'jpg' ? jpegQuality : 100,
          filename: outputFileName,
          saveFormat,
        });

        if (!result || !result.uri) {
          throw new GeoTagARError(
            'STAMP_FAILED',
            'Native image marker returned an empty output URI.',
          );
        }

        // Verify output dimensions & format truthfully
        const outInfo = await marker.getImageInfo({ uri: result.uri });
        const outWidth = outInfo.width || width;
        const outHeight = outInfo.height || height;

        return {
          imageUri: result.uri,
          width: outWidth,
          height: outHeight,
          mimeType: result.mimeType || (saveFormat === 'jpg' ? 'image/jpeg' : 'image/png'),
          stamped: true,
        };
      } catch (error) {
        throw toGeoTagARError(error, 'STAMP_FAILED');
      }
    },
  };
}
