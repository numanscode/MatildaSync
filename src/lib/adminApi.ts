import { getSupabase, syncUnsyncedOrders, productToSupabaseRow, supabaseRowToProduct, SUPABASE_COLUMNS } from './supabaseClient';
import { broadcastSync } from './syncChannel';
import { cachedQuery, CACHE_TTL, invalidateQueryCache, getStaleCachedQuery } from './queryCache';
import { compressImageToWebP } from './imageOptimizer';

function withTimeout<T>(promise: Promise<T>, ms = 3000, fallbackVal: T): Promise<T> {
  return Promise.race([
    promise,
    new Promise<T>((resolve) => setTimeout(() => resolve(fallbackVal), ms))
  ]);
}

export async function safeJson<T = any>(res: Response | null | undefined): Promise<T | null> {
  if (!res) return null;
  try {
    const text = await res.text();
    if (!text || !text.trim()) return null;
    return JSON.parse(text) as T;
  } catch {
    return null;
  }
}

export function getAdminToken(): string {
  if (typeof window === 'undefined') return '';
  return localStorage.getItem('admin_token') || '';
}

export function getAdminAuthHeaders(): Record<string, string> {
  const token = getAdminToken();
  const headers: Record<string, string> = {
    'Content-Type': 'application/json',
  };
  if (token) {
    headers['Authorization'] = `Bearer ${token}`;
  }
  return headers;
}

function sanitizePostgrestVal(val: string): string {
  return String(val || '').replace(/[^a-zA-Z0-9_-]/g, '');
}

function handleUnauthorized(res: Response | null | undefined) {
  if (res && res.status === 401 && typeof window !== 'undefined') {
    localStorage.removeItem('admin_token');
  }
}

// --- Deleted Orders Local Registry ---
export function getLocalDeletedOrderIds(): Set<string> {
  try {
    const saved = localStorage.getItem('matilda_deleted_orders');
    if (saved) {
      const arr = JSON.parse(saved);
      if (Array.isArray(arr)) return new Set(arr.map((x: any) => String(x)));
    }
  } catch (e) {}
  return new Set<string>();
}

export function recordDeletedOrderId(id?: string, orderNumber?: string) {
  try {
    const current = getLocalDeletedOrderIds();
    if (id) current.add(String(id));
    if (orderNumber) current.add(String(orderNumber));
    localStorage.setItem('matilda_deleted_orders', JSON.stringify(Array.from(current).slice(-200)));
  } catch (e) {}
}

function isLocalOrderDeleted(order: any, deletedSet: Set<string>): boolean {
  if (!order) return true;
  if (order.id && deletedSet.has(String(order.id))) return true;
  if (order.order_number && deletedSet.has(String(order.order_number))) return true;
  return false;
}

// --- Orders API ---
export async function fetchAllOrders(options: { limit?: number; offset?: number; forceFresh?: boolean } = {}): Promise<any[]> {
  const limit = Math.min(Math.max(1, options.limit ?? 50), 200);
  const offset = Math.max(0, options.offset ?? 0);
  const forceFresh = Boolean(options.forceFresh);

  return cachedQuery<any[]>(
    `admin_orders:${limit}:${offset}`,
    async () => {
      const ordersMap = new Map<string, any>();
      const deletedSet = getLocalDeletedOrderIds();

      // Run background auto-sync for any pending local orders
      syncUnsyncedOrders().catch(() => {});

      // 1. Fetch from Express Backend API (authoritative when reachable, paginated)
      let backendAuthoritative = false;
      try {
        const params = new URLSearchParams({ limit: String(limit), offset: String(offset) });
        if (forceFresh) params.set('fresh', 'true');
        const res = await withTimeout(fetch(`/api/admin/orders?${params.toString()}`, {
          headers: getAdminAuthHeaders(),
          credentials: 'include'
        }), 5000, null as any);
        if (res) handleUnauthorized(res);
        if (res && res.ok) {
          const data = await safeJson(res);
          if (Array.isArray(data)) {
            backendAuthoritative = true;
            data.forEach(order => {
              if (!isLocalOrderDeleted(order, deletedSet)) {
                const key = order.order_number || order.id;
                if (key) ordersMap.set(key, order);
              }
            });
          }
        }
      } catch (err) {
        console.warn('API admin orders fetch notice:', err);
      }

      // 2. Fetch directly from Supabase if backend did not answer (explicit columns + pagination)
      if (!backendAuthoritative) {
        try {
          const client = getSupabase();
          const [ordersRes, metaRes] = await Promise.all([
            client
              .from('orders')
              .select(SUPABASE_COLUMNS.ORDER_ADMIN)
              .order('created_at', { ascending: false })
              .range(offset, offset + limit - 1),
            client.from('store_settings').select('value').eq('id', 'orders_meta').maybeSingle()
          ]);

          const remoteDeleted = Array.isArray(metaRes?.data?.value?.deleted_ids)
            ? metaRes.data.value.deleted_ids
            : [];
          remoteDeleted.forEach((d: any) => deletedSet.add(String(d)));

          if (!ordersRes.error && Array.isArray(ordersRes.data)) {
            ordersRes.data.forEach((order: any) => {
              if (!isLocalOrderDeleted(order, deletedSet)) {
                const key = order.order_number || order.id;
                if (key && !ordersMap.has(key)) {
                  ordersMap.set(key, order);
                }
              }
            });
          }
        } catch (sbErr) {
          console.warn('Supabase admin orders fetch notice:', sbErr);
        }
      }

      // 3. Merge unsynced/local backup orders only on first page (excluding tombstoned deleted orders)
      if (offset === 0) {
        try {
          const localStr = localStorage.getItem('matilda_local_orders');
          if (localStr) {
            const localArr = JSON.parse(localStr);
            if (Array.isArray(localArr)) {
              localArr.forEach((item: any) => {
                if (!isLocalOrderDeleted(item, deletedSet)) {
                  const key = item.order_number || item.id;
                  if (key && !ordersMap.has(key)) {
                    ordersMap.set(key, item);
                  }
                }
              });
            }
          }
        } catch (err) {
          console.warn('LocalStorage orders merge notice:', err);
        }
      }

      // Return sorted by created_at descending
      return Array.from(ordersMap.values()).sort((a, b) => {
        const timeA = new Date(a.created_at || 0).getTime();
        const timeB = new Date(b.created_at || 0).getTime();
        return timeB - timeA;
      });
    },
    { staleTime: CACHE_TTL.ADMIN_LIST_MS, forceFresh }
  );
}

export async function updateOrderStatus(id: string, status: string, additionalData: any = {}): Promise<any> {
  const updateData = { status, ...additionalData, updated_at: new Date().toISOString() };
  let backendErrMsg = '';
  let updatedResult: any = null;

  // 1. Express Backend
  try {
    const res = await withTimeout(fetch(`/api/admin/orders/${encodeURIComponent(id)}/status`, {
      method: 'PUT',
      headers: getAdminAuthHeaders(),
      credentials: 'include',
      body: JSON.stringify(updateData)
    }), 5000, null as any);
    if (res) {
      handleUnauthorized(res);
      const body = await safeJson(res);
      if (res.ok && body) {
        updatedResult = body;
      } else if (!res.ok) {
        backendErrMsg = body?.error || `HTTP ${res.status}`;
      }
    }
  } catch (e: any) {
    backendErrMsg = e?.message || 'Backend unavailable';
    console.warn('Backend order update notice:', e);
  }

  // 2. Direct Supabase fallback if backend didn't complete it
  if (!updatedResult) {
    const safeId = sanitizePostgrestVal(id);
    if (!safeId) {
      throw new Error(backendErrMsg || 'Invalid order identifier');
    }
    const client = getSupabase();
    const { data: sbUpdated, error: sbErr } = await client
      .from('orders')
      .update(updateData)
      .or(`id.eq.${safeId},order_number.eq.${safeId}`)
      .select(SUPABASE_COLUMNS.ORDER_ADMIN);

    if (sbErr) {
      throw new Error(sbErr.message || backendErrMsg || 'Failed to update order status');
    }
    updatedResult = (Array.isArray(sbUpdated) && sbUpdated[0]) ? sbUpdated[0] : { id, ...updateData };
  }

  // 3. Update Local Storage
  try {
    const localStr = localStorage.getItem('matilda_local_orders');
    if (localStr) {
      const orders = JSON.parse(localStr);
      if (Array.isArray(orders)) {
        const updated = orders.map((o: any) => {
          if (o.id === id || o.order_number === id) {
            return { ...o, ...updateData };
          }
          return o;
        });
        localStorage.setItem('matilda_local_orders', JSON.stringify(updated));
      }
    }
  } catch (e) {}

  invalidateQueryCache('admin_orders:');
  invalidateQueryCache('admin_customers:');
  invalidateQueryCache('order_detail:');
  broadcastSync({ type: 'ORDERS_UPDATED', timestamp: Date.now() });
  return updatedResult;
}

