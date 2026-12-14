import { createClient, SupabaseClient } from '@supabase/supabase-js';
import { cachedQuery, CACHE_TTL, invalidateQueryCache } from './queryCache';
import { compressImageToWebP } from './imageOptimizer';

/** Explicit column projections to eliminate select('*') over-fetching across the frontend */
export const SUPABASE_COLUMNS = {
  PRODUCT:
    'id, name, slug, price, original_price, description, category, collection, image_url, additional_images, variants, tags, stock_count, is_featured, created_at, updated_at',
  CATEGORY: 'id, name, slug, description, display_order',
  ORDER_ADMIN:
    'id, order_number, customer_name, phone, address, items, total_amount, subtotal, discount_amount, shipping_fee, payment_method, utr_number, screenshot_url, status, courier_name, tracking_number, rejection_reason, promo_code, created_at, updated_at',
  ORDER_DETAIL:
    'id, order_number, customer_name, phone, address, items, total_amount, payment_method, utr_number, status, courier_name, tracking_number, rejection_reason, created_at, updated_at',
  CUSTOMER: 'phone, name, email, order_count, total_spent, is_blacklisted, last_order_at',
  STORE_SALE: 'id, key, value, sale_active, sale_title, sale_discount_type, sale_discount_amount',
  STORE_PROMOS: 'id, key, promo_codes, value, updated_at',
} as const;

// Environment variable reader safe for Vite, Node, and Vercel runtimes
function getEnv(key: string): string {
  try {
    if (typeof import.meta !== 'undefined' && import.meta.env && import.meta.env[key]) {
      return String(import.meta.env[key]).trim();
    }
  } catch (e) {}
  try {
    if (typeof process !== 'undefined' && process.env && process.env[key]) {
      return String(process.env[key]).trim();
    }
  } catch (e) {}
  return '';
}

const LEGACY_HOSTS = ['wagfmihahpdgoqgghpzf.supabase.co', 'utcumpugoogwsgafotlh.supabase.co'];
const LIVE_SUPABASE_URL = 'https://fhilzdbfjbsaljlzfjvj.supabase.co';
const LIVE_SUPABASE_KEY = 'sb_publishable_8d6hPDm3qAXEvt4FgmW1uA_ANafGK1P';

const rawEnvUrl = getEnv('VITE_SUPABASE_URL') || getEnv('SUPABASE_URL');
const isLegacyHost = !rawEnvUrl || LEGACY_HOSTS.some((host) => rawEnvUrl.includes(host));

export const SUPABASE_URL = isLegacyHost ? LIVE_SUPABASE_URL : rawEnvUrl;

const rawEnvKey =
  getEnv('VITE_SUPABASE_ANON_KEY') ||
  getEnv('SUPABASE_ANON_KEY') ||
  getEnv('SUPABASE_SERVICE_ROLE_KEY');

export const SUPABASE_ANON_KEY = (isLegacyHost || !rawEnvKey) ? LIVE_SUPABASE_KEY : rawEnvKey;

// Automatically purge stale browser caches when switching to a different Supabase project
if (typeof window !== 'undefined' && typeof localStorage !== 'undefined') {
  try {
    const ACTIVE_PROJECT_KEY = 'matilda_active_supabase_url';
    const prevProjectUrl = localStorage.getItem(ACTIVE_PROJECT_KEY);
    if (prevProjectUrl !== SUPABASE_URL) {
      const staleCacheKeys = [
        'matilda_products',
        'matilda_categories',
        'matilda_local_orders',
        'matilda_deleted_products',
        'matilda_deleted_orders',
        'matilda_deleted_categories',
        'matilda_store_settings',
        'matilda_promos',
        'matilda_promos_initialized'
      ];
      staleCacheKeys.forEach((k) => {
        try { localStorage.removeItem(k); } catch {}
      });
      localStorage.setItem(ACTIVE_PROJECT_KEY, SUPABASE_URL);
    }
  } catch {}
}

let supabaseInstance: SupabaseClient | null = null;

export function getSupabase(): SupabaseClient {
  if (!supabaseInstance) {
    supabaseInstance = createClient(SUPABASE_URL, SUPABASE_ANON_KEY, {
      auth: {
        persistSession: true,
        autoRefreshToken: true
      }
    });
  }
  return supabaseInstance;
}

