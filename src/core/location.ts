import { GeoTagARError, toGeoTagARError } from './errors';
import type {
  CaptureLocationStamp,
  GeocodingAddressDetails,
  GeocodingResult,
  GeocodingStatus,
  GeoPositionFix,
  LocationProvider,
  LocationProviderOptions,
  ReverseGeocoder,
} from './types';

export const DEFAULT_MAX_ACCURACY_METERS = 100;
export const DEFAULT_MAX_AGE_MS = 60_000;
export const DEFAULT_LOCATION_TIMEOUT_MS = 12_000;
export const DEFAULT_GEOCODING_TIMEOUT_MS = 6_000;

export interface LocationServiceOptions {
  provider: LocationProvider;
  reverseGeocoder?: ReverseGeocoder;
  maxAccuracyMeters?: number;
  maxAgeMs?: number;
  locationTimeoutMs?: number;
  geocodingTimeoutMs?: number;
  enableHighAccuracy?: boolean;
  nowMs?: () => number;
}

export interface PositionValidationOptions {
  maxAccuracyMeters?: number;
  maxAgeMs?: number;
  nowMs?: () => number;
}

/**
 * Validates that a GPS fix contains real finite coordinates, acceptable accuracy,
 * and is not stale relative to capture time.
 */
export function validatePositionFix(
  fix: GeoPositionFix,
  options?: PositionValidationOptions,
): void {
  const maxAccuracy = options?.maxAccuracyMeters ?? DEFAULT_MAX_ACCURACY_METERS;
  const maxAgeMs = options?.maxAgeMs ?? DEFAULT_MAX_AGE_MS;
  const now = (options?.nowMs ?? Date.now)();

  if (
    !Number.isFinite(fix.latitude) ||
    fix.latitude < -90 ||
    fix.latitude > 90 ||
    !Number.isFinite(fix.longitude) ||
    fix.longitude < -180 ||
    fix.longitude > 180
  ) {
    throw new GeoTagARError(
      'LOCATION_UNAVAILABLE',
      `Invalid GPS coordinates received (lat=${String(fix.latitude)}, lon=${String(fix.longitude)}).`,
      { details: { fix } },
    );
  }

  if (!Number.isFinite(fix.accuracyMeters) || fix.accuracyMeters < 0) {
    throw new GeoTagARError(
      'LOCATION_INACCURATE',
      `Invalid GPS accuracy value (${String(fix.accuracyMeters)} m).`,
      { details: { fix } },
    );
  }

  if (fix.accuracyMeters > maxAccuracy) {
    throw new GeoTagARError(
      'LOCATION_INACCURATE',
      `GPS accuracy (${fix.accuracyMeters.toFixed(1)} m) exceeds maximum allowed (${maxAccuracy} m).`,
      { details: { accuracyMeters: fix.accuracyMeters, maxAccuracyMeters: maxAccuracy } },
    );
  }

  if (!Number.isFinite(fix.timestampMs) || fix.timestampMs <= 0) {
    throw new GeoTagARError(
      'LOCATION_STALE',
      'GPS fix is missing a valid acquisition timestamp.',
      { details: { timestampMs: fix.timestampMs } },
    );
  }

  const ageMs = now - fix.timestampMs;
  if (ageMs > maxAgeMs) {
    throw new GeoTagARError(
      'LOCATION_STALE',
      `GPS fix is stale (${Math.round(ageMs / 1000)} s old; max allowed ${Math.round(maxAgeMs / 1000)} s).`,
      { details: { ageMs, maxAgeMs } },
    );
  }
}

interface NavigatorGeolocationLike {
  getCurrentPosition(
    success: (pos: {
      coords: { latitude: number; longitude: number; accuracy: number };
      timestamp: number;
    }) => void,
    error: (err: { code: number; message: string }) => void,
    options?: { enableHighAccuracy?: boolean; timeout?: number; maximumAge?: number },
  ): void;
}

/**
 * Default cross-platform `LocationProvider` using standard Geolocation API
 * (works on Web browsers and React Native runtimes exposing `navigator.geolocation`).
 * Host apps using `expo-location` or `@react-native-community/geolocation` can inject
 * their existing provider directly instead.
 */
