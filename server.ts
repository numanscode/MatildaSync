import "dotenv/config";
import express from "express";
import path from "path";
import multer from "multer";
import cookieParser from "cookie-parser";
import jwt from "jsonwebtoken";
import { randomBytes, createHash, timingSafeEqual } from "crypto";
import fs from "fs";
import { createClient, SupabaseClient } from "@supabase/supabase-js";

// Explicitly load .env file if present in root (and prefer explicit .env ADMIN_PASSWORD over legacy OS overrides)
let dotenvAdminPassword = '';
try {
  const envPath = path.join(process.cwd(), '.env');
  if (fs.existsSync(envPath)) {
    const envContent = fs.readFileSync(envPath, 'utf8');
    envContent.split('\n').forEach(line => {
      const match = line.match(/^\s*([\w.-]+)\s*=\s*(.*)?\s*$/);
      if (match) {
        const key = match[1];
        let val = match[2] || '';
        if (val.startsWith('"') && val.endsWith('"')) val = val.slice(1, -1);
        if (val.startsWith("'") && val.endsWith("'")) val = val.slice(1, -1);
        const trimmedVal = val.trim();
        if (key === 'ADMIN_PASSWORD' && trimmedVal) {
          dotenvAdminPassword = trimmedVal;
        }
        if (key && !process.env[key]) {
          process.env[key] = trimmedVal;
        }
      }
    });
  }
} catch (e) {
  // ignore
}

const app = express();
app.disable("x-powered-by");
app.set("trust proxy", 1);
const PORT = 3000;

// Security headers
app.use((req, res, next) => {
  res.setHeader("X-Content-Type-Options", "nosniff");
  res.setHeader("X-Frame-Options", "SAMEORIGIN");
  res.setHeader("Referrer-Policy", "strict-origin-when-cross-origin");
  next();
});

app.use(express.json({ limit: '15mb' }));
app.use(express.urlencoded({ extended: true, limit: '15mb' }));
app.use(cookieParser());

// Explicit Body-Parser Error Handler to prevent raw HTML responses on large/invalid JSON payloads
app.use((err: any, req: express.Request, res: express.Response, next: express.NextFunction) => {
  if (err && (err.type === 'entity.too.large' || err.status === 400 || err.statusCode === 400)) {
    return res.status(400).json({ error: "Request payload or screenshot is too large. Please select a smaller screenshot image or reduce items." });
  }
  next(err);
});

// Normalize Vercel serverless function req.url if running on Vercel where /api prefix is stripped by Vercel
app.use((req, res, next) => {
  if (process.env.VERCEL && req.url && !req.url.startsWith('/api')) {
    req.url = '/api' + (req.url.startsWith('/') ? req.url : '/' + req.url);
  }
  next();
});

// Database Engine: Supabase Cloud Database + durable local disk and in-memory persistence

const LEGACY_ADMIN_PASSWORDS = new Set([
  'mango11',
  'datmat1',
  'your_admin_password',
  'my_admin_password',
  'changeme'
]);

function normalizeAdminSecret(val?: string | null): string {
  if (!val) return '';
  return val.trim().replace(/^["']|["']$/g, '');
}

function isUsableAdminSecret(val?: string | null): string {
  const cleaned = normalizeAdminSecret(val);
  if (!cleaned) return '';
  if (LEGACY_ADMIN_PASSWORDS.has(cleaned.toLowerCase())) return '';
  return cleaned;
}

// Dynamic Admin Password resolution
function getAdminPassword(): string {
  // Prefer explicit non-legacy .env ADMIN_PASSWORD when container OS injects an old secret
  const fromDotenv = isUsableAdminSecret(dotenvAdminPassword);
  if (fromDotenv) {
    return fromDotenv;
  }

  const candidates = [
    process.env.ADMIN_PASSWORD,
    process.env.VITE_ADMIN_PASSWORD,
    process.env.ADMIN_PASS,
    process.env.ADMIN_SECRET,
    process.env.ADMIN_ACCESS_CODE,
    process.env.ADMIN_CODE,
  ];

  for (const candidate of candidates) {
    const usable = isUsableAdminSecret(candidate);
    if (usable) {
      return usable;
    }
  }

  return "DUHAADMIN";
}

function hasCustomAdminPassword(): boolean {
  return getAdminPassword() !== "DUHAADMIN";
}

const ADMIN_JWT_SECRET =
  process.env.ADMIN_JWT_SECRET ||
  createHash('sha256').update(`${getAdminPassword()}:matilda-studio-jwt-v1`).digest('hex');
const MAX_ORDER_AMOUNT = 2000;

// Basic IP login rate limiter (10 attempts per 15 min)
const loginAttempts = new Map<string, { count: number; resetAt: number }>();
function checkLoginRateLimit(ip: string): boolean {
  const now = Date.now();
  const entry = loginAttempts.get(ip);
  if (!entry || now > entry.resetAt) {
    loginAttempts.set(ip, { count: 1, resetAt: now + 15 * 60 * 1000 });
    return true;
  }
  if (entry.count >= 10) return false;
  entry.count += 1;
  return true;
}

// High-Performance In-Memory Settings Cache (kept invalidated on writes)
let cachedSettings: Record<string, any> | null = null;
let settingsCacheExpiry = 0;
let lastCategoriesFetchTime = 0;
let lastPromosFetchTime = 0;
let lastAdminOrdersFetchTime = 0;
let lastAdminCustomersFetchTime = 0;
const STATIC_CACHE_TTL_MS = 5 * 60 * 1000; // 5 minutes for static/semi-static data
const ADMIN_LIST_CACHE_TTL_MS = 60 * 1000; // 60 seconds for admin lists (invalidated on writes)

/** Explicit column projections to eliminate select('*') over-fetching */
const SERVER_COLUMNS = {
  PRODUCT:
    'id, name, slug, price, original_price, description, category, collection, image_url, additional_images, variants, tags, stock_count, is_featured, created_at, updated_at',
  PRODUCT_STOCK: 'id, variants, stock_count',
  CATEGORY: 'id, name, slug, description, display_order',
  ORDER_ADMIN:
    'id, order_number, customer_name, phone, address, items, total_amount, subtotal, discount_amount, shipping_fee, payment_method, utr_number, screenshot_url, status, courier_name, tracking_number, rejection_reason, promo_code, created_at, updated_at',
  ORDER_LOOKUP:
    'id, order_number, customer_name, phone, address, items, total_amount, payment_method, utr_number, status, courier_name, tracking_number, rejection_reason, created_at, updated_at',
  ORDER_CUSTOMER_AGG: 'id, order_number, phone, customer_name, total_amount, created_at',
  CUSTOMER: 'phone, name, email, order_count, total_spent, is_blacklisted, last_order_at',
  STORE_SALE: 'id, key, value, sale_active, sale_title, sale_discount_type, sale_discount_amount',
  STORE_PROMOS: 'id, key, promo_codes, value, updated_at',
} as const;

const upload = multer({ storage: multer.memoryStorage(), limits: { fileSize: 8 * 1024 * 1024 } });

// --- Strict Admin Auth Middleware (JWT verification only) ---
const adminAuth = (req: express.Request, res: express.Response, next: express.NextFunction) => {
  let token = req.cookies?.admin_session;
  const authHeader = req.headers.authorization;
  if (authHeader && authHeader.startsWith('Bearer ')) {
    token = authHeader.slice(7).trim();
  }

  if (!token) {
    return res.status(401).json({ error: "Unauthorized" });
  }

  try {
    const decoded = jwt.verify(token, ADMIN_JWT_SECRET) as { admin?: boolean };
    if (!decoded || !decoded.admin) {
      return res.status(401).json({ error: "Unauthorized" });
    }
    return next();
  } catch (e) {
    return res.status(401).json({ error: "Invalid or expired session token" });
  }
};

// --- Persistent Orders & Supabase Architecture ---
const ORDERS_STORAGE_PATHS = [
  path.join(process.cwd(), 'data', 'orders.json'),
  path.join('/tmp', 'matilda_orders.json')
];

const DELETED_ORDERS_STORAGE_PATHS = [
  path.join(process.cwd(), 'data', 'deleted_orders.json'),
  path.join('/tmp', 'matilda_deleted_orders.json')
];

function loadPersistedDeletedOrders(): Set<string> {
  for (const fp of DELETED_ORDERS_STORAGE_PATHS) {
    try {
      if (fs.existsSync(fp)) {
        const parsed = JSON.parse(fs.readFileSync(fp, 'utf-8'));
        if (Array.isArray(parsed)) return new Set(parsed.map((x: any) => String(x)));
      }
    } catch (e) {}
  }
  return new Set();
}

function persistDeletedOrdersToDisk(set: Set<string>) {
  for (const fp of DELETED_ORDERS_STORAGE_PATHS) {
    try {
      const dir = path.dirname(fp);
      if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true });
      fs.writeFileSync(fp, JSON.stringify(Array.from(set), null, 2), 'utf-8');
    } catch (e) {}
  }
}

const deletedOrderIds = loadPersistedDeletedOrders();

function isOrderDeleted(o: any): boolean {
  if (!o) return true;
  const oid = String(o.id || '').trim();
  const oNum = String(o.order_number || '').trim();
  return (oid !== '' && deletedOrderIds.has(oid)) || (oNum !== '' && deletedOrderIds.has(oNum));
}

function loadPersistedOrders(): any[] {
  for (const fp of ORDERS_STORAGE_PATHS) {
    try {
      if (fs.existsSync(fp)) {
        const raw = fs.readFileSync(fp, 'utf-8');
        const list = JSON.parse(raw);
        if (Array.isArray(list)) return list.filter(o => !isOrderDeleted(o));
      }
    } catch (e) {}
  }
  return [];
}

function persistOrdersToDisk(orders: any[]) {
  for (const fp of ORDERS_STORAGE_PATHS) {
    try {
      const dir = path.dirname(fp);
      if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true });
      fs.writeFileSync(fp, JSON.stringify(orders, null, 2), 'utf-8');
    } catch (e) {}
  }
}

// In-Memory Order Store hydrated strictly from live Supabase database
let inMemoryOrders: any[] = [];

// --- Persistent Customers Blacklist Registry ---
const CUSTOMERS_STORAGE_PATHS = [
  path.join(process.cwd(), 'data', 'customers.json'),
  path.join('/tmp', 'matilda_customers.json')
];

function loadPersistedCustomers(): any[] {
  for (const fp of CUSTOMERS_STORAGE_PATHS) {
    try {
      if (fs.existsSync(fp)) {
        const parsed = JSON.parse(fs.readFileSync(fp, 'utf-8'));
        if (Array.isArray(parsed)) return parsed;
      }
    } catch (e) {}
  }
  return [];
}

function persistCustomersToDisk(customers: any[]) {
  for (const fp of CUSTOMERS_STORAGE_PATHS) {
    try {
      const dir = path.dirname(fp);
      if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true });
      fs.writeFileSync(fp, JSON.stringify(customers, null, 2), 'utf-8');
    } catch (e) {}
  }
}

let inMemoryCustomers: any[] = [];

// --- Persistent Settings & Multi-Tier Storage ---
const SETTINGS_STORAGE_PATHS = [
  path.join(process.cwd(), 'data', 'settings.json'),
  path.join('/tmp', 'matilda_settings.json')
];

function getDefaultSettings(): Record<string, any> {
  return {
    store_name: "matilda.",
    announcement: "Free shipping on all prepaid orders",
    currency: "₹",
    sale_active: false,
    sale_text: "END OF SEASON SALE: UP TO 50% OFF",
    sale_discount_percent: 0,
    sale_type: "percentage",
    sale_discount_amount: 0
  };
}

function normalizeSettingsObject(raw: Record<string, any>): Record<string, any> {
  const merged: Record<string, any> = { ...getDefaultSettings(), ...raw };
  delete merged['null'];
  delete merged['undefined'];
  const saleActiveRaw = merged.sale_active;
  merged.sale_active = saleActiveRaw === true || saleActiveRaw === 'true';
  merged.sale_text = String(merged.sale_text ?? merged.sale_title ?? getDefaultSettings().sale_text);
  merged.sale_type = String(merged.sale_type ?? merged.sale_discount_type ?? 'percentage');
  merged.sale_discount_percent = Number(merged.sale_discount_percent ?? 0) || 0;
  merged.sale_discount_amount = Number(merged.sale_discount_amount ?? 0) || 0;
  return merged;
}

function loadPersistedSettings(): Record<string, any> {
  const defaults = getDefaultSettings();
  for (const fp of SETTINGS_STORAGE_PATHS) {
    try {
      if (fs.existsSync(fp)) {
        const raw = fs.readFileSync(fp, 'utf-8');
        const parsed = JSON.parse(raw);
        if (parsed && typeof parsed === 'object') {
          return normalizeSettingsObject(parsed);
        }
      }
    } catch (e) {}
  }
  return defaults;
}

function persistSettingsToDisk(settings: Record<string, any>) {
  for (const fp of SETTINGS_STORAGE_PATHS) {
    try {
      const dir = path.dirname(fp);
      if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true });
      fs.writeFileSync(fp, JSON.stringify(settings, null, 2), 'utf-8');
    } catch (e) {}
  }
}

let inMemorySettings: Record<string, any> = loadPersistedSettings();

// --- Persistent Promos & Multi-Tier Storage ---
const PROMOS_STORAGE_PATHS = [
  path.join(process.cwd(), 'data', 'promos.json'),
  path.join('/tmp', 'matilda_promos.json')
];

const DEFAULT_PROMOS = [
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

function sanitizePromo(p: any) {
  const code = String(p?.code || '').toUpperCase().trim();
  const discount_type = ['percentage', 'fixed', 'bogo'].includes(String(p?.discount_type || '').toLowerCase())
    ? String(p.discount_type).toLowerCase()
    : 'percentage';
  return {
    code,
    discount_type,
    discount_percentage: Math.max(0, Math.min(100, Number(p?.discount_percentage ?? 0) || 0)),
    discount_amount: Math.max(0, Number(p?.discount_amount ?? 0) || 0),
    bogo_buy: Math.max(1, Number(p?.bogo_buy ?? 1) || 1),
    bogo_get: Math.max(1, Number(p?.bogo_get ?? 1) || 1),
    target_type: p?.target_type === 'specific' ? 'specific' : 'global',
    target_products: Array.isArray(p?.target_products)
      ? p.target_products.map((x: any) => String(x).trim()).filter(Boolean)
      : (typeof p?.target_products === 'string'
        ? p.target_products.split(',').map((x: string) => x.trim()).filter(Boolean)
        : []),
    is_active: p?.is_active !== false
  };
}

let promosInitialized = false;

function loadPersistedPromos(): any[] {
  for (const fp of PROMOS_STORAGE_PATHS) {
    try {
      if (fs.existsSync(fp)) {
        const raw = fs.readFileSync(fp, 'utf-8');
        const parsed = JSON.parse(raw);
        if (Array.isArray(parsed)) {
          promosInitialized = true;
          return parsed.filter((p: any) => p && p.code).map(sanitizePromo);
        }
        if (parsed && typeof parsed === 'object' && Array.isArray(parsed.list)) {
          promosInitialized = Boolean(parsed.initialized ?? true);
          return parsed.list.filter((p: any) => p && p.code).map(sanitizePromo);
        }
      }
    } catch (e) {}
  }
  return promosInitialized ? [] : [...DEFAULT_PROMOS];
}

function persistPromosToDisk(promos: any[]) {
  promosInitialized = true;
  for (const fp of PROMOS_STORAGE_PATHS) {
    try {
      const dir = path.dirname(fp);
      if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true });
      fs.writeFileSync(fp, JSON.stringify(promos, null, 2), 'utf-8');
    } catch (e) {}
  }
}

let inMemoryPromos: any[] = [];

// --- Persistent Categories & Multi-Tier Storage ---
const DEFAULT_CATEGORIES = [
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

const CATEGORIES_STORAGE_PATHS = [
  path.join(process.cwd(), 'data', 'categories.json'),
  path.join('/tmp', 'matilda_categories.json')
];

const CATEGORIES_META_STORAGE_PATHS = [
  path.join(process.cwd(), 'data', 'categories_meta.json'),
  path.join('/tmp', 'matilda_categories_meta.json')
];

interface CategoriesMeta {
  initialized: boolean;
  deleted_slugs: string[];
}

function loadCategoriesMetaFromDisk(): CategoriesMeta {
  for (const fp of CATEGORIES_META_STORAGE_PATHS) {
    try {
      if (fs.existsSync(fp)) {
        const parsed = JSON.parse(fs.readFileSync(fp, 'utf-8'));
        if (parsed && typeof parsed === 'object') {
          return {
            initialized: Boolean(parsed.initialized),
            deleted_slugs: Array.isArray(parsed.deleted_slugs) ? parsed.deleted_slugs : []
          };
        }
      }
    } catch (e) {}
  }
  return { initialized: false, deleted_slugs: [] };
}

function persistCategoriesMetaToDisk(meta: CategoriesMeta) {
  for (const fp of CATEGORIES_META_STORAGE_PATHS) {
    try {
      const dir = path.dirname(fp);
      if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true });
      fs.writeFileSync(fp, JSON.stringify(meta, null, 2), 'utf-8');
    } catch (e) {}
  }
}