export const supabase = getSupabase();

// --- Product Mapping Helpers between Supabase Schema and App Model ---
export function productToSupabaseRow(p: any) {
  if (!p) return null;
  const additional = {
    lifestyleImage: p.lifestyleImage || p.hover_image || p.hover_image_url || p.mainImage || '',
    galleryImages: Array.isArray(p.galleryImages) ? p.galleryImages : [],
    imageFit: p.imageFit || 'cover',
    hasVictorianFrame: !!p.hasVictorianFrame,
    material: p.material || ''
  };

  const totalVariantStock = Array.isArray(p.variants) 
    ? p.variants.reduce((sum: number, v: any) => sum + (typeof v.stock === 'number' ? v.stock : (v.inStock ? 10 : 0)), 0)
    : 0;

  const stock_count = (p.stock_count !== undefined && p.stock_count !== null && Number(p.stock_count) >= 0)
    ? Number(p.stock_count)
    : (totalVariantStock || 10);

  const rawTitle = p.title || p.name || 'Studio Piece';
  const slug = p.slug || rawTitle.toLowerCase().replace(/[^a-z0-9]/g, '-') || p.id;

  return {
    id: p.id,
    name: rawTitle,
    slug: slug,
    price: Number(p.price || 0),
    original_price: p.original_price ? Number(p.original_price) : null,
    description: p.description || '',
    category: p.category || 'general',
    collection: p.collection || 'women',
    image_url: p.mainImage || p.image || p.image_url || '',
    additional_images: additional,
    variants: Array.isArray(p.variants) && p.variants.length > 0 ? p.variants : [{ id: 'v1', name: 'One Size', inStock: stock_count > 0, stock: stock_count }],
    tags: Array.isArray(p.details) ? p.details : (Array.isArray(p.tags) ? p.tags : []),
    stock_count: stock_count,
    is_featured: !!(p.isFeatured ?? p.is_featured),
    is_new_arrival: !!p.is_new_arrival,
    is_best_seller: !!p.is_best_seller,
    created_at: p.created_at || new Date().toISOString(),
    updated_at: new Date().toISOString()
  };
}

export function supabaseRowToProduct(row: any) {
  if (!row) return null;
  const addObj = (row.additional_images && typeof row.additional_images === 'object' && !Array.isArray(row.additional_images))
    ? row.additional_images
    : {};

  const addArr = Array.isArray(row.additional_images) ? row.additional_images : [];

  const rawVariants = Array.isArray(row.variants) && row.variants.length > 0 
    ? row.variants 
    : [{ id: 'v1', name: 'One Size', inStock: Number(row.stock_count || 0) > 0, stock: Number(row.stock_count || 0) }];

  const variants = rawVariants.map((v: any, idx: number) => {
    const stock = typeof v.stock === 'number'
      ? v.stock
      : (v.stock !== undefined ? Number(v.stock) || 0 : (v.inStock === false ? 0 : 10));
    return {
      id: v.id || `v_${idx + 1}`,
      name: v.name || v.size || 'One Size',
      stock,
      inStock: typeof v.inStock === 'boolean' ? (stock > 0 && v.inStock) : stock > 0
    };
  });

  const totalVariantStock = variants.reduce((sum: number, v: any) => sum + (v.stock || 0), 0);
  const stock_count = (row.stock_count !== undefined && row.stock_count !== null && Number(row.stock_count) >= 0)
    ? Number(row.stock_count)
    : totalVariantStock;

  const cleanUrl = (url: any) =>
    typeof url === 'string' && !url.includes('wagfmihahpdgoqgghpzf.supabase.co') ? url : '';

  const rawGallery = addObj.galleryImages || (addArr.length > 1 ? addArr.slice(1) : addArr) || (Array.isArray(row.galleryImages) ? row.galleryImages : []);
  const safeGallery = Array.isArray(rawGallery) ? rawGallery.filter((u: any) => typeof u === 'string' && u && !u.includes('wagfmihahpdgoqgghpzf.supabase.co')) : [];

  return {
    id: row.id,
    slug: row.slug || row.id,
    title: row.name || row.title || 'Studio Piece',
    collection: row.collection || 'women',
    category: row.category || 'general',
    price: Number(row.price || 0),
    original_price: row.original_price ? Number(row.original_price) : undefined,
    stock_count,
    description: row.description || '',
    details: Array.isArray(row.tags) ? row.tags : (Array.isArray(row.details) ? row.details : []),
    mainImage: cleanUrl(row.image_url || row.mainImage || row.image),
    lifestyleImage: cleanUrl(addObj.lifestyleImage || (addArr.length > 0 ? addArr[0] : '') || row.image_url || row.mainImage),
    galleryImages: safeGallery,
    imageFit: addObj.imageFit || row.imageFit || 'cover',
    hasVictorianFrame: addObj.hasVictorianFrame ?? !!row.hasVictorianFrame,
    material: addObj.material || row.material || '',
    variants,
    isFeatured: !!(row.is_featured ?? row.isFeatured),
    created_at: row.created_at,
    updated_at: row.updated_at
  };
}