export async function deleteAdminOrder(id: string, orderNumber?: string): Promise<boolean> {
  recordDeletedOrderId(id, orderNumber);

  let backendOk = false;
  let lastError = '';

  // 1. Express Backend
  try {
    const res = await withTimeout(fetch(`/api/admin/orders/${encodeURIComponent(id)}`, {
      method: 'DELETE',
      headers: getAdminAuthHeaders(),
      credentials: 'include'
    }), 5000, null as any);
    if (res) {
      handleUnauthorized(res);
      if (res.ok) {
        backendOk = true;
      } else {
        const body = await safeJson(res);
        lastError = body?.error || `HTTP ${res.status}`;
      }
    }
  } catch (e: any) {
    lastError = e?.message || 'Backend unavailable';
    console.warn('Backend order delete notice:', e);
  }

  // 2. Supabase delete fallback if backend did not succeed
  let supabaseOk = false;
  if (!backendOk) {
    try {
      const safeId = sanitizePostgrestVal(id);
      const safeNum = orderNumber ? sanitizePostgrestVal(orderNumber) : '';
      if (safeId) {
        const client = getSupabase();
        const filterClause = safeNum && safeNum !== safeId
          ? `id.eq.${safeId},order_number.eq.${safeId},order_number.eq.${safeNum}`
          : `id.eq.${safeId},order_number.eq.${safeId}`;
        const { error: delErr } = await client
          .from('orders')
          .delete()
          .or(filterClause);

        if (delErr) {
          lastError = delErr.message || lastError;
        } else {
          supabaseOk = true;
          await client.from('store_settings').upsert({
            id: 'orders_meta',
            key: 'orders_meta',
            value: { deleted_ids: Array.from(getLocalDeletedOrderIds()).slice(-200) },
            updated_at: new Date().toISOString()
          }, { onConflict: 'id' });
        }
      }
    } catch (sbErr: any) {
      lastError = sbErr?.message || lastError;
      console.warn('Supabase order delete notice:', sbErr);
    }
  }

  if (!backendOk && !supabaseOk) {
    throw new Error(lastError || 'Failed to delete order record.');
  }

  // 3. Local Storage update
  try {
    const localStr = localStorage.getItem('matilda_local_orders');
    if (localStr) {
      const orders = JSON.parse(localStr);
      if (Array.isArray(orders)) {
        const filtered = orders.filter((o: any) =>
          o.id !== id && o.order_number !== id && (!orderNumber || (o.id !== orderNumber && o.order_number !== orderNumber))
        );
        localStorage.setItem('matilda_local_orders', JSON.stringify(filtered));
      }
    }
  } catch (e) {}

  invalidateQueryCache('admin_orders:');
  invalidateQueryCache('admin_customers:');
  invalidateQueryCache('order_detail:');
  broadcastSync({ type: 'ORDERS_UPDATED', timestamp: Date.now() });
  return true;
}

export async function pushOrdersToCloud(): Promise<{ success: boolean; count: number; message: string }> {
  try {
    const res = await fetch('/api/admin/orders/push-supabase', {
      method: 'POST',
      headers: getAdminAuthHeaders(),
      credentials: 'include'
    });
    if (res.ok) {
      const data = await safeJson(res);
      if (data) return data;
    }
  } catch (e) {}

  // Push local orders directly to Supabase
  try {
    const client = getSupabase();
    const localStr = localStorage.getItem('matilda_local_orders');
    if (localStr) {
      const orders = JSON.parse(localStr);
      if (Array.isArray(orders) && orders.length > 0) {
        for (const order of orders) {
          await client.from('orders').upsert({
            ...order,
            synced: true
          }, { onConflict: 'order_number' });
        }
        return { success: true, count: orders.length, message: `Synced ${orders.length} orders directly to Supabase.` };
      }
    }
  } catch (sbErr: any) {
    return { success: false, count: 0, message: sbErr.message || 'Supabase sync failed' };
  }

  return { success: true, count: 0, message: 'All orders are synchronized.' };
}

// --- Deleted Products Local Set ---
export function getLocalDeletedProductIds(): Set<string> {
  try {
    const saved = localStorage.getItem('matilda_deleted_products');
    if (saved) {
      const arr = JSON.parse(saved);
      if (Array.isArray(arr)) return new Set(arr);
    }
  } catch (e) {}
  return new Set<string>();
}

export function recordDeletedProductId(id?: string, slug?: string) {
  try {
    const current = getLocalDeletedProductIds();
    if (id) current.add(id);
    if (slug) current.add(slug);
    localStorage.setItem('matilda_deleted_products', JSON.stringify(Array.from(current)));
  } catch (e) {}
}

export function unmarkDeletedProductId(id?: string, slug?: string) {
  try {
    const current = getLocalDeletedProductIds();
    if (id) current.delete(id);
    if (slug) current.delete(slug);
    localStorage.setItem('matilda_deleted_products', JSON.stringify(Array.from(current)));
  } catch (e) {}
}

// Client-side products memory cache (5-minute staleTime + request deduplication)
export function invalidateClientProductsCache() {
  invalidateQueryCache('public_products');
  invalidateQueryCache('admin_products:');
}