let categoriesMeta: CategoriesMeta = loadCategoriesMetaFromDisk();
const deletedCategorySlugs = new Set<string>(categoriesMeta.deleted_slugs);

function loadPersistedCategories(): any[] {
  for (const fp of CATEGORIES_STORAGE_PATHS) {
    try {
      if (fs.existsSync(fp)) {
        const raw = fs.readFileSync(fp, 'utf-8');
        const list = JSON.parse(raw);
        if (Array.isArray(list)) {
          if (list.length > 0 || categoriesMeta.initialized) return list;
        }
      }
    } catch (e) {}
  }
  return categoriesMeta.initialized ? [] : [...DEFAULT_CATEGORIES];
}

function persistCategoriesToDisk(categories: any[]) {
  for (const fp of CATEGORIES_STORAGE_PATHS) {
    try {
      const dir = path.dirname(fp);
      if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true });
      fs.writeFileSync(fp, JSON.stringify(categories, null, 2), 'utf-8');
    } catch (e) {}
  }
}

function isCategoryDeleted(c: any, deletedSet: Set<string> = deletedCategorySlugs): boolean {
  if (!c) return true;
  const slug = String(c.slug || c.name || '').toLowerCase().trim();
  const id = String(c.id || '').toLowerCase().trim();
  return (
    (slug !== '' && (deletedSet.has(slug) || deletedSet.has(`cat-${slug}`))) ||
    (id !== '' && deletedSet.has(id))
  );
}

let inMemoryCategories: any[] = [];

async function saveCategoriesMeta(supabase: SupabaseClient | null, initialized: boolean) {
  categoriesMeta = {
    initialized,
    deleted_slugs: Array.from(deletedCategorySlugs)
  };
  persistCategoriesMetaToDisk(categoriesMeta);
  if (supabase) {
    try {
      await supabase.from('store_settings').upsert({
        id: 'categories_meta',
        key: 'categories_meta',
        value: categoriesMeta,
        updated_at: new Date().toISOString()
      }, { onConflict: 'id' });
    } catch (e) {
      console.warn("Supabase categories_meta upsert notice:", e);
    }
  }
}

async function fetchAuthoritativeCategories(forceFresh = false): Promise<any[]> {
  if (
    !forceFresh &&
    lastCategoriesFetchTime > 0 &&
    Date.now() - lastCategoriesFetchTime < STATIC_CACHE_TTL_MS
  ) {
    return inMemoryCategories.filter(c => !isCategoryDeleted(c));
  }

  const supabase = initServerSupabase();
  if (supabase) {
    try {
      const [catsRes, metaRes] = await Promise.all([
        withTimeoutServer(
          supabase
            .from('categories')
            .select(SERVER_COLUMNS.CATEGORY)
            .order('display_order', { ascending: true })
            .order('created_at', { ascending: true })
            .limit(100),
          2500,
          { data: null, error: { message: 'timeout' } } as any
        ),
        withTimeoutServer(
          supabase.from('store_settings').select('value').eq('id', 'categories_meta').maybeSingle(),
          2500,
          { data: null, error: null } as any
        )
      ]);

      const remoteMetaVal = metaRes?.data?.value;
      if (remoteMetaVal && typeof remoteMetaVal === 'object') {
        if (remoteMetaVal.initialized) categoriesMeta.initialized = true;
        if (Array.isArray(remoteMetaVal.deleted_slugs)) {
          remoteMetaVal.deleted_slugs.forEach((s: string) => deletedCategorySlugs.add(String(s).toLowerCase()));
        }
        categoriesMeta.deleted_slugs = Array.from(deletedCategorySlugs);
        persistCategoriesMetaToDisk(categoriesMeta);
      }

      if (!catsRes.error && Array.isArray(catsRes.data)) {
        lastCategoriesFetchTime = Date.now();
        const filtered = catsRes.data.filter((c: any) => !isCategoryDeleted(c));
        inMemoryCategories = filtered;
        persistCategoriesToDisk(inMemoryCategories);
        return filtered;
      }
    } catch (e) {
      console.warn("Supabase authoritative categories fetch notice:", e);
    }
  }

  return inMemoryCategories.filter(c => !isCategoryDeleted(c));
}

const PRODUCTS_STORAGE_PATHS = [
  path.join(process.cwd(), 'data', 'products.json'),
  path.join(process.cwd(), 'src', 'data', 'products.json'),
  path.join('/tmp', 'matilda_products.json')
];

const DELETED_PRODUCTS_STORAGE_PATHS = [
  path.join(process.cwd(), 'data', 'deleted_products.json'),
  path.join('/tmp', 'matilda_deleted_products.json')
];

function loadPersistedDeletedProducts(): Set<string> {
  for (const fp of DELETED_PRODUCTS_STORAGE_PATHS) {
    try {
      if (fs.existsSync(fp)) {
        const raw = fs.readFileSync(fp, 'utf-8');
        const parsed = JSON.parse(raw);
        if (Array.isArray(parsed)) return new Set(parsed);
      }
    } catch (e) {}
  }
  return new Set();
}

function persistDeletedProductsToDisk(set: Set<string>) {
  for (const fp of DELETED_PRODUCTS_STORAGE_PATHS) {
    try {
      const dir = path.dirname(fp);
      if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true });
      fs.writeFileSync(fp, JSON.stringify(Array.from(set), null, 2), 'utf-8');
    } catch (e) {}
  }
}

const deletedProductIds = loadPersistedDeletedProducts();

function loadDefaultProducts(): any[] {
  for (const fp of PRODUCTS_STORAGE_PATHS) {
    try {
      if (fs.existsSync(fp)) {
        const raw = fs.readFileSync(fp, 'utf-8');
        const data = JSON.parse(raw);
        if (Array.isArray(data) && data.length > 0) {
          return data.map((p: any) => ({
            ...p,
            galleryImages: Array.isArray(p.galleryImages)
              ? p.galleryImages.filter((u: any) => typeof u === 'string' && !u.includes('wagfmihahpdgoqgghpzf.supabase.co'))
              : [],
          }));
        }
      }
    } catch (e) {
      console.warn("Failed loading products from disk path:", fp, e);
    }
  }

  if (typeof __dirname !== 'undefined') {
    try {
      const directPath = path.resolve(__dirname, 'data', 'products.json');
      if (fs.existsSync(directPath)) {
        const data = JSON.parse(fs.readFileSync(directPath, 'utf-8'));
        if (Array.isArray(data) && data.length > 0) return data;
      }
    } catch (e) {}
  }

  return [];
}

function persistProductsToDisk(products: any[]) {
  for (const fp of PRODUCTS_STORAGE_PATHS) {
    try {
      const dir = path.dirname(fp);
      if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true });
      fs.writeFileSync(fp, JSON.stringify(products, null, 2), 'utf-8');
    } catch (e) {}
  }
}

let inMemoryProducts: any[] = [];
let hasLoadedProductsFromSupabase = false;
let lastProductsFetchTime = 0;
const PRODUCTS_CACHE_TTL_MS = 5 * 60 * 1000; // 5-minute high-performance memory cache when populated
const EMPTY_PRODUCTS_CACHE_TTL_MS = 15 * 1000; // 15-second cache when empty so newly added products show immediately

// Supabase Database Engine
const LEGACY_SUPABASE_HOSTS = ['wagfmihahpdgoqgghpzf.supabase.co', 'utcumpugoogwsgafotlh.supabase.co'];
const LIVE_SUPABASE_URL = 'https://fhilzdbfjbsaljlzfjvj.supabase.co';
const LIVE_SUPABASE_KEY = 'sb_publishable_8d6hPDm3qAXEvt4FgmW1uA_ANafGK1P';

const rawServerSupabaseUrl = process.env.SUPABASE_URL || process.env.VITE_SUPABASE_URL || '';
const isLegacyServerHost = !rawServerSupabaseUrl || LEGACY_SUPABASE_HOSTS.some((host) => rawServerSupabaseUrl.includes(host));

const SUPABASE_URL = isLegacyServerHost ? LIVE_SUPABASE_URL : rawServerSupabaseUrl;

const rawServerSupabaseKey =
  process.env.SUPABASE_SERVICE_ROLE_KEY ||
  process.env.SUPABASE_ANON_KEY ||
  process.env.VITE_SUPABASE_ANON_KEY ||
  '';

const SUPABASE_ANON_KEY = (isLegacyServerHost || !rawServerSupabaseKey) ? LIVE_SUPABASE_KEY : rawServerSupabaseKey;

let _serverSupabase: SupabaseClient | null = null;

