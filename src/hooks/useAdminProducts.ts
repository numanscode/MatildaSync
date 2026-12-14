import { useState, useCallback } from 'react';
import { fetchAdminProducts, saveAdminProduct, deleteAdminProduct as apiDeleteAdminProduct, getLocalDeletedProductIds } from '../lib/adminApi';
import { getSupabase, supabaseRowToProduct, SUPABASE_COLUMNS } from '../lib/supabaseClient';

function withTimeout<T>(promise: PromiseLike<T> | Promise<T> | any, ms = 3000, fallbackVal: T): Promise<T> {
  return Promise.race([
    Promise.resolve(promise),
    new Promise<T>((resolve) => setTimeout(() => resolve(fallbackVal), ms))
  ]);
}

export const useAdminProducts = () => {
  const [products, setProducts] = useState<any[]>(() => {
    try {
      const saved = localStorage.getItem('matilda_products');
      if (saved) {
        const parsed = JSON.parse(saved);
        if (Array.isArray(parsed)) return parsed;
      }
    } catch {}
    return [];
  });
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [lastFetched, setLastFetched] = useState<Date | null>(null);

  const fetchProducts = useCallback(async (forceFresh = false) => {
    setLoading(true);
    setError(null);
    const deletedSet = getLocalDeletedProductIds();
    let loadedProducts: any[] | null = null;

    try {
      // 1. Fetch via deduplicated cached API layer (5-min staleTime unless forceFresh)
      try {
        const apiProds = await withTimeout(fetchAdminProducts({ forceFresh, limit: 150, offset: 0 }), 4000, null);
        if (Array.isArray(apiProds)) {
          loadedProducts = apiProds;
        }
      } catch (e) {
        console.warn("API products fetch notice:", e);
      }

      // 2. Direct Supabase query with explicit columns & limit only if API gave no list
      if (loadedProducts === null) {
        try {
          const client = getSupabase();
          const { data: sbProds, error: sbErr } = await withTimeout(
            client
              .from('products')
              .select(SUPABASE_COLUMNS.PRODUCT)
              .order('created_at', { ascending: false })
              .range(0, 149),
            4000,
            { data: null, error: null } as any
          );
          if (!sbErr && Array.isArray(sbProds)) {
            loadedProducts = sbProds.map(supabaseRowToProduct).filter(Boolean);
          }
        } catch (sbErr) {
          console.warn('Supabase direct fetch notice:', sbErr);
        }
      }

      // 3. LocalStorage fallback if nothing loaded yet
      if (loadedProducts === null) {
        try {
          const saved = localStorage.getItem('matilda_products');
          if (saved) {
            const parsed = JSON.parse(saved);
            if (Array.isArray(parsed)) {
              loadedProducts = parsed;
            }
          }
        } catch {}
      }

      // If still null, empty list (no preset dummy data injected)
      if (!loadedProducts) {
        loadedProducts = [];
      }

      // Filter out deleted products and normalize
      const activeProducts = loadedProducts.filter(p => !deletedSet.has(p.id) && !deletedSet.has(p.slug));

      const normalized = activeProducts.map((p: any) => {
        const rawVariants = Array.isArray(p.variants) && p.variants.length > 0
          ? p.variants
          : [{ id: 'v1', name: 'One Size', inStock: true, stock: Number(p.stock_count) || 0 }];

        const variants = rawVariants.map((v: any, idx: number) => {
          const stock = typeof v.stock === 'number'
            ? v.stock
            : (v.stock !== undefined ? Number(v.stock) || 0 : (v.inStock === false ? 0 : 0));
          return {
            id: v.id || `v_${idx + 1}`,
            name: v.name || 'One Size',
            stock,
            inStock: typeof v.inStock === 'boolean' ? (stock > 0 && v.inStock) : stock > 0
          };
        });

        const totalVariantStock = variants.reduce((sum: number, v: any) => sum + (v.stock || 0), 0);

        return {
          id: p.id,
          slug: p.slug || p.id,
          title: p.title || p.name || 'Product',
          collection: p.collection || 'women',
          category: p.category || 'general',
          price: Number(p.price || 0),
          stock_count: p.stock_count !== undefined && p.stock_count !== null ? Number(p.stock_count) : totalVariantStock,
          description: p.description || '',
          details: Array.isArray(p.details) ? p.details : [],
          mainImage: p.mainImage || p.image || p.image_url || '',
          lifestyleImage: p.lifestyleImage || p.hover_image || p.hover_image_url || p.mainImage || '',
          galleryImages: Array.isArray(p.galleryImages) ? p.galleryImages : [],
          imageFit: p.imageFit || 'cover',
          isFeatured: !!p.isFeatured,
          hasVictorianFrame: !!p.hasVictorianFrame,
          variants,
          material: p.material || '',
          created_at: p.created_at,
          updated_at: p.updated_at
        };
      });

      setProducts(normalized);
      setLastFetched(new Date());
      try {
        localStorage.setItem('matilda_products', JSON.stringify(normalized));
      } catch {}
    } catch (err: any) {
      console.error("Fetch products fatal error:", err);
      setError(err?.message || "Failed to load products");
    } finally {
      setLoading(false);
    }
  }, []);

  const saveProduct = async (productData: any, id?: string) => {
    const filteredVariants = productData.variants ? productData.variants.filter((v: any) => v.name && v.name.trim() !== '') : [];
    const normalizedVariants = (filteredVariants.length > 0 ? filteredVariants : [{ id: 'v1', name: 'One Size', inStock: true, stock: 10 }]).map((v: any, idx: number) => {
      const stock = typeof v.stock === 'number' ? v.stock : Math.max(0, parseInt(v.stock, 10) || 0);
      return {
        id: v.id || `v_${idx + 1}`,
        name: v.name,
        stock,
        inStock: stock > 0
      };
    });
    const totalStock = normalizedVariants.reduce((a: number, b: any) => a + (b.stock || 0), 0);

    const targetSlug = (productData.slug || productData.title || '').toLowerCase().trim().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '');
    const targetId = id || productData.id || (targetSlug ? `${targetSlug}-${Date.now().toString(36)}` : `prod_${Date.now()}`);
    const payload = {
      ...productData,
      id: targetId,
      slug: targetSlug || targetId,
      stock_count: totalStock,
      details: Array.isArray(productData.details) ? productData.details.filter((d: string) => d && d.trim() !== '') : [],
      galleryImages: Array.isArray(productData.galleryImages) ? productData.galleryImages.filter((g: string) => g && g.trim() !== '') : [],
      variants: normalizedVariants
    };

    // Wait for persistent save BEFORE dispatching sync / final state commit
    const saved = await saveAdminProduct(payload, !!id);
    const committed = saved ? { ...payload, ...saved } : payload;

    setProducts((prev) => {
      const next = id
        ? prev.map(p => (p.id === id || p.slug === id || p.id === committed.id) ? { ...p, ...committed } : p)
        : [committed, ...prev.filter(p => p.id !== committed.id && p.id !== targetId)];
      try {
        localStorage.setItem('matilda_products', JSON.stringify(next));
      } catch {}
      return next;
    });

    return committed;
  };

  const deleteProduct = async (id: string, slug?: string) => {
    await apiDeleteAdminProduct(id, slug);

    setProducts((prev) => {
      const next = prev.filter((p) => p.id !== id && (!slug || p.slug !== slug));
      try {
        localStorage.setItem('matilda_products', JSON.stringify(next));
      } catch {}
      return next;
    });
  };

  return {
    products,
    loading,
    error,
    lastFetched,
    fetchProducts,
    saveProduct,
    deleteProduct
  };
};
