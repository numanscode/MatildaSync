import { getSupabase, syncUnsyncedOrders, productToSupabaseRow, supabaseRowToProduct } from './supabaseClient';
import { broadcastSync } from './syncChannel';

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

// --- Orders API ---
export async function fetchAllOrders(): Promise<any[]> {
  let ordersMap = new Map<string, any>();

  // Run background auto-sync for any pending local orders
  syncUnsyncedOrders().catch(() => {});

  // 1. Fetch from Express Backend API (reads from disk + Supabase)
  try {
    const res = await withTimeout(fetch('/api/admin/orders', {
      headers: getAdminAuthHeaders(),
      credentials: 'include'
    }), 3500, null as any);
    if (res) handleUnauthorized(res);
    if (res && res.ok) {
      const data = await safeJson(res);
      if (Array.isArray(data)) {
        data.forEach(order => {
          const key = order.order_number || order.id;
          if (key) ordersMap.set(key, order);
        });
      }
    }
  } catch (err) {
    console.warn('API admin orders fetch notice:', err);
  }

  // 2. Fetch directly from Supabase with timeout
  try {
    const client = getSupabase();
    const { data: sbOrders, error } = await client
      .from('orders')
      .select('*')
      .order('created_at', { ascending: false })
      .limit(150);

    if (!error && Array.isArray(sbOrders)) {
      sbOrders.forEach((order: any) => {
        const key = order.order_number || order.id;
        if (key && !ordersMap.has(key)) {
          ordersMap.set(key, order);
        }
      });
    }
  } catch (sbErr) {
    console.warn('Supabase admin orders fetch notice:', sbErr);
  }

  // 3. Fallback / Merge from LocalStorage
  try {
    const localStr = localStorage.getItem('matilda_local_orders');
    if (localStr) {
      const localArr = JSON.parse(localStr);
      if (Array.isArray(localArr)) {
        localArr.forEach((item: any) => {
          const key = item.order_number || item.id;
          if (key && !ordersMap.has(key)) {
            ordersMap.set(key, item);
          }
        });
      }
    }
  } catch (err) {
    console.warn('LocalStorage orders merge notice:', err);
  }

  // Return sorted by created_at descending
  return Array.from(ordersMap.values()).sort((a, b) => {
    const timeA = new Date(a.created_at || 0).getTime();
    const timeB = new Date(b.created_at || 0).getTime();
    return timeB - timeA;
  });
}