function productToSupabaseRow(p: any) {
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

function supabaseRowToProduct(row: any) {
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

function withTimeoutServer<T>(promise: PromiseLike<T> | Promise<T> | any, ms = 2500, fallback: T): Promise<T> {
  return Promise.race([
    Promise.resolve(promise),
    new Promise<T>((resolve) => setTimeout(() => resolve(fallback), ms))
  ]);
}

function initServerSupabase(): SupabaseClient | null {
  if (_serverSupabase) return _serverSupabase;
  try {
    if (SUPABASE_URL && SUPABASE_ANON_KEY) {
      _serverSupabase = createClient(SUPABASE_URL, SUPABASE_ANON_KEY, {
        auth: { persistSession: false }
      });
      console.log(`[Supabase Server] Connected to Supabase at: ${SUPABASE_URL}`);
      return _serverSupabase;
    }
  } catch (err) {
    console.error("[Supabase Server] Initialization error:", err);
  }
  return null;
}

// Initial Supabase sync in background (skip un-awaited startup sync on Vercel serverless cold starts)
if (!process.env.VERCEL && !process.env.AWS_LAMBDA_FUNCTION_NAME) {
(async () => {
  try {
    const supabase = initServerSupabase();
    if (supabase) {
      console.log("[Supabase Server] Starting initial background synchronization...");
      
      // 1. Sync orders (explicit columns + bounded limit, strictly authoritative)
      try {
        const { data: sbOrders, error: ordErr } = await withTimeoutServer(
          supabase
            .from('orders')
            .select(SERVER_COLUMNS.ORDER_ADMIN)
            .order('created_at', { ascending: false })
            .limit(100),
          3500,
          { data: null, error: { message: 'timeout' } } as any
        );
        if (!ordErr && Array.isArray(sbOrders)) {
          console.log(`[Supabase Server] Synchronized ${sbOrders.length} orders from Supabase.`);
          inMemoryOrders = sbOrders
            .filter((o: any) => !isOrderDeleted(o))
            .sort((a: any, b: any) => new Date(b.created_at || 0).getTime() - new Date(a.created_at || 0).getTime());
          lastAdminOrdersFetchTime = Date.now();
          persistOrdersToDisk(inMemoryOrders);
        }
      } catch (e) {
        console.warn("[Supabase Server] Orders sync notice:", e);
      }

      // 2. Sync categories
      try {
        const syncedCats = await fetchAuthoritativeCategories(true);
        console.log(`[Supabase Server] Synchronized ${syncedCats.length} categories.`);
      } catch (e) {
        console.warn("[Supabase Server] Categories sync notice:", e);
      }

      // 3. Sync products strictly from Supabase (never auto-seed legacy/dummy catalog)
      try {
        const { data: sbProds, error: prodErr } = await withTimeoutServer(
          supabase
            .from('products')
            .select(SERVER_COLUMNS.PRODUCT)
            .order('created_at', { ascending: false })
            .limit(200),
          3500,
          { data: null, error: { message: 'timeout' } } as any
        );
        if (!prodErr && Array.isArray(sbProds)) {
          const mapped = sbProds.map(supabaseRowToProduct).filter(Boolean);
          console.log(`[Supabase Server] Synchronized ${mapped.length} products from Supabase.`);
          inMemoryProducts = mapped.filter(p => !deletedProductIds.has(p.id) && !deletedProductIds.has(p.slug));
          hasLoadedProductsFromSupabase = true;
          lastProductsFetchTime = Date.now();
          persistProductsToDisk(inMemoryProducts);
        } else if (prodErr) {
          console.warn("[Supabase Server] Products table probe notice:", prodErr.message || prodErr);
        }
      } catch (e) {
        console.warn("[Supabase Server] Products sync notice:", e);
      }
    }
  } catch (e) {
    console.warn("[Supabase Server] Initial sync notice:", e);
  }
})();
}

// --- Dedicated Supabase Storage Utilities ---
async function uploadBufferToSupabaseStorage(buffer: Buffer, fileName: string, mimeType: string, folder = 'catalog'): Promise<string | null> {
  try {
    const supabase = initServerSupabase();
    if (!supabase) return null;
    const storagePath = `${folder}/${fileName}`;
    const { data, error } = await supabase.storage
      .from('product-images')
      .upload(storagePath, buffer, {
        contentType: mimeType || 'image/webp',
        cacheControl: '31536000',
        upsert: true
      });
    if (!error && data?.path) {
      const { data: pubData } = supabase.storage.from('product-images').getPublicUrl(storagePath);
      if (pubData?.publicUrl) {
        return pubData.publicUrl;
      }
    }
    if (error) {
      console.warn(`[Supabase Storage] Upload error to ${storagePath}:`, error.message);
    }
  } catch (err: any) {
    console.warn(`[Supabase Storage] Unexpected error:`, err?.message);
  }
  return null;
}

// Ensure an image (which might be a raw base64 data: string) is converted to a Supabase Storage URL
async function sanitizeAndPersistImageUrl(imageInput: any, folder = 'catalog'): Promise<string> {
  if (!imageInput || typeof imageInput !== 'string') return '';
  const trimmed = imageInput.trim();
  if (!trimmed.startsWith('data:')) {
    // Already an HTTP or clean relative URL
    return trimmed;
  }
  
  // Base64 string detected: Decode binary and upload to Supabase Storage
  try {
    const match = trimmed.match(/^data:([^;]+);base64,(.+)$/);
    if (match) {
      const mimeType = match[1];
      const base64Data = match[2];
      const buffer = Buffer.from(base64Data, 'base64');
      const ext = mimeType.split('/')[1] || 'jpg';
      const fileName = `img-${Date.now()}-${Math.random().toString(36).substring(7)}.${ext}`;
      
      const storageUrl = await uploadBufferToSupabaseStorage(buffer, fileName, mimeType, folder);
      if (storageUrl) {
        return storageUrl;
      }
      
      // Secondary fallback to public/uploads directory
      const uploadsDir = path.join(process.cwd(), 'public', 'uploads');
      if (!fs.existsSync(uploadsDir)) fs.mkdirSync(uploadsDir, { recursive: true });
      fs.writeFileSync(path.join(uploadsDir, fileName), buffer);
      return `/uploads/${fileName}`;
    }
  } catch (e: any) {
    console.warn("Failed to convert base64 image to storage:", e?.message);
  }
  return '';
}

// --- API Routes ---

app.get(["/api/health", "/health"], (req, res) => {
  res.json({ 
    status: "ok",
    supabase_connected: !!_serverSupabase,
    database: "supabase",
    runtime: process.env.VERCEL ? 'vercel' : 'node',
    timestamp: new Date().toISOString()
  });
});

// Diagnostics endpoint to verify Supabase connectivity & schema readiness (admin protected)
app.get(["/api/admin/supabase-status", "/api/supabase/diagnostics", "/api/admin/firebase-status"], adminAuth, async (req, res) => {
  const supabase = initServerSupabase();
  let schemaReady = false;
  let probeError: string | null = null;

  const probeResults: any = {
    connected: false,
    supabase_remote_products: 0,
    products_count: 0,
    orders_count: 0,
    categories_count: 0
  };

  if (supabase) {
    try {
      const [prodRes, ordRes, catRes] = await Promise.all([
        supabase.from('products').select('id', { count: 'exact', head: true }),
        supabase.from('orders').select('id', { count: 'exact', head: true }),
        supabase.from('categories').select('id', { count: 'exact', head: true })
      ]);

      if (prodRes.error) {
        probeError = prodRes.error.message;
      } else {
        schemaReady = true;
        probeResults.connected = true;
        probeResults.supabase_remote_products = prodRes.count ?? 0;
        probeResults.products_count = prodRes.count ?? 0;
        probeResults.orders_count = ordRes.error ? 0 : (ordRes.count ?? 0);
        probeResults.categories_count = catRes.error ? 0 : (catRes.count ?? 0);
      }
    } catch (e: any) {
      probeError = e?.message || "Failed to reach Supabase";
    }
  } else {
    probeError = "Supabase client is not configured.";
  }

  if (probeError) {
    probeResults.supabase_probe_error = probeError;
  }

  res.setHeader('Cache-Control', 'no-cache, no-store, must-revalidate');
  res.json({
    status: schemaReady ? "connected" : "unconfigured",
    database: "supabase",
    supabase_url: SUPABASE_URL,
    has_anon_key: !!SUPABASE_ANON_KEY,
    runtime: process.env.VERCEL ? "vercel" : "node",
    diagnostics: probeResults,
    message: schemaReady
      ? "Supabase is fully configured and operational."
      : `Supabase schema or connection issue: ${probeError || "Please run the schema SQL in Supabase SQL Editor."}`
  });
});

app.get(["/api/config/public", "/api/config"], (req, res) => {
  res.setHeader('Cache-Control', 'no-cache, no-store, must-revalidate');
  res.json({
    supabase: {
      url: SUPABASE_URL,
      anonKey: SUPABASE_ANON_KEY
    },
    upi: {
      upi_id: process.env.UPI_ID || process.env.VITE_UPI_ID || "your-upi-id@okbank",
      payee_name: "Matilda Studio"
    }
  });
});

// Server-side Delhivery Shipping Calculation (authoritative)
function calculateServerShipping(pincode: string, stateOrAddress?: string): number {
  const cleanPin = (pincode || '').replace(/\D/g, '').trim();
  const prefix2 = cleanPin.slice(0, 2);
  const prefix3 = cleanPin.slice(0, 3);
  const stateLower = (stateOrAddress || '').toLowerCase();

  let baseRate = 50;
  if (
    ['190', '191', '192', '193', '194'].includes(prefix3) ||
    stateLower.includes('jammu') ||
    stateLower.includes('kashmir') ||
    stateLower.includes('ladakh')
  ) {
    baseRate = 30;
  } else if (
    ['11', '12', '13', '14', '15', '16', '17', '18'].includes(prefix2) ||
    ['punjab', 'delhi', 'haryana', 'chandigarh', 'himachal pradesh'].some(s => stateLower.includes(s))
  ) {
    baseRate = 50;
  } else if (
    ['20', '21', '22', '23', '24', '25', '26', '27', '28', '30', '31', '32', '33', '34', '38', '39', '45', '46', '47', '48'].includes(prefix2) ||
    ['uttar pradesh', 'uttarakhand', 'rajasthan', 'gujarat', 'madhya pradesh'].some(s => stateLower.includes(s))
  ) {
    baseRate = 60;
  } else if (
    ['40', '41', '42', '43', '44', '70', '71', '72', '80', '81', '82', '83', '84', '85'].includes(prefix2) ||
    ['maharashtra', 'west bengal', 'bihar', 'jharkhand', 'odisha'].some(s => stateLower.includes(s))
  ) {
    baseRate = 65;
  } else if (
    ['50', '51', '52', '53', '54', '55', '56', '57', '58', '59', '60', '61', '62', '63', '64', '65', '66', '67', '68', '69'].includes(prefix2) ||
    ['karnataka', 'tamil nadu', 'telangana', 'andhra pradesh', 'kerala', 'goa'].some(s => stateLower.includes(s))
  ) {
    baseRate = 75;
  } else if (
    ['73', '74', '75', '76', '77', '78', '79'].includes(prefix2) ||
    ['assam', 'meghalaya', 'manipur', 'tripura', 'nagaland', 'arunachal pradesh', 'mizoram', 'sikkim', 'andaman', 'lakshadweep'].some(s => stateLower.includes(s))
  ) {
    baseRate = 90;
  }

  return Math.round(baseRate + 10);
}

// Helper: Adjust stock (deduct when delta < 0, restore when delta > 0)
async function adjustStockForOrderedItems(itemsData: any, sign: -1 | 1) {
  const list = Array.isArray(itemsData) ? itemsData : (itemsData?.list || []);
  if (!Array.isArray(list) || list.length === 0) return;

  for (const item of list) {
    const productId = item.product?.id || item.id;
    if (!productId) continue;

    const variantId = item.selectedVariant?.id || item.selectedVariant?.name;
    const qty = Math.max(1, Math.floor(Number(item.quantity) || 1));

    // 1. In-memory products update
    const memProd = inMemoryProducts.find(p => p.id === productId || p.slug === productId);
    if (memProd && Array.isArray(memProd.variants)) {
      let matched = memProd.variants.find((v: any) => v.id === variantId || v.name === variantId || v.name === item.selectedVariant?.name);
      if (!matched && memProd.variants.length > 0) {
        matched = memProd.variants[0];
      }
      if (matched) {
        const currentStock = typeof matched.stock === 'number' ? matched.stock : (matched.inStock ? 10 : 0);
        matched.stock = Math.max(0, currentStock + sign * qty);
        matched.inStock = matched.stock > 0;
      }
      memProd.stock_count = memProd.variants.reduce((sum: number, v: any) => sum + (typeof v.stock === 'number' ? v.stock : (v.inStock ? 10 : 0)), 0);
    }

    // 2. Supabase update if available
    try {
      const supabase = initServerSupabase();
      if (supabase) {
        const { data: prod } = await supabase
          .from('products')
          .select(SERVER_COLUMNS.PRODUCT_STOCK)
          .eq('id', productId)
          .maybeSingle();
        if (prod) {
          let updatedVariants = Array.isArray(prod.variants) ? [...prod.variants] : [];
          if (updatedVariants.length > 0) {
            let found = false;
            updatedVariants = updatedVariants.map((v: any) => {
              if (v.id === variantId || v.name === variantId || v.name === item.selectedVariant?.name) {
                found = true;
                const st = typeof v.stock === 'number' ? v.stock : (v.inStock ? 10 : 0);
                const newSt = Math.max(0, st + sign * qty);
                return { ...v, stock: newSt, inStock: newSt > 0 };
              }
              return v;
            });
            if (!found && updatedVariants.length > 0) {
              const st = typeof updatedVariants[0].stock === 'number' ? updatedVariants[0].stock : (updatedVariants[0].inStock ? 10 : 0);
              const newSt = Math.max(0, st + sign * qty);
              updatedVariants[0] = { ...updatedVariants[0], stock: newSt, inStock: newSt > 0 };
            }
          }
          const newTotalStock = updatedVariants.reduce((sum: number, v: any) => sum + (typeof v.stock === 'number' ? v.stock : (v.inStock ? 10 : 0)), 0);
          await supabase.from('products').update({ variants: updatedVariants, stock_count: newTotalStock }).eq('id', productId);
        }
      }
    } catch (e) {
      console.warn("Supabase stock adjustment notice:", e);
    }
  }
  lastProductsFetchTime = 0;
  persistProductsToDisk(inMemoryProducts);
}

// --- Authoritative Store Settings & Promos Readers ---
async function fetchAuthoritativeSettings(forceFresh = false): Promise<Record<string, any>> {
  if (!forceFresh && cachedSettings && Date.now() < settingsCacheExpiry) {
    return normalizeSettingsObject(cachedSettings);
  }

  let mergedSettings: Record<string, any> = { ...getDefaultSettings(), ...loadPersistedSettings(), ...inMemorySettings };

  try {
    const supabase = initServerSupabase();
    if (supabase) {
      const { data: rows, error } = await withTimeoutServer(
        supabase
          .from('store_settings')
          .select(SERVER_COLUMNS.STORE_SALE)
          .in('id', ['sale', 'store_all', 'all', 'current'])
          .limit(10),
        2500,
        { data: null, error: null } as any
      );
      if (!error && Array.isArray(rows) && rows.length > 0) {
        // 1. First read store_config / all / individual setting_* keys
        rows.forEach((item: any) => {
          if (!item) return;
          if (item.id === 'categories_meta' || item.id === 'promos' || item.id === 'promos_meta' || item.id === 'orders_meta' || item.key === 'promos' || item.key === 'categories_meta') {
            return;
          }
          if ((item.id === 'store_all' || item.id === 'all' || item.key === 'all') && item.value && typeof item.value === 'object') {
            Object.assign(mergedSettings, item.value);
          } else if (item.key && typeof item.key === 'string' && item.key !== 'sale' && item.key !== 'null' && item.key !== 'undefined' && item.value !== undefined && item.value !== null) {
            mergedSettings[item.key] = item.value;
          }
        });

        // 2. Apply authoritative 'sale' row (supports both typed columns and value JSONB)
        const saleRow = rows.find((item: any) => item && (item.id === 'sale' || item.id === 'current' || item.key === 'sale'));
        if (saleRow) {
          const valObj = (saleRow.value && typeof saleRow.value === 'object' && !Array.isArray(saleRow.value)) ? saleRow.value : {};
          if (valObj.sale_active !== undefined) {
            mergedSettings.sale_active = valObj.sale_active === true || valObj.sale_active === 'true';
          } else if (saleRow.sale_active !== undefined && saleRow.sale_active !== null) {
            mergedSettings.sale_active = Boolean(saleRow.sale_active);
          }

          if (valObj.sale_text !== undefined) {
            mergedSettings.sale_text = String(valObj.sale_text);
          } else if (saleRow.sale_title !== undefined && saleRow.sale_title !== null && saleRow.sale_title !== '') {
            mergedSettings.sale_text = String(saleRow.sale_title);
          }

          if (valObj.sale_type !== undefined) {
            mergedSettings.sale_type = String(valObj.sale_type);
          } else if (saleRow.sale_discount_type) {
            mergedSettings.sale_type = String(saleRow.sale_discount_type);
          }

          if (valObj.sale_discount_percent !== undefined) {
            mergedSettings.sale_discount_percent = Number(valObj.sale_discount_percent) || 0;
          } else if (saleRow.sale_discount_type !== 'fixed' && saleRow.sale_discount_amount !== undefined && saleRow.sale_discount_amount !== null) {
            mergedSettings.sale_discount_percent = Number(saleRow.sale_discount_amount) || 0;
          }

          if (valObj.sale_discount_amount !== undefined) {
            mergedSettings.sale_discount_amount = Number(valObj.sale_discount_amount) || 0;
          } else if (saleRow.sale_discount_type === 'fixed' && saleRow.sale_discount_amount !== undefined && saleRow.sale_discount_amount !== null) {
            mergedSettings.sale_discount_amount = Number(saleRow.sale_discount_amount) || 0;
          }
        }

        mergedSettings = normalizeSettingsObject(mergedSettings);
        inMemorySettings = { ...mergedSettings };
        cachedSettings = { ...mergedSettings };
        settingsCacheExpiry = Date.now() + STATIC_CACHE_TTL_MS;
        try {
          persistSettingsToDisk(inMemorySettings);
        } catch (e) {}
      }
    }
  } catch (e) {
    console.warn("Supabase store settings fetch notice:", e);
  }

  return normalizeSettingsObject(mergedSettings);
}

async function fetchAuthoritativePromos(forceFresh = false): Promise<any[]> {
  if (!forceFresh && lastPromosFetchTime > 0 && Date.now() - lastPromosFetchTime < STATIC_CACHE_TTL_MS) {
    return inMemoryPromos;
  }

  try {
    const supabase = initServerSupabase();
    if (supabase) {
      const { data: rows, error } = await withTimeoutServer(
        supabase
          .from('store_settings')
          .select(SERVER_COLUMNS.STORE_PROMOS)
          .or('id.eq.promos,key.eq.promos')
          .limit(5),
        2500,
        { data: null, error: null } as any
      );
      if (!error && Array.isArray(rows) && rows.length > 0) {
        const primaryRow = rows.find((r: any) => r?.id === 'promos') || rows[0];
        const valObj = (primaryRow?.value && typeof primaryRow.value === 'object' && !Array.isArray(primaryRow.value))
          ? primaryRow.value
          : null;
        const isInitialized = Boolean(valObj?.initialized);

        let candidateList: any[] | null = null;
        if (Array.isArray(primaryRow?.promo_codes) && (primaryRow.promo_codes.length > 0 || isInitialized)) {
          candidateList = primaryRow.promo_codes;
        } else if (Array.isArray(valObj?.list) && (valObj.list.length > 0 || isInitialized)) {
          candidateList = valObj.list;
        } else if (Array.isArray(primaryRow?.value) && (primaryRow.value.length > 0 || isInitialized)) {
          candidateList = primaryRow.value;
        } else {
          // Check secondary matching row if any
          for (const r of rows) {
            if (Array.isArray(r?.promo_codes) && r.promo_codes.length > 0) {
              candidateList = r.promo_codes;
              break;
            }
            if (r?.value && Array.isArray(r.value.list) && r.value.list.length > 0) {
              candidateList = r.value.list;
              break;
            }
            if (Array.isArray(r?.value) && r.value.length > 0) {
              candidateList = r.value;
              break;
            }
          }
        }

        if (candidateList !== null) {
          const normalized = candidateList.filter((p: any) => p && p.code).map(sanitizePromo);
          promosInitialized = true;
          inMemoryPromos = normalized;
          lastPromosFetchTime = Date.now();
          persistPromosToDisk(inMemoryPromos);
          return inMemoryPromos;
        }
      }
    }
  } catch (e) {
    console.warn("Supabase promos fetch notice:", e);
  }

  return promosInitialized ? inMemoryPromos : (inMemoryPromos.length > 0 ? inMemoryPromos : loadPersistedPromos());
}

// Server-authoritative Checkout submission
app.post(["/api/checkout", "/checkout"], (req: any, res: any, next: any) => {
  if (req.headers['content-type']?.includes('multipart/form-data')) {
    upload.single('screenshot')(req, res, (err: any) => {
      if (err) {
        console.warn("Multer upload middleware notice (proceeding without file):", err?.message);
      }
      next();
    });
  } else {
    next();
  }
}, async (req: express.Request, res: express.Response) => {
  try {
    const body = req.body || {};
    const name = String(body.name || '').trim();
    const phone = String(body.phone || '').trim();
    const cleanPhoneDigits = phone.replace(/\D/g, '');
    const address = String(body.address || '').trim();
    const pincodeMatch = address.match(/\b(\d{6})\b/);
    const pincode = String(body.pincode || (pincodeMatch ? pincodeMatch[1] : '')).replace(/\D/g, '').slice(0, 6);
    const items = body.items;
    const utr = body.utr || 'COD';
    const payment_method = body.payment_method || 'upi';
    const promo_code = body.promo_code;
    const file = req.file;
    const screenshotInput = body.screenshot || body.screenshot_url;

    if (!name || name.length < 2) {
      return res.status(400).json({ error: "Please enter your full name." });
    }
    if (cleanPhoneDigits.length < 10) {
      return res.status(400).json({ error: "Please enter a valid 10-digit WhatsApp / phone number." });
    }
    if (!address || address.length < 6) {
      return res.status(400).json({ error: "Please provide a complete delivery address." });
    }

    let parsedItems: any = [];
    try {
      parsedItems = typeof items === 'string' ? JSON.parse(items) : (items || []);
    } catch (e) {
      parsedItems = [];
    }
    const rawItemsList = Array.isArray(parsedItems) ? parsedItems : (Array.isArray(parsedItems?.list) ? parsedItems.list : []);
    if (rawItemsList.length === 0) {
      return res.status(400).json({ error: "Your shopping bag is empty." });
    }

    // Ensure inMemoryProducts has latest products from Supabase when cache expired
    const checkoutTtl = inMemoryProducts.length > 0 ? PRODUCTS_CACHE_TTL_MS : EMPTY_PRODUCTS_CACHE_TTL_MS;
    if (!hasLoadedProductsFromSupabase || Date.now() - lastProductsFetchTime > checkoutTtl) {
      try {
        const supabase = initServerSupabase();
        if (supabase) {
          const { data: sbProds, error: sbErr } = await withTimeoutServer(
            supabase
              .from('products')
              .select(SERVER_COLUMNS.PRODUCT)
              .order('created_at', { ascending: false })
              .limit(200),
            2500,
            { data: null, error: { message: 'timeout' } } as any
          );
          if (!sbErr && Array.isArray(sbProds)) {
            const mapped = sbProds.map(supabaseRowToProduct).filter(Boolean);
            inMemoryProducts = mapped.filter(p => !deletedProductIds.has(p.id) && !deletedProductIds.has(p.slug));
            hasLoadedProductsFromSupabase = true;
            lastProductsFetchTime = Date.now();
          }
        }
      } catch {}
    }

    // Recompute authoritative subtotal & verify live variant stock
    let authoritativeSubtotal = 0;
    const verifiedItemsList: any[] = [];

    for (const reqItem of rawItemsList) {
      const pid = reqItem?.product?.id || reqItem?.id;
      const slug = reqItem?.product?.slug || reqItem?.slug;
      const prod = inMemoryProducts.find(p => (pid && p.id === pid) || (slug && p.slug === slug));

      if (!prod) {
        return res.status(400).json({ error: `Item "${reqItem?.product?.title || 'Unknown'}" is no longer available.` });
      }

      const qty = Math.max(1, Math.min(50, Math.floor(Number(reqItem.quantity) || 1)));
      const reqVarId = reqItem?.selectedVariant?.id;
      const reqVarName = reqItem?.selectedVariant?.name;
      const variants = Array.isArray(prod.variants) && prod.variants.length > 0 ? prod.variants : [{ id: 'v1', name: 'One Size', stock: prod.stock_count ?? 10, inStock: true }];
      const matchedVariant = variants.find((v: any) => (reqVarId && v.id === reqVarId) || (reqVarName && v.name === reqVarName)) || variants[0];

      const availStock = typeof matchedVariant.stock === 'number'
        ? matchedVariant.stock
        : (matchedVariant.inStock ? 10 : 0);

      if (availStock < qty) {
        return res.status(409).json({
          error: availStock <= 0
            ? `"${prod.title}" (${matchedVariant.name}) is currently sold out.`
            : `Only ${availStock} left in stock for "${prod.title}" (${matchedVariant.name}).`
        });
      }

      const unitPrice = Number(prod.price || 0);
      authoritativeSubtotal += unitPrice * qty;
      verifiedItemsList.push({
        product: {
          id: prod.id,
          slug: prod.slug,
          title: prod.title,
          price: unitPrice,
          mainImage: prod.mainImage,
          category: prod.category,
          material: prod.material
        },
        selectedVariant: {
          id: matchedVariant.id,
          name: matchedVariant.name
        },
        quantity: qty
      });
    }

    // Authoritative discount calculation (global sale or promo code)
    let authoritativeDiscount = 0;
    const settingsObj = await fetchAuthoritativeSettings();
    const saleActive = settingsObj.sale_active === 'true' || settingsObj.sale_active === true;
    const requestedPromo = promo_code || parsedItems?.promo?.code;
    let appliedPromoRecord: any = null;

    if (saleActive) {
      const saleType = settingsObj.sale_type || 'percentage';
      const pct = Number(settingsObj.sale_discount_percent) || 0;
      const flat = Number(settingsObj.sale_discount_amount) || 0;
      if (saleType === 'fixed' && flat > 0) {
        authoritativeDiscount = Math.min(authoritativeSubtotal, flat);
      } else if (pct > 0 && pct <= 90) {
        authoritativeDiscount = authoritativeSubtotal * (pct / 100);
      }
    } else if (requestedPromo) {
      const promos = await fetchAuthoritativePromos();
      const promo = promos.find((p: any) => p.code?.toLowerCase() === String(requestedPromo).trim().toLowerCase() && p.is_active);
      if (promo) {
        let eligibleTotal = authoritativeSubtotal;
        let eligibleCount = verifiedItemsList.reduce((acc, it) => acc + it.quantity, 0);
        if (promo.target_type === 'specific' && Array.isArray(promo.target_products)) {
          eligibleTotal = verifiedItemsList
            .filter(it => promo.target_products.includes(it.product.id) || promo.target_products.includes(it.product.slug))
            .reduce((sum, it) => sum + it.product.price * it.quantity, 0);
          eligibleCount = verifiedItemsList
            .filter(it => promo.target_type === 'specific' && (promo.target_products.includes(it.product.id) || promo.target_products.includes(it.product.slug)))
            .reduce((sum, it) => sum + it.quantity, 0);
        }
        if (!promo.discount_type || promo.discount_type === 'percentage') {
          authoritativeDiscount = eligibleTotal * (Math.min(90, Number(promo.discount_percentage) || 0) / 100);
        } else if (promo.discount_type === 'fixed') {
          authoritativeDiscount = Math.min(eligibleTotal, Number(promo.discount_amount) || 0);
        } else if (promo.discount_type === 'bogo') {
          const buyQty = Number(promo.bogo_buy) || 1;
          const getQty = Number(promo.bogo_get) || 1;
          const freeItems = Math.floor(eligibleCount / (buyQty + getQty)) * getQty;
          const unitPrices = verifiedItemsList
            .filter(it => promo.target_type === 'specific' ? (promo.target_products.includes(it.product.id) || promo.target_products.includes(it.product.slug)) : true)
            .flatMap(it => Array(it.quantity).fill(it.product.price))
            .sort((a, b) => a - b);
          for (let i = 0; i < freeItems && i < unitPrices.length; i++) {
            authoritativeDiscount += unitPrices[i];
          }
        }
        appliedPromoRecord = { code: promo.code, discount: Math.round(authoritativeDiscount) };
      }
    }

    const deliveryFee = pincode.length === 6 ? calculateServerShipping(pincode, address) : 0;
    const authoritativeTotal = Math.max(0, Math.round(authoritativeSubtotal - authoritativeDiscount + deliveryFee));

    if (authoritativeTotal <= 0) {
      return res.status(400).json({ error: "Invalid total order amount" });
    }

    const rawUtr = String(utr || '').trim();
    const rawMethod = String(payment_method || '').toLowerCase().trim();
    const isCOD =
      rawMethod === 'cod' ||
      rawMethod.includes('cash') ||
      rawUtr.toUpperCase() === 'COD' ||
      rawUtr.toUpperCase().includes('COD') ||
      rawUtr.toLowerCase().includes('cash on delivery');

    if (isCOD && authoritativeTotal > 400) {
      return res.status(400).json({
        error: "Cash on Delivery (COD) is only available for orders up to ₹400. Please select UPI / Online Payment."
      });
    }

    if (!isCOD && authoritativeTotal > MAX_ORDER_AMOUNT) {
      return res.status(400).json({
        error: `Maximum order amount is ₹${MAX_ORDER_AMOUNT.toLocaleString('en-IN')} at once.`
      });
    }

    const cleanUtrDigits = rawUtr.replace(/[\s-]+/g, '');
    if (!isCOD && (!cleanUtrDigits || !/^[0-9]{12}$/.test(cleanUtrDigits))) {
      return res.status(400).json({ error: "UTR reference must be exactly 12 digits from your UPI payment app." });
    }

    const finalUtr = isCOD ? 'COD - Cash on Delivery' : cleanUtrDigits;

    let screenshotUrl = '';
    if (!isCOD) {
      if (file && file.buffer) {
        const sanitizedName = file.originalname ? file.originalname.replace(/[^a-zA-Z0-9_.-]/g, '_') : 'payment_proof.jpg';
        const fileName = `${Date.now()}-${sanitizedName}`;
        const storageUrl = await uploadBufferToSupabaseStorage(file.buffer, fileName, file.mimetype || 'image/jpeg', 'proofs');
        if (storageUrl) {
          screenshotUrl = storageUrl;
        } else {
          try {
            const uploadsDir = path.join(process.cwd(), 'public', 'uploads');
            if (!fs.existsSync(uploadsDir)) fs.mkdirSync(uploadsDir, { recursive: true });
            fs.writeFileSync(path.join(uploadsDir, fileName), file.buffer);
            screenshotUrl = `/uploads/${fileName}`;
          } catch (e) {}
        }
      } else if (screenshotInput && typeof screenshotInput === 'string') {
        screenshotUrl = await sanitizeAndPersistImageUrl(screenshotInput, 'proofs');
      }
    }

    const clientOrderNum = body.order_number ? String(body.order_number).trim().toUpperCase() : '';
    const orderNumber = (clientOrderNum && /^MT-[0-9]{4,8}$/i.test(clientOrderNum))
      ? clientOrderNum
      : `MT-${Math.floor(1000 + Math.random() * 9000)}`;

    const storedItemsPayload = {
      list: verifiedItemsList,
      promo: appliedPromoRecord,
      payment_method: isCOD ? 'cod' : 'upi',
      delivery_fee: deliveryFee
    };

    const newOrderObj = {
      id: `ord-${Date.now()}-${randomBytes(3).toString('hex')}`,
      order_number: orderNumber,
      customer_name: name,
      phone: phone,
      address: `${address}${pincode && !address.includes(pincode) ? `, Pincode: ${pincode}` : ''}`,
      items: storedItemsPayload,
      total_amount: authoritativeTotal,
      utr_number: finalUtr,
      screenshot_url: screenshotUrl,
      status: 'pending',
      created_at: new Date().toISOString()
    };

    inMemoryOrders.unshift(newOrderObj);
    persistOrdersToDisk(inMemoryOrders);

    // Deduct stock exactly once upon verified order creation
    await adjustStockForOrderedItems(verifiedItemsList, -1);

    try {
      const supabase = initServerSupabase();
      if (supabase) {
        await supabase.from('orders').upsert(newOrderObj, { onConflict: 'order_number' });

        lastAdminOrdersFetchTime = 0;
        lastAdminCustomersFetchTime = 0;
        if (cleanPhoneDigits) {
          try {
            const { data: cust } = await supabase
              .from('customers')
              .select('phone, order_count')
              .eq('phone', phone)
              .maybeSingle();
            if (!cust) {
              await supabase.from('customers').insert({
                phone,
                name,
                total_spent: 0,
                order_count: 1,
                last_order_at: new Date().toISOString()
              });
            } else {
              await supabase.from('customers').update({
                order_count: (cust.order_count || 0) + 1,
                last_order_at: new Date().toISOString()
              }).eq('phone', phone);
            }
          } catch {}
        }
      }
    } catch (sbErr) {
      console.warn("Supabase order write notice:", sbErr);
    }

    return res.json({ success: true, orderNumber, totalAmount: authoritativeTotal });
  } catch (e: any) {
    console.error("Checkout processing error:", e);
    const rawError = e?.message || e;
    const cleanErrorStr = typeof rawError === 'string' ? rawError : "Failed to place order. Please check your details and try again.";
    return res.status(400).json({ error: cleanErrorStr });
  }
});

// Synchronize offline-cached pending orders safely (never overwrite existing orders or forge statuses)
app.post(["/api/orders/sync", "/orders/sync"], async (req: express.Request, res: express.Response) => {
  try {
    const { orders } = req.body || {};
    if (!Array.isArray(orders) || orders.length === 0) {
      return res.json({ success: true, syncedCount: 0, totalOrders: inMemoryOrders.length });
    }

    let syncedCount = 0;
    const existingMap = new Map<string, any>();
    inMemoryOrders.forEach(o => existingMap.set(o.order_number || o.id, o));
    const supabase = initServerSupabase();

    for (const incoming of orders.slice(0, 10)) {
      const key = String(incoming?.order_number || '').trim().toUpperCase();
      if (!/^MT-[0-9]{4,8}$/.test(key)) continue;
      if (deletedOrderIds.has(key) || (incoming?.id && deletedOrderIds.has(String(incoming.id)))) continue;
      if (existingMap.has(key)) continue;

      const sanitized = {
        id: `ord-${Date.now()}-${randomBytes(3).toString('hex')}`,
        order_number: key,
        customer_name: String(incoming.customer_name || 'Customer').slice(0, 120),
        phone: String(incoming.phone || '').slice(0, 20),
        address: String(incoming.address || '').slice(0, 400),
        items: incoming.items || [],
        total_amount: Math.max(0, Math.min(MAX_ORDER_AMOUNT, Number(incoming.total_amount) || 0)),
        utr_number: String(incoming.utr_number || '').slice(0, 40),
        screenshot_url: typeof incoming.screenshot_url === 'string' && !incoming.screenshot_url.startsWith('data:') ? incoming.screenshot_url : '',
        status: 'pending',
        created_at: incoming.created_at || new Date().toISOString()
      };

      existingMap.set(key, sanitized);
      inMemoryOrders.unshift(sanitized);
      syncedCount++;

      if (supabase) {
        try {
          await supabase.from('orders').upsert(sanitized, { onConflict: 'order_number' });
        } catch {}
      }
    }

    if (syncedCount > 0) {
      persistOrdersToDisk(inMemoryOrders);
    }

    return res.json({ success: true, syncedCount, totalOrders: inMemoryOrders.length });
  } catch (err: any) {
    return res.status(500).json({ error: err?.message || "Sync failed" });
  }
});

// Order Processing Stage Calculator
function computeOrderStage(status: string, trackingNumber?: string) {
  const normStatus = (status || 'pending').toLowerCase();
  if (normStatus === 'rejected') {
    return {
      stage: -1,
      stage_name: 'Payment Verification Rejected',
      stage_description: 'Payment verification could not be confirmed or order was canceled by the studio team.'
    };
  }
  if (normStatus === 'delivered') {
    return {
      stage: 5,
      stage_name: 'Delivered',
      stage_description: 'Package has reached the recipient and delivery is complete.'
    };
  }
  if (normStatus === 'shipped' || normStatus === 'dispatched' || trackingNumber) {
    return {
      stage: 4,
      stage_name: 'Dispatched / In Transit',
      stage_description: 'Package is handed over to the courier and currently in transit to your destination.'
    };
  }
  if (normStatus === 'verified') {
    return {
      stage: 3,
      stage_name: 'Crafting & Studio Packaging',
      stage_description: 'Order is confirmed and being prepared link-by-link in our valley studio with wax seal packaging.'
    };
  }
  if (normStatus === 'paid') {
    return {
      stage: 2,
      stage_name: 'Payment Verified',
      stage_description: 'Payment has been successfully verified by our studio accountant. Queueing for fulfillment.'
    };
  }
  // default: pending
  return {
    stage: 1,
    stage_name: 'Order Received',
    stage_description: 'Order registered in our system. Awaiting studio accountant payment verification.'
  };
}

// Find order across in-memory cache, local disk, and Supabase
async function findOrderInSupabaseOrMemory(orderQuery: string) {
  const raw = String(orderQuery || '').trim();
  if (!raw) return null;

  // Normalize query variations:
  // #MT-1560 -> MT-1560, mt 1560 -> MT-1560, 1560 -> MT-1560, MT1560 -> MT-1560
  const cleanRaw = raw.replace(/^[#\s]+/, '').trim();
  const upper = cleanRaw.toUpperCase();
  const cleanDigits = cleanRaw.replace(/[^0-9]/g, '');

  let normalizedMT = upper;
  if (/^MT[\s_-]?(\d+)$/i.test(cleanRaw)) {
    const match = cleanRaw.match(/^MT[\s_-]?(\d+)$/i);
    if (match) normalizedMT = `MT-${match[1]}`;
  } else if (/^\d{3,6}$/.test(cleanRaw)) {
    normalizedMT = `MT-${cleanRaw}`;
  }

  const searchCandidates = Array.from(new Set([
    upper,
    normalizedMT,
    upper.startsWith('MT-') ? upper : `MT-${upper}`,
    cleanRaw,
    raw
  ])).filter(Boolean);

  const isMatch = (o: any) => {
    if (!o) return false;
    const oNum = (o.order_number || '').toUpperCase();
    const oId = (o.id || '').toUpperCase();
    const oPhone = String(o.phone || '').replace(/[^0-9]/g, '');
    const oTrack = (o.tracking_number || '').toUpperCase();
    const oName = (o.customer_name || '').toLowerCase();
    const qLower = cleanRaw.toLowerCase();

    // Direct match against candidates
    for (const cand of searchCandidates) {
      if (cand && (oNum === cand || oId === cand || (oTrack && oTrack === cand))) {
        return true;
      }
    }

    // Tracking number substring
    if (oTrack && upper.length >= 4 && oTrack.includes(upper)) return true;

    // Digits match on order number
    if (cleanDigits.length >= 3 && oNum.replace(/[^0-9]/g, '') === cleanDigits) return true;
    if (cleanDigits.length >= 4 && oNum.includes(cleanDigits)) return true;

    // Phone match
    if (cleanDigits.length >= 10 && (oPhone.endsWith(cleanDigits) || cleanDigits.endsWith(oPhone))) return true;

    // Customer name matching removed to prevent enumeration & PII leaks
    return false;
  };

  // 1. Search in-memory store
  const memMatch = inMemoryOrders.filter(o => !isOrderDeleted(o)).find(isMatch);
  if (memMatch) return memMatch;

  // 2. Check fresh disk orders in case updated by seeds or background tasks
  const diskOrders = loadPersistedOrders();
  const diskMatch = diskOrders.filter(o => !isOrderDeleted(o)).find(isMatch);
  if (diskMatch) {
    if (!inMemoryOrders.some(o => o.order_number === diskMatch.order_number || o.id === diskMatch.id)) {
      inMemoryOrders.unshift(diskMatch);
    }
    return diskMatch;
  }

  // 3. Query Supabase Cloud Database with sanitized filters
  try {
    const supabase = initServerSupabase();
    if (supabase) {
      const safeMT = normalizedMT.replace(/[^A-Z0-9_-]/g, '');
      const safeUpper = upper.replace(/[^A-Z0-9_-]/g, '');
      
      const filterParts: string[] = [];
      if (safeMT) filterParts.push(`order_number.eq.${safeMT}`);
      if (safeUpper && safeUpper !== safeMT) filterParts.push(`order_number.eq.${safeUpper}`);
      if (cleanDigits && cleanDigits.length >= 10) filterParts.push(`phone.eq.${cleanDigits}`);
      if (safeUpper || safeMT) filterParts.push(`id.eq.${safeUpper || safeMT}`);

      if (filterParts.length > 0) {
        const { data: directMatch } = await supabase
          .from('orders')
          .select(SERVER_COLUMNS.ORDER_LOOKUP)
          .or(filterParts.join(','))
          .limit(1)
          .maybeSingle();

        if (directMatch && !isOrderDeleted(directMatch)) {
          inMemoryOrders.unshift(directMatch);
          persistOrdersToDisk(inMemoryOrders);
          return directMatch;
        }
      }

      const { data: allOrders } = await supabase
        .from('orders')
        .select(SERVER_COLUMNS.ORDER_LOOKUP)
        .order('created_at', { ascending: false })
        .limit(50);
      if (Array.isArray(allOrders)) {
        for (const data of allOrders) {
          if (!isOrderDeleted(data) && isMatch(data)) {
            inMemoryOrders.unshift(data);
            persistOrdersToDisk(inMemoryOrders);
            return data;
          }
        }
      }
    }
  } catch (err) {
    console.warn("Supabase order lookup notice:", err);
  }

  return null;
}

function maskPublicAddress(addr?: string): string | null {
  if (!addr) return null;
  const parts = addr.split(',').map(s => s.trim()).filter(Boolean);
  if (parts.length <= 2) return parts.join(', ');
  return parts.slice(-3).join(', ');
}

function maskPublicPhone(phone?: string): string {
  const digits = String(phone || '').replace(/\D/g, '');
  if (digits.length < 4) return '';
  return `${'•'.repeat(Math.max(4, digits.length - 4))}${digits.slice(-4)}`;
}

// Order full details lookup (PII-masked for public tracking)
app.get(["/api/orders/details", "/orders/details"], async (req: express.Request, res: express.Response) => {
  const orderNumber = String(req.query.order || '').trim();
  if (!orderNumber) return res.status(400).json({ error: "Missing order number" });

  const order = await findOrderInSupabaseOrMemory(orderNumber);
  if (order) {
    return res.json({
      id: order.id,
      order_number: order.order_number,
      customer_name: String(order.customer_name || 'Customer').split(' ')[0],
      phone: maskPublicPhone(order.phone),
      address: maskPublicAddress(order.address),
      items: order.items,
      total_amount: order.total_amount,
      utr_number: order.utr_number?.includes('COD') ? 'COD - Cash on Delivery' : (order.utr_number ? `••••${String(order.utr_number).slice(-4)}` : ''),
      status: order.status || 'pending',
      rejection_reason: order.rejection_reason || null,
      courier_name: order.courier_name || null,
      tracking_number: order.tracking_number || null,
      created_at: order.created_at,
      shipped_at: order.shipped_at || null
    });
  }

  return res.status(404).json({ error: "Order not found" });
});

// Order status query with rich processing stage information (PII-safe)
app.get(["/api/orders/status", "/orders/status"], async (req, res) => {
  const orderNumber = String(req.query.order || '').trim();
  if (!orderNumber) return res.status(400).json({ error: "Missing order number" });

  const order = await findOrderInSupabaseOrMemory(orderNumber);
  if (!order) {
    return res.status(404).json({ 
      error: `Order "${orderNumber}" not found. Please verify your order number or 10-digit phone number.` 
    });
  }

  const stageInfo = computeOrderStage(order.status, order.tracking_number);
  const isCod = order.utr_number?.includes('COD') || 
                (typeof order.items === 'object' && order.items?.payment_method === 'cod') || 
                false;

  const itemsList = Array.isArray(order.items) 
    ? order.items 
    : (Array.isArray(order.items?.list) ? order.items.list : []);

  return res.json({ 
    order_number: order.order_number || order.id,
    id: order.id,
    status: order.status || 'pending', 
    stage: stageInfo.stage,
    stage_name: stageInfo.stage_name,
    stage_description: stageInfo.stage_description,
    rejection_reason: order.rejection_reason || null, 
    tracking_info: order.tracking_number || null,
    tracking_number: order.tracking_number || null,
    courier_name: order.courier_name || (order.tracking_number ? 'Delhivery Express' : null),
    customer_name: String(order.customer_name || 'Valued Customer').split(' ')[0],
    total_amount: order.total_amount || 0,
    created_at: order.created_at,
    shipped_at: order.shipped_at || null,
    is_cod: isCod,
    address: maskPublicAddress(order.address),
    items_count: itemsList.length > 0 ? itemsList.reduce((sum: number, it: any) => sum + (Number(it.quantity) || 1), 0) : 1,
    items: itemsList.map((it: any) => ({
      title: it.product?.title || it.title || 'Studio Piece',
      quantity: it.quantity || 1,
      variant: it.selectedVariant?.name || it.variant || null,
      price: it.product?.price || it.price || 0,
      image: it.product?.mainImage || it.image || null
    }))
  });
});

// Store Settings with 5-minute server & browser SWR cache
app.get(["/api/store/settings", "/store/settings"], async (req, res) => {
  try {
    const forceFresh = req.query.fresh === 'true';
    res.setHeader(
      'Cache-Control',
      forceFresh ? 'no-cache, no-store, must-revalidate' : 'public, max-age=300, stale-while-revalidate=600'
    );

    const settings = await fetchAuthoritativeSettings(forceFresh);
    return res.json(settings);
  } catch (err: any) {
    console.warn("Store settings fatal fallback:", err);
    return res.json(getDefaultSettings());
  }
});

// Upload and serve founder image (admin protected + image validation)
app.post(["/api/upload-founder-image", "/upload-founder-image"], adminAuth, upload.single("image"), async (req, res) => {
  try {
    const file = req.file;
    if (!file || !file.buffer) {
      return res.status(400).json({ error: "No image file provided" });
    }
    if (!file.mimetype || !file.mimetype.startsWith("image/")) {
      return res.status(400).json({ error: "Only image files are allowed" });
    }

    const publicPath = path.join(process.cwd(), "public", "mainsite.jpg");
    const rootPath = path.join(process.cwd(), "mainsite.jpg");
    
    try {
      fs.writeFileSync(publicPath, file.buffer);
      fs.writeFileSync(rootPath, file.buffer);
    } catch (e) {}

    const base64Data = `data:${file.mimetype || 'image/jpeg'};base64,${file.buffer.toString('base64')}`;
    res.json({ success: true, url: "/mainsite.jpg", base64: base64Data });
  } catch (err: any) {
    console.error("Error saving founder image:", err);
    res.status(500).json({ error: err.message });
  }
});

// Public Products API with 5-minute memory caching, SWR headers, and bounded pagination
app.get(["/api/products", "/products", "/api/products/"], async (req, res) => {
  try {
    const collection = req.query.collection as string;
    const category = req.query.category as string;
    const forceFresh = req.query.fresh === 'true';
    const limit = Math.min(Math.max(1, parseInt(String(req.query.limit || '150'), 10) || 150), 200);
    const offset = Math.max(0, parseInt(String(req.query.offset || '0'), 10) || 0);

    // SWR Browser & Edge cache header (no long cache when catalog is empty so new items appear quickly)
    const activeTtl = inMemoryProducts.length > 0 ? PRODUCTS_CACHE_TTL_MS : EMPTY_PRODUCTS_CACHE_TTL_MS;
    const isCacheFresh = !forceFresh && hasLoadedProductsFromSupabase && (Date.now() - lastProductsFetchTime < activeTtl);

    if (!isCacheFresh) {
      try {
        const supabase = initServerSupabase();
        if (supabase) {
          const { data: sbProds, error: sbErr } = await withTimeoutServer(
            supabase
              .from('products')
              .select(SERVER_COLUMNS.PRODUCT)
              .order('created_at', { ascending: false })
              .limit(200),
            3000,
            { data: null, error: { message: 'timeout' } } as any
          );
          if (!sbErr && Array.isArray(sbProds)) {
            const mapped = sbProds.map(supabaseRowToProduct).filter(Boolean);
            inMemoryProducts = mapped.filter(p => !deletedProductIds.has(p.id) && !deletedProductIds.has(p.slug));
            hasLoadedProductsFromSupabase = true;
            lastProductsFetchTime = Date.now();
            try {
              persistProductsToDisk(inMemoryProducts);
            } catch (e) {}
          } else if (sbErr) {
            console.warn("Supabase public products query notice:", sbErr.message || sbErr);
            inMemoryProducts = [];
            hasLoadedProductsFromSupabase = false;
          }
        }
      } catch (e) {
        console.warn("Supabase public products fetch notice:", e);
        inMemoryProducts = [];
      }
    }

    res.setHeader(
      'Cache-Control',
      forceFresh || inMemoryProducts.length === 0
        ? 'no-cache, no-store, must-revalidate'
        : 'public, max-age=300, stale-while-revalidate=600'
    );

    let productsList = [...inMemoryProducts];

    // Filter out deleted products
    productsList = productsList.filter(p => {
      if (!p || typeof p !== 'object') return false;
      const pid = p.id || '';
      const pslug = p.slug || '';
      const ptitleSlug = (p.title || '').toLowerCase().replace(/[^a-z0-9]/g, '-');
      return !deletedProductIds.has(pid) && !deletedProductIds.has(pslug) && !deletedProductIds.has(ptitleSlug);
    });

    if (collection && collection !== 'all') {
      const targetCol = collection.toLowerCase();
      productsList = productsList.filter(p => {
        const pCol = (p.collection || 'women').toLowerCase();
        return pCol === targetCol || pCol === 'both' || pCol === 'all';
      });
    }

    if (category && category !== 'all') {
      const targetCat = category.toLowerCase();
      productsList = productsList.filter(p => {
        const pCat = (p.category || '').toLowerCase();
        return pCat === targetCat;
      });
    }

    return res.json(productsList.slice(offset, offset + limit));
  } catch (err: any) {
    console.error("Public products route error:", err);
    return res.json([]);
  }
});

// Dedicated founder image route with Google Drive CDN fallback
app.get(["/mainsite.jpg", "/api/media/mainsite.jpg"], async (req, res) => {
  const candidates = [
    path.join(process.cwd(), "public", "mainsite.jpg"),
    path.join(process.cwd(), "mainsite.jpg"),
  ];

  let imagePath = "";
  for (const p of candidates) {
    if (fs.existsSync(p) && fs.statSync(p).size > 0) {
      imagePath = p;
      break;
    }
  }

  if (!imagePath) {
    return res.redirect(302, "https://lh3.googleusercontent.com/d/1bY2b0Kvev6jag6XJiVTcbx2X5dV8Drl2");
  }

  res.setHeader("Content-Type", "image/jpeg");
  res.setHeader("Cache-Control", "public, max-age=86400");
  fs.createReadStream(imagePath).pipe(res);
});

// --- Admin APIs ---

app.get(["/api/admin/auth/status", "/api/admin/status", "/admin/auth/status", "/admin/status"], (req, res) => {
  const hasCustom = hasCustomAdminPassword();
  res.json({
    hasCustomPassword: hasCustom,
    defaultFallbackInUse: !hasCustom
  });
});

app.post(["/api/admin/auth/login", "/api/admin/login", "/admin/auth/login", "/admin/login"], async (req, res) => {
  try {
    const clientIp = req.ip || 'unknown';
    if (!checkLoginRateLimit(clientIp)) {
      return res.status(429).json({ error: "Too many login attempts. Please wait 15 minutes." });
    }

    let bodyObj: any = req.body;
    if (typeof bodyObj === 'string') {
      try { bodyObj = JSON.parse(bodyObj); } catch { bodyObj = {}; }
    }
    const password = bodyObj && typeof bodyObj === 'object' ? bodyObj.password : '';
    const currentPassword = getAdminPassword();
    const rawInput = (password || "").toString();
    const trimmedInput = rawInput.trim().replace(/^["']|["']$/g, '');
    const normalizedInput = currentPassword === 'DUHAADMIN' ? trimmedInput.toUpperCase() : trimmedInput;

    const hashA = createHash('sha256').update(normalizedInput).digest();
    const hashB = createHash('sha256').update(currentPassword).digest();
    const isValid = timingSafeEqual(hashA, hashB);

    if (isValid) {
      loginAttempts.delete(clientIp);
      const token = jwt.sign({ admin: true }, ADMIN_JWT_SECRET, { expiresIn: '7d' });
      const xfProto = String(req.headers['x-forwarded-proto'] || '').toLowerCase();
      const isHttps = Boolean(req.secure || xfProto.includes('https'));
      try {
        res.cookie('admin_session', token, {
          httpOnly: true,
          path: '/',
          maxAge: 7 * 86400000,
          sameSite: isHttps ? 'none' : 'lax',
          secure: isHttps
        });
      } catch (e) {}
      return res.json({ success: true, token });
    } else {
      return res.status(401).json({ error: "Invalid access code" });
    }
  } catch (err: any) {
    console.error("Admin login error:", err);
    return res.status(500).json({
      error: err?.message || "Internal server error during login"
    });
  }
});

app.post(["/api/admin/auth/logout", "/api/admin/logout", "/admin/auth/logout", "/admin/logout"], (req, res) => {
  const xfProto = String(req.headers['x-forwarded-proto'] || '').toLowerCase();
  const isHttps = Boolean(req.secure || xfProto.includes('https'));
  res.clearCookie('admin_session', { path: '/', sameSite: isHttps ? 'none' : 'lax', secure: isHttps });
  res.json({ success: true });
});

app.get(["/api/admin/auth/me", "/api/admin/me", "/admin/auth/me", "/admin/me"], adminAuth, (req, res) => {
  res.json({ user: "admin" });
});

app.get(["/api/admin/orders", "/admin/orders"], adminAuth, async (req, res) => {
  const forceFresh = req.query.fresh === 'true';
  const limit = Math.min(Math.max(1, parseInt(String(req.query.limit || '50'), 10) || 50), 200);
  const offset = Math.max(0, parseInt(String(req.query.offset || '0'), 10) || 0);

  res.setHeader('Cache-Control', forceFresh ? 'no-cache, no-store, must-revalidate' : 'private, max-age=30');
  const ordersMap = new Map<string, any>();

  // 1. In-memory & disk persisted orders (filtered against deleted tombstones)
  inMemoryOrders.filter(o => !isOrderDeleted(o)).forEach(o => {
    const key = o.order_number || o.id;
    if (key) ordersMap.set(key, o);
  });

  const isOrdersCacheFresh =
    !forceFresh &&
    offset === 0 &&
    lastAdminOrdersFetchTime > 0 &&
    Date.now() - lastAdminOrdersFetchTime < ADMIN_LIST_CACHE_TTL_MS &&
    ordersMap.size > 0;

  // 2. Supabase (authoritative when cache expired or paginated beyond first page)
  if (!isOrdersCacheFresh) {
    try {
      const supabase = initServerSupabase();
      if (supabase) {
        const [ordersRes, metaRes] = await Promise.all([
          supabase
            .from('orders')
            .select(SERVER_COLUMNS.ORDER_ADMIN)
            .order('created_at', { ascending: false })
            .range(offset, offset + limit - 1),
          supabase.from('store_settings').select('value').eq('id', 'orders_meta').maybeSingle()
        ]);

        const remoteDeleted = Array.isArray(metaRes?.data?.value?.deleted_ids)
          ? metaRes.data.value.deleted_ids
          : [];
        if (remoteDeleted.length > 0) {
          remoteDeleted.forEach((d: any) => deletedOrderIds.add(String(d)));
          persistDeletedOrdersToDisk(deletedOrderIds);
        }

        if (!ordersRes.error && Array.isArray(ordersRes.data)) {
          if (offset === 0) {
            ordersMap.clear();
            lastAdminOrdersFetchTime = Date.now();
          }
          ordersRes.data.forEach((o: any) => {
            if (!isOrderDeleted(o)) {
              const key = o.order_number || o.id;
              if (key) ordersMap.set(key, o);
            }
          });

          if (offset > 0) {
            return res.json(ordersRes.data.filter((o: any) => !isOrderDeleted(o)));
          }
        }
      }
    } catch (sbErr) {
      console.warn("Supabase fetch admin orders notice:", sbErr);
    }
  }

  const resultList = Array.from(ordersMap.values())
    .filter(o => !isOrderDeleted(o))
    .sort((a, b) => new Date(b.created_at || 0).getTime() - new Date(a.created_at || 0).getTime());

  if (offset === 0) {
    inMemoryOrders = resultList;
    persistOrdersToDisk(inMemoryOrders);
  }

  res.json(resultList.slice(offset, offset + limit));
});

app.put(["/api/admin/orders/:id/status", "/admin/orders/:id/status"], adminAuth, async (req, res) => {
  const { id } = req.params;
  const { status, rejection_reason, courier_name, tracking_number } = req.body || {};

  const existingOrder = inMemoryOrders.find(o => o.id === id || o.order_number === id);
  const previousStatus = (existingOrder?.status || 'pending').toLowerCase();
  const nextStatus = String(status || '').toLowerCase();

  const updateData: any = { status: nextStatus || status, updated_at: new Date().toISOString() };
  if (nextStatus === 'shipped') updateData.shipped_at = new Date().toISOString();
  if (rejection_reason !== undefined) updateData.rejection_reason = rejection_reason;
  if (courier_name !== undefined) updateData.courier_name = courier_name;
  if (tracking_number !== undefined) updateData.tracking_number = tracking_number;

  const supabase = initServerSupabase();
  if (supabase) {
    try {
      const orderDocKey = String(existingOrder?.order_number || id).replace(/[^a-zA-Z0-9_-]/g, '');
      const safeId = String(id).replace(/[^a-zA-Z0-9_-]/g, '');
      const { error: sbUpdateErr } = await supabase
        .from('orders')
        .update(updateData)
        .or(`order_number.eq.${orderDocKey},id.eq.${safeId}`);
      if (sbUpdateErr) {
        console.error("Supabase update order status error:", sbUpdateErr);
        return res.status(500).json({ error: sbUpdateErr.message || "Failed to update order status in Supabase" });
      }
    } catch (sbErr: any) {
      console.warn("Supabase update order status notice:", sbErr);
      return res.status(500).json({ error: sbErr?.message || "Failed to update order status in Supabase" });
    }
  }

  inMemoryOrders = inMemoryOrders.map(o => {
    if (o.id === id || o.order_number === id) {
      return { ...o, ...updateData };
    }
    return o;
  });
  persistOrdersToDisk(inMemoryOrders);

  const updatedRecord = inMemoryOrders.find(o => o.id === id || o.order_number === id) || { id, ...updateData };

  // Restore stock once if transitioning from an active state into rejected/cancelled
  const isTerminalCanceled = nextStatus === 'rejected' || nextStatus === 'cancelled';
  const wasTerminalCanceled = previousStatus === 'rejected' || previousStatus === 'cancelled';
  if (isTerminalCanceled && !wasTerminalCanceled && updatedRecord.items) {
    await adjustStockForOrderedItems(updatedRecord.items, 1);
  }

  // Update customer lifetime total_spent only when first transitioning into paid
  if (supabase && nextStatus === 'paid' && previousStatus !== 'paid' && updatedRecord.phone) {
    try {
      const { data: customer } = await supabase
        .from('customers')
        .select('phone, total_spent')
        .eq('phone', updatedRecord.phone)
        .maybeSingle();
      if (customer) {
        await supabase.from('customers').update({
          total_spent: Number(customer.total_spent || 0) + Number(updatedRecord.total_amount || 0)
        }).eq('phone', updatedRecord.phone);
      }
    } catch (cErr) {}
  }

  lastAdminOrdersFetchTime = 0;
  lastAdminCustomersFetchTime = 0;
  res.json(updatedRecord);
});

app.delete(["/api/admin/orders/:id", "/admin/orders/:id"], adminAuth, async (req, res) => {
  const { id } = req.params;
  const targetId = decodeURIComponent(id).trim();
  const target = inMemoryOrders.find(o => o.id === targetId || o.order_number === targetId);
  const docKey = target?.order_number || targetId;

  deletedOrderIds.add(targetId);
  if (docKey) deletedOrderIds.add(docKey);
  persistDeletedOrdersToDisk(deletedOrderIds);

  const supabase = initServerSupabase();
  if (supabase) {
    try {
      const safeId = String(targetId).replace(/[^a-zA-Z0-9_-]/g, '');
      const safeDocKey = String(docKey).replace(/[^a-zA-Z0-9_-]/g, '');
      const filterClause = safeDocKey && safeDocKey !== safeId
        ? `order_number.eq.${safeDocKey},id.eq.${safeId}`
        : `order_number.eq.${safeId},id.eq.${safeId}`;
      const { error: delErr } = await supabase.from('orders').delete().or(filterClause);
      if (delErr) {
        console.error("Supabase delete order error:", delErr);
        return res.status(500).json({ error: delErr.message || "Failed to delete order from Supabase" });
      }
      await supabase.from('store_settings').upsert({
        id: 'orders_meta',
        key: 'orders_meta',
        value: { deleted_ids: Array.from(deletedOrderIds).slice(-200) },
        updated_at: new Date().toISOString()
      }, { onConflict: 'id' });
    } catch (sbErr: any) {
      console.warn("Supabase delete order notice:", sbErr);
      return res.status(500).json({ error: sbErr?.message || "Failed to delete order from Supabase" });
    }
  }

  inMemoryOrders = inMemoryOrders.filter(o => o.id !== targetId && o.order_number !== targetId && (!docKey || (o.id !== docKey && o.order_number !== docKey)));
  lastAdminOrdersFetchTime = 0;
  lastAdminCustomersFetchTime = 0;
  persistOrdersToDisk(inMemoryOrders);

  res.json({ success: true, message: "Order deleted successfully" });
});

// Admin Recovery Endpoint: Re-creates or syncs an order manually if customer reported payment
app.post(["/api/admin/orders/recover", "/admin/orders/recover"], adminAuth, async (req, res) => {
  try {
    const { order_number, customer_name, phone, address, total_amount, utr_number, items } = req.body || {};
    if (!order_number && !phone) {
      return res.status(400).json({ error: "Order number or phone is required to recover order" });
    }

    const orderNum = order_number || `MT-${Math.floor(1000 + Math.random() * 9000)}`;
    const recoveredOrder = {
      id: `ord-recovered-${Date.now()}`,
      order_number: orderNum,
      customer_name: customer_name || 'Customer',
      phone: phone || '',
      address: address || 'Recovered via Admin',
      items: items || [],
      total_amount: Number(total_amount) || 0,
      utr_number: utr_number || 'Recovered',
      status: 'pending',
      created_at: new Date().toISOString()
    };

    inMemoryOrders.unshift(recoveredOrder);
    persistOrdersToDisk(inMemoryOrders);

    // Save to Supabase
    try {
      const supabase = initServerSupabase();
      if (supabase) {
        await supabase.from('orders').upsert(recoveredOrder, { onConflict: 'order_number' });
      }
    } catch (e) {}

    res.json({ success: true, order: recoveredOrder });
  } catch (err: any) {
    res.status(500).json({ error: err?.message || "Recovery failed" });
  }
});

// Push all server orders to Supabase
app.post(["/api/admin/orders/push-supabase", "/api/admin/orders/push-firestore"], adminAuth, async (req, res) => {
  try {
    const supabase = initServerSupabase();
    if (!supabase) {
      return res.status(400).json({ error: "Supabase not connected." });
    }
    let count = 0;
    for (const ord of inMemoryOrders) {
      const { error } = await supabase.from('orders').upsert(ord, { onConflict: 'order_number' });
      if (!error) count++;
    }
    res.json({ success: true, count, message: `Successfully synced ${count} orders to Supabase table 'orders'.` });
  } catch (err: any) {
    res.status(500).json({ error: err.message });
  }
});

// Explicit endpoint to trigger pushing all catalog products to Supabase (admin protected)
app.post(["/api/admin/products/push-supabase", "/api/admin/products/push-firestore", "/api/products/sync-to-firestore"], adminAuth, async (req, res) => {
  try {
    const supabase = initServerSupabase();
    if (!supabase) {
      return res.status(400).json({ 
        error: "Supabase not connected. Please verify SUPABASE_URL and SUPABASE_ANON_KEY.",
        products_ready_in_catalog: inMemoryProducts.length 
      });
    }
    const mappedRows = inMemoryProducts.map(productToSupabaseRow).filter(Boolean);
    if (mappedRows.length === 0) {
      return res.json({
        success: true,
        message: "Database is already in sync (0 products in catalog).",
        count: 0
      });
    }
    const { error } = await supabase.from('products').upsert(mappedRows, { onConflict: 'id' });
    if (error) {
      return res.status(500).json({ error: error.message });
    }
    res.json({ 
      success: true, 
      message: `Successfully pushed ${mappedRows.length} products to Supabase table 'products'.`,
      count: mappedRows.length 
    });
  } catch (err: any) {
    res.status(500).json({ error: err.message });
  }
});

app.get(["/api/admin/products", "/admin/products"], adminAuth, async (req, res) => {
  try {
    const forceFresh = req.query.fresh === 'true';
    const limit = Math.min(Math.max(1, parseInt(String(req.query.limit || '150'), 10) || 150), 200);
    const offset = Math.max(0, parseInt(String(req.query.offset || '0'), 10) || 0);
    res.setHeader('Cache-Control', forceFresh ? 'no-cache, no-store, must-revalidate' : 'private, max-age=30');

    const activeTtl = inMemoryProducts.length > 0 ? PRODUCTS_CACHE_TTL_MS : EMPTY_PRODUCTS_CACHE_TTL_MS;
    const isCacheFresh =
      !forceFresh &&
      hasLoadedProductsFromSupabase &&
      Date.now() - lastProductsFetchTime < activeTtl;

    if (!isCacheFresh) {
      try {
        const supabase = initServerSupabase();
        if (supabase) {
          const { data: sbProds, error: sbErr } = await withTimeoutServer(
            supabase
              .from('products')
              .select(SERVER_COLUMNS.PRODUCT)
              .order('created_at', { ascending: false })
              .limit(200),
            3000,
            { data: null, error: { message: 'timeout' } } as any
          );
          if (!sbErr && Array.isArray(sbProds)) {
            const mapped = sbProds.map(supabaseRowToProduct).filter(Boolean);
            inMemoryProducts = mapped.filter(p => !deletedProductIds.has(p.id) && !deletedProductIds.has(p.slug));
            hasLoadedProductsFromSupabase = true;
            lastProductsFetchTime = Date.now();
            try {
              persistProductsToDisk(inMemoryProducts);
            } catch (e) {}
          } else if (sbErr) {
            console.warn("Supabase admin products query notice:", sbErr.message || sbErr);
            inMemoryProducts = [];
            hasLoadedProductsFromSupabase = false;
          }
        }
      } catch (e) {
        console.warn("Supabase admin products fetch notice:", e);
      }
    }

    const filtered = inMemoryProducts.filter(p => !deletedProductIds.has(p.id) && !deletedProductIds.has(p.slug));
    return res.json(filtered.slice(offset, offset + limit));
  } catch (err: any) {
    console.warn("Admin products fallback error:", err);
    return res.json([]);
  }
});

app.post(["/api/admin/upload", "/admin/upload"], adminAuth, upload.single('file'), async (req, res) => {
  try {
    const file = req.file;
    if (!file || !file.buffer) return res.status(400).json({ error: "No file uploaded" });

    // Determine target folder from request (default to catalog)
    const folder = (req.body?.folder === 'proofs' ? 'proofs' : 'catalog');
    const fileExt = file.originalname ? (file.originalname.split('.').pop() || 'jpg') : 'jpg';
    const fileName = `${Date.now()}-${Math.random().toString(36).substring(7)}.${fileExt}`;
    
    // 1. Primary: Upload binary directly into Supabase Storage Bucket 'product-images'
    const storageUrl = await uploadBufferToSupabaseStorage(file.buffer, fileName, file.mimetype || 'image/jpeg', folder);
    if (storageUrl) {
      return res.json({ url: storageUrl });
    }

    // 2. Secondary fallback: Save to public/uploads directory on local persistent disk
    try {
      const uploadsDir = path.join(process.cwd(), 'public', 'uploads');
      if (!fs.existsSync(uploadsDir)) {
        fs.mkdirSync(uploadsDir, { recursive: true });
      }
      const filePath = path.join(uploadsDir, fileName);
      fs.writeFileSync(filePath, file.buffer);
      return res.json({ url: `/uploads/${fileName}` });
    } catch (fsErr: any) {
      console.warn("Upload fallback disk write error:", fsErr?.message);
    }

    // Never return raw base64; return error if both storage options failed
    return res.status(500).json({ error: "Failed to upload file to storage" });
  } catch (err: any) {
    console.warn("Admin upload exception:", err);
    return res.status(500).json({ error: err?.message || "Internal upload error" });
  }
});

app.post(["/api/admin/products", "/admin/products"], adminAuth, async (req, res) => {
  const { 
    id, slug, title, collection, category, price, stock_count, description, details, 
    mainImage, lifestyleImage, galleryImages, imageFit, variants, 
    isFeatured, hasVictorianFrame, material 
  } = req.body;

  // Enforce clean Supabase Storage URLs across all product image fields
  const cleanMainImage = await sanitizeAndPersistImageUrl(mainImage, 'catalog');
  const cleanLifestyleImage = await sanitizeAndPersistImageUrl(lifestyleImage, 'catalog');
  const cleanGalleryImages = Array.isArray(galleryImages) 
    ? await Promise.all(galleryImages.map((img: string) => sanitizeAndPersistImageUrl(img, 'catalog')))
    : [];

  const generatedBaseSlug = String(slug || title || '')
    .toLowerCase()
    .trim()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '');
  const resolvedId = String(id || '').trim() || (generatedBaseSlug ? `${generatedBaseSlug}-${Date.now().toString(36)}` : `matilda-${Date.now()}`);
  const resolvedSlug = generatedBaseSlug || resolvedId;

  const newProd = {
    id: resolvedId,
    slug: resolvedSlug,
    title: title || 'New Product', collection: collection || 'women', category: category || 'general', price: Number(price || 0), stock_count: Number(stock_count || 0), description: description || '', 
    details: details || [], 
    mainImage: cleanMainImage || '', lifestyleImage: cleanLifestyleImage || '', 
    galleryImages: cleanGalleryImages, 
    imageFit: imageFit || 'cover', 
    variants: variants || [], 
    isFeatured: !!isFeatured, 
    hasVictorianFrame: !!hasVictorianFrame, 
    material: material || ''
  };

  // Sync to Supabase first and verify no error occurred
  const supabase = initServerSupabase();
  if (supabase) {
    try {
      const sbRow = productToSupabaseRow(newProd);
      if (sbRow) {
        const { error: upsertErr } = await supabase.from('products').upsert(sbRow, { onConflict: 'id' });
        if (upsertErr) {
          console.error("Supabase product insert error:", upsertErr);
          return res.status(500).json({ error: upsertErr.message || "Failed to save product to Supabase" });
        }
      }
    } catch (e: any) {
      console.warn("Supabase product insert notice:", e);
      return res.status(500).json({ error: e?.message || "Failed to save product to Supabase" });
    }
  }

  // Remove from deleted products registry if re-created
  if (newProd.id) deletedProductIds.delete(newProd.id);
  if (newProd.slug) deletedProductIds.delete(newProd.slug);
  persistDeletedProductsToDisk(deletedProductIds);

  inMemoryProducts = inMemoryProducts.filter(p => p.id !== newProd.id);
  inMemoryProducts.unshift(newProd);
  lastProductsFetchTime = 0;
  persistProductsToDisk(inMemoryProducts);

  res.json(newProd);
});

app.put(["/api/admin/products/:id", "/admin/products/:id"], adminAuth, async (req, res) => {
  const { id } = req.params;
  const { 
    slug, title, collection, category, price, stock_count, description, details, 
    mainImage, lifestyleImage, galleryImages, imageFit, variants, 
    isFeatured, hasVictorianFrame, material 
  } = req.body;

  // Enforce clean Supabase Storage URLs across all product image fields
  const cleanMainImage = await sanitizeAndPersistImageUrl(mainImage, 'catalog');
  const cleanLifestyleImage = await sanitizeAndPersistImageUrl(lifestyleImage, 'catalog');
  const cleanGalleryImages = Array.isArray(galleryImages) 
    ? await Promise.all(galleryImages.map((img: string) => sanitizeAndPersistImageUrl(img, 'catalog')))
    : [];

  const cleanSlug = String(slug || title || '')
    .toLowerCase()
    .trim()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '') || id;

  const updatedProd = {
    id,
    slug: cleanSlug,
    title, collection, category, price: Number(price || 0), stock_count: Number(stock_count || 0), description,
    details: details || [],
    mainImage: cleanMainImage, lifestyleImage: cleanLifestyleImage,
    galleryImages: cleanGalleryImages,
    imageFit: imageFit || 'cover',
    variants: variants || [],
    isFeatured: !!isFeatured,
    hasVictorianFrame: !!hasVictorianFrame,
    material
  };

  // Sync to Supabase first and verify no error occurred
  const supabase = initServerSupabase();
  if (supabase) {
    try {
      const sbRow = productToSupabaseRow(updatedProd);
      if (sbRow) {
        const { error: upsertErr } = await supabase.from('products').upsert(sbRow, { onConflict: 'id' });
        if (upsertErr) {
          console.error("Supabase product update error:", upsertErr);
          return res.status(500).json({ error: upsertErr.message || "Failed to update product in Supabase" });
        }
      }
    } catch (e: any) {
      console.warn("Supabase product update notice:", e);
      return res.status(500).json({ error: e?.message || "Failed to update product in Supabase" });
    }
  }

  // Unmark as deleted
  if (id) deletedProductIds.delete(id);
  if (updatedProd.slug) deletedProductIds.delete(updatedProd.slug);
  persistDeletedProductsToDisk(deletedProductIds);

  let found = false;
  inMemoryProducts = inMemoryProducts.map(p => {
    if (p.id === id || p.slug === id) {
      found = true;
      return { ...p, ...updatedProd };
    }
    return p;
  });
  if (!found) {
    inMemoryProducts.unshift(updatedProd);
  }
  lastProductsFetchTime = 0;
  persistProductsToDisk(inMemoryProducts);

  res.json(updatedProd);
});

app.delete(["/api/admin/products/:id", "/admin/products/:id"], adminAuth, async (req, res) => {
  const { id } = req.params;
  const targetId = decodeURIComponent(id).trim();
  const querySlug = (req.query.slug as string || '').toLowerCase().trim();

  const matched = inMemoryProducts.find(p => p.id === targetId || p.slug === targetId || (querySlug && p.slug === querySlug));
  const targetSlug = querySlug || matched?.slug || targetId;

  // Delete from Supabase first and check errors
  const supabase = initServerSupabase();
  if (supabase) {
    try {
      const safeId = String(targetId).replace(/[^a-zA-Z0-9_-]/g, '');
      const safeSlug = String(targetSlug).replace(/[^a-zA-Z0-9_-]/g, '');
      const filterExpr = safeSlug && safeSlug !== safeId
        ? `id.eq.${safeId},slug.eq.${safeSlug}`
        : `id.eq.${safeId},slug.eq.${safeId}`;
      const { error: delErr } = await supabase.from('products').delete().or(filterExpr);
      if (delErr) {
        console.error("Supabase product delete error:", delErr);
        return res.status(500).json({ error: delErr.message || "Failed to delete product from Supabase" });
      }
    } catch (e: any) {
      console.warn("Supabase product delete notice:", e);
      return res.status(500).json({ error: e?.message || "Failed to delete product from Supabase" });
    }
  }

  // Track in deleted products registry
  deletedProductIds.add(targetId);
  deletedProductIds.add(targetSlug);
  if (matched?.title) {
    deletedProductIds.add(matched.title.toLowerCase().replace(/[^a-z0-9]/g, '-'));
  }
  persistDeletedProductsToDisk(deletedProductIds);

  inMemoryProducts = inMemoryProducts.filter(p => {
    const pid = p.id;
    const pslug = p.slug;
    return pid !== targetId && pid !== targetSlug && pslug !== targetId && pslug !== targetSlug;
  });
  lastProductsFetchTime = 0;
  persistProductsToDisk(inMemoryProducts);

  res.json({ success: true, deletedId: targetId });
});

// Categories API (5-minute cache + SWR headers)
app.get(["/api/categories", "/categories", "/api/categories/"], async (req, res) => {
  try {
    const forceFresh = req.query.fresh === 'true';
    res.setHeader(
      'Cache-Control',
      forceFresh ? 'no-cache, no-store, must-revalidate' : 'public, max-age=300, stale-while-revalidate=600'
    );
    const catList = await fetchAuthoritativeCategories(forceFresh);
    return res.json(catList);
  } catch (err: any) {
    console.warn("Categories route fallback:", err);
    return res.json(inMemoryCategories.filter(c => !isCategoryDeleted(c)));
  }
});

app.get(["/api/admin/categories", "/admin/categories"], adminAuth, async (req, res) => {
  try {
    const forceFresh = req.query.fresh === 'true';
    res.setHeader('Cache-Control', forceFresh ? 'no-cache, no-store, must-revalidate' : 'private, max-age=60');
    const list = await fetchAuthoritativeCategories(forceFresh);
    return res.json(list);
  } catch (err: any) {
    console.warn("Admin categories route fallback:", err);
    return res.json(inMemoryCategories.filter(c => !isCategoryDeleted(c)));
  }
});

app.post(["/api/admin/categories/clear-all", "/admin/categories/clear-all"], adminAuth, async (req, res) => {
  try {
    DEFAULT_CATEGORIES.forEach(c => {
      deletedCategorySlugs.add(c.slug);
      deletedCategorySlugs.add(c.id);
    });
    inMemoryCategories.forEach(c => {
      if (c?.slug) deletedCategorySlugs.add(String(c.slug).toLowerCase());
      if (c?.id) deletedCategorySlugs.add(String(c.id).toLowerCase());
    });
    inMemoryCategories = [];
    persistCategoriesToDisk([]);

    const supabase = initServerSupabase();
    if (supabase) {
      const { error: delErr } = await supabase.from('categories').delete().neq('id', '___nonexistent___');
      if (delErr) {
        console.error("Supabase categories clear error:", delErr);
        return res.status(500).json({ error: delErr.message || "Failed to clear categories in Supabase" });
      }
    }
    await saveCategoriesMeta(supabase, true);

    return res.json({ success: true, categories: [] });
  } catch (e: any) {
    console.error("Clear all categories error:", e);
    return res.status(500).json({ error: e?.message || "Failed to clear categories" });
  }
});

app.post(["/api/admin/categories", "/admin/categories"], adminAuth, async (req, res) => {
  try {
    const { id, name, slug, description } = req.body || {};
    const cleanName = String(name || '').trim();
    if (!cleanName) {
      return res.status(400).json({ error: "Category name is required" });
    }

    const newSlug = String(slug || cleanName)
      .toLowerCase()
      .trim()
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-+|-+$/g, '') || `cat-${Date.now()}`;

    let resolvedId = String(id || '').trim() || `cat-${newSlug}-${Date.now()}`;
    const supabase = initServerSupabase();

    if (supabase) {
      const { data: existingBySlug } = await supabase
        .from('categories')
        .select('id')
        .eq('slug', newSlug)
        .maybeSingle();
      if (existingBySlug?.id) {
        resolvedId = existingBySlug.id;
      }
    }

    const newCat = {
      id: resolvedId,
      name: cleanName,
      slug: newSlug,
      description: String(description || '').trim(),
      updated_at: new Date().toISOString()
    };

    deletedCategorySlugs.delete(newSlug);
    deletedCategorySlugs.delete(newCat.id.toLowerCase());
    deletedCategorySlugs.delete(`cat-${newSlug}`);

    if (supabase) {
      const { data: savedRow, error: upsertErr } = await supabase
        .from('categories')
        .upsert(newCat, { onConflict: 'id' })
        .select(SERVER_COLUMNS.CATEGORY)
        .single();
      lastCategoriesFetchTime = 0;

      if (upsertErr) {
        console.error("Supabase category insert error:", upsertErr);
        return res.status(500).json({ error: upsertErr.message || "Failed to save category to Supabase" });
      }
      await saveCategoriesMeta(supabase, true);

      const finalCat = savedRow || newCat;
      inMemoryCategories = inMemoryCategories.filter(c => c.id !== finalCat.id && c.slug !== finalCat.slug);
      inMemoryCategories.push(finalCat);
      persistCategoriesToDisk(inMemoryCategories);
      return res.json(finalCat);
    }

    await saveCategoriesMeta(null, true);
    inMemoryCategories = inMemoryCategories.filter(c => c.id !== newCat.id && c.slug !== newCat.slug);
    inMemoryCategories.push(newCat);
    persistCategoriesToDisk(inMemoryCategories);
    return res.json(newCat);
  } catch (e: any) {
    console.error("Category create exception:", e);
    return res.status(500).json({ error: e?.message || "Failed to create category" });
  }
});

app.put(["/api/admin/categories/:id", "/admin/categories/:id"], adminAuth, async (req, res) => {
  try {
    const { id } = req.params;
    const targetId = decodeURIComponent(id).trim();
    const { name, slug, description, oldSlug } = req.body || {};

    const cleanName = String(name || 'Category').trim();
    const cleanOldSlug = String(oldSlug || targetId.replace(/^cat-/, '')).toLowerCase().trim();
    const newSlug = String(slug || cleanName)
      .toLowerCase()
      .trim()
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-+|-+$/g, '') || cleanOldSlug || `cat-${Date.now()}`;

    const supabase = initServerSupabase();
    let resolvedId = targetId;

    if (supabase) {
      const { data: existingById } = await supabase.from('categories').select('id').eq('id', targetId).maybeSingle();
      if (!existingById && cleanOldSlug) {
        const { data: existingByOldSlug } = await supabase.from('categories').select('id').eq('slug', cleanOldSlug).maybeSingle();
        if (existingByOldSlug?.id) resolvedId = existingByOldSlug.id;
      }
    }

    const updatedCat = {
      id: resolvedId,
      name: cleanName,
      slug: newSlug,
      description: String(description || '').trim(),
      updated_at: new Date().toISOString()
    };

    deletedCategorySlugs.delete(newSlug);
    deletedCategorySlugs.delete(resolvedId.toLowerCase());
    deletedCategorySlugs.delete(`cat-${newSlug}`);

    if (supabase) {
      const { data: savedRow, error: upsertErr } = await supabase
        .from('categories')
        .upsert(updatedCat, { onConflict: 'id' })
        .select(SERVER_COLUMNS.CATEGORY)
        .single();
      lastCategoriesFetchTime = 0;

      if (upsertErr) {
        console.error("Supabase category update error:", upsertErr);
        return res.status(500).json({ error: upsertErr.message || "Failed to update category in Supabase" });
      }
      await saveCategoriesMeta(supabase, true);

      let found = false;
      const finalCat = savedRow || updatedCat;
      inMemoryCategories = inMemoryCategories.map(c => {
        if (c.id === targetId || c.id === resolvedId || (c.slug && c.slug.toLowerCase() === cleanOldSlug) || (c.slug && c.slug.toLowerCase() === newSlug)) {
          found = true;
          return finalCat;
        }
        return c;
      });
      if (!found) inMemoryCategories.push(finalCat);
      persistCategoriesToDisk(inMemoryCategories);

      if (cleanOldSlug && cleanOldSlug !== newSlug) {
        deletedCategorySlugs.add(cleanOldSlug);
        deletedCategorySlugs.add(`cat-${cleanOldSlug}`);
        await saveCategoriesMeta(supabase, true);

        inMemoryProducts = inMemoryProducts.map(p => {
          const pCat = (p.category || '').toLowerCase().trim();
          if (pCat === cleanOldSlug || pCat === targetId.toLowerCase() || pCat === `cat-${cleanOldSlug}`) {
            return { ...p, category: newSlug };
          }
          return p;
        });
        persistProductsToDisk(inMemoryProducts);

        try {
          await supabase.from('products').update({ category: newSlug }).eq('category', cleanOldSlug);
        } catch (pErr) {}
      }

      return res.json(finalCat);
    }

    await saveCategoriesMeta(null, true);
    let found = false;
    inMemoryCategories = inMemoryCategories.map(c => {
      if (c.id === targetId || (c.slug && c.slug.toLowerCase() === cleanOldSlug) || (c.slug && c.slug.toLowerCase() === newSlug)) {
        found = true;
        return updatedCat;
      }
      return c;
    });
    if (!found) inMemoryCategories.push(updatedCat);
    persistCategoriesToDisk(inMemoryCategories);
    return res.json(updatedCat);
  } catch (e: any) {
    console.error("Category update exception:", e);
    return res.status(500).json({ error: e?.message || "Failed to update category" });
  }
});

app.delete(["/api/admin/categories/:id", "/admin/categories/:id"], adminAuth, async (req, res) => {
  try {
    const { id } = req.params;
    const targetId = decodeURIComponent(id).trim();
    const querySlug = String(req.query.slug || '').toLowerCase().trim();

    const matchedCat = inMemoryCategories.find(c => c.id === targetId || c.slug === targetId || (querySlug && c.slug === querySlug));
    const targetSlug = (querySlug || matchedCat?.slug || targetId.replace(/^cat-/, '')).toLowerCase().trim();

    if (targetId) deletedCategorySlugs.add(targetId.toLowerCase());
    if (targetSlug) {
      deletedCategorySlugs.add(targetSlug);
      deletedCategorySlugs.add(`cat-${targetSlug}`);
    }
    if (matchedCat?.id) deletedCategorySlugs.add(String(matchedCat.id).toLowerCase());

    inMemoryCategories = inMemoryCategories.filter(c => {
      const s = String(c.slug || '').toLowerCase().trim();
      const cid = String(c.id || '').toLowerCase().trim();
      return cid !== targetId.toLowerCase() && cid !== targetSlug && s !== targetSlug && s !== targetId.toLowerCase();
    });
    persistCategoriesToDisk(inMemoryCategories);

    const supabase = initServerSupabase();
    if (supabase) {
      if (targetId) {
        const { error: delByIdErr } = await supabase.from('categories').delete().eq('id', targetId);
        if (delByIdErr) {
          console.error("Supabase category delete by id error:", delByIdErr);
          return res.status(500).json({ error: delByIdErr.message || "Failed to delete category from Supabase" });
        }
      }
      if (targetSlug) {
        const { error: delBySlugErr } = await supabase.from('categories').delete().eq('slug', targetSlug);
        if (delBySlugErr) {
          console.error("Supabase category delete by slug error:", delBySlugErr);
          return res.status(500).json({ error: delBySlugErr.message || "Failed to delete category from Supabase" });
        }
      }
    }

    await saveCategoriesMeta(supabase, true);

    inMemoryProducts = inMemoryProducts.map(p => {
      const pCat = (p.category || '').toLowerCase().trim();
      if (pCat === targetSlug || pCat === targetId.toLowerCase() || pCat === `cat-${targetSlug}`) {
        return { ...p, category: 'general' };
      }
      return p;
    });
    persistProductsToDisk(inMemoryProducts);

    if (supabase && targetSlug) {
      try {
        await supabase.from('products').update({ category: 'general' }).eq('category', targetSlug);
      } catch (pErr) {}
    }

    return res.json({ success: true, message: "Category deleted", deletedId: targetId, deletedSlug: targetSlug });
  } catch (e: any) {
    console.error("Category delete exception:", e);
    return res.status(500).json({ error: e?.message || "Failed to delete category" });
  }
});

app.post(["/api/admin/categories/reset", "/admin/categories/reset"], adminAuth, async (req, res) => {
  try {
    deletedCategorySlugs.clear();
    const seedRows = DEFAULT_CATEGORIES.map((c, idx) => ({
      ...c,
      display_order: idx
    }));
    inMemoryCategories = [...seedRows];
    persistCategoriesToDisk(inMemoryCategories);

    const supabase = initServerSupabase();
    if (supabase) {
      await supabase.from('categories').delete().neq('id', '___nonexistent___');
      const { error: upsertErr } = await supabase.from('categories').upsert(seedRows, { onConflict: 'id' });
      if (upsertErr) {
        console.error("Supabase category reset error:", upsertErr);
        return res.status(500).json({ error: upsertErr.message || "Failed to reset categories in Supabase" });
      }
    }
    await saveCategoriesMeta(supabase, true);

    return res.json(inMemoryCategories);
  } catch (e: any) {
    console.error("Category reset exception:", e);
    return res.status(500).json({ error: e?.message || "Failed to reset categories" });
  }
});

app.get(["/api/admin/customers", "/admin/customers"], adminAuth, async (req, res) => {
  const forceFresh = req.query.fresh === 'true';
  const limit = Math.min(Math.max(1, parseInt(String(req.query.limit || '100'), 10) || 100), 250);
  const offset = Math.max(0, parseInt(String(req.query.offset || '0'), 10) || 0);
  res.setHeader('Cache-Control', forceFresh ? 'no-cache, no-store, must-revalidate' : 'private, max-age=60');

  if (
    !forceFresh &&
    lastAdminCustomersFetchTime > 0 &&
    Date.now() - lastAdminCustomersFetchTime < ADMIN_LIST_CACHE_TTL_MS &&
    inMemoryCustomers.length > 0
  ) {
    return res.json(inMemoryCustomers.slice(offset, offset + limit));
  }

  const custMap = new Map<string, any>();

  const normalizePhoneKey = (phone: string) => {
    const digits = String(phone || '').replace(/\D/g, '');
    return digits.length >= 10 ? digits.slice(-10) : String(phone || '').trim();
  };

  let supabaseCustomers: any[] = [];
  let supabaseOrders: any[] = [];
  let fetchedFromSupabase = false;

  try {
    const supabase = initServerSupabase();
    if (supabase) {
      const [custRes, ordRes] = await Promise.all([
        supabase
          .from('customers')
          .select(SERVER_COLUMNS.CUSTOMER)
          .order('total_spent', { ascending: false })
          .limit(300),
        supabase
          .from('orders')
          .select(SERVER_COLUMNS.ORDER_CUSTOMER_AGG)
          .order('created_at', { ascending: false })
          .limit(500)
      ]);
      if (!custRes.error && Array.isArray(custRes.data)) {
        supabaseCustomers = custRes.data;
        fetchedFromSupabase = true;
      }
      if (!ordRes.error && Array.isArray(ordRes.data)) {
        supabaseOrders = ordRes.data;
        fetchedFromSupabase = true;
      }
      if (fetchedFromSupabase) {
        lastAdminCustomersFetchTime = Date.now();
      }
    }
  } catch (e) {
    console.warn("Fetch admin customers notice:", e);
  }

  // 1. Seed from in-memory only if Supabase was unreachable
  if (!fetchedFromSupabase) {
    inMemoryCustomers.forEach(c => {
      const key = normalizePhoneKey(c.phone);
      if (!key) return;
      custMap.set(key, {
        name: c.name || 'Customer',
        phone: c.phone || key,
        total_spent: Number(c.total_spent || 0),
        order_count: Number(c.order_count || 0),
        is_blacklisted: Boolean(c.is_blacklisted),
        last_order_at: c.last_order_at || null
      });
    });
  }

  // 2. Merge Supabase customers table rows (preserving blacklist flags)
  supabaseCustomers.forEach((c: any) => {
    const key = normalizePhoneKey(c.phone);
    if (!key) return;
    const prev = custMap.get(key);
    custMap.set(key, {
      name: c.name || prev?.name || 'Customer',
      phone: c.phone || prev?.phone || key,
      total_spent: Number(c.total_spent ?? prev?.total_spent ?? 0),
      order_count: Number(c.order_count ?? prev?.order_count ?? 0),
      is_blacklisted: Boolean(c.is_blacklisted),
      last_order_at: c.last_order_at || prev?.last_order_at || null
    });
  });

  // 3. Reconcile real customer aggregates from active orders
  const orderAgg = new Map<string, { name: string; phone: string; total_spent: number; order_count: number; last_order_at: string | null }>();
  const mergedOrdersMap = new Map<string, any>();
  if (!fetchedFromSupabase) {
    inMemoryOrders.filter(o => !isOrderDeleted(o)).forEach(o => mergedOrdersMap.set(o.order_number || o.id, o));
  }
  supabaseOrders.filter(o => !isOrderDeleted(o)).forEach(o => mergedOrdersMap.set(o.order_number || o.id, o));

  mergedOrdersMap.forEach((o: any) => {
    if (!o?.phone) return;
    const key = normalizePhoneKey(o.phone);
    if (!key) return;
    const amt = Number(o.total_amount || 0);
    const existing = orderAgg.get(key);
    if (existing) {
      existing.total_spent += amt;
      existing.order_count += 1;
      if (!existing.name || existing.name === 'Customer') existing.name = o.customer_name || existing.name;
      if (o.created_at && (!existing.last_order_at || new Date(o.created_at) > new Date(existing.last_order_at))) {
        existing.last_order_at = o.created_at;
      }
    } else {
      orderAgg.set(key, {
        name: o.customer_name || 'Customer',
        phone: o.phone,
        total_spent: amt,
        order_count: 1,
        last_order_at: o.created_at || null
      });
    }
  });

  orderAgg.forEach((agg, key) => {
    const existing = custMap.get(key);
    if (existing) {
      custMap.set(key, {
        ...existing,
        name: existing.name && existing.name !== 'Customer' ? existing.name : agg.name,
        total_spent: Math.max(Number(existing.total_spent || 0), agg.total_spent),
        order_count: Math.max(Number(existing.order_count || 0), agg.order_count),
        last_order_at: agg.last_order_at || existing.last_order_at
      });
    } else {
      custMap.set(key, {
        ...agg,
        is_blacklisted: false
      });
    }
  });

  const finalList = Array.from(custMap.values()).sort((a, b) => Number(b.total_spent || 0) - Number(a.total_spent || 0));
  inMemoryCustomers = finalList;
  persistCustomersToDisk(finalList);
  res.json(finalList.slice(offset, offset + limit));
});

app.put(["/api/admin/customers/:phone/toggle-blacklist", "/admin/customers/:phone/toggle-blacklist"], adminAuth, async (req, res) => {
  const phone = decodeURIComponent(req.params.phone || '').trim();
  const cleanDigits = phone.replace(/\D/g, '').slice(-10);

  const matchingOrders = inMemoryOrders.filter(o => {
    const oDigits = String(o.phone || '').replace(/\D/g, '').slice(-10);
    return (o.phone === phone) || (cleanDigits && oDigits === cleanDigits);
  });
  const derivedName = matchingOrders.find(o => o.customer_name)?.customer_name || 'Customer';
  const derivedCount = matchingOrders.length;
  const derivedSpent = matchingOrders.reduce((sum, o) => sum + Number(o.total_amount || 0), 0);

  try {
    const supabase = initServerSupabase();
    if (supabase) {
      const { data: cur, error: fetchErr } = await supabase
        .from('customers')
        .select(SERVER_COLUMNS.CUSTOMER)
        .eq('phone', phone)
        .maybeSingle();
      if (fetchErr) {
        return res.status(500).json({ error: fetchErr.message || "Failed to look up customer" });
      }
      if (cur) {
        const nextStatus = !cur.is_blacklisted;
        const updatePayload: any = {
          is_blacklisted: nextStatus,
          updated_at: new Date().toISOString()
        };
        if (!cur.name && derivedName !== 'Customer') updatePayload.name = derivedName;
        const { data: savedRow, error: updErr } = await supabase
          .from('customers')
          .update(updatePayload)
          .eq('phone', phone)
          .select(SERVER_COLUMNS.CUSTOMER)
          .single();
        if (updErr) {
          return res.status(500).json({ error: updErr.message || "Failed to update blacklist status" });
        }
        const finalCust = savedRow || { ...cur, ...updatePayload };
        inMemoryCustomers = inMemoryCustomers.map(c => c.phone === phone ? { ...c, ...finalCust } : c);
        lastAdminCustomersFetchTime = 0;
        persistCustomersToDisk(inMemoryCustomers);
        return res.json(finalCust);
      } else {
        const newCust = {
          phone,
          name: derivedName,
          order_count: derivedCount || 1,
          total_spent: derivedSpent,
          is_blacklisted: true,
          updated_at: new Date().toISOString()
        };
        const { data: insertedRow, error: upsErr } = await supabase
          .from('customers')
          .upsert(newCust, { onConflict: 'phone' })
          .select(SERVER_COLUMNS.CUSTOMER)
          .single();
        if (upsErr) {
          return res.status(500).json({ error: upsErr.message || "Failed to update blacklist status" });
        }
        const finalCust = insertedRow || newCust;
        inMemoryCustomers = [...inMemoryCustomers.filter(c => c.phone !== phone), finalCust];
        lastAdminCustomersFetchTime = 0;
        persistCustomersToDisk(inMemoryCustomers);
        return res.json(finalCust);
      }
    }
  } catch (e: any) {
    console.warn("Toggle blacklist notice:", e);
    return res.status(500).json({ error: e?.message || "Failed to toggle blacklist status" });
  }

  // Fallback when Supabase is not connected
  const existing = inMemoryCustomers.find(c => c.phone === phone);
  const nextStatus = existing ? !existing.is_blacklisted : true;
  const fallbackCust = {
    phone,
    name: existing?.name || derivedName,
    order_count: existing?.order_count || derivedCount,
    total_spent: existing?.total_spent || derivedSpent,
    is_blacklisted: nextStatus
  };
  inMemoryCustomers = [...inMemoryCustomers.filter(c => c.phone !== phone), fallbackCust];
  persistCustomersToDisk(inMemoryCustomers);
  res.json(fallbackCust);
});

app.put(["/api/admin/settings", "/admin/settings"], adminAuth, async (req, res) => {
  try {
    const body = req.body || {};
    const updates: Record<string, any> = {};

    if (body.settings && typeof body.settings === 'object') {
      Object.assign(updates, body.settings);
    } else if (body.key && typeof body.key === 'string') {
      updates[body.key] = body.value;
    } else if (typeof body === 'object') {
      Object.keys(body).forEach(k => {
        if (k !== 'updated_at') updates[k] = body[k];
      });
    }

    const nextSettings = normalizeSettingsObject({ ...inMemorySettings, ...updates });

    const supabase = initServerSupabase();
    if (supabase) {
      const nowIso = new Date().toISOString();
      const salePayload = {
        id: 'sale',
        key: 'sale',
        sale_active: Boolean(nextSettings.sale_active),
        sale_title: String(nextSettings.sale_text || ''),
        sale_discount_type: String(nextSettings.sale_type || 'percentage'),
        sale_discount_amount: Number(
          nextSettings.sale_type === 'fixed'
            ? nextSettings.sale_discount_amount
            : nextSettings.sale_discount_percent
        ) || 0,
        value: {
          sale_active: Boolean(nextSettings.sale_active),
          sale_text: String(nextSettings.sale_text || ''),
          sale_discount_percent: Number(nextSettings.sale_discount_percent) || 0,
          sale_type: String(nextSettings.sale_type || 'percentage'),
          sale_discount_amount: Number(nextSettings.sale_discount_amount) || 0
        },
        updated_at: nowIso
      };

      const { error: saleUpsertErr } = await supabase
        .from('store_settings')
        .upsert(salePayload, { onConflict: 'id' });

      if (saleUpsertErr) {
        console.error("Supabase store_settings sale upsert error:", saleUpsertErr);
        return res.status(500).json({ error: saleUpsertErr.message || "Failed to save store settings to Supabase" });
      }

      const { error: allUpsertErr } = await supabase
        .from('store_settings')
        .upsert({
          id: 'store_all',
          key: 'all',
          value: nextSettings,
          updated_at: nowIso
        }, { onConflict: 'id' });

      if (allUpsertErr) {
        console.warn("Supabase store_all upsert notice:", allUpsertErr.message);
      }
    }

    inMemorySettings = nextSettings;
    cachedSettings = { ...nextSettings };
    settingsCacheExpiry = 0;
    persistSettingsToDisk(inMemorySettings);

    return res.json({ success: true, settings: inMemorySettings });
  } catch (e: any) {
    console.error("Save settings exception:", e);
    return res.status(500).json({ error: e?.message || "Failed to save store settings" });
  }
});

// --- Promo Codes & Discounts API (5-minute cache + SWR headers) ---
app.get(["/api/admin/promos", "/api/promos", "/admin/promos", "/promos"], async (req, res) => {
  const forceFresh = req.query.fresh === 'true';
  res.setHeader(
    'Cache-Control',
    forceFresh ? 'no-cache, no-store, must-revalidate' : 'public, max-age=300, stale-while-revalidate=600'
  );

  const promoList = await fetchAuthoritativePromos(forceFresh);
  res.json(promoList);
});

app.put(["/api/admin/promos", "/admin/promos"], adminAuth, async (req, res) => {
  try {
    const { promos } = req.body || {};
    if (!Array.isArray(promos)) {
      return res.status(400).json({ error: "Invalid promos payload: expected an array." });
    }

    const sanitized = promos
      .filter((p: any) => p && String(p.code || '').trim() !== '')
      .map(sanitizePromo);

    const supabase = initServerSupabase();
    if (supabase) {
      const nowIso = new Date().toISOString();
      const { error: upsertErr } = await supabase.from('store_settings').upsert({
        id: 'promos',
        key: 'promos',
        promo_codes: sanitized,
        value: { list: sanitized, initialized: true },
        updated_at: nowIso
      }, { onConflict: 'id' });

      if (upsertErr) {
        console.error("Supabase save promos error:", upsertErr);
        return res.status(500).json({ error: upsertErr.message || "Failed to persist promo codes in Supabase" });
      }
    }

    inMemoryPromos = sanitized;
    promosInitialized = true;
    lastPromosFetchTime = Date.now();
    persistPromosToDisk(inMemoryPromos);

    return res.json({ success: true, promos: inMemoryPromos });
  } catch (e: any) {
    console.error("Save promos exception:", e);
    return res.status(500).json({ error: e?.message || "Failed to save promo codes" });
  }
});

app.get(["/api/admin/analytics", "/admin/analytics"], adminAuth, async (req, res) => {
  // Always hydrate from Supabase if not yet fetched
  if (lastAdminOrdersFetchTime === 0) {
    try {
      const supabase = initServerSupabase();
      if (supabase) {
        const { data: sbOrders, error: ordErr } = await supabase
          .from('orders')
          .select(SERVER_COLUMNS.ORDER_ADMIN)
          .order('created_at', { ascending: false })
          .limit(200);
        if (!ordErr && Array.isArray(sbOrders)) {
          inMemoryOrders = sbOrders.filter((o: any) => !isOrderDeleted(o));
          lastAdminOrdersFetchTime = Date.now();
        }
      }
    } catch {}
  }

  const allOrders = inMemoryOrders.filter((o: any) => !isOrderDeleted(o));
  const paidOrders = allOrders.filter(o => o.status === 'paid' || o.status === 'shipped' || o.status === 'delivered');
  
  const grossRevenue = paidOrders.reduce((sum, o) => sum + Number(o.total_amount || 0), 0);
  const aov = paidOrders.length ? Math.round(grossRevenue / paidOrders.length) : 0;
  
  // Aggregate revenue by date for the chart
  const recentOrdersMap = paidOrders.reduce((acc: any, order: any) => {
    const date = new Date(order.created_at || Date.now()).toLocaleDateString('en-US', { month: 'short', day: 'numeric' });
    acc[date] = (acc[date] || 0) + Number(order.total_amount || 0);
    return acc;
  }, {});

  const recentOrders = Object.keys(recentOrdersMap).map(date => ({
    date,
    revenue: recentOrdersMap[date]
  })).slice(-7);

  const latestTransactions = allOrders.slice(0, 15);
  
  res.json({
    grossRevenue,
    totalPaidOrders: paidOrders.length,
    aov,
    recentOrders,
    latestTransactions
  });
});

// Global Express Error Handler to ALWAYS return JSON instead of HTML error pages
app.use((err: any, req: express.Request, res: express.Response, next: express.NextFunction) => {
  console.error("Global API Error:", err);
  if (res.headersSent) {
    return next(err);
  }
  res.status(err?.status || err?.statusCode || 500).json({
    error: err?.message || "An unexpected server error occurred."
  });
});

// --- Vite Middleware ---
async function mountVite() {
  if (process.env.VERCEL || process.env.AWS_LAMBDA_FUNCTION_NAME) return;
  if (process.env.NODE_ENV !== "production") {
    try {
      const vitePkg = ["vi", "te"].join("");
      const { createServer: createViteServer } = await import(/* @vite-ignore */ vitePkg);
      const vite = await createViteServer({
        server: { middlewareMode: true },
        appType: "spa",
      });
      app.use(vite.middlewares);
    } catch (e) {
      console.warn("Vite middleware init notice:", e);
    }
  } else {
    try {
      const distPath = path.join(process.cwd(), 'dist');
      const indexPath = path.join(distPath, 'index.html');
      app.use(express.static(distPath));
      app.get('*', (req, res) => {
        if (req.path.startsWith('/api')) {
          return res.status(404).json({ error: `API endpoint ${req.path} not found` });
        }
        if (fs.existsSync(indexPath)) {
          res.sendFile(indexPath);
        } else {
          res.status(200).send("Matilda Storefront Ready.");
        }
      });
    } catch (e) {}
  }

  try {
    app.listen(PORT, "0.0.0.0", () => {
      console.log(`Server running on http://localhost:${PORT}`);
    });
  } catch (e) {}
}

if (!process.env.VERCEL && !process.env.AWS_LAMBDA_FUNCTION_NAME) {
  mountVite();
}

export default app;