// --- Products API ---
export async function fetchPublicProducts(
  collectionName?: string,
  category?: string,
  forceFresh = false,
  pagination: { limit?: number; offset?: number } = {}
): Promise<any[]> {
  const deletedSet = getLocalDeletedProductIds();
  const limit = Math.min(Math.max(1, pagination.limit ?? 150), 200);
  const offset = Math.max(0, pagination.offset ?? 0);

  const filterList = (items: any[]) => {
    let list = items.filter((p: any) => !deletedSet.has(p.id) && !deletedSet.has(p.slug));
    if (collectionName && collectionName !== 'all') {
      const targetCol = collectionName.toLowerCase();
      list = list.filter((p: any) => {
        const pCol = (p.collection || 'women').toLowerCase();
        return pCol === targetCol || pCol === 'both' || pCol === 'all';
      });
    }
    if (category && category !== 'all') {
      const targetCat = category.toLowerCase();
      list = list.filter((p: any) => {
        const pCat = (p.category || '').toLowerCase();
        return pCat === targetCat;
      });
    }
    return list;
  };

  const cacheKey = `public_products:${limit}:${offset}`;
  const rawList = await cachedQuery<any[]>(
    cacheKey,
    async () => {
      // 1. Try server API with 5-minute SWR support & bounded pagination
      try {
        const queryParams = new URLSearchParams({ limit: String(limit), offset: String(offset) });
        if (forceFresh) queryParams.set('fresh', 'true');

        const res = await withTimeout(fetch(`/api/products?${queryParams.toString()}`), 3000, null as any);
        if (res && res.ok) {
          const data = await safeJson(res);
          if (Array.isArray(data) && data.length > 0) {
            try {
              if (offset === 0) localStorage.setItem('matilda_products', JSON.stringify(data));
            } catch {}
            return data;
          }
        }
      } catch (e) {
        console.warn('Public products server API notice (falling back):', e);
      }

      // 2. Direct Supabase fallback (explicit column selection + bounded pagination)
      try {
        const client = getSupabase();
        const { data: sbProds, error } = await withTimeout(
          Promise.resolve(
            client
              .from('products')
              .select(SUPABASE_COLUMNS.PRODUCT)
              .order('created_at', { ascending: false })
              .range(offset, offset + limit - 1)
          ),
          3500,
          { data: null, error: new Error('Supabase timeout') } as any
        );
        if (!error && Array.isArray(sbProds) && sbProds.length > 0) {
          const mapped = sbProds.map(supabaseRowToProduct).filter(Boolean);
          try {
            if (offset === 0) localStorage.setItem('matilda_products', JSON.stringify(mapped));
          } catch {}
          return mapped;
        }
      } catch (sbErr) {
        console.warn('Supabase public products fallback notice:', sbErr);
      }

      // 3. Resilient LocalStorage fallback
      try {
        const local = localStorage.getItem('matilda_products');
        if (local) {
          const parsed = JSON.parse(local);
          if (Array.isArray(parsed) && parsed.length > 0) {
            return parsed;
          }
        }
      } catch {}

      // 4. Stale memory cache fallback
      const stale = getStaleCachedQuery<any[]>(cacheKey);
      return Array.isArray(stale) ? stale : [];
    },
    {
      staleTime: CACHE_TTL.STATIC_MS,
      forceFresh,
      shouldCache: (val) => Array.isArray(val) && val.length > 0,
    }
  );

  return filterList(rawList);
}

export async function fetchAdminProducts(
  options: { limit?: number; offset?: number; forceFresh?: boolean } = {}
): Promise<any[]> {
  const limit = Math.min(Math.max(1, options.limit ?? 150), 200);
  const offset = Math.max(0, options.offset ?? 0);
  const forceFresh = Boolean(options.forceFresh);
  const deletedSet = getLocalDeletedProductIds();

  return cachedQuery<any[]>(
    `admin_products:${limit}:${offset}`,
    async () => {
      try {
        const params = new URLSearchParams({ limit: String(limit), offset: String(offset) });
        if (forceFresh) params.set('fresh', 'true');
        const res = await withTimeout(fetch(`/api/admin/products?${params.toString()}`, {
          headers: getAdminAuthHeaders(),
          credentials: 'include'
        }), 5000, null as any);
        if (res) handleUnauthorized(res);
        if (res && res.ok) {
          const data = await safeJson(res);
          if (Array.isArray(data)) {
            const filtered = data.filter((p: any) => !deletedSet.has(p.id) && !deletedSet.has(p.slug));
            try {
              if (offset === 0) localStorage.setItem('matilda_products', JSON.stringify(filtered));
            } catch {}
            return filtered;
          }
        }
      } catch (e) {
        console.warn('API products fetch notice:', e);
      }

      // Direct Supabase fallback for Admin (explicit columns + pagination)
      try {
        const client = getSupabase();
        const { data: sbProds, error } = await client
          .from('products')
          .select(SUPABASE_COLUMNS.PRODUCT)
          .order('created_at', { ascending: false })
          .range(offset, offset + limit - 1);
        if (!error && Array.isArray(sbProds)) {
          const mapped = sbProds.map(supabaseRowToProduct).filter(Boolean);
          const filtered = mapped.filter((p: any) => !deletedSet.has(p.id) && !deletedSet.has(p.slug));
          try {
            if (offset === 0) localStorage.setItem('matilda_products', JSON.stringify(filtered));
          } catch {}
          return filtered;
        }
      } catch (sbErr) {
        console.warn('Supabase admin products fetch notice:', sbErr);
      }

      return fetchPublicProducts(undefined, undefined, forceFresh, { limit, offset });
    },
    { staleTime: CACHE_TTL.STATIC_MS, forceFresh }
  );
}

// --- Supabase Storage Image Upload Handlers ---
export async function uploadFileToStorage(file: File, folder: 'catalog' | 'proofs' = 'catalog'): Promise<string> {
  // Compress & convert to WebP client-side to permanently cut Supabase Storage egress
  const optimizedFile = await compressImageToWebP(file, 1280, 0.78);

  // 1. Try Express Backend /api/admin/upload (pushes binary buffer to Supabase Storage with 1-year cacheControl)
  try {
    const uploadData = new FormData();
    uploadData.append('file', optimizedFile);
    uploadData.append('folder', folder);

    const token = getAdminToken();
    const uploadHeaders: Record<string, string> = {};
    if (token) {
      uploadHeaders['Authorization'] = `Bearer ${token}`;
    }
    const res = await fetch('/api/admin/upload', {
      method: 'POST',
      headers: uploadHeaders,
      credentials: 'include',
      body: uploadData
    });
    handleUnauthorized(res);

    if (res.ok) {
      const data = await safeJson(res);
      if (data && data.url && typeof data.url === 'string' && !data.url.startsWith('data:')) {
        return data.url;
      }
    }
  } catch (e) {
    console.warn('Backend storage upload notice:', e);
  }

  // 2. Direct client-side upload to Supabase Storage Bucket 'product-images' with immutable 1-year cacheControl
  try {
    const client = getSupabase();
    const fileExt = optimizedFile.name ? (optimizedFile.name.split('.').pop() || 'webp') : 'webp';
    const filePath = `${folder}/${Date.now()}-${Math.random().toString(36).substring(7)}.${fileExt}`;

    const { data, error } = await client.storage
      .from('product-images')
      .upload(filePath, optimizedFile, {
        contentType: optimizedFile.type || 'image/webp',
        cacheControl: '31536000',
        upsert: true
      });

    if (!error && data?.path) {
      const { data: pubData } = client.storage.from('product-images').getPublicUrl(filePath);
      if (pubData?.publicUrl) {
        return pubData.publicUrl;
      }
    }
    if (error) {
      console.warn('Direct Supabase Storage upload error:', error.message);
    }
  } catch (sbErr) {
    console.warn('Direct Supabase Storage client notice:', sbErr);
  }

  throw new Error('Image upload failed. Please verify storage permissions or try a different image.');
}

export async function convertBase64ToStorageUrl(base64Str: string, folder: 'catalog' | 'proofs' = 'catalog'): Promise<string> {
  if (!base64Str || typeof base64Str !== 'string' || !base64Str.startsWith('data:')) {
    return base64Str;
  }
  try {
    const res = await fetch(base64Str);
    const blob = await res.blob();
    const file = new File([blob], `image-${Date.now()}.${blob.type.split('/')[1] || 'jpg'}`, {
      type: blob.type || 'image/jpeg'
    });
    return await uploadFileToStorage(file, folder);
  } catch (e) {
    console.warn('Base64 to storage conversion notice:', e);
    return '';
  }
}