export function createNavigatorGeolocationProvider(
  geolocationOverride?: NavigatorGeolocationLike,
): LocationProvider {
  return {
    getCurrentPosition(options: LocationProviderOptions): Promise<GeoPositionFix> {
      const geo =
        geolocationOverride ??
        (typeof globalThis !== 'undefined' &&
        'navigator' in globalThis &&
        (globalThis as { navigator?: { geolocation?: NavigatorGeolocationLike } }).navigator
          ?.geolocation);

      if (!geo || typeof geo.getCurrentPosition !== 'function') {
        return Promise.reject(
          new GeoTagARError(
            'LOCATION_UNAVAILABLE',
            'No geolocation API available on this runtime. Inject a platform LocationProvider.',
            { recoverable: false },
          ),
        );
      }

      return new Promise<GeoPositionFix>((resolve, reject) => {
        let settled = false;
        const timer = setTimeout(() => {
          if (settled) return;
          settled = true;
          reject(
            new GeoTagARError(
              'LOCATION_TIMEOUT',
              `Location request timed out after ${options.timeoutMs} ms.`,
            ),
          );
        }, options.timeoutMs + 250);

        geo.getCurrentPosition(
          (pos) => {
            if (settled) return;
            settled = true;
            clearTimeout(timer);
            resolve({
              latitude: pos.coords.latitude,
              longitude: pos.coords.longitude,
              accuracyMeters: pos.coords.accuracy,
              timestampMs: pos.timestamp,
            });
          },
          (err) => {
            if (settled) return;
            settled = true;
            clearTimeout(timer);
            if (err.code === 1) {
              reject(
                new GeoTagARError(
                  'LOCATION_PERMISSION_DENIED',
                  err.message || 'Location permission was denied.',
                ),
              );
            } else if (err.code === 2) {
              reject(
                new GeoTagARError(
                  'LOCATION_DISABLED',
                  err.message || 'Device location services are disabled or unavailable.',
                ),
              );
            } else if (err.code === 3) {
              reject(
                new GeoTagARError(
                  'LOCATION_TIMEOUT',
                  err.message || 'Location request timed out.',
                ),
              );
            } else {
              reject(
                new GeoTagARError(
                  'LOCATION_UNAVAILABLE',
                  err.message || 'Unable to retrieve device location.',
                ),
              );
            }
          },
          {
            enableHighAccuracy: options.enableHighAccuracy,
            timeout: options.timeoutMs,
            maximumAge: options.maximumAgeMs,
          },
        );
      });
    },
  };
}

export interface HttpReverseGeocoderConfig {
  /** Builds the HTTPS request URL from live latitude/longitude (no hardcoded locations). */
  buildUrl: (latitude: number, longitude: number) => string;
  /** Optional headers (e.g., API key or User-Agent required by host geocoding provider). */
  headers?: Record<string, string>;
  /** Maps provider-specific JSON response into `{ locationName, address }`. */
  parseResponse: (json: unknown) => GeocodingResult;
  fetchImpl?: typeof fetch;
}

/**
 * Configurable HTTPS reverse-geocoding adapter with timeout and abort handling.
 * Never embeds hardcoded API keys or fallback addresses.
 */
