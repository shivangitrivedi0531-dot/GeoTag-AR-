import type { GeoTagARErrorCode } from './types';

export class GeoTagARError extends Error {
  readonly code: GeoTagARErrorCode;
  readonly recoverable: boolean;
  readonly details?: Record<string, unknown>;

  constructor(
    code: GeoTagARErrorCode,
    message: string,
    options?: { recoverable?: boolean; cause?: unknown; details?: Record<string, unknown> },
  ) {
    super(message, options?.cause !== undefined ? { cause: options.cause } : undefined);
    this.name = 'GeoTagARError';
    this.code = code;
    this.recoverable = options?.recoverable ?? true;
    this.details = options?.details;
  }

  toJSON(): {
    name: string;
    code: GeoTagARErrorCode;
    message: string;
    recoverable: boolean;
    details?: Record<string, unknown>;
  } {
    return {
      name: this.name,
      code: this.code,
      message: this.message,
      recoverable: this.recoverable,
      ...(this.details ? { details: this.details } : {}),
    };
  }
}

export function toGeoTagARError(
  error: unknown,
  fallbackCode: GeoTagARErrorCode = 'ADAPTER_ERROR',
): GeoTagARError {
  if (error instanceof GeoTagARError) {
    return error;
  }
  const message = error instanceof Error ? error.message : String(error);
  return new GeoTagARError(fallbackCode, message, { cause: error });
}