// Local storage key for offline resilient orders
const LOCAL_STORAGE_KEY = 'matilda_local_orders';

export interface OrderRecord {
  id: string;
  order_number: string;
  customer_name: string;
  phone: string;
  address: string;
  pincode?: string;
  items: any;
  total_amount: number;
  utr_number: string;
  screenshot_url?: string;
  payment_screenshot?: string;
  status: 'pending' | 'paid' | 'shipped' | 'delivered' | 'rejected' | 'cancelled';
  courier_name?: string;
  tracking_number?: string;
  rejection_reason?: string;
  created_at: string;
  updated_at?: string;
  synced?: boolean;
}

// 1. Submit Order (Authoritative Backend API -> Network-only Offline Fallback)
export async function submitOrder(
  orderData: Partial<OrderRecord>,
  file?: File | null
): Promise<{ success: boolean; orderNumber: string; totalAmount?: number; source: string }> {
  const orderNumber = orderData.order_number || `MT-${Math.floor(1000 + Math.random() * 9000)}`;

  const rawUtr = String(orderData.utr_number || '').trim();
  const isCodOrder =
    rawUtr.toUpperCase().includes('COD') ||
    rawUtr.toLowerCase().includes('cash on delivery') ||
    (typeof orderData.items === 'object' && (orderData.items as any)?.payment_method === 'cod');

  const extractedPinMatch = String(orderData.address || '').match(/\b(\d{6})\b/);
  const cleanPincode = String(orderData.pincode || (extractedPinMatch ? extractedPinMatch[1] : '')).replace(/\D/g, '').slice(0, 6);
  const promoCode =
    typeof orderData.items === 'object' && !Array.isArray(orderData.items)
      ? (orderData.items as any)?.promo?.code || ''
      : '';

  const fullOrder: OrderRecord = {
    id: orderData.id || `ord-${Date.now()}-${Math.floor(Math.random() * 1000)}`,
    order_number: orderNumber,
    customer_name: orderData.customer_name || 'Valued Customer',
    phone: orderData.phone || '',
    address: orderData.address || '',
    pincode: cleanPincode,
    items: orderData.items || [],
    total_amount: Number(orderData.total_amount) || 0,
    utr_number: orderData.utr_number || (isCodOrder ? 'COD - Cash on Delivery' : 'COD'),
    screenshot_url: orderData.screenshot_url || '',
    payment_screenshot: orderData.payment_screenshot || '',
    status: 'pending',
    created_at: orderData.created_at || new Date().toISOString(),
    synced: false
  };

  // Attempt 1: Call Authoritative Backend API (/api/checkout)
  try {
    const formData = new FormData();
    formData.append('name', fullOrder.customer_name);
    formData.append('phone', fullOrder.phone);
    formData.append('address', fullOrder.address);
    if (cleanPincode) formData.append('pincode', cleanPincode);
    if (promoCode) formData.append('promo_code', String(promoCode));
    formData.append('total', String(fullOrder.total_amount));
    formData.append('utr', fullOrder.utr_number);
    formData.append('payment_method', isCodOrder ? 'cod' : 'upi');
    formData.append('order_number', fullOrder.order_number);
    formData.append('items', typeof fullOrder.items === 'string' ? fullOrder.items : JSON.stringify(fullOrder.items));
    if (file) {
      formData.append('screenshot', file);
    } else if (fullOrder.screenshot_url) {
      formData.append('screenshot_url', fullOrder.screenshot_url);
    }

    const res = await fetch('/api/checkout', {
      method: 'POST',
      body: formData
    });

    if (res.ok) {
      const data = await res.json();
      const returnedNumber = data.orderNumber || orderNumber;
      const authoritativeAmount = typeof data.totalAmount === 'number' ? data.totalAmount : fullOrder.total_amount;
      saveOrderToLocalStorage({
        ...fullOrder,
        order_number: returnedNumber,
        total_amount: authoritativeAmount,
        synced: true
      });
      return { success: true, orderNumber: returnedNumber, totalAmount: authoritativeAmount, source: 'backend-api' };
    }

    // Any HTTP 4xx/5xx from backend (stock out, invalid phone/UTR, amount limit) must abort cleanly
    const errJson = await res.json().catch(() => null);
    const serverErr: any = new Error(errJson?.error || `Unable to complete checkout (HTTP ${res.status}).`);
    serverErr.isServerRejection = true;
    throw serverErr;
  } catch (apiErr: any) {
    if (apiErr?.isServerRejection) {
      throw apiErr;
    }
    console.warn("Backend API checkout network notice (attempting direct Supabase fallback):", apiErr);
  }

  // Attempt 2: Network-offline fallback -> Direct Supabase Database insert
  try {
    const client = getSupabase();
    let uploadedScreenshotUrl = fullOrder.screenshot_url;

    if (file) {
      try {
        const optimizedFile = await compressImageToWebP(file, 1200, 0.78);
        const fileExt = optimizedFile.name.split('.').pop() || 'webp';
        const fileName = `order_${orderNumber}_${Date.now()}.${fileExt}`;
        const { data: uploadData, error: uploadErr } = await client.storage
          .from('product-images')
          .upload(`proofs/${fileName}`, optimizedFile, {
            contentType: optimizedFile.type || 'image/webp',
            cacheControl: '31536000',
            upsert: true,
          });

        if (!uploadErr && uploadData?.path) {
          const { data: pubData } = client.storage.from('product-images').getPublicUrl(`proofs/${fileName}`);
          if (pubData?.publicUrl) {
            uploadedScreenshotUrl = pubData.publicUrl;
          }
        }
      } catch (uploadNotice) {
        console.warn("Direct screenshot upload notice:", uploadNotice);
      }
    }

    const cleanScreenshotUrl = (uploadedScreenshotUrl && !uploadedScreenshotUrl.startsWith('data:'))
      ? uploadedScreenshotUrl
      : ((fullOrder.screenshot_url && !fullOrder.screenshot_url.startsWith('data:')) ? fullOrder.screenshot_url : '');

    const supabasePayload = {
      id: fullOrder.id,
      order_number: fullOrder.order_number,
      customer_name: fullOrder.customer_name,
      phone: fullOrder.phone,
      address: fullOrder.address,
      items: typeof fullOrder.items === 'string' ? JSON.parse(fullOrder.items) : fullOrder.items,
      total_amount: fullOrder.total_amount,
      utr_number: fullOrder.utr_number,
      screenshot_url: cleanScreenshotUrl,
      payment_screenshot: cleanScreenshotUrl,
      status: 'pending',
      created_at: fullOrder.created_at,
      synced: true
    };

    const { error: insertErr } = await client
      .from('orders')
      .upsert(supabasePayload, { onConflict: 'order_number' });

    if (!insertErr) {
      saveOrderToLocalStorage({ ...fullOrder, synced: true });
      return { success: true, orderNumber, totalAmount: fullOrder.total_amount, source: 'supabase-direct' };
    }
    console.warn("Supabase direct insert notice:", insertErr.message);
  } catch (sbErr) {
    console.warn("Supabase direct order insert exception:", sbErr);
  }

  // Only reach local-backup when both server and direct Supabase were unreachable due to network
  saveOrderToLocalStorage(fullOrder);
  return { success: true, orderNumber, totalAmount: fullOrder.total_amount, source: 'local-backup' };
}