export async function saveAdminProduct(prod: any, isEdit: boolean): Promise<any> {
  unmarkDeletedProductId(prod.id, prod.slug);

  // Guarantee all image fields are clean Supabase Storage URLs (never bloated base64)
  const productToSave = { ...prod };
  if (productToSave.mainImage && productToSave.mainImage.startsWith('data:')) {
    productToSave.mainImage = await convertBase64ToStorageUrl(productToSave.mainImage, 'catalog');
  }
  if (productToSave.lifestyleImage && productToSave.lifestyleImage.startsWith('data:')) {
    productToSave.lifestyleImage = await convertBase64ToStorageUrl(productToSave.lifestyleImage, 'catalog');
  }
  if (Array.isArray(productToSave.galleryImages)) {
    productToSave.galleryImages = await Promise.all(
      productToSave.galleryImages.map(async (img: string) => {
        if (img && img.startsWith('data:')) {
          return await convertBase64ToStorageUrl(img, 'catalog');
        }
        return img;
      })
    );
  }

  const url = isEdit ? `/api/admin/products/${encodeURIComponent(productToSave.id)}` : '/api/admin/products';
  const method = isEdit ? 'PUT' : 'POST';

  let savedProd: any = null;
  let serverErrorMsg = '';

  // 1. Try Express API (which persists directly to Supabase + disk)
  try {
    const res = await withTimeout(fetch(url, {
      method,
      headers: getAdminAuthHeaders(),
      credentials: 'include',
      body: JSON.stringify(productToSave)
    }), 8000, null as any);
    if (res) {
      handleUnauthorized(res);
      const body = await safeJson(res);
      if (res.ok && body) {
        savedProd = body;
      } else if (!res.ok) {
        serverErrorMsg = body?.error || `Server responded with HTTP ${res.status}`;
      }
    }
  } catch (e: any) {
    serverErrorMsg = e?.message || 'Backend unavailable';
    console.warn('Backend product save notice:', e);
  }

  // 2. Direct Supabase upsert fallback if Express API did not persist it
  if (!savedProd) {
    try {
      const client = getSupabase();
      const sbRow = productToSupabaseRow(productToSave);
      if (sbRow) {
        const { data, error } = await client
          .from('products')
          .upsert(sbRow, { onConflict: 'id' })
          .select(SUPABASE_COLUMNS.PRODUCT);
        if (error) {
          throw new Error(error.message || serverErrorMsg || 'Failed to save product to Supabase');
        }
        savedProd = (Array.isArray(data) && data[0]) ? supabaseRowToProduct(data[0]) : productToSave;
      }
    } catch (sbErr: any) {
      throw new Error(sbErr?.message || serverErrorMsg || 'Failed to save product');
    }
  }

  const finalProd = savedProd || productToSave;

  // 3. Keep localStorage cache synchronized immediately
  try {
    const localStr = localStorage.getItem('matilda_products');
    const arr = localStr ? JSON.parse(localStr) : [];
    const list = Array.isArray(arr) ? arr : [];
    const filtered = list.filter((p: any) => p.id !== finalProd.id && p.id !== productToSave.id);
    const updated = isEdit
      ? list.map((p: any) => (p.id === productToSave.id || p.id === finalProd.id) ? { ...p, ...finalProd } : p)
      : [finalProd, ...filtered];
    localStorage.setItem('matilda_products', JSON.stringify(isEdit && !list.some((p: any) => p.id === productToSave.id || p.id === finalProd.id) ? [finalProd, ...filtered] : updated));
  } catch (e) {}

  invalidateClientProductsCache();
  broadcastSync({ type: 'CATALOGUE_UPDATED', timestamp: Date.now() });
  return finalProd;
}

export async function deleteAdminProduct(id: string, slug?: string): Promise<boolean> {
  recordDeletedProductId(id, slug);

  let backendOk = false;
  let lastError = '';
  const querySlug = slug ? `?slug=${encodeURIComponent(slug)}` : '';

  try {
    const res = await withTimeout(fetch(`/api/admin/products/${encodeURIComponent(id)}${querySlug}`, {
      method: 'DELETE',
      headers: getAdminAuthHeaders(),
      credentials: 'include'
    }), 6000, null as any);
    if (res) {
      handleUnauthorized(res);
      if (res.ok) {
        backendOk = true;
      } else {
        const body = await safeJson(res);
        lastError = body?.error || `HTTP ${res.status}`;
      }
    }
  } catch (e: any) {
    lastError = e?.message || 'Backend unavailable';
    console.warn('Backend product delete notice:', e);
  }

  // Direct Supabase delete fallback
  let supabaseOk = false;
  if (!backendOk) {
    try {
      const safeId = sanitizePostgrestVal(id);
      const safeSlug = slug ? sanitizePostgrestVal(slug) : '';
      const client = getSupabase();
      if (safeId) {
        const { error: delErr1 } = await client.from('products').delete().or(`id.eq.${safeId},slug.eq.${safeId}`);
        if (delErr1) {
          lastError = delErr1.message || lastError;
        } else {
          supabaseOk = true;
        }
      }
      if (safeSlug && safeSlug !== safeId) {
        const { error: delErr2 } = await client.from('products').delete().eq('slug', safeSlug);
        if (delErr2) {
          lastError = delErr2.message || lastError;
        } else {
          supabaseOk = true;
        }
      }
    } catch (sbErr: any) {
      lastError = sbErr?.message || lastError;
      console.warn('Supabase product delete notice:', sbErr);
    }
  }

  if (!backendOk && !supabaseOk) {
    unmarkDeletedProductId(id, slug);
    throw new Error(lastError || 'Failed to delete product from server and Supabase.');
  }

  try {
    const localStr = localStorage.getItem('matilda_products');
    if (localStr) {
      const parsed = JSON.parse(localStr);
      if (Array.isArray(parsed)) {
        const filtered = parsed.filter((p: any) => p.id !== id && (!slug || p.slug !== slug));
        localStorage.setItem('matilda_products', JSON.stringify(filtered));
      }
    }
  } catch (e) {}

  invalidateClientProductsCache();
  broadcastSync({ type: 'CATALOGUE_UPDATED', timestamp: Date.now() });
  return true;
}

// --- Categories API ---
const DEFAULT_CLIENT_CATEGORIES = [
  { id: 'cat-studs', name: 'Studs', slug: 'studs', description: 'Handcrafted golden and silver studs.' },
  { id: 'cat-hoops', name: 'Hoops', slug: 'hoops', description: 'Chic classic and statement hoops.' },
  { id: 'cat-waist-chains', name: 'Waist Chains', slug: 'waist-chains', description: 'Adjustable statement waist and belly chains.' },
  { id: 'cat-pendants', name: 'Pendants', slug: 'pendants', description: 'Detachable gothic, celestial, and keepsake pendants.' },
  { id: 'cat-bracelets', name: 'Bracelets', slug: 'bracelets', description: 'Sterling silver and steel chainlink & floral bracelets.' },
  { id: 'cat-nose-rings', name: 'Nose Rings', slug: 'nose-rings', description: 'No-piercing clip-on and traditional Marathi nose rings.' },
  { id: 'cat-bangles', name: 'Bangles', slug: 'bangles', description: 'Hand-painted broad and slim glossy enamel bangles.' },
  { id: 'cat-cuffs', name: 'Cuffs', slug: 'cuffs', description: 'Sculptural spiral, arm, and snail-inspired cuffs.' },
  { id: 'cat-anklets', name: 'Anklets', slug: 'anklets', description: 'Delicate shimmering silver anklets.' }
];

function getLocalDeletedCategoryKeys(): Set<string> {
  try {
    const raw = localStorage.getItem('matilda_deleted_categories');
    if (raw) {
      const parsed = JSON.parse(raw);
      if (Array.isArray(parsed)) return new Set(parsed.map((x: any) => String(x).toLowerCase()));
    }
  } catch (e) {}
  return new Set<string>();
}

function recordLocalDeletedCategory(id?: string, slug?: string) {
  try {
    const set = getLocalDeletedCategoryKeys();
    if (id) set.add(id.toLowerCase());
    if (slug) {
      const clean = slug.toLowerCase().trim();
      set.add(clean);
      set.add(`cat-${clean}`);
    }
    localStorage.setItem('matilda_deleted_categories', JSON.stringify(Array.from(set)));
  } catch (e) {}
}

function unmarkLocalDeletedCategory(id?: string, slug?: string) {
  try {
    const set = getLocalDeletedCategoryKeys();
    if (id) set.delete(id.toLowerCase());
    if (slug) {
      const clean = slug.toLowerCase().trim();
      set.delete(clean);
      set.delete(`cat-${clean}`);
    }
    localStorage.setItem('matilda_deleted_categories', JSON.stringify(Array.from(set)));
  } catch (e) {}
}

