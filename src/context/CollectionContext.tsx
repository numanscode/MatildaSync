import React, { createContext, useContext, useState, useEffect, useCallback, useMemo, useRef } from 'react';
import { CollectionType, Product, ProductVariant, CartItem, CategoryOption } from '../types';
import { PRODUCTS as DEFAULT_CATALOG } from '../data/products';
import { 
  fetchPublicProducts, 
  fetchPublicCategories, 
  saveAdminProduct, 
  deleteAdminProduct, 
  saveAdminCategory, 
  deleteAdminCategory, 
  clearAllAdminCategories,
  resetAdminCategories,
  getLocalDeletedProductIds
} from '../lib/adminApi';
import { subscribeToSync } from '../lib/syncChannel';

interface CollectionContextType {
  collection: CollectionType;
  setCollection: (c: CollectionType) => void;
  toggleCollection: () => void;
  isLoading: boolean;
  
  // Page View Mode (Brand Home vs Dedicated Shop Page)
  viewMode: 'brand' | 'shop';
  setViewMode: (mode: 'brand' | 'shop') => void;
  openShop: (col?: CollectionType) => void;
  openBrand: () => void;
  
  // Catalogue Management
  products: Product[];
  addProduct: (newProduct: Omit<Product, 'id'> & { id?: string }) => void;
  updateProduct: (updatedProduct: Product) => void;
  removeProduct: (productId: string) => void;
  resetProductsToDefault: () => void;
  isManagementOpen: boolean;
  setIsManagementOpen: (open: boolean) => void;
  toggleManagement: () => void;

  // Category / Type Management
  categories: CategoryOption[];
  addCategory: (cat: CategoryOption) => Promise<void>;
  updateCategory: (cat: CategoryOption) => Promise<void>;
  removeCategory: (catId: string, catSlug?: string) => Promise<void>;
  clearAllCategories: () => Promise<void>;
  resetCategoriesToDefault: () => Promise<void>;

  // Cart
  cart: CartItem[];
  addToCart: (product: Product, variant: ProductVariant) => void;
  removeFromCart: (productId: string, variantId: string) => void;
  updateQuantity: (productId: string, variantId: string, delta: number) => void;
  clearCart: () => void;
  cartTotal: number;
  cartCount: number;
  isCartOpen: boolean;
  setIsCartOpen: (open: boolean) => void;

  // Modals & Drawers
  selectedProduct: Product | null;
  openProductModal: (product: Product) => void;
  closeProductModal: () => void;

  // Wishlist (persistent)
  wishlistIds: string[];
  wishlistProducts: Product[];
  wishlistCount: number;
  toggleWishlist: (productId: string) => void;
  isWishlisted: (productId: string) => boolean;
  isWishlistOpen: boolean;
  setIsWishlistOpen: (open: boolean) => void;

  // Lookbook Styling Notes Drawer
  lookbookProduct: Product | null;
  openLookbook: (product: Product) => void;
  closeLookbook: () => void;
  
  isSayHelloOpen: boolean;
  setIsSayHelloOpen: (open: boolean) => void;

  // Dynamic Search
  isSearchOpen: boolean;
  setIsSearchOpen: (open: boolean) => void;

  // Checkout Handoff
  isCheckoutHandoff: boolean;
  triggerCheckoutHandoff: () => void;
}