// 2. Local Storage Handlers
export function getLocalOrders(): OrderRecord[] {
  try {
    const raw = localStorage.getItem(LOCAL_STORAGE_KEY);
    if (raw) {
      const parsed = JSON.parse(raw);
      if (Array.isArray(parsed)) return parsed;
    }
  } catch (e) {}
  return [];
}

export function saveOrderToLocalStorage(order: OrderRecord) {
  try {
    const orders = getLocalOrders();
    const existingIndex = orders.findIndex(o => o.order_number === order.order_number || o.id === order.id);
    if (existingIndex >= 0) {
      orders[existingIndex] = { ...orders[existingIndex], ...order };
    } else {
      orders.unshift(order);
    }
    localStorage.setItem(LOCAL_STORAGE_KEY, JSON.stringify(orders));
  } catch (e) {
    console.warn("LocalStorage save error:", e);
  }
}

export function markOrderSyncedInLocalStorage(orderNumber: string) {
  try {
    const orders = getLocalOrders();
    const updated = orders.map(o => {
      if (o.order_number === orderNumber || o.id === orderNumber) {
        return { ...o, synced: true };
      }
      return o;
    });
    localStorage.setItem(LOCAL_STORAGE_KEY, JSON.stringify(updated));
  } catch (e) {}
}