export async function fetchPublicCategories(forceFresh = false): Promise<any[]> {
  return cachedQuery<any[]>(
    'public_categories',
    async () => {
      let cats: any[] | null = null;

      // 1. Fetch via authoritative Express API endpoint (5-minute HTTP/memory cache)
      try {
        const query = forceFresh ? '?fresh=true' : '';
        const res = await withTimeout(fetch(`/api/categories${query}`), 4000, null as any);
        if (res && res.ok) {
          const data = await safeJson(res);
          if (Array.isArray(data)) {
            cats = data;
          }
        }
      } catch (e) {
        console.warn('Public categories fetch notice:', e);
      }

      // 2. Direct Supabase fallback (explicit columns + limit)
      if (cats === null) {
        try {
          const client = getSupabase();
          const [catsRes, metaRes] = await Promise.all([
            client
              .from('categories')
              .select(SUPABASE_COLUMNS.CATEGORY)
              .order('display_order', { ascending: true })
              .order('created_at', { ascending: true })
              .limit(100),
            client.from('store_settings').select('value').eq('id', 'categories_meta').maybeSingle()
          ]);

          if (!catsRes.error && Array.isArray(catsRes.data)) {
            const initialized = Boolean(metaRes?.data?.value?.initialized);
            const remoteDeleted = Array.isArray(metaRes?.data?.value?.deleted_slugs)
              ? new Set(metaRes.data.value.deleted_slugs.map((s: any) => String(s).toLowerCase()))
              : new Set<string>();

            if (catsRes.data.length > 0 || initialized) {
              cats = catsRes.data.filter((c: any) => {
                const slug = String(c.slug || c.name || '').toLowerCase().trim();
                const id = String(c.id || '').toLowerCase().trim();
                return !remoteDeleted.has(slug) && !remoteDeleted.has(id) && !remoteDeleted.has(`cat-${slug}`);
              });
            }
          }
        } catch (e) {
          console.warn('Supabase categories fallback notice:', e);
        }
      }

      // 3. LocalStorage fallback
      if (cats === null) {
        try {
          const saved = localStorage.getItem('matilda_categories');
          if (saved) {
            const parsed = JSON.parse(saved);
            if (Array.isArray(parsed)) {
              cats = parsed;
            }
          }
        } catch (e) {}
      }

      const finalCats = cats !== null ? cats : DEFAULT_CLIENT_CATEGORIES;

      const normalized = finalCats.map((c: any, idx: number) => {
        const name = c.name || c.title || 'Category';
        const slug = (c.slug || name.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '')).toLowerCase().trim();
        return {
          id: c.id || `cat-${slug}-${idx}`,
          name,
          slug,
          description: c.description || ''
        };
      });

      try {
        localStorage.setItem('matilda_categories', JSON.stringify(normalized));
      } catch (e) {}

      return normalized;
    },
    { staleTime: CACHE_TTL.STATIC_MS, forceFresh }
  );
}

export async function saveAdminCategory(category: any, isEdit: boolean): Promise<any> {
  const cleanName = String(category.name || '').trim();
  if (!cleanName) {
    throw new Error('Category name is required.');
  }

  const cleanSlug = String(category.slug || cleanName)
    .toLowerCase()
    .trim()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '') || `cat-${Date.now()}`;

  const url = isEdit ? `/api/admin/categories/${encodeURIComponent(category.id)}` : '/api/admin/categories';
  const method = isEdit ? 'PUT' : 'POST';

  const dbCat: any = {
    id: category.id,
    name: cleanName,
    slug: cleanSlug,
    description: String(category.description || '').trim(),
    oldSlug: category.oldSlug
  };

  unmarkLocalDeletedCategory(dbCat.id, cleanSlug);

  let savedCat: any = null;
  let serverErrorMsg = '';

  // 1. Write to Express API (which persists to Supabase + categories_meta)
  try {
    const res = await withTimeout(fetch(url, {
      method,
      headers: getAdminAuthHeaders(),
      credentials: 'include',
      body: JSON.stringify(dbCat)
    }), 5000, null as any);
    if (res) {
      handleUnauthorized(res);
      const body = await safeJson(res);
      if (res.ok && body) {
        savedCat = body;
      } else if (!res.ok) {
        serverErrorMsg = body?.error || `Server responded with HTTP ${res.status}`;
      }
    }
  } catch (e: any) {
    serverErrorMsg = e?.message || 'Backend unavailable';
    console.warn('Backend category save notice:', e);
  }

  // 2. Fallback direct Supabase write if backend didn't complete it
  if (!savedCat) {
    try {
      const client = getSupabase();
      let resolvedId = dbCat.id;

      if (!isEdit) {
        const { data: existingSlugRow } = await client
          .from('categories')
          .select('id')
          .eq('slug', cleanSlug)
          .maybeSingle();
        if (existingSlugRow?.id) {
          resolvedId = existingSlugRow.id;
        }
      } else if (category.oldSlug) {
        const { data: existingById } = await client.from('categories').select('id').eq('id', dbCat.id).maybeSingle();
        if (!existingById) {
          const { data: existingByOldSlug } = await client.from('categories').select('id').eq('slug', category.oldSlug).maybeSingle();
          if (existingByOldSlug?.id) resolvedId = existingByOldSlug.id;
        }
      }

      const supabaseRow = {
        id: resolvedId,
        name: cleanName,
        slug: cleanSlug,
        description: dbCat.description,
        updated_at: new Date().toISOString()
      };

      const { data: sbData, error: sbErr } = await client
        .from('categories')
        .upsert(supabaseRow, { onConflict: 'id' })
        .select(SUPABASE_COLUMNS.CATEGORY)
        .single();

      if (sbErr) {
        throw new Error(sbErr.message || serverErrorMsg || 'Failed to save category to Supabase');
      }

      await client.from('store_settings').upsert({
        id: 'categories_meta',
        key: 'categories_meta',
        value: { initialized: true, deleted_slugs: Array.from(getLocalDeletedCategoryKeys()) },
        updated_at: new Date().toISOString()
      }, { onConflict: 'id' });

      savedCat = sbData || supabaseRow;
    } catch (sbErr: any) {
      throw new Error(sbErr?.message || serverErrorMsg || 'Failed to save category');
    }
  }

  // 3. Keep localStorage cache in sync immediately
  try {
    const saved = localStorage.getItem('matilda_categories');
    const list = saved ? JSON.parse(saved) : [];
    const arr = Array.isArray(list) ? list : [];
    const oldSlugLower = String(category.oldSlug || '').toLowerCase();
    const filtered = arr.filter((c: any) =>
      c.id !== savedCat.id &&
      c.id !== dbCat.id &&
      c.slug !== savedCat.slug &&
      (!oldSlugLower || c.slug !== oldSlugLower)
    );
    filtered.push({
      id: savedCat.id,
      name: savedCat.name,
      slug: savedCat.slug,
      description: savedCat.description || ''
    });
    localStorage.setItem('matilda_categories', JSON.stringify(filtered));
  } catch (e) {}

  invalidateQueryCache('public_categories');
  broadcastSync({ type: 'CATEGORIES_UPDATED', timestamp: Date.now() });
  return savedCat;
}