const DEFAULT_CATEGORIES: CategoryOption[] = [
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

function areProductListsEqual(a: Product[], b: Product[]): boolean {
  if (a.length !== b.length) return false;
  for (let i = 0; i < a.length; i++) {
    if (
      a[i].id !== b[i].id ||
      a[i].price !== b[i].price ||
      a[i].stock_count !== b[i].stock_count ||
      a[i].title !== b[i].title ||
      a[i].mainImage !== b[i].mainImage ||
      a[i].lifestyleImage !== b[i].lifestyleImage ||
      a[i].isFeatured !== b[i].isFeatured
    ) {
      return false;
    }
  }
  return true;
}

const CollectionContext = createContext<CollectionContextType | undefined>(undefined);

export const CollectionProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const [collection, setCollectionState] = useState<CollectionType>(() => {
    if (typeof window !== 'undefined') {
      const params = new URLSearchParams(window.location.search);
      const col = params.get('collection')?.toLowerCase();
      if (col === 'men' || col === 'women') return col;
    }
    return 'women';
  });

  const [viewMode, setViewMode] = useState<'brand' | 'shop'>(() => {
    if (typeof window !== 'undefined') {
      const params = new URLSearchParams(window.location.search);
      if (params.get('view') === 'shop' || window.location.pathname === '/shop' || window.location.pathname === '/catalog') {
        return 'shop';
      }
    }
    return 'brand';
  });

  const [isLoading, setIsLoading] = useState<boolean>(true);
  const [cart, setCart] = useState<CartItem[]>(() => {
    try {
      const saved = localStorage.getItem('matilda_cart');
      if (saved) {
        const parsed = JSON.parse(saved);
        if (Array.isArray(parsed)) return parsed;
      }
    } catch {}
    return [];
  });
  const [isCartOpen, setIsCartOpen] = useState<boolean>(false);
  const [selectedProduct, setSelectedProduct] = useState<Product | null>(null);
  const [wishlistIds, setWishlistIds] = useState<string[]>(() => {
    try {
      const saved = localStorage.getItem('matilda_wishlist');
      if (saved) {
        const parsed = JSON.parse(saved);
        if (Array.isArray(parsed)) return parsed.filter((id) => typeof id === 'string');
      }
    } catch {}
    return [];
  });
  const [isWishlistOpen, setIsWishlistOpen] = useState<boolean>(false);
  const [lookbookProduct, setLookbookProduct] = useState<Product | null>(null);
  const [isSayHelloOpen, setIsSayHelloOpen] = useState<boolean>(false);
  const [isSearchOpen, setIsSearchOpen] = useState<boolean>(false);
  const [isCheckoutHandoff, setIsCheckoutHandoff] = useState<boolean>(false);

  const openShop = (col?: CollectionType) => {
    if (col) {
      setCollectionState(col);
    }
    setViewMode('shop');
    window.scrollTo({ top: 0, behavior: 'smooth' });
    const url = new URL(window.location.href);
    url.searchParams.set('view', 'shop');
    if (col) url.searchParams.set('collection', col);
    window.history.pushState({}, '', url.toString());
  };

  const openBrand = () => {
    setCollectionState('women');
    setViewMode('brand');
    window.scrollTo({ top: 0, behavior: 'smooth' });
    const url = new URL(window.location.href);
    url.searchParams.set('view', 'brand');
    url.searchParams.set('collection', 'women');
    window.history.pushState({}, '', url.toString());
  };
  
  // DAPMAT Catalogue & Categories Management State with instant resilient hydration
  const [products, setProducts] = useState<Product[]>(() => {
    try {
      const saved = localStorage.getItem('matilda_products');
      if (saved) {
        const parsed = JSON.parse(saved);
        if (Array.isArray(parsed) && parsed.length > 0) {
          const hasDeadHost = parsed.some((p: any) =>
            String(p?.mainImage || '').includes('wagfmihahpdgoqgghpzf.supabase.co')
          );
          if (!hasDeadHost) {
            return parsed;
          }
          localStorage.removeItem('matilda_products');
        }
      }
    } catch {}
    return DEFAULT_CATALOG;
  });
  const [categories, setCategories] = useState<CategoryOption[]>(() => {
    try {
      const saved = localStorage.getItem('matilda_categories');
      if (saved) {
        const parsed = JSON.parse(saved);
        if (Array.isArray(parsed)) return parsed;
      }
    } catch {}
    return DEFAULT_CATEGORIES;
  });
  const [isManagementOpen, setIsManagementOpen] = useState<boolean>(false);

  const isRefreshingRef = useRef(false);
  const pendingRefreshRef = useRef(false);
  const pendingForceFreshRef = useRef(false);

  // Sync load products and categories from backend API / Supabase
  const refreshCatalogue = useCallback(async (forceFresh = false) => {
    if (isRefreshingRef.current) {
      pendingRefreshRef.current = true;
      if (forceFresh) pendingForceFreshRef.current = true;
      return;
    }
    isRefreshingRef.current = true;
    const deletedSet = getLocalDeletedProductIds();

    try {
      setIsLoading(true);

      // 1. Fetch Products from backend API / Supabase
      const fetchedProds = await fetchPublicProducts(undefined, undefined, forceFresh);
      if (Array.isArray(fetchedProds) && fetchedProds.length > 0) {
        const activeProds = fetchedProds.filter((p: any) => !deletedSet.has(p.id) && !deletedSet.has(p.slug));
        if (activeProds.length > 0) {
          const normalized = activeProds.map((p: any) => {
            const variants = Array.isArray(p.variants) && p.variants.length > 0 ? p.variants.map((v: any, idx: number) => {
              const stock = typeof v.stock === 'number'
                ? v.stock
                : (v.stock !== undefined ? Number(v.stock) || 0 : (v.inStock === false ? 0 : 10));
              return {
                id: v.id || `v${idx + 1}`,
                name: v.name || v.size || 'One Size',
                stock,
                inStock: typeof v.inStock !== 'undefined' ? (stock > 0 && v.inStock) : stock > 0
              };
            }) : [{ id: 'v1', name: 'One Size', inStock: true, stock: 10 }];

            const totalVariantStock = variants.reduce((sum: number, v: any) => sum + (v.stock || 0), 0);
            const stock_count = (p.stock_count !== undefined && p.stock_count !== null && Number(p.stock_count) >= 0)
              ? Number(p.stock_count)
              : totalVariantStock;

            return {
              id: p.id,
              slug: p.slug || p.id,
              title: p.title || p.name,
              collection: p.collection || (p.category === 'men' ? 'men' : 'women'),
              category: p.category || 'general',
              price: Number(p.price || 0),
              original_price: p.original_price ? Number(p.original_price) : undefined,
              tagline: p.tagline || undefined,
              stock_count,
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

          setProducts((prev) => {
            if (areProductListsEqual(prev, normalized)) {
              return prev;
            }
            try {
              localStorage.setItem('matilda_products', JSON.stringify(normalized));
            } catch {}
            return normalized;
          });
        }
      }

      // 2. Fetch Categories from backend / Supabase
      try {
        const fetchedCats = await fetchPublicCategories(forceFresh);
        if (Array.isArray(fetchedCats)) {
          setCategories((prev) => {
            if (
              prev.length === fetchedCats.length &&
              prev.every((c, idx) => c.id === fetchedCats[idx].id && c.name === fetchedCats[idx].name && c.slug === fetchedCats[idx].slug && (c.description || '') === (fetchedCats[idx].description || ''))
            ) {
              return prev;
            }
            return fetchedCats;
          });
        }
      } catch (e) {
        console.warn("Failed to fetch public categories:", e);
      }
    } catch (e) {
      console.warn("Failed to fetch public products:", e);
    } finally {
      setIsLoading(false);
      isRefreshingRef.current = false;
      if (pendingRefreshRef.current) {
        const shouldForce = pendingForceFreshRef.current;
        pendingRefreshRef.current = false;
        pendingForceFreshRef.current = false;
        setTimeout(() => refreshCatalogue(shouldForce), 150);
      }
    }
  }, []);

  useEffect(() => {
    refreshCatalogue(false);

    const handlePopState = () => {
      const params = new URLSearchParams(window.location.search);
      const view = params.get('view');
      const col = params.get('collection')?.toLowerCase();
      if (window.location.pathname === '/shop' || view === 'shop') {
        setViewMode('shop');
      } else if (view === 'brand') {
        setViewMode('brand');
      }
      if (col === 'men' || col === 'women') {
        setCollectionState(col);
      }
    };
    window.addEventListener('popstate', handlePopState);

    const unsubscribe = subscribeToSync((msg) => {
      if (msg.type === 'CATALOGUE_UPDATED' || msg.type === 'CATEGORIES_UPDATED') {
        refreshCatalogue(true);
      }
    });

    return () => {
      window.removeEventListener('popstate', handlePopState);
      unsubscribe();
    };
  }, [refreshCatalogue]);

  // Sync products and categories to local storage (Fallback)
  useEffect(() => {
    try {
      localStorage.setItem('matilda_products', JSON.stringify(products));
    } catch (err) {}
  }, [products]);

  useEffect(() => {
    try {
      localStorage.setItem('matilda_categories', JSON.stringify(categories));
    } catch (err) {}
  }, [categories]);

  useEffect(() => {
    try {
      localStorage.setItem('matilda_cart', JSON.stringify(cart));
    } catch (err) {}
  }, [cart]);

  useEffect(() => {
    try {
      localStorage.setItem('matilda_wishlist', JSON.stringify(wishlistIds));
    } catch (err) {}
  }, [wishlistIds]);

  const addCategory = async (newCat: CategoryOption) => {
    const slug = (newCat.slug || newCat.name)
      .toLowerCase()
      .trim()
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-+|-+$/g, '') || `cat-${Date.now()}`;
    const formatted = { ...newCat, slug };
    const saved = await saveAdminCategory(formatted, false);
    const finalCat: CategoryOption = {
      id: saved?.id || formatted.id,
      name: saved?.name || formatted.name,
      slug: saved?.slug || formatted.slug,
      description: saved?.description ?? formatted.description ?? ''
    };
    setCategories((prev) => {
      const filtered = prev.filter((c) => c.slug !== finalCat.slug && c.id !== finalCat.id);
      return [...filtered, finalCat];
    });
  };

  const updateCategory = async (updatedCat: CategoryOption) => {
    const oldSlug = (updatedCat.oldSlug || updatedCat.slug || '').toLowerCase().trim();
    const newSlug = (updatedCat.slug || updatedCat.name)
      .toLowerCase()
      .trim()
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-+|-+$/g, '') || oldSlug || `cat-${Date.now()}`;
    const formatted = { ...updatedCat, slug: newSlug };

    const saved = await saveAdminCategory(formatted, true);
    const finalCat: CategoryOption = {
      id: saved?.id || formatted.id,
      name: saved?.name || formatted.name,
      slug: saved?.slug || formatted.slug,
      description: saved?.description ?? formatted.description ?? ''
    };

    setCategories((prev) =>
      prev.map((c) =>
        c.id === updatedCat.id || c.id === finalCat.id || c.slug === oldSlug || c.slug === finalCat.slug
          ? finalCat
          : c
      )
    );

    if (oldSlug && oldSlug !== finalCat.slug) {
      setProducts((prev) => prev.map((p) => {
        const pCat = (p.category || '').toLowerCase().trim();
        if (pCat === oldSlug || pCat === finalCat.id.toLowerCase()) {
          return { ...p, category: finalCat.slug };
        }
        return p;
      }));
    }
  };

  const removeCategory = async (catId: string, catSlug?: string) => {
    const targetCat = categories.find((c) => c.id === catId || c.slug === catId || (catSlug && c.slug === catSlug));
    const targetSlug = (catSlug || targetCat?.slug || catId.replace(/^cat-/, '')).toLowerCase().trim();
    const targetId = targetCat?.id || catId;

    const prevCategories = categories;
    setCategories((prev) => prev.filter((c) => c.id !== targetId && c.id !== catId && c.slug !== targetSlug && c.slug !== targetId.toLowerCase()));

    try {
      await deleteAdminCategory(targetId, targetSlug);
      setProducts((prev) => prev.map((p) => {
        const pCat = (p.category || '').toLowerCase().trim();
        if (pCat === targetSlug || pCat === targetId.toLowerCase() || pCat === `cat-${targetSlug}`) {
          return { ...p, category: 'general' };
        }
        return p;
      }));
      window.dispatchEvent(new Event('matilda-catalogue-updated'));
    } catch (err) {
      setCategories(prevCategories);
      throw err;
    }
  };

  const clearAllCategories = async () => {
    const prevCategories = categories;
    setCategories([]);
    try {
      await clearAllAdminCategories();
    } catch (err) {
      setCategories(prevCategories);
      throw err;
    }
  };

  const resetCategoriesToDefault = async () => {
    const restored = await resetAdminCategories();
    setCategories(restored);
  };

  // Global Keypress listener for secret sequence "dapmat"
  useEffect(() => {
    let keySequence = '';
    const handleKeyDown = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      if (target && (target.tagName === 'INPUT' || target.tagName === 'TEXTAREA' || target.isContentEditable)) {
        return;
      }
      if (e.key.length > 1) return;

      keySequence = (keySequence + e.key.toLowerCase()).slice(-10);
      if (keySequence.endsWith('dapmat')) {
        setIsManagementOpen((prev) => !prev);
        keySequence = '';
      }
    };

    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, []);

  const addProduct = async (newProductData: Omit<Product, 'id'> & { id?: string }) => {
    const id = newProductData.id || `matilda-${Date.now().toString(36)}`;
    const product: Product = { ...newProductData, id };
    const prevProducts = products;
    setProducts((prev) => [product, ...prev]);

    try {
      await saveAdminProduct(product, false);
    } catch (err) {
      setProducts(prevProducts);
      throw err;
    }
  };

  const updateProduct = async (updatedProduct: Product) => {
    const prevProducts = products;
    const prevSelected = selectedProduct;
    setProducts((prev) => prev.map((p) => (p.id === updatedProduct.id ? updatedProduct : p)));
    if (selectedProduct?.id === updatedProduct.id) {
      setSelectedProduct(updatedProduct);
    }

    try {
      await saveAdminProduct(updatedProduct, true);
    } catch (err) {
      setProducts(prevProducts);
      setSelectedProduct(prevSelected);
      throw err;
    }
  };

  const removeProduct = async (productId: string) => {
    const matched = products.find(p => p.id === productId);
    const prevProducts = products;
    setProducts((prev) => prev.filter((p) => p.id !== productId && (!matched?.slug || p.slug !== matched.slug)));
    if (selectedProduct?.id === productId) {
      setSelectedProduct(null);
    }

    try {
      await deleteAdminProduct(productId, matched?.slug);
    } catch (err) {
      setProducts(prevProducts);
      throw err;
    }
  };

  const resetProductsToDefault = () => {
    try {
      localStorage.removeItem('matilda_products');
    } catch {
      // ignore
    }
    refreshCatalogue();
  };

  const toggleManagement = () => setIsManagementOpen((prev) => !prev);

  // Set html data-collection attribute on mount, viewMode change and collection change
  useEffect(() => {
    const activeTheme = (viewMode === 'shop' && collection === 'men') ? 'men' : 'women';
    document.documentElement.setAttribute('data-collection', activeTheme);
  }, [collection, viewMode]);

  // Preloader timeout and font load detection
  useEffect(() => {
    const timer = setTimeout(() => {
      setIsLoading(false);
    }, 250);
    return () => clearTimeout(timer);
  }, []);

  // Listen to URL search params for product shallow routing & view mode
  useEffect(() => {
    const handleUrlSync = () => {
      const params = new URLSearchParams(window.location.search);
      const productSlug = params.get('product');
      const colParam = params.get('collection');
      const viewParam = params.get('view');

      if (viewParam === 'shop' || productSlug) {
        setViewMode('shop');
      } else if (viewParam === 'brand') {
        setViewMode('brand');
        if (!colParam) {
          setCollectionState('women');
        }
      }

      if (colParam === 'women' || colParam === 'men') {
        setCollectionState(colParam);
      }

      if (productSlug) {
        const found = products.find((p) => p.slug === productSlug || p.id === productSlug);
        if (found) {
          setSelectedProduct(found);
        }
      } else {
        setSelectedProduct(null);
      }
    };

    handleUrlSync();
    window.addEventListener('popstate', handleUrlSync);
    return () => window.removeEventListener('popstate', handleUrlSync);
  }, [products]);

  const setCollection = (newCollection: CollectionType) => {
    setCollectionState(newCollection);
    const url = new URL(window.location.href);
    url.searchParams.set('collection', newCollection);
    window.history.pushState({}, '', url.toString());
  };

  const toggleCollection = () => {
    const next = collection === 'women' ? 'men' : 'women';
    setCollection(next);
  };

  // Shallow routing modal triggers
  const openProductModal = (product: Product) => {
    setSelectedProduct(product);
    const url = new URL(window.location.href);
    url.searchParams.set('product', product.slug);
    window.history.pushState({}, '', url.toString());
  };

  const closeProductModal = () => {
    setSelectedProduct(null);
    const url = new URL(window.location.href);
    url.searchParams.delete('product');
    window.history.pushState({}, '', url.toString());
  };

  // Wishlist operations
  const toggleWishlist = useCallback((productId: string) => {
    if (!productId) return;
    setWishlistIds((prev) =>
      prev.includes(productId) ? prev.filter((id) => id !== productId) : [productId, ...prev]
    );
  }, []);

  const isWishlisted = useCallback(
    (productId: string) => wishlistIds.includes(productId),
    [wishlistIds]
  );

  const wishlistProducts = useMemo(
    () =>
      wishlistIds
        .map((id) => products.find((p) => p.id === id || p.slug === id))
        .filter(Boolean) as Product[],
    [wishlistIds, products]
  );

  const wishlistCount = wishlistProducts.length;

  const openLookbook = useCallback((product: Product) => {
    setLookbookProduct(product);
  }, []);

  const closeLookbook = useCallback(() => {
    setLookbookProduct(null);
  }, []);

  // Cart operations with live variant stock clamping
  const getVariantMaxStock = (product: Product, variant: ProductVariant): number => {
    const liveProduct = products.find((p) => p.id === product.id);
    const liveVariant = liveProduct?.variants?.find((v) => v.id === variant.id) || variant;
    if (typeof liveVariant.stock === 'number') {
      return Math.max(0, liveVariant.stock);
    }
    if (liveVariant.inStock === false) return 0;
    return typeof liveProduct?.stock_count === 'number' ? Math.max(0, liveProduct.stock_count) : 25;
  };

  const addToCart = (product: Product, variant: ProductVariant) => {
    if (!product || !variant) return;
    const maxStock = getVariantMaxStock(product, variant);
    if (maxStock <= 0) return;

    setCart((prevCart) => {
      const existingIndex = prevCart.findIndex(
        (item) => item.product.id === product.id && item.selectedVariant.id === variant.id
      );
      if (existingIndex > -1) {
        const updated = [...prevCart];
        const newQty = updated[existingIndex].quantity + 1;
        updated[existingIndex] = {
          ...updated[existingIndex],
          quantity: Math.min(maxStock, newQty)
        };
        return updated;
      }
      return [...prevCart, { product, selectedVariant: variant, quantity: 1 }];
    });
    setIsCartOpen(true);
  };

  const removeFromCart = (productId: string, variantId: string) => {
    setCart((prev) => prev.filter((item) => !(item.product.id === productId && item.selectedVariant.id === variantId)));
  };

  const updateQuantity = (productId: string, variantId: string, delta: number) => {
    setCart((prev) =>
      prev
        .map((item) => {
          if (item.product.id === productId && item.selectedVariant.id === variantId) {
            const maxStock = getVariantMaxStock(item.product, item.selectedVariant);
            const newQty = item.quantity + delta;
            if (newQty <= 0) return null;
            return { ...item, quantity: Math.min(Math.max(1, maxStock), newQty) };
          }
          return item;
        })
        .filter(Boolean) as CartItem[]
    );
  };

  const clearCart = () => {
    setCart([]);
  };

  const cartTotal = cart.reduce((sum, item) => sum + item.product.price * item.quantity, 0);
  const cartCount = cart.reduce((sum, item) => sum + item.quantity, 0);

  const triggerCheckoutHandoff = () => {
    setIsCheckoutHandoff(true);
    setTimeout(() => {
      // Complete handoff view
    }, 400);
  };

  const contextValue = useMemo(
    () => ({
      collection,
      setCollection,
      toggleCollection,
      isLoading,
      viewMode,
      setViewMode,
      openShop,
      openBrand,
      products,
      addProduct,
      updateProduct,
      removeProduct,
      resetProductsToDefault,
      isManagementOpen,
      setIsManagementOpen,
      toggleManagement,
      categories,
      addCategory,
      updateCategory,
      removeCategory,
      clearAllCategories,
      resetCategoriesToDefault,
      cart,
      addToCart,
      removeFromCart,
      updateQuantity,
      clearCart,
      cartTotal,
      cartCount,
      isCartOpen,
      setIsCartOpen,
      selectedProduct,
      openProductModal,
      closeProductModal,
      wishlistIds,
      wishlistProducts,
      wishlistCount,
      toggleWishlist,
      isWishlisted,
      isWishlistOpen,
      setIsWishlistOpen,
      lookbookProduct,
      openLookbook,
      closeLookbook,
      isSayHelloOpen,
      setIsSayHelloOpen,
      isSearchOpen,
      setIsSearchOpen,
      isCheckoutHandoff,
      triggerCheckoutHandoff,
    }),
    [
      collection,
      isLoading,
      viewMode,
      products,
      isManagementOpen,
      categories,
      cart,
      cartTotal,
      cartCount,
      isCartOpen,
      selectedProduct,
      wishlistIds,
      wishlistProducts,
      wishlistCount,
      toggleWishlist,
      isWishlisted,
      isWishlistOpen,
      lookbookProduct,
      openLookbook,
      closeLookbook,
      isSayHelloOpen,
      isSearchOpen,
      isCheckoutHandoff,
    ]
  );

  return (
    <CollectionContext.Provider value={contextValue}>
      {children}
    </CollectionContext.Provider>
  );
};

export const useCollection = () => {
  const context = useContext(CollectionContext);
  if (!context) {
    throw new Error('useCollection must be used within CollectionProvider');
  }
  return context;
};