// 3. Auto-Sync Worker: Pushes unsynced orders to server & Supabase
export async function syncUnsyncedOrders(): Promise<{ syncedCount: number; total: number }> {
  const localOrders = getLocalOrders();
  const unsynced = localOrders.filter(o => !o.synced);
  if (unsynced.length === 0) return { syncedCount: 0, total: localOrders.length };

  let syncedCount = 0;

  try {
    const res = await fetch('/api/orders/sync', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ orders: unsynced })
    });

    if (res.ok) {
      const data = await res.json();
      syncedCount = data.syncedCount || unsynced.length;
      unsynced.forEach(o => markOrderSyncedInLocalStorage(o.order_number));
    }
  } catch (err) {
    console.warn("Auto-sync API notice:", err);
  }

  // Also push directly to Supabase if available
  try {
    const client = getSupabase();
    for (const order of unsynced) {
      const { error } = await client.from('orders').upsert({
        ...order,
        synced: true
      }, { onConflict: 'order_number' });
      if (!error) {
        markOrderSyncedInLocalStorage(order.order_number);
        syncedCount++;
      }
    }
  } catch (e) {}

  return { syncedCount, total: localOrders.length };
}

// 4. Query Order Details across Backend API, Supabase, and LocalStorage (deduplicated & cached)
export async function getOrderDetails(orderNumber: string, forceFresh = false): Promise<OrderRecord | null> {
  if (!orderNumber) return null;
  const normalizedKey = String(orderNumber).trim().toUpperCase();

  return cachedQuery<OrderRecord | null>(
    `order_detail:${normalizedKey}`,
    async () => {
      // 1. Try Backend API
      try {
        const res = await fetch(`/api/orders/details?order=${encodeURIComponent(orderNumber)}`);
        if (res.ok) {
          return await res.json();
        }
      } catch (e) {}

      // 2. Try Supabase direct query with explicit column selection
      try {
        const safeOrderNum = String(orderNumber).replace(/[^a-zA-Z0-9_-]/g, '');
        if (safeOrderNum) {
          const client = getSupabase();
          const { data, error } = await client
            .from('orders')
            .select(SUPABASE_COLUMNS.ORDER_DETAIL)
            .or(`order_number.eq.${safeOrderNum},id.eq.${safeOrderNum}`)
            .limit(1)
            .maybeSingle();

          if (!error && data) {
            return data as OrderRecord;
          }
        }
      } catch (e) {}

      // 3. Try LocalStorage
      const local = getLocalOrders();
      const found = local.find(o => o.order_number === orderNumber || o.id === orderNumber);
      if (found) return found;

      return null;
    },
    { staleTime: CACHE_TTL.ORDER_DETAIL_MS, forceFresh }
  );
}

export function invalidateOrderDetailsCache(orderNumber?: string) {
  invalidateQueryCache(orderNumber ? `order_detail:${String(orderNumber).trim().toUpperCase()}` : 'order_detail:');
}