export async function deleteAdminCategory(id: string, slug?: string): Promise<boolean> {
  const cleanSlug = (slug || id.replace(/^cat-/, '')).toLowerCase().trim();
  const queryParam = cleanSlug ? `?slug=${encodeURIComponent(cleanSlug)}` : '';
  recordLocalDeletedCategory(id, cleanSlug);

  let backendOk = false;
  let lastError = '';

  // 1. Express API delete (also persists tombstone to categories_meta)
  try {
    const res = await withTimeout(fetch(`/api/admin/categories/${encodeURIComponent(id)}${queryParam}`, {
      method: 'DELETE',
      headers: getAdminAuthHeaders(),
      credentials: 'include'
    }), 5000, null as any);
    if (res) {
      handleUnauthorized(res);
      if (res.ok) {
        backendOk = true;
      } else {
        const body = await safeJson(res);
        lastError = body?.error || `HTTP ${res.status}`;
      }
    }
  } catch (e: any) {
    lastError = e?.message || 'Backend unavailable';
    console.warn('Backend category delete notice:', e);
  }

  // 2. Direct Supabase delete & meta update (guarantees removal in Supabase even if backend failed)
  let supabaseOk = false;
  try {
    const client = getSupabase();
    let deleteErr: any = null;

    if (id) {
      const { error } = await client.from('categories').delete().eq('id', id);
      if (error) deleteErr = error;
    }
    if (cleanSlug) {
      const { error } = await client.from('categories').delete().eq('slug', cleanSlug);
      if (error) deleteErr = error;
    }

    if (!deleteErr) {
      supabaseOk = true;
      await client.from('store_settings').upsert({
        id: 'categories_meta',
        key: 'categories_meta',
        value: { initialized: true, deleted_slugs: Array.from(getLocalDeletedCategoryKeys()) },
        updated_at: new Date().toISOString()
      }, { onConflict: 'id' });
    } else {
      lastError = deleteErr.message || lastError;
    }
  } catch (sbErr: any) {
    lastError = sbErr?.message || lastError;
    console.warn('Supabase category delete notice:', sbErr);
  }

  if (!backendOk && !supabaseOk) {
    throw new Error(lastError || 'Failed to delete category from server and Supabase.');
  }

  // 3. Update LocalStorage cache
  try {
    const saved = localStorage.getItem('matilda_categories');
    if (saved) {
      const parsed = JSON.parse(saved);
      if (Array.isArray(parsed)) {
        const filtered = parsed.filter((c: any) => {
          const cs = String(c.slug || '').toLowerCase();
          const cid = String(c.id || '').toLowerCase();
          return cid !== id.toLowerCase() && cs !== cleanSlug && cid !== cleanSlug;
        });
        localStorage.setItem('matilda_categories', JSON.stringify(filtered));
      }
    }
  } catch (e) {}

  invalidateQueryCache('public_categories');
  broadcastSync({ type: 'CATEGORIES_UPDATED', timestamp: Date.now() });
  return true;
}

export async function clearAllAdminCategories(): Promise<any[]> {
  let backendOk = false;
  let supabaseOk = false;

  try {
    const res = await withTimeout(fetch('/api/admin/categories/clear-all', {
      method: 'POST',
      headers: getAdminAuthHeaders(),
      credentials: 'include'
    }), 5000, null as any);
    if (res) {
      handleUnauthorized(res);
      if (res.ok) backendOk = true;
    }
  } catch (e) {}

  try {
    const client = getSupabase();
    const { error } = await client.from('categories').delete().neq('id', '___non_existent___');
    if (!error) {
      supabaseOk = true;
      DEFAULT_CLIENT_CATEGORIES.forEach(c => recordLocalDeletedCategory(c.id, c.slug));
      await client.from('store_settings').upsert({
        id: 'categories_meta',
        key: 'categories_meta',
        value: { initialized: true, deleted_slugs: Array.from(getLocalDeletedCategoryKeys()) },
        updated_at: new Date().toISOString()
      }, { onConflict: 'id' });
    }
  } catch (e) {}

  if (!backendOk && !supabaseOk) {
    throw new Error('Failed to clear categories in Supabase.');
  }

  try {
    localStorage.setItem('matilda_categories', JSON.stringify([]));
  } catch (e) {}

  invalidateQueryCache('public_categories');
  broadcastSync({ type: 'CATEGORIES_UPDATED', timestamp: Date.now() });
  return [];
}

export async function resetAdminCategories(): Promise<any[]> {
  try {
    localStorage.removeItem('matilda_deleted_categories');
  } catch (e) {}

  let result: any[] | null = null;
  try {
    const res = await withTimeout(fetch('/api/admin/categories/reset', {
      method: 'POST',
      headers: getAdminAuthHeaders(),
      credentials: 'include'
    }), 5000, null as any);
    if (res && res.ok) {
      const data = await safeJson(res);
      if (Array.isArray(data)) result = data;
    }
  } catch (e) {}

  if (!result) {
    try {
      const client = getSupabase();
      await client.from('categories').delete().neq('id', '___non_existent___');
      const seedRows = DEFAULT_CLIENT_CATEGORIES.map((c, idx) => ({ ...c, display_order: idx }));
      await client.from('categories').upsert(seedRows, { onConflict: 'id' });
      await client.from('store_settings').upsert({
        id: 'categories_meta',
        key: 'categories_meta',
        value: { initialized: true, deleted_slugs: [] },
        updated_at: new Date().toISOString()
      }, { onConflict: 'id' });
      result = seedRows;
    } catch (e) {}
  }

  const finalList = result || [...DEFAULT_CLIENT_CATEGORIES];
  try {
    localStorage.setItem('matilda_categories', JSON.stringify(finalList));
  } catch (e) {}

  invalidateQueryCache('public_categories');
  broadcastSync({ type: 'CATEGORIES_UPDATED', timestamp: Date.now() });
  return finalList;
}

// --- Store Sale & Announcement Settings API ---
export interface NormalizedStoreSaleSettings {
  sale_active: boolean;
  sale_text: string;
  sale_discount_percent: number;
  sale_type: 'percentage' | 'fixed';
  sale_discount_amount: number;
}

const DEFAULT_SALE_SETTINGS: NormalizedStoreSaleSettings = {
  sale_active: false,
  sale_text: 'END OF SEASON SALE: UP TO 50% OFF',
  sale_discount_percent: 0,
  sale_type: 'percentage',
  sale_discount_amount: 0
};

export function extractSaleSettings(raw: any): NormalizedStoreSaleSettings {
  if (!raw || typeof raw !== 'object') {
    return { ...DEFAULT_SALE_SETTINGS };
  }

  // Unwrap nested `value` JSONB object if present (live Supabase `store_settings` schema)
  const valObj = raw.value && typeof raw.value === 'object' && !Array.isArray(raw.value) ? raw.value : {};
  const merged: Record<string, any> = { ...raw, ...valObj };

  const saleActive = merged.sale_active === true || merged.sale_active === 'true';
  const saleTypeRaw = merged.sale_type || merged.sale_discount_type || 'percentage';
  const saleType: 'percentage' | 'fixed' = saleTypeRaw === 'fixed' ? 'fixed' : 'percentage';

  const saleText = String(
    merged.sale_text || merged.sale_title || DEFAULT_SALE_SETTINGS.sale_text
  );

  const percentNum =
    merged.sale_discount_percent !== undefined
      ? Number(merged.sale_discount_percent) || 0
      : (saleType === 'percentage' && merged.sale_discount_amount !== undefined
          ? Number(merged.sale_discount_amount) || 0
          : 0);

  const amountNum =
    merged.sale_discount_amount !== undefined
      ? Number(merged.sale_discount_amount) || 0
      : 0;

  return {
    sale_active: saleActive,
    sale_text: saleText,
    sale_discount_percent: percentNum,
    sale_type: saleType,
    sale_discount_amount: amountNum
  };
}