export function createHttpReverseGeocoder(config: HttpReverseGeocoderConfig): ReverseGeocoder {
  const fetchFn = config.fetchImpl ?? globalThis.fetch;

  return {
    async reverseGeocode(latitude, longitude, options): Promise<GeocodingResult> {
      if (typeof fetchFn !== 'function') {
        throw new GeoTagARError('GEOCODING_FAILED', 'No fetch implementation available.');
      }

      const timeoutMs = options?.timeoutMs ?? DEFAULT_GEOCODING_TIMEOUT_MS;
      const controller = new AbortController();
      const timeoutId = setTimeout(() => controller.abort(), timeoutMs);

      const onExternalAbort = () => controller.abort();
      if (options?.signal) {
        if (options.signal.aborted) {
          clearTimeout(timeoutId);
          throw new GeoTagARError('GEOCODING_FAILED', 'Reverse geocoding aborted.');
        }
        options.signal.addEventListener('abort', onExternalAbort, { once: true });
      }

      try {
        const url = config.buildUrl(latitude, longitude);
        const response = await fetchFn(url, {
          method: 'GET',
          headers: config.headers,
          signal: controller.signal,
        });

        if (!response.ok) {
          const isRateLimit = response.status === 429;
          throw new GeoTagARError(
            'GEOCODING_FAILED',
            isRateLimit
              ? 'Reverse geocoding rate limit reached (HTTP 429).'
              : `Reverse geocoding HTTP error ${response.status}.`,
            { details: { status: response.status, rateLimited: isRateLimit } },
          );
        }

        const payload = await response.json();
        return config.parseResponse(payload);
      } catch (error) {
        if (error instanceof GeoTagARError) throw error;
        const isAbort =
          error instanceof Error &&
          (error.name === 'AbortError' || error.message.toLowerCase().includes('abort'));
        throw new GeoTagARError(
          'GEOCODING_FAILED',
          isAbort
            ? `Reverse geocoding timed out after ${timeoutMs} ms.`
            : error instanceof Error
              ? error.message
              : String(error),
          { cause: error, details: { timeout: isAbort } },
        );
      } finally {
        clearTimeout(timeoutId);
        options?.signal?.removeEventListener('abort', onExternalAbort);
      }
    },
  };
}

/**
 * Formats structured address components into a concise deduplicated string.
 * Never fabricates missing components.
 */
export function formatAddressDetails(details?: GeocodingAddressDetails): string | undefined {
  if (!details) return undefined;
  const parts = [
    details.street,
    details.locality,
    details.city,
    details.district,
    details.state,
    details.postalCode,
    details.country,
  ]
    .map((p) => p?.trim())
    .filter((p): p is string => Boolean(p));

  const seen = new Set<string>();
  const unique: string[] = [];
  for (const part of parts) {
    const key = part.toLowerCase();
    if (!seen.has(key)) {
      seen.add(key);
      unique.push(part);
    }
  }
  return unique.length > 0 ? unique.join(', ') : undefined;
}

/**
 * Parses an OpenStreetMap Nominatim `jsonv2` reverse-geocode response into
 * structured GeoTag AR location fields.
 */
export function parseNominatimResponse(json: unknown): GeocodingResult {
  const data = json as {
    name?: string;
    display_name?: string;
    address?: Record<string, string | undefined>;
  };
  const a = data?.address ?? {};
  const details: GeocodingAddressDetails = {
    street: [a.house_number, a.road].filter(Boolean).join(' ').trim() || undefined,
    locality: a.neighbourhood || a.suburb || a.hamlet || a.village || undefined,
    city: a.city || a.town || a.municipality || a.village || undefined,
    district: a.state_district || a.county || undefined,
    state: a.state || undefined,
    postalCode: a.postcode || undefined,
    country: a.country || undefined,
  };
  const cleanDetails: GeocodingAddressDetails = {};
  for (const [k, v] of Object.entries(details)) {
    if (v && v.trim()) {
      cleanDetails[k as keyof GeocodingAddressDetails] = v.trim();
    }
  }
  const formatted = formatAddressDetails(cleanDetails);
  const locationName =
    data?.name?.trim() || cleanDetails.locality || cleanDetails.city || undefined;

  return {
    ...(locationName ? { locationName } : {}),
    ...(formatted || data?.display_name?.trim()
      ? { address: formatted ?? data.display_name!.trim() }
      : {}),
    ...(Object.keys(cleanDetails).length > 0 ? { addressDetails: cleanDetails } : {}),
  };
}

/**
 * Creates a throttled OpenStreetMap Nominatim reverse geocoder (default 1 req/sec
 * per Nominatim usage policy). For browser clients, prefer pointing `endpointBaseUrl`
 * at a server-side proxy (like the validation harness `/api/reverse-geocode`) so
 * private credentials / custom User-Agent headers stay off the client.
 */
