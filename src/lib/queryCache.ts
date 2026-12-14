/**
 * Lightweight client-side query cache with in-flight request deduplication.
 * Prevents duplicate Supabase / API fetches on simultaneous mounts, route transitions,
 * and window focus events, drastically cutting Supabase egress bandwidth.
 */

export const CACHE_TTL = {
  /** 5 minutes for static/semi-static catalog, categories, store settings, and promos */
  STATIC_MS: 5 * 60 * 1000,
  /** 2 minutes for admin lists (orders, customers, analytics) */
  ADMIN_LIST_MS: 2 * 60 * 1000,
  /** 60 seconds for individual order status lookups */
  ORDER_DETAIL_MS: 60 * 1000,
  /** 5 minutes for admin auth session check */
  AUTH_SESSION_MS: 5 * 60 * 1000,
} as const;

interface CacheEntry<T> {
  data: T;
  timestamp: number;
  staleTime: number;
}

const dataCache = new Map<string, CacheEntry<any>>();
const inflightRequests = new Map<string, Promise<any>>();

/**
 * Fetches data using an in-memory cache + in-flight promise deduplication.
 * - If a fresh entry exists (age < staleTime) and forceFresh is false, returns cached data immediately.
 * - If an identical request is already in flight, shares the same promise instead of firing a duplicate request.
 */
export async function cachedQuery<T>(
  key: string,
  fetcher: () => Promise<T>,
  options: {
    staleTime?: number;
    forceFresh?: boolean;
    shouldCache?: (value: T) => boolean;
  } = {}
): Promise<T> {
  const {
    staleTime = CACHE_TTL.STATIC_MS,
    forceFresh = false,
    shouldCache = (val: T) => val !== null && val !== undefined,
  } = options;

  if (!forceFresh) {
    const cached = dataCache.get(key);
    if (cached && Date.now() - cached.timestamp < cached.staleTime) {
      return cached.data as T;
    }
  }

  const inflightKey = forceFresh ? `${key}::fresh` : key;
  const existingPromise = inflightRequests.get(inflightKey) || (!forceFresh ? inflightRequests.get(key) : undefined);
  if (existingPromise) {
    return existingPromise as Promise<T>;
  }

  const requestPromise = (async () => {
    try {
      const result = await fetcher();
      if (shouldCache(result)) {
        dataCache.set(key, {
          data: result,
          timestamp: Date.now(),
          staleTime,
        });
      }
      return result;
    } finally {
      inflightRequests.delete(inflightKey);
    }
  })();

  inflightRequests.set(inflightKey, requestPromise);
  return requestPromise;
}

/**
 * Manually prime or update a cache entry (e.g., after a mutation).
 */
export function setCachedQuery<T>(key: string, data: T, staleTime: number = CACHE_TTL.STATIC_MS): void {
  dataCache.set(key, {
    data,
    timestamp: Date.now(),
    staleTime,
  });
}

/**
 * Read a cached entry even if stale (useful as fallback on network error).
 */
export function getStaleCachedQuery<T>(key: string): T | null {
  const entry = dataCache.get(key);
  return entry ? (entry.data as T) : null;
}

/**
 * Invalidate exact cache key or all keys starting with a prefix.
 */
export function invalidateQueryCache(keyOrPrefix?: string): void {
  if (!keyOrPrefix) {
    dataCache.clear();
    return;
  }
  for (const key of Array.from(dataCache.keys())) {
    if (key === keyOrPrefix || key.startsWith(keyOrPrefix)) {
      dataCache.delete(key);
    }
  }
}