export async function updateOrderStatus(id: string, status: string, additionalData: any = {}): Promise<any> {
  const updateData = { status, ...additionalData, updated_at: new Date().toISOString() };

  // 1. Express Backend
  try {
    const res = await withTimeout(fetch(`/api/admin/orders/${encodeURIComponent(id)}/status`, {
      method: 'PUT',
      headers: getAdminAuthHeaders(),
      credentials: 'include',
      body: JSON.stringify(updateData)
    }), 3500, null as any);
    if (res && res.ok) {
      const updated = await safeJson(res);
      broadcastSync({ type: 'ORDERS_UPDATED', timestamp: Date.now() });
      return updated;
    }
  } catch (e) {
    console.warn('Backend order update notice:', e);
  }

  // 2. Direct Supabase update
  try {
    const safeId = sanitizePostgrestVal(id);
    if (safeId) {
      const client = getSupabase();
      await client
        .from('orders')
        .update(updateData)
        .or(`id.eq.${safeId},order_number.eq.${safeId}`);
    }
  } catch (sbErr) {
    console.warn('Supabase order update notice:', sbErr);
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

  broadcastSync({ type: 'ORDERS_UPDATED', timestamp: Date.now() });
  return { id, ...updateData };
}

export async function deleteAdminOrder(id: string): Promise<boolean> {
  // 1. Express Backend
  try {
    await withTimeout(fetch(`/api/admin/orders/${encodeURIComponent(id)}`, {
      method: 'DELETE',
      headers: getAdminAuthHeaders(),
      credentials: 'include'
    }), 3500, null as any);
  } catch (e) {
    console.warn('Backend order delete notice:', e);
  }

  // 2. Supabase delete
  try {
    const safeId = sanitizePostgrestVal(id);
    if (safeId) {
      const client = getSupabase();
      await client
        .from('orders')
        .delete()
        .or(`id.eq.${safeId},order_number.eq.${safeId}`);
    }
  } catch (sbErr) {
    console.warn('Supabase order delete notice:', sbErr);
  }

  // 3. Local Storage update
  try {
    const localStr = localStorage.getItem('matilda_local_orders');
    if (localStr) {
      const orders = JSON.parse(localStr);
      if (Array.isArray(orders)) {
        const filtered = orders.filter((o: any) => o.id !== id && o.order_number !== id);
        localStorage.setItem('matilda_local_orders', JSON.stringify(filtered));
      }
    }
  } catch (e) {}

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

// Client-side products memory cache to eliminate re-render cascades and network latency
interface CachedProductData {
  data: any[];
  timestamp: number;
}
let clientProductsCache: CachedProductData | null = null;
const CLIENT_CACHE_TTL = 30000; // 30 seconds

export function invalidateClientProductsCache() {
  clientProductsCache = null;
}

// --- Products API ---
export async function fetchPublicProducts(collectionName?: string, category?: string, forceFresh = false): Promise<any[]> {
  const deletedSet = getLocalDeletedProductIds();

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

  // 0. Fast-path: Check fresh in-memory cache
  if (!forceFresh && clientProductsCache && (Date.now() - clientProductsCache.timestamp < CLIENT_CACHE_TTL)) {
    return filterList(clientProductsCache.data);
  }

  // 1. Try server API with SWR support
  try {
    const queryParams = new URLSearchParams();
    if (forceFresh) queryParams.set('fresh', 'true');
    const queryString = queryParams.toString() ? `?${queryParams.toString()}` : '';

    const res = await withTimeout(fetch(`/api/products${queryString}`), 3000, null as any);
    if (res && res.ok) {
      const data = await safeJson(res);
      if (Array.isArray(data) && data.length > 0) {
        clientProductsCache = {
          data,
          timestamp: Date.now()
        };
        try {
          localStorage.setItem('matilda_products', JSON.stringify(data));
        } catch {}
        return filterList(data);
      }
    }
  } catch (e) {
    console.warn('Public products server API notice (falling back):', e);
  }

  // 2. Direct Supabase fallback
  try {
    const client = getSupabase();
    const { data: sbProds, error } = await withTimeout(
      Promise.resolve(client.from('products').select('*')),
      3500,
      { data: null, error: new Error('Supabase timeout') } as any
    );
    if (!error && Array.isArray(sbProds) && sbProds.length > 0) {
      const mapped = sbProds.map(supabaseRowToProduct).filter(Boolean);
      clientProductsCache = {
        data: mapped,
        timestamp: Date.now()
      };
      try {
        localStorage.setItem('matilda_products', JSON.stringify(mapped));
      } catch {}
      return filterList(mapped);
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
        return filterList(parsed);
      }
    }
  } catch {}

  // 4. If memory cache exists even if stale, return it rather than empty
  if (clientProductsCache && clientProductsCache.data.length > 0) {
    return filterList(clientProductsCache.data);
  }

  return [];
}

export async function fetchAdminProducts(): Promise<any[]> {
  const deletedSet = getLocalDeletedProductIds();

  try {
    const res = await withTimeout(fetch(`/api/admin/products?_t=${Date.now()}`, {
      headers: getAdminAuthHeaders(),
      credentials: 'include',
      cache: 'no-store'
    }), 3500, null as any);
    if (res && res.ok) {
      const data = await safeJson(res);
      if (Array.isArray(data) && data.length > 0) {
        return data.filter((p: any) => !deletedSet.has(p.id) && !deletedSet.has(p.slug));
      }
    }
  } catch (e) {
    console.warn('API products fetch notice:', e);
  }

  // Direct Supabase fallback for Admin
  try {
    const client = getSupabase();
    const { data: sbProds, error } = await client.from('products').select('*').order('created_at', { ascending: false });
    if (!error && Array.isArray(sbProds) && sbProds.length > 0) {
      const mapped = sbProds.map(supabaseRowToProduct).filter(Boolean);
      return mapped.filter((p: any) => !deletedSet.has(p.id) && !deletedSet.has(p.slug));
    }
  } catch (sbErr) {
    console.warn('Supabase admin products fetch notice:', sbErr);
  }

  return fetchPublicProducts();
}

// --- Supabase Storage Image Upload Handlers ---
export async function uploadFileToStorage(file: File, folder: 'catalog' | 'proofs' = 'catalog'): Promise<string> {
  // 1. Try Express Backend /api/admin/upload (pushes binary buffer to Supabase Storage)
  try {
    const uploadData = new FormData();
    uploadData.append('file', file);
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

  // 2. Direct client-side upload to Supabase Storage Bucket 'product-images'
  try {
    const client = getSupabase();
    const fileExt = file.name ? (file.name.split('.').pop() || 'jpg') : 'jpg';
    const filePath = `${folder}/${Date.now()}-${Math.random().toString(36).substring(7)}.${fileExt}`;

    const { data, error } = await client.storage
      .from('product-images')
      .upload(filePath, file, {
        contentType: file.type || 'image/jpeg',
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

  // 1. Try Express API
  try {
    const res = await withTimeout(fetch(url, {
      method,
      headers: getAdminAuthHeaders(),
      credentials: 'include',
      body: JSON.stringify(productToSave)
    }), 3500, null as any);
    if (res && res.ok) {
      savedProd = await safeJson(res);
    }
  } catch (e) {
    console.warn('Backend product save notice:', e);
  }

  // 2. Direct Supabase upsert with proper schema mapping
  try {
    const client = getSupabase();
    const sbRow = productToSupabaseRow(productToSave);
    if (sbRow) {
      const { data, error } = await client.from('products').upsert(sbRow, { onConflict: 'id' }).select();
      if (error) {
        console.error('Supabase product upsert error:', error);
      } else {
        console.log('[Supabase Admin] Product synced successfully:', sbRow.id);
      }
    }
  } catch (sbErr) {
    console.warn('Supabase product save notice:', sbErr);
  }

  invalidateClientProductsCache();
  broadcastSync({ type: 'CATALOGUE_UPDATED', timestamp: Date.now() });
  return savedProd || productToSave;
}

export async function deleteAdminProduct(id: string, slug?: string): Promise<boolean> {
  recordDeletedProductId(id, slug);

  const querySlug = slug ? `?slug=${encodeURIComponent(slug)}` : '';
  try {
    await withTimeout(fetch(`/api/admin/products/${encodeURIComponent(id)}${querySlug}`, {
      method: 'DELETE',
      headers: getAdminAuthHeaders(),
      credentials: 'include'
    }), 3500, null as any);
  } catch (e) {
    console.warn('Backend product delete notice:', e);
  }

  // Direct Supabase delete
  try {
    const safeId = sanitizePostgrestVal(id);
    const safeSlug = slug ? sanitizePostgrestVal(slug) : '';
    const client = getSupabase();
    if (safeId) {
      await client.from('products').delete().or(`id.eq.${safeId},slug.eq.${safeId}`);
    }
    if (safeSlug && safeSlug !== safeId) {
      await client.from('products').delete().eq('slug', safeSlug);
    }
  } catch (sbErr) {
    console.warn('Supabase product delete notice:', sbErr);
  }

  broadcastSync({ type: 'CATALOGUE_UPDATED', timestamp: Date.now() });
  return true;
}

// --- Categories API ---
export async function fetchPublicCategories(): Promise<any[]> {
  let cats: any[] | null = null;

  // 1. Fetch via Express API endpoint
  try {
    const res = await fetch(`/api/categories?_t=${Date.now()}`, { cache: 'no-store' });
    if (res.ok) {
      const data = await safeJson(res);
      if (Array.isArray(data)) {
        cats = data;
      }
    }
  } catch (e) {
    console.warn('Public categories fetch notice:', e);
  }

  // 2. Direct Supabase fallback
  if (cats === null) {
    try {
      const client = getSupabase();
      const { data: sbCats, error } = await client.from('categories').select('*');
      if (!error && Array.isArray(sbCats) && sbCats.length > 0) {
        cats = sbCats;
      }
    } catch (e) {}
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

  const DEFAULT_CLIENT_CATEGORIES = [
    { id: 'cat-studs', name: 'Studs', slug: 'studs', description: 'Handcrafted golden and silver studs.' },
    { id: 'cat-hoops', name: 'Hoops', slug: 'hoops', description: 'Chic classic and statement hoops.' },
    { id: 'cat-waist-chains', name: 'Waist Chains', slug: 'waist-chains', description: 'Adjustable statement waist and belly chains.' },
    { id: 'cat-pendants', name: 'Pendants', slug: 'pendants', description: 'Detachable gothic, celestial, and keepsake pendants.' },
    { id: 'cat-bracelets', name: 'Bracelets', slug: 'bracelets', description: 'Sterling silver and steel chainlink & floral bracelets.' },
    { id: 'cat-nose-rings', name: 'Nose Rings', slug: 'nose-rings', description: 'No-piercing clip-on and traditional Marathi nose rings.' },
    { id: 'cat-bangles', name: 'Bangles', slug: 'bangles', description: 'Hand-painted broad and slim glossy enamel bangles.' },
    { id: 'cat-cuffs', name: 'Cuffs', slug: 'cuffs', description: 'Sculptural spiral, arm, and snail-inspired cuffs.' },
    { id: 'cat-anklets', name: 'Anklets', slug: 'anklets', description: 'Delicate shimmering silver anklets.' },
    { id: 'cat-jewelry', name: 'Jewelry', slug: 'jewelry', description: 'Solid 925 sterling silver jewelry forged in the valley.' },
    { id: 'cat-ceramics', name: 'Ceramics', slug: 'ceramics', description: 'Handcrafted ceramic vessels and studio wares.' },
    { id: 'cat-apparel', name: 'Apparel', slug: 'apparel', description: 'Curated studio garments and everyday textiles.' },
    { id: 'cat-editorial', name: 'Editorial', slug: 'editorial', description: 'Artisanal publications, zines, and valley prints.' }
  ];

  const finalCats = (cats && cats.length > 0) ? cats : DEFAULT_CLIENT_CATEGORIES;

  // Normalize format
  return finalCats.map((c: any, idx: number) => {
    const name = c.name || c.title || 'Category';
    const slug = (c.slug || name.toLowerCase().replace(/\s+/g, '-')).toLowerCase().trim();
    return {
      id: c.id || `cat-${slug}-${idx}`,
      name,
      slug,
      description: c.description || ''
    };
  });
}

export async function saveAdminCategory(category: any, isEdit: boolean): Promise<any> {
  const url = isEdit ? `/api/admin/categories/${encodeURIComponent(category.id)}` : '/api/admin/categories';
  const method = isEdit ? 'PUT' : 'POST';

  const dbCat = {
    id: category.id,
    name: category.name,
    slug: category.slug,
    description: category.description || ''
  };

  // 1. Write to Express API
  try {
    const res = await fetch(url, {
      method,
      headers: getAdminAuthHeaders(),
      credentials: 'include',
      body: JSON.stringify(dbCat)
    });
    if (res.ok) {
      const saved = await safeJson(res);
      if (saved) {
        dbCat.id = saved.id || dbCat.id;
      }
    }
  } catch (e) {
    console.warn('Backend category save notice:', e);
  }

  // 2. Direct Supabase
  try {
    const client = getSupabase();
    await client.from('categories').upsert(dbCat, { onConflict: 'id' });
  } catch (sbErr) {
    console.warn('Supabase category save notice:', sbErr);
  }

  broadcastSync({ type: 'CATEGORIES_UPDATED', timestamp: Date.now() });
  return dbCat;
}

export async function deleteAdminCategory(id: string, slug?: string): Promise<boolean> {
  const cleanSlug = slug || id.replace(/^cat-/, '').toLowerCase().trim();
  const queryParam = slug ? `?slug=${encodeURIComponent(slug)}` : '';

  // 1. Express API delete
  try {
    await fetch(`/api/admin/categories/${encodeURIComponent(id)}${queryParam}`, {
      method: 'DELETE',
      headers: getAdminAuthHeaders(),
      credentials: 'include'
    });
  } catch (e) {
    console.warn('Backend category delete notice:', e);
  }

  // 2. Direct Supabase delete
  try {
    const safeId = sanitizePostgrestVal(id);
    const safeSlug = sanitizePostgrestVal(cleanSlug);
    if (safeId || safeSlug) {
      const client = getSupabase();
      const filters = [safeId ? `id.eq.${safeId}` : '', safeSlug ? `slug.eq.${safeSlug}` : ''].filter(Boolean).join(',');
      if (filters) {
        await client.from('categories').delete().or(filters);
      }
    }
  } catch (sbErr) {
    console.warn('Supabase category delete notice:', sbErr);
  }

  // 3. Clear from LocalStorage fallback
  try {
    const saved = localStorage.getItem('matilda_categories');
    if (saved) {
      const parsed = JSON.parse(saved);
      if (Array.isArray(parsed)) {
        const filtered = parsed.filter((c: any) => c.id !== id && c.slug !== cleanSlug && c.id !== cleanSlug);
        localStorage.setItem('matilda_categories', JSON.stringify(filtered));
      }
    }
  } catch (e) {}

  broadcastSync({ type: 'CATEGORIES_UPDATED', timestamp: Date.now() });
  return true;
}

export async function resetAdminCategories(): Promise<any[]> {
  try {
    localStorage.removeItem('matilda_categories');
  } catch (e) {}

  try {
    const client = getSupabase();
    await client.from('categories').delete().neq('id', '___non_existent___');
  } catch (e) {}

  try {
    await fetch('/api/admin/categories/clear-all', {
      method: 'POST',
      headers: getAdminAuthHeaders(),
      credentials: 'include'
    });
  } catch (e) {}

  broadcastSync({ type: 'CATEGORIES_UPDATED', timestamp: Date.now() });
  return [];
}

// --- Customers API ---
export async function fetchAdminCustomers(): Promise<any[]> {
  try {
    const res = await fetch('/api/admin/customers', {
      headers: getAdminAuthHeaders(),
      credentials: 'include'
    });
    if (res.ok) {
      const data = await safeJson(res);
      if (Array.isArray(data)) return data;
    }
  } catch (e) {}

  try {
    const client = getSupabase();
    const { data: sbCustomers, error } = await client.from('customers').select('*');
    if (!error && Array.isArray(sbCustomers)) {
      return sbCustomers;
    }
  } catch (e) {}

  return [];
}

export async function toggleCustomerBlacklist(phone: string): Promise<any> {
  try {
    const res = await fetch(`/api/admin/customers/${encodeURIComponent(phone)}/toggle-blacklist`, {
      method: 'PUT',
      headers: getAdminAuthHeaders(),
      credentials: 'include'
    });
    if (res.ok) {
      return await safeJson(res);
    }
  } catch (e) {}

  try {
    const client = getSupabase();
    const { data: found } = await client.from('customers').select('*').eq('phone', phone).maybeSingle();
    if (found) {
      const newStatus = !found.is_blacklisted;
      await client.from('customers').update({ is_blacklisted: newStatus }).eq('phone', phone);
      return { ...found, is_blacklisted: newStatus };
    }
  } catch (e) {}

  return null;
}

// --- Promo Codes & Discounts API ---
export async function fetchAdminPromos(): Promise<any[]> {
  try {
    const res = await fetch('/api/admin/promos', {
      headers: getAdminAuthHeaders(),
      credentials: 'include'
    });
    if (res.ok) {
      const data = await safeJson(res);
      if (Array.isArray(data)) return data;
    }
  } catch (e) {}

  try {
    const client = getSupabase();
    const { data: settingsData } = await client
      .from('store_settings')
      .select('promo_codes')
      .eq('id', 'promos')
      .maybeSingle();

    if (settingsData && Array.isArray(settingsData.promo_codes)) {
      return settingsData.promo_codes;
    }
  } catch (e) {}

  try {
    const local = localStorage.getItem('matilda_promos');
    if (local) {
      const parsed = JSON.parse(local);
      if (Array.isArray(parsed)) return parsed;
    }
  } catch (e) {}

  return [
    {
      code: 'WELCOME10',
      discount_type: 'percentage',
      discount_percentage: 10,
      target_type: 'global',
      is_active: true
    }
  ];
}

export async function saveAdminPromos(promos: any[]): Promise<boolean> {
  try {
    await fetch('/api/admin/promos', {
      method: 'PUT',
      headers: getAdminAuthHeaders(),
      credentials: 'include',
      body: JSON.stringify({ promos })
    });
  } catch (e) {}

  try {
    const client = getSupabase();
    await client.from('store_settings').upsert({
      id: 'promos',
      promo_codes: promos,
      updated_at: new Date().toISOString()
    }, { onConflict: 'id' });
  } catch (e) {}

  try {
    localStorage.setItem('matilda_promos', JSON.stringify(promos));
  } catch (e) {}

  broadcastSync({ type: 'PROMOS_UPDATED', timestamp: Date.now() });
  return true;
}

export const deleteOrderRecord = deleteAdminOrder;