export function createNominatimReverseGeocoder(options?: {
  endpointBaseUrl?: string;
  fetchImpl?: typeof fetch;
  minIntervalMs?: number;
}): ReverseGeocoder {
  const base = options?.endpointBaseUrl ?? 'https://nominatim.openstreetmap.org/reverse';
  const minIntervalMs = options?.minIntervalMs ?? 1100;
  let lastRequestMs = 0;

  const httpGeocoder = createHttpReverseGeocoder({
    buildUrl: (lat, lon) =>
      `${base}?format=jsonv2&lat=${encodeURIComponent(lat.toFixed(6))}&lon=${encodeURIComponent(lon.toFixed(6))}&addressdetails=1`,
    fetchImpl: options?.fetchImpl,
    parseResponse: parseNominatimResponse,
  });

  return {
    async reverseGeocode(latitude, longitude, reqOpts) {
      const now = Date.now();
      const elapsed = now - lastRequestMs;
      if (lastRequestMs > 0 && elapsed < minIntervalMs) {
        await new Promise((r) => setTimeout(r, minIntervalMs - elapsed));
      }
      lastRequestMs = Date.now();
      return httpGeocoder.reverseGeocode(latitude, longitude, reqOpts);
    },
  };
}

/**
 * Bounded LRU reverse-geocoding cache keyed by rounded ~11 m coordinate grid cell
 * (`lat.toFixed(4),lon.toFixed(4)`), preventing repeated API calls while never
 * reusing an address across distinct physical locations.
 */
export function createCachedReverseGeocoder(
  inner: ReverseGeocoder,
  options?: { maxEntries?: number; ttlMs?: number; nowMs?: () => number },
): ReverseGeocoder {
  const maxEntries = options?.maxEntries ?? 50;
  const ttlMs = options?.ttlMs ?? 5 * 60_000;
  const nowMs = options?.nowMs ?? Date.now;
  const cache = new Map<string, { value: GeocodingResult; expiresAtMs: number }>();

  const toKey = (lat: number, lon: number) => `${lat.toFixed(4)},${lon.toFixed(4)}`;

  return {
    async reverseGeocode(latitude, longitude, reqOpts): Promise<GeocodingResult> {
      const key = toKey(latitude, longitude);
      const now = nowMs();
      const cached = cache.get(key);
      if (cached && cached.expiresAtMs > now) {
        // Refresh LRU position
        cache.delete(key);
        cache.set(key, cached);
        return cached.value;
      }

      const fresh = await inner.reverseGeocode(latitude, longitude, reqOpts);
      if (fresh.locationName || fresh.address) {
        cache.set(key, { value: fresh, expiresAtMs: now + ttlMs });
        if (cache.size > maxEntries) {
          const oldest = cache.keys().next().value;
          if (oldest !== undefined) cache.delete(oldest);
        }
      }
      return fresh;
    },
  };
}

function formatLocalCaptureDateTime(isoString: string): { localCapturedAt: string; timezone: string } {
  const date = new Date(isoString);
  if (Number.isNaN(date.getTime())) {
    return { localCapturedAt: isoString, timezone: 'UTC' };
  }
  const offsetMin = -date.getTimezoneOffset();
  const sign = offsetMin >= 0 ? '+' : '-';
  const absMin = Math.abs(offsetMin);
  const offH = String(Math.floor(absMin / 60)).padStart(2, '0');
  const offM = String(absMin % 60).padStart(2, '0');
  const offsetLabel = `UTC${sign}${offH}:${offM}`;

  let tzName = '';
  try {
    tzName = Intl.DateTimeFormat().resolvedOptions().timeZone || '';
  } catch {
    tzName = '';
  }

  const pad = (n: number) => String(n).padStart(2, '0');
  const localStr = `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())} ${pad(date.getHours())}:${pad(date.getMinutes())}:${pad(date.getSeconds())}`;
  const timezone = tzName ? `${tzName} (${offsetLabel})` : offsetLabel;
  return {
    localCapturedAt: `${localStr} ${offsetLabel}`,
    timezone,
  };
}

function withTimeout<T>(promise: Promise<T>, timeoutMs: number, code: 'LOCATION_TIMEOUT' | 'GEOCODING_FAILED', label: string): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const timer = setTimeout(() => {
      reject(new GeoTagARError(code, `${label} timed out after ${timeoutMs} ms.`, {
        details: { timeout: true },
      }));
    }, timeoutMs);

    promise.then(
      (value) => {
        clearTimeout(timer);
        resolve(value);
      },
      (err) => {
        clearTimeout(timer);
        reject(err);
      },
    );
  });
}