export async function fetchStoreSettings(forceFresh = false): Promise<NormalizedStoreSaleSettings> {
  return cachedQuery<NormalizedStoreSaleSettings>(
    'store_settings',
    async () => {
      // 1. Express Backend API (cached 5 min unless forceFresh)
      try {
        const query = forceFresh ? '?fresh=true' : '';
        const res = await withTimeout(fetch(`/api/store/settings${query}`), 4500, null as any);
        if (res && res.ok) {
          const data = await safeJson(res);
          if (data && typeof data === 'object') {
            const normalized = extractSaleSettings(data);
            try {
              localStorage.setItem('matilda_store_settings', JSON.stringify(normalized));
            } catch {}
            return normalized;
          }
        }
      } catch (e) {
        console.warn('Store settings API fetch notice:', e);
      }

      // 2. Direct Supabase fallback (explicit columns + targeted row filter)
      try {
        const client = getSupabase();
        const { data: rows, error } = await client
          .from('store_settings')
          .select(SUPABASE_COLUMNS.STORE_SALE)
          .in('id', ['sale', 'store_all', 'all', 'current'])
          .limit(5);
        if (!error && Array.isArray(rows)) {
          const saleRow =
            rows.find((s: any) => s.id === 'sale' || s.key === 'sale') ||
            rows.find((s: any) => s.id === 'store_all' || s.key === 'all') ||
            rows.find((s: any) => s.id === 'current');
          if (saleRow) {
            const normalized = extractSaleSettings(saleRow);
            try {
              localStorage.setItem('matilda_store_settings', JSON.stringify(normalized));
            } catch {}
            return normalized;
          }
        }
      } catch (e) {
        console.warn('Supabase store settings fetch notice:', e);
      }

      // 3. LocalStorage fallback
      try {
        const local = localStorage.getItem('matilda_store_settings');
        if (local) {
          return extractSaleSettings(JSON.parse(local));
        }
      } catch (e) {}

      return { ...DEFAULT_SALE_SETTINGS };
    },
    { staleTime: CACHE_TTL.STATIC_MS, forceFresh }
  );
}

export async function saveStoreSaleSettings(settings: Partial<NormalizedStoreSaleSettings>): Promise<NormalizedStoreSaleSettings> {
  const normalized = extractSaleSettings(settings);
  let backendOk = false;
  let lastError = '';

  // 1. Express Backend API (single atomic PUT)
  try {
    const res = await withTimeout(fetch('/api/admin/settings', {
      method: 'PUT',
      headers: getAdminAuthHeaders(),
      credentials: 'include',
      body: JSON.stringify({ settings: normalized })
    }), 6000, null as any);
    if (res) {
      handleUnauthorized(res);
      if (res.ok) {
        backendOk = true;
      } else {
        const body = await safeJson(res);
        lastError = body?.error || `HTTP ${res.status}`;
      }
    }
  } catch (e: any) {
    lastError = e?.message || 'Backend unavailable';
    console.warn('Backend save settings notice:', e);
  }

  // 2. Direct Supabase fallback ONLY if Express didn't already persist it
  let supabaseOk = false;
  if (!backendOk) {
    try {
      const client = getSupabase();
      const nowIso = new Date().toISOString();
      const { error: saleErr } = await client.from('store_settings').upsert({
        id: 'sale',
        key: 'sale',
        sale_active: normalized.sale_active,
        sale_title: normalized.sale_text,
        sale_discount_type: normalized.sale_type,
        sale_discount_amount: normalized.sale_type === 'fixed'
          ? normalized.sale_discount_amount
          : normalized.sale_discount_percent,
        value: normalized,
        updated_at: nowIso
      }, { onConflict: 'id' });

      if (saleErr) {
        lastError = saleErr.message || lastError;
      } else {
        supabaseOk = true;
        await client.from('store_settings').upsert({
          id: 'store_all',
          key: 'all',
          value: normalized,
          updated_at: nowIso
        }, { onConflict: 'id' });
      }
    } catch (sbErr: any) {
      lastError = sbErr?.message || lastError;
      console.warn('Supabase save settings notice:', sbErr);
    }
  }

  if (!backendOk && !supabaseOk) {
    throw new Error(lastError || 'Failed to save store settings to server or Supabase.');
  }

  try {
    localStorage.setItem('matilda_store_settings', JSON.stringify(normalized));
  } catch (e) {}

  invalidateQueryCache('store_settings');
  broadcastSync({ type: 'SETTINGS_UPDATED', timestamp: Date.now() });
  return normalized;
}

// --- Customers API ---
export async function fetchAdminCustomers(
  options: { limit?: number; offset?: number; forceFresh?: boolean } = {}
): Promise<any[]> {
  const limit = Math.min(Math.max(1, options.limit ?? 100), 250);
  const offset = Math.max(0, options.offset ?? 0);
  const forceFresh = Boolean(options.forceFresh);

  return cachedQuery<any[]>(
    `admin_customers:${limit}:${offset}`,
    async () => {
      try {
        const params = new URLSearchParams({ limit: String(limit), offset: String(offset) });
        if (forceFresh) params.set('fresh', 'true');
        const res = await withTimeout(fetch(`/api/admin/customers?${params.toString()}`, {
          headers: getAdminAuthHeaders(),
          credentials: 'include'
        }), 5000, null as any);
        if (res) handleUnauthorized(res);
        if (res && res.ok) {
          const data = await safeJson(res);
          if (Array.isArray(data)) return data;
        }
      } catch (e) {}

      try {
        const client = getSupabase();
        const { data: sbCustomers, error } = await client
          .from('customers')
          .select(SUPABASE_COLUMNS.CUSTOMER)
          .order('total_spent', { ascending: false })
          .range(offset, offset + limit - 1);
        if (!error && Array.isArray(sbCustomers)) {
          return sbCustomers;
        }
      } catch (e) {}

      return [];
    },
    { staleTime: CACHE_TTL.ADMIN_LIST_MS, forceFresh }
  );
}

export async function toggleCustomerBlacklist(
  phone: string,
  fallbackCustomer?: { name?: string; order_count?: number; total_spent?: number; is_blacklisted?: boolean }
): Promise<any> {
  let backendError = '';

  // 1. Express Backend
  try {
    const res = await withTimeout(fetch(`/api/admin/customers/${encodeURIComponent(phone)}/toggle-blacklist`, {
      method: 'PUT',
      headers: getAdminAuthHeaders(),
      credentials: 'include'
    }), 5000, null as any);
    if (res) {
      handleUnauthorized(res);
      const body = await safeJson(res);
      if (res.ok && body) {
        return body;
      }
      if (!res.ok) {
        backendError = body?.error || `HTTP ${res.status}`;
      }
    }
  } catch (e: any) {
    backendError = e?.message || 'Backend unavailable';
  }

  // 2. Direct Supabase fallback (supports both existing rows and customers derived solely from orders)
  try {
    const client = getSupabase();
    const { data: found, error: findErr } = await client
      .from('customers')
      .select(SUPABASE_COLUMNS.CUSTOMER)
      .eq('phone', phone)
      .maybeSingle();
    if (findErr) {
      throw new Error(findErr.message || backendError || 'Failed to look up customer');
    }

    if (found) {
      const newStatus = !found.is_blacklisted;
      const { data: updatedRow, error: updErr } = await client
        .from('customers')
        .update({ is_blacklisted: newStatus, updated_at: new Date().toISOString() })
        .eq('phone', phone)
        .select(SUPABASE_COLUMNS.CUSTOMER)
        .single();
      if (updErr) {
        throw new Error(updErr.message || backendError || 'Failed to update customer blacklist status');
      }
      invalidateQueryCache('admin_customers:');
      return updatedRow || { ...found, is_blacklisted: newStatus };
    } else {
      const nextStatus = fallbackCustomer ? !fallbackCustomer.is_blacklisted : true;
      const newRow = {
        phone,
        name: fallbackCustomer?.name || 'Customer',
        order_count: Number(fallbackCustomer?.order_count || 1),
        total_spent: Number(fallbackCustomer?.total_spent || 0),
        is_blacklisted: nextStatus,
        updated_at: new Date().toISOString()
      };
      const { data: upsertedRow, error: upsErr } = await client
        .from('customers')
        .upsert(newRow, { onConflict: 'phone' })
        .select(SUPABASE_COLUMNS.CUSTOMER)
        .single();
      if (upsErr) {
        throw new Error(upsErr.message || backendError || 'Failed to save customer blacklist status');
      }
      invalidateQueryCache('admin_customers:');
      return upsertedRow || newRow;
    }
  } catch (sbErr: any) {
    throw new Error(sbErr?.message || backendError || 'Failed to update customer blacklist status');
  }
}