/**
 * Stateless per-capture location service.
 * Always fetches a fresh GPS fix (never reuses prior capture metadata).
 */
export class LocationService {
  private readonly provider: LocationProvider;
  private readonly reverseGeocoder?: ReverseGeocoder;
  private readonly maxAccuracyMeters: number;
  private readonly maxAgeMs: number;
  private readonly locationTimeoutMs: number;
  private readonly geocodingTimeoutMs: number;
  private readonly enableHighAccuracy: boolean;
  private readonly nowMs: () => number;

  constructor(options: LocationServiceOptions) {
    this.provider = options.provider;
    this.reverseGeocoder = options.reverseGeocoder;
    this.maxAccuracyMeters = options.maxAccuracyMeters ?? DEFAULT_MAX_ACCURACY_METERS;
    this.maxAgeMs = options.maxAgeMs ?? DEFAULT_MAX_AGE_MS;
    this.locationTimeoutMs = options.locationTimeoutMs ?? DEFAULT_LOCATION_TIMEOUT_MS;
    this.geocodingTimeoutMs = options.geocodingTimeoutMs ?? DEFAULT_GEOCODING_TIMEOUT_MS;
    this.enableHighAccuracy = options.enableHighAccuracy ?? true;
    this.nowMs = options.nowMs ?? Date.now;
  }

  /**
   * Acquires a fresh device GPS fix, validates accuracy & staleness, and optionally
   * reverse-geocodes the coordinates into actual location name and address.
   */
  async captureLocation(capturedAtIso: string = new Date().toISOString()): Promise<CaptureLocationStamp> {
    let fix: GeoPositionFix;
    try {
      fix = await withTimeout(
        this.provider.getCurrentPosition({
          timeoutMs: this.locationTimeoutMs,
          maximumAgeMs: 0, // Never accept cached fixes from prior captures
          enableHighAccuracy: this.enableHighAccuracy,
        }),
        this.locationTimeoutMs + 500,
        'LOCATION_TIMEOUT',
        'Location acquisition',
      );
    } catch (error) {
      throw toGeoTagARError(error, 'LOCATION_UNAVAILABLE');
    }

    validatePositionFix(fix, {
      maxAccuracyMeters: this.maxAccuracyMeters,
      maxAgeMs: this.maxAgeMs,
      nowMs: this.nowMs,
    });

    let locationName: string | undefined;
    let address: string | undefined;
    let addressDetails: GeocodingAddressDetails | undefined;
    let geocodingStatus: GeocodingStatus = 'skipped';

    if (this.reverseGeocoder) {
      const controller = new AbortController();
      try {
        const geo = await withTimeout(
          this.reverseGeocoder.reverseGeocode(fix.latitude, fix.longitude, {
            timeoutMs: this.geocodingTimeoutMs,
            signal: controller.signal,
          }),
          this.geocodingTimeoutMs + 250,
          'GEOCODING_FAILED',
          'Reverse geocoding',
        );
        locationName = geo.locationName?.trim() || undefined;
        address = geo.address?.trim() || formatAddressDetails(geo.addressDetails);
        addressDetails = geo.addressDetails;
        geocodingStatus = locationName || address ? 'resolved' : 'unavailable';
      } catch (error) {
        controller.abort();
        const err = toGeoTagARError(error, 'GEOCODING_FAILED');
        geocodingStatus = err.details?.timeout === true ? 'timeout' : 'failed';
      }
    }

    const { localCapturedAt, timezone } = formatLocalCaptureDateTime(capturedAtIso);

    return {
      latitude: fix.latitude,
      longitude: fix.longitude,
      accuracyMeters: fix.accuracyMeters,
      ...(locationName ? { locationName } : {}),
      ...(address ? { address } : {}),
      ...(addressDetails ? { addressDetails } : {}),
      locationTimestampIso: new Date(fix.timestampMs).toISOString(),
      capturedAtIso,
      localCapturedAt,
      timezone,
      coordinateSource: 'device-gps',
      locationStatus: 'verified',
      geocodingStatus,
    };
  }
}