// --- Promo Codes & Discounts API ---
export function sanitizeClientPromo(p: any) {
  const code = String(p?.code || '').toUpperCase().trim();
  const discountType = p?.discount_type === 'fixed' || p?.discount_type === 'bogo' ? p.discount_type : 'percentage';
  const targetType = p?.target_type === 'specific' ? 'specific' : 'global';
  const targetProducts = Array.isArray(p?.target_products)
    ? p.target_products.map((x: any) => String(x).trim()).filter(Boolean)
    : (typeof p?.target_products === 'string'
        ? p.target_products.split(',').map((x: string) => x.trim()).filter(Boolean)
        : []);

  return {
    code,
    discount_type: discountType,
    discount_percentage: Number(p?.discount_percentage) || 0,
    discount_amount: Number(p?.discount_amount) || 0,
    bogo_buy: Math.max(1, Number(p?.bogo_buy) || 1),
    bogo_get: Math.max(1, Number(p?.bogo_get) || 1),
    target_type: targetType,
    target_products: targetType === 'specific' ? targetProducts : [],
    is_active: p?.is_active !== false
  };
}

function extractPromosFromRow(row: any): { list: any[] | null; initialized: boolean } {
  if (!row || typeof row !== 'object') {
    return { list: null, initialized: false };
  }
  const initialized = Boolean(row.value && typeof row.value === 'object' && row.value.initialized);

  if (Array.isArray(row.promo_codes) && (row.promo_codes.length > 0 || !Array.isArray(row.value?.list))) {
    return {
      list: row.promo_codes.filter((p: any) => p && String(p.code || '').trim()).map(sanitizeClientPromo),
      initialized: initialized || row.promo_codes.length > 0
    };
  }
  if (row.value && Array.isArray(row.value.list)) {
    return {
      list: row.value.list.filter((p: any) => p && String(p.code || '').trim()).map(sanitizeClientPromo),
      initialized: true
    };
  }
  if (Array.isArray(row.value)) {
    return {
      list: row.value.filter((p: any) => p && String(p.code || '').trim()).map(sanitizeClientPromo),
      initialized: true
    };
  }
  if (initialized) {
    return { list: [], initialized: true };
  }
  return { list: null, initialized: false };
}

export async function fetchAdminPromos(forceFresh = false): Promise<any[]> {
  return cachedQuery<any[]>(
    'store_promos',
    async () => {
      // 1. Express Backend API (5-minute cached unless forceFresh)
      try {
        const query = forceFresh ? '?fresh=true' : '';
        const res = await withTimeout(fetch(`/api/admin/promos${query}`, {
          headers: getAdminAuthHeaders(),
          credentials: 'include'
        }), 5000, null as any);
        if (res) handleUnauthorized(res);
        if (res && res.ok) {
          const data = await safeJson(res);
          if (Array.isArray(data)) {
            const sanitized = data.filter((p: any) => p && String(p.code || '').trim()).map(sanitizeClientPromo);
            try {
              localStorage.setItem('matilda_promos', JSON.stringify(sanitized));
              localStorage.setItem('matilda_promos_initialized', 'true');
            } catch {}
            return sanitized;
          }
        }
      } catch (e) {
        console.warn('API promos fetch notice:', e);
      }

      // 2. Direct Supabase fallback (explicit columns + limit)
      try {
        const client = getSupabase();
        const { data: rows, error } = await client
          .from('store_settings')
          .select(SUPABASE_COLUMNS.STORE_PROMOS)
          .or('id.eq.promos,key.eq.promos')
          .limit(5);

        if (!error && Array.isArray(rows) && rows.length > 0) {
          const sorted = [...rows].sort((a, b) => {
            if (a.id === 'promos' && b.id !== 'promos') return -1;
            if (b.id === 'promos' && a.id !== 'promos') return 1;
            return new Date(b.updated_at || 0).getTime() - new Date(a.updated_at || 0).getTime();
          });

          for (const row of sorted) {
            const extracted = extractPromosFromRow(row);
            if (extracted.list !== null) {
              try {
                localStorage.setItem('matilda_promos', JSON.stringify(extracted.list));
                if (extracted.initialized) localStorage.setItem('matilda_promos_initialized', 'true');
              } catch {}
              return extracted.list;
            }
          }
        }
      } catch (e) {
        console.warn('Supabase promos fetch notice:', e);
      }

      // 3. LocalStorage fallback (including intentionally empty [])
      try {
        const local = localStorage.getItem('matilda_promos');
        if (local !== null) {
          const parsed = JSON.parse(local);
          if (Array.isArray(parsed)) {
            return parsed.filter((p: any) => p && String(p.code || '').trim()).map(sanitizeClientPromo);
          }
        }
      } catch (e) {}

      return [
        {
          code: 'WELCOME10',
          discount_type: 'percentage',
          discount_percentage: 10,
          discount_amount: 0,
          bogo_buy: 1,
          bogo_get: 1,
          target_type: 'global',
          target_products: [],
          is_active: true
        }
      ];
    },
    { staleTime: CACHE_TTL.STATIC_MS, forceFresh }
  );
}

export async function saveAdminPromos(promos: any[]): Promise<any[]> {
  const sanitized = promos
    .filter((p: any) => p && String(p.code || '').trim() !== '')
    .map(sanitizeClientPromo);

  let backendOk = false;
  let savedList: any[] | null = null;
  let lastError = '';

  // 1. Express Backend API (authoritative write to Supabase + disk)
  try {
    const res = await withTimeout(fetch('/api/admin/promos', {
      method: 'PUT',
      headers: getAdminAuthHeaders(),
      credentials: 'include',
      body: JSON.stringify({ promos: sanitized })
    }), 6000, null as any);
    if (res) {
      handleUnauthorized(res);
      const body = await safeJson(res);
      if (res.ok && body) {
        backendOk = true;
        savedList = Array.isArray(body.promos) ? body.promos.map(sanitizeClientPromo) : sanitized;
      } else if (!res.ok) {
        lastError = body?.error || `Server responded with HTTP ${res.status}`;
      }
    }
  } catch (e: any) {
    lastError = e?.message || 'Backend unavailable';
    console.warn('Backend save promos notice:', e);
  }

  // 2. Direct Supabase fallback ONLY if Express backend didn't complete it
  let supabaseOk = false;
  if (!backendOk) {
    try {
      const client = getSupabase();
      const { error: upsertErr } = await client.from('store_settings').upsert({
        id: 'promos',
        key: 'promos',
        promo_codes: sanitized,
        value: { list: sanitized, initialized: true },
        updated_at: new Date().toISOString()
      }, { onConflict: 'id' });

      if (upsertErr) {
        lastError = upsertErr.message || lastError;
      } else {
        supabaseOk = true;
        savedList = sanitized;
      }
    } catch (sbErr: any) {
      lastError = sbErr?.message || lastError;
      console.warn('Supabase save promos notice:', sbErr);
    }
  }

  if (!backendOk && !supabaseOk) {
    throw new Error(lastError || 'Failed to save promo codes to server or Supabase.');
  }

  const finalPromos = savedList || sanitized;

  try {
    localStorage.setItem('matilda_promos', JSON.stringify(finalPromos));
    localStorage.setItem('matilda_promos_initialized', 'true');
  } catch (e) {}

  invalidateQueryCache('store_promos');
  broadcastSync({ type: 'PROMOS_UPDATED', timestamp: Date.now() });
  return finalPromos;
}

export const deleteOrderRecord = deleteAdminOrder;
