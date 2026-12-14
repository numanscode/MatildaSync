import React, { useState, useEffect, useMemo, memo, useRef } from 'react';
import { motion, AnimatePresence } from 'motion/react';
import { useCollection } from '../context/CollectionContext';
import { Product } from '../types';
import {
  ShoppingBag,
  ArrowLeft,
  SlidersHorizontal,
  ChevronLeft,
  ChevronRight,
  Heart,
  Sparkles,
  X,
  ArrowUpDown,
} from 'lucide-react';
import { ProductImage } from './ProductImage';

type SortOption = 'featured' | 'price-asc' | 'price-desc' | 'newest';

function getProductTotalStock(p: Product): number {
  if (p.variants && p.variants.length > 0) {
    return p.variants.reduce(
      (sum, v) => sum + (typeof v.stock === 'number' ? v.stock : v.inStock ? 5 : 0),
      0
    );
  }
  return typeof p.stock_count === 'number' ? p.stock_count : 10;
}

export const ProductGrid: React.FC = () => {
  const {
    collection,
    setCollection,
    openProductModal,
    products,
    categories,
    openBrand,
    isLoading,
    wishlistIds,
  } = useCollection();

  const [activeCategory, setActiveCategory] = useState<string>('all');
  const [inStockOnly, setInStockOnly] = useState<boolean>(false);
  const [wishlistOnly, setWishlistOnly] = useState<boolean>(false);
  const [selectedMaterials, setSelectedMaterials] = useState<string[]>([]);
  const [minPrice, setMinPrice] = useState<string>('');
  const [maxPrice, setMaxPrice] = useState<string>('');
  const [sortBy, setSortBy] = useState<SortOption>('featured');
  const [isFilterDrawerOpen, setIsFilterDrawerOpen] = useState<boolean>(false);
  const [currentPage, setCurrentPage] = useState<number>(1);
  const ITEMS_PER_PAGE = 8;

  // Dynamic materials extracted from products in active collection
  const availableMaterials = useMemo(() => {
    const set = new Set<string>();
    products.forEach((p) => {
      const m = (p.material || '').trim().toLowerCase();
      if (m) set.add(m);
    });
    return Array.from(set).sort();
  }, [products]);

  const toggleMaterial = (mat: string) => {
    setSelectedMaterials((prev) =>
      prev.includes(mat) ? prev.filter((m) => m !== mat) : [...prev, mat]
    );
  };

  const activeFilterCount = useMemo(() => {
    let count = 0;
    if (activeCategory !== 'all') count += 1;
    if (inStockOnly) count += 1;
    if (wishlistOnly) count += 1;
    if (selectedMaterials.length > 0) count += selectedMaterials.length;
    if (minPrice.trim() !== '' || maxPrice.trim() !== '') count += 1;
    return count;
  }, [activeCategory, inStockOnly, wishlistOnly, selectedMaterials, minPrice, maxPrice]);

  const filteredProducts = useMemo(() => {
    const minP = minPrice.trim() !== '' ? Number(minPrice) : null;
    const maxP = maxPrice.trim() !== '' ? Number(maxPrice) : null;

    const list = products.filter((p) => {
      const pCol = (p.collection || 'women').toLowerCase();
      const targetCol = (collection || 'women').toLowerCase();
      const matchesCollection =
        pCol === targetCol || pCol === 'both' || pCol === 'all' || targetCol === 'all';
      if (!matchesCollection) return false;

      const pCat = (p.category || '').toLowerCase().trim();
      const actCat = (activeCategory || 'all').toLowerCase().trim();
      const selectedCatObj = categories.find(
        (c) =>
          c.slug?.toLowerCase() === actCat ||
          c.id?.toLowerCase() === actCat ||
          c.name?.toLowerCase() === actCat
      );

      const matchesCategory =
        actCat === 'all' ||
        pCat === actCat ||
        (selectedCatObj &&
          (pCat === selectedCatObj.slug?.toLowerCase() ||
            pCat === selectedCatObj.name?.toLowerCase() ||
            pCat === selectedCatObj.id?.toLowerCase()));
      if (!matchesCategory) return false;

      if (inStockOnly && getProductTotalStock(p) <= 0) return false;
      if (wishlistOnly && !wishlistIds.includes(p.id)) return false;

      if (selectedMaterials.length > 0) {
        const pMat = (p.material || '').trim().toLowerCase();
        if (!selectedMaterials.some((m) => pMat.includes(m))) return false;
      }

      if (minP !== null && !Number.isNaN(minP) && p.price < minP) return false;
      if (maxP !== null && !Number.isNaN(maxP) && p.price > maxP) return false;

      return true;
    });

    // Apply Sorting
    const sorted = [...list];
    if (sortBy === 'price-asc') {
      sorted.sort((a, b) => a.price - b.price);
    } else if (sortBy === 'price-desc') {
      sorted.sort((a, b) => b.price - a.price);
    } else if (sortBy === 'newest') {
      sorted.sort((a, b) => {
        const tA = a.created_at ? new Date(a.created_at).getTime() : 0;
        const tB = b.created_at ? new Date(b.created_at).getTime() : 0;
        return tB - tA;
      });
    } else {
      sorted.sort((a, b) => {
        const featDiff = (b.isFeatured ? 1 : 0) - (a.isFeatured ? 1 : 0);
        if (featDiff !== 0) return featDiff;
        const stockA = getProductTotalStock(a) > 0 ? 1 : 0;
        const stockB = getProductTotalStock(b) > 0 ? 1 : 0;
        return stockB - stockA;
      });
    }

    return sorted;
  }, [
    products,
    collection,
    activeCategory,
    categories,
    inStockOnly,
    wishlistOnly,
    wishlistIds,
    selectedMaterials,
    minPrice,
    maxPrice,
    sortBy,
  ]);

  useEffect(() => {
    setCurrentPage(1);
  }, [collection, activeCategory, inStockOnly, wishlistOnly, selectedMaterials, minPrice, maxPrice, sortBy]);

  const totalPages = Math.max(1, Math.ceil(filteredProducts.length / ITEMS_PER_PAGE));
  const safeCurrentPage = Math.min(Math.max(1, currentPage), totalPages);

  const paginatedProducts = useMemo(() => {
    const startIndex = (safeCurrentPage - 1) * ITEMS_PER_PAGE;
    return filteredProducts.slice(startIndex, startIndex + ITEMS_PER_PAGE);
  }, [filteredProducts, safeCurrentPage]);

  const handlePageChange = (newPage: number) => {
    if (newPage < 1 || newPage > totalPages || newPage === safeCurrentPage) return;
    setCurrentPage(newPage);
    const shopEl = document.getElementById('shop');
    if (shopEl) {
      const yOffset = -90;
      const y = shopEl.getBoundingClientRect().top + window.pageYOffset + yOffset;
      window.scrollTo({ top: Math.max(0, y), behavior: 'smooth' });
    }
  };

  const pageNumbers = useMemo(() => {
    if (totalPages <= 5) {
      return Array.from({ length: totalPages }, (_, i) => i + 1);
    }
    const pages: (number | string)[] = [1];
    if (safeCurrentPage > 3) pages.push('...');
    const start = Math.max(2, safeCurrentPage - 1);
    const end = Math.min(totalPages - 1, safeCurrentPage + 1);
    for (let i = start; i <= end; i++) pages.push(i);
    if (safeCurrentPage < totalPages - 2) pages.push('...');
    pages.push(totalPages);
    return pages;
  }, [totalPages, safeCurrentPage]);

  const filterTabs = useMemo(
    () => [
      { id: 'all', name: 'All Items', slug: 'all' },
      ...categories.map((c) => ({ id: c.id, name: c.name, slug: c.slug })),
    ],
    [categories]
  );

  const resetAllFilters = () => {
    setActiveCategory('all');
    setInStockOnly(false);
    setWishlistOnly(false);
    setSelectedMaterials([]);
    setMinPrice('');
    setMaxPrice('');
    setSortBy('featured');
    setCurrentPage(1);
  };

  return (
    <div className="relative w-full min-h-screen">
      {/* Editorial Collection Header */}
      <div className="w-full bg-[var(--card-bg)]/80 border-b border-[var(--border-main)]/30 pt-10 sm:pt-14 pb-8 sm:pb-10 px-4 sm:px-8 relative overflow-hidden">
        <div className="max-w-7xl mx-auto relative z-10">
          <button
            type="button"
            onClick={openBrand}
            className="group inline-flex items-center gap-2 text-[var(--text-muted)] hover:text-[var(--border-maroon)] transition-colors mb-5 text-xs lowercase tracking-[0.12em] font-semibold cursor-pointer"
          >
            <ArrowLeft className="w-4 h-4 group-hover:-translate-x-1 transition-transform" />
            <span>back to story</span>
          </button>

          <div className="flex flex-col md:flex-row md:items-end justify-between gap-6">
            <div>
              <h1 className="text-4xl sm:text-6xl font-matilda font-normal lowercase tracking-tight text-[var(--text-dominant)] leading-none">
                {collection === 'women' ? "women's edit" : "men's edit"}
              </h1>
            </div>

            <div className="flex items-center gap-3">
              {/* Quick Collection Switcher */}
              <div className="inline-flex items-center p-1 rounded-full bg-[var(--bg-primary)] border border-[var(--border-main)]/50">
                <button
                  type="button"
                  onClick={() => setCollection('women')}
                  className={`px-3.5 py-1.5 rounded-full text-xs font-semibold lowercase transition-colors cursor-pointer ${
                    collection === 'women'
                      ? 'bg-[var(--border-maroon)] text-white'
                      : 'text-[var(--text-muted)] hover:text-[var(--text-dominant)]'
                  }`}
                >
                  women
                </button>
                <button
                  type="button"
                  onClick={() => setCollection('men')}
                  className={`px-3.5 py-1.5 rounded-full text-xs font-semibold lowercase transition-colors cursor-pointer ${
                    collection === 'men'
                      ? 'bg-[var(--velvet-noir)] text-white'
                      : 'text-[var(--text-muted)] hover:text-[var(--text-dominant)]'
                  }`}
                >
                  men
                </button>
              </div>

              <div className="hidden sm:flex items-center gap-2 text-xs text-[var(--text-muted)] font-medium lowercase tabular-nums">
                <span>{filteredProducts.length} pieces</span>
                {totalPages > 1 && (
                  <>
                    <span aria-hidden="true">·</span>
                    <span>
                      page {safeCurrentPage}/{totalPages}
                    </span>
                  </>
                )}
              </div>
            </div>
          </div>
        </div>
      </div>

      {/* Sticky Category, Sort & Multi-Filter Toolbar */}
      <div className="sticky top-14 sm:top-16 z-30 w-full bg-[var(--bg-primary)]/90 backdrop-blur-md border-b border-[var(--border-main)]/30">
        <div className="max-w-7xl mx-auto px-4 sm:px-8 py-3 flex items-center justify-between gap-3">
          {/* Mobile Category Dropdown */}
          <div className="flex sm:hidden items-center gap-2 flex-1 min-w-0">
            <select
              value={activeCategory}
              onChange={(e) => setActiveCategory(e.target.value)}
              aria-label="Filter by category"
              className="w-full max-w-[140px] bg-[var(--card-bg)] border border-[var(--border-main)]/50 rounded-full px-3 py-1.5 text-xs font-semibold lowercase text-[var(--text-dominant)] focus:outline-none cursor-pointer truncate"
            >
              {filterTabs.map((cat) => (
                <option key={cat.slug} value={cat.slug}>
                  {cat.name.toLowerCase()}
                </option>
              ))}
            </select>
          </div>

          {/* Desktop Category Tabs */}
          <div className="hidden sm:flex items-center gap-5 overflow-x-auto no-scrollbar flex-1 min-w-0 pr-2">
            {filterTabs.map((cat) => (
              <button
                key={cat.slug}
                type="button"
                onClick={() => setActiveCategory(cat.slug)}
                className={`relative pb-1 text-xs sm:text-sm transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                  activeCategory === cat.slug
                    ? 'text-[var(--border-maroon)] font-bold'
                    : 'text-[var(--text-muted)] hover:text-[var(--text-dominant)] font-medium'
                }`}
              >
                <span className="lowercase">{cat.name.toLowerCase()}</span>
                {activeCategory === cat.slug && (
                  <motion.div
                    layoutId="activeFilter"
                    className="absolute bottom-0 left-0 right-0 h-0.5 bg-[var(--border-maroon)]"
                  />
                )}
              </button>
            ))}
          </div>

          {/* Right Controls: Sort Dropdown + Multi-Filter Drawer Button */}
          <div className="flex items-center gap-2 shrink-0">
            <div className="relative flex items-center">
              <ArrowUpDown className="w-3 h-3 text-[var(--border-maroon)] absolute left-3 pointer-events-none" />
              <select
                value={sortBy}
                onChange={(e) => setSortBy(e.target.value as SortOption)}
                aria-label="Sort products"
                className="bg-[var(--card-bg)] border border-[var(--border-main)]/60 hover:border-[var(--border-maroon)] rounded-full pl-8 pr-6 py-1.5 text-xs font-semibold lowercase text-[var(--text-dominant)] focus:outline-none cursor-pointer transition-colors"
              >
                <option value="featured">sort: featured</option>
                <option value="price-asc">price: low to high</option>
                <option value="price-desc">price: high to low</option>
                <option value="newest">sort: newest</option>
              </select>
            </div>

            <button
              type="button"
              onClick={() => setIsFilterDrawerOpen(true)}
              className={`inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-full text-xs font-semibold lowercase border transition-colors cursor-pointer whitespace-nowrap shrink-0 ${
                activeFilterCount > 0
                  ? 'bg-[var(--border-maroon)] text-white border-[var(--border-maroon)]'
                  : 'bg-[var(--card-bg)] text-[var(--text-dominant)] border-[var(--border-main)]/60 hover:border-[var(--border-maroon)]'
              }`}
            >
              <SlidersHorizontal className="w-3.5 h-3.5" />
              <span>filters</span>
              {activeFilterCount > 0 && (
                <span className="font-mono text-[10px] tabular-nums">({activeFilterCount})</span>
              )}
            </button>
          </div>
        </div>

        {/* Active Filter Summary Strip */}
        {activeFilterCount > 0 && (
          <div className="max-w-7xl mx-auto px-4 sm:px-8 pb-2.5 flex flex-wrap items-center gap-2 text-[11px] lowercase">
            {inStockOnly && (
              <button
                type="button"
                onClick={() => setInStockOnly(false)}
                className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full bg-[var(--card-bg)] border border-[var(--border-main)] text-[var(--text-dominant)] hover:border-[var(--border-maroon)] cursor-pointer"
              >
                <span>in stock</span>
                <X className="w-3 h-3" />
              </button>
            )}
            {wishlistOnly && (
              <button
                type="button"
                onClick={() => setWishlistOnly(false)}
                className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full bg-[var(--card-bg)] border border-[var(--border-main)] text-[var(--text-dominant)] hover:border-[var(--border-maroon)] cursor-pointer"
              >
                <span>saved only</span>
                <X className="w-3 h-3" />
              </button>
            )}
            {selectedMaterials.map((mat) => (
              <button
                key={mat}
                type="button"
                onClick={() => toggleMaterial(mat)}
                className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full bg-[var(--card-bg)] border border-[var(--border-main)] text-[var(--text-dominant)] hover:border-[var(--border-maroon)] cursor-pointer"
              >
                <span>{mat}</span>
                <X className="w-3 h-3" />
              </button>
            ))}
            {(minPrice || maxPrice) && (
              <button
                type="button"
                onClick={() => {
                  setMinPrice('');
                  setMaxPrice('');
                }}
                className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full bg-[var(--card-bg)] border border-[var(--border-main)] text-[var(--text-dominant)] hover:border-[var(--border-maroon)] cursor-pointer tabular-nums"
              >
                <span>
                  ₹{minPrice || '0'} – {maxPrice ? `₹${maxPrice}` : 'any'}
                </span>
                <X className="w-3 h-3" />
              </button>
            )}
            <button
              type="button"
              onClick={resetAllFilters}
              className="text-[var(--border-maroon)] font-semibold hover:underline ml-1 cursor-pointer"
            >
              clear all
            </button>
          </div>
        )}
      </div>

      {/* Product Grid */}
      <section id="shop" className="relative z-10 w-full max-w-7xl mx-auto px-4 sm:px-8 py-8 sm:py-14">
        {isLoading && products.length === 0 ? (
          <div className="grid grid-cols-2 md:grid-cols-3 lg:grid-cols-4 gap-4 sm:gap-6 lg:gap-7">
            {Array.from({ length: 8 }).map((_, idx) => (
              <ProductSkeletonCard key={`skel-${idx}`} />
            ))}
          </div>
        ) : (
          <>
            <AnimatePresence mode="wait">
              <motion.div
                key={`${collection}-${activeCategory}-${inStockOnly}-${wishlistOnly}-${sortBy}-${selectedMaterials.join(',')}-${minPrice}-${maxPrice}-page-${safeCurrentPage}`}
                initial={{ opacity: 0, y: 10 }}
                animate={{ opacity: 1, y: 0 }}
                exit={{ opacity: 0, y: -10 }}
                transition={{ duration: 0.22, ease: [0.16, 1, 0.3, 1] }}
                className="grid grid-cols-2 md:grid-cols-3 lg:grid-cols-4 gap-4 sm:gap-6 lg:gap-7"
              >
                {paginatedProducts.map((product, idx) => (
                  <ProductCard
                    key={product.id}
                    product={product}
                    index={(safeCurrentPage - 1) * ITEMS_PER_PAGE + idx}
                    onOpenModal={() => openProductModal(product)}
                  />
                ))}
              </motion.div>
            </AnimatePresence>

            {/* Page-based Pagination */}
            {totalPages > 1 && (
              <div className="mt-12 sm:mt-16 pt-8 border-t border-[var(--border-main)]/25 flex flex-col sm:flex-row items-center justify-between gap-5">
                <div className="text-xs text-[var(--text-muted)] lowercase font-medium tabular-nums">
                  showing{' '}
                  <span className="font-semibold text-[var(--text-dominant)]">
                    {(safeCurrentPage - 1) * ITEMS_PER_PAGE + 1}–
                    {Math.min(safeCurrentPage * ITEMS_PER_PAGE, filteredProducts.length)}
                  </span>{' '}
                  of{' '}
                  <span className="font-semibold text-[var(--text-dominant)]">
                    {filteredProducts.length}
                  </span>{' '}
                  pieces
                </div>

                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={() => handlePageChange(safeCurrentPage - 1)}
                    disabled={safeCurrentPage <= 1}
                    aria-label="Previous page"
                    className={`px-4 py-2 rounded-full text-xs font-semibold lowercase transition-all flex items-center gap-1.5 border ${
                      safeCurrentPage <= 1
                        ? 'opacity-40 cursor-not-allowed border-transparent text-[var(--text-muted)]'
                        : 'border-[var(--border-main)]/40 bg-[var(--card-bg)] text-[var(--text-dominant)] hover:border-[var(--border-maroon)] hover:text-[var(--border-maroon)] cursor-pointer'
                    }`}
                  >
                    <ChevronLeft className="w-3.5 h-3.5" />
                    <span>back</span>
                  </button>

                  <div className="flex items-center gap-1 px-1">
                    {pageNumbers.map((p, idx) => {
                      if (p === '...') {
                        return (
                          <span
                            key={`ellipsis-${idx}`}
                            className="px-1.5 text-xs text-[var(--text-muted)] select-none"
                          >
                            …
                          </span>
                        );
                      }
                      const isCurrent = p === safeCurrentPage;
                      return (
                        <button
                          key={`page-${p}`}
                          type="button"
                          onClick={() => handlePageChange(p as number)}
                          aria-label={`Go to page ${p}`}
                          aria-current={isCurrent ? 'page' : undefined}
                          className={`w-8 h-8 rounded-full text-xs font-semibold lowercase tabular-nums transition-all cursor-pointer flex items-center justify-center ${
                            isCurrent
                              ? 'bg-[var(--border-maroon)] text-white'
                              : 'text-[var(--text-muted)] hover:text-[var(--text-dominant)] hover:bg-[var(--card-bg)]'
                          }`}
                        >
                          {p}
                        </button>
                      );
                    })}
                  </div>

                  <button
                    type="button"
                    onClick={() => handlePageChange(safeCurrentPage + 1)}
                    disabled={safeCurrentPage >= totalPages}
                    aria-label="Next page"
                    className={`px-4 py-2 rounded-full text-xs font-semibold lowercase transition-all flex items-center gap-1.5 border ${
                      safeCurrentPage >= totalPages
                        ? 'opacity-40 cursor-not-allowed border-transparent text-[var(--text-muted)]'
                        : 'border-[var(--border-main)]/40 bg-[var(--card-bg)] text-[var(--text-dominant)] hover:border-[var(--border-maroon)] hover:text-[var(--border-maroon)] cursor-pointer'
                    }`}
                  >
                    <span>next</span>
                    <ChevronRight className="w-3.5 h-3.5" />
                  </button>
                </div>
              </div>
            )}
          </>
        )}

        {/* Empty State */}
        {!isLoading && filteredProducts.length === 0 && (
          <div className="flex flex-col items-center justify-center py-24 px-4 text-center max-w-lg mx-auto">
            <div className="w-14 h-14 rounded-full bg-[var(--card-bg)] border border-[var(--border-main)]/40 flex items-center justify-center mb-4 text-[var(--border-maroon)]">
              <ShoppingBag className="w-6 h-6" />
            </div>
            <h3 className="text-2xl font-matilda font-normal lowercase text-[var(--text-dominant)] mb-2">
              {products.length === 0 ? 'collection coming soon' : 'no pieces found'}
            </h3>
            <p className="text-xs sm:text-sm text-[var(--text-muted)] mb-6 leading-relaxed lowercase">
              {products.length === 0
                ? 'no products are currently published in the store database yet.'
                : `no pieces match your current filters in the ${collection}'s edit.`}
            </p>
            {products.length > 0 && (
              <div className="flex flex-wrap items-center justify-center gap-3">
                <button
                  type="button"
                  onClick={() => setCollection(collection === 'women' ? 'men' : 'women')}
                  className="px-4 py-2 text-xs font-semibold lowercase rounded-full border border-[var(--border-main)] bg-[var(--card-bg)] hover:border-[var(--border-maroon)] text-[var(--text-dominant)] transition-colors cursor-pointer"
                >
                  switch to {collection === 'women' ? "men's edit" : "women's edit"}
                </button>
                <button
                  type="button"
                  onClick={resetAllFilters}
                  className="bg-[var(--border-maroon)] text-white px-6 py-2 rounded-full lowercase text-xs font-semibold hover:bg-[var(--velvet-noir)] transition-colors cursor-pointer"
                >
                  reset all filters
                </button>
              </div>
            )}
          </div>
        )}
      </section>

      {/* Multi-Filter Slide-Over Drawer */}
      <AnimatePresence>
        {isFilterDrawerOpen && (
          <div className="fixed inset-0 z-[100] flex justify-end">
            <motion.div
              initial={{ opacity: 0 }}
              animate={{ opacity: 1 }}
              exit={{ opacity: 0 }}
              onClick={() => setIsFilterDrawerOpen(false)}
              className="absolute inset-0 bg-[#12090B]/45 backdrop-blur-sm"
            />
            <motion.div
              initial={{ x: '100%' }}
              animate={{ x: 0 }}
              exit={{ x: '100%' }}
              transition={{ type: 'spring', damping: 28, stiffness: 260 }}
              className="relative z-10 w-full sm:w-[390px] h-full bg-[var(--bg-primary)] text-[var(--text-primary)] border-l border-[var(--border-main)]/40 shadow-2xl flex flex-col justify-between p-6 overflow-hidden"
            >
              <div className="flex items-center justify-between pb-4 border-b border-[var(--border-main)]/35">
                <div className="flex items-center gap-2">
                  <SlidersHorizontal className="w-4 h-4 text-[var(--border-maroon)]" />
                  <h2 className="font-matilda text-2xl font-normal lowercase text-[var(--text-dominant)]">
                    refine selection
                  </h2>
                </div>
                <button
                  type="button"
                  onClick={() => setIsFilterDrawerOpen(false)}
                  className="w-8 h-8 rounded-full bg-[var(--card-bg)] border border-[var(--border-main)]/50 flex items-center justify-center text-[var(--text-dominant)] hover:bg-[var(--border-maroon)] hover:text-white transition-colors cursor-pointer"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>

              <div className="flex-1 overflow-y-auto py-5 space-y-6 custom-scrollbar text-xs">
                {/* Availability & Saved Toggles */}
                <div className="space-y-2.5">
                  <span className="font-bold lowercase tracking-[0.12em] text-[var(--text-muted)] block">
                    availability & saved
                  </span>
                  <div className="flex flex-wrap gap-2">
                    <button
                      type="button"
                      onClick={() => setInStockOnly((p) => !p)}
                      className={`px-3.5 py-2 rounded-full border text-xs font-semibold lowercase transition-colors cursor-pointer ${
                        inStockOnly
                          ? 'bg-[var(--border-maroon)] text-white border-[var(--border-maroon)]'
                          : 'bg-[var(--card-bg)] text-[var(--text-dominant)] border-[var(--border-main)]'
                      }`}
                    >
                      in stock only
                    </button>
                    <button
                      type="button"
                      onClick={() => setWishlistOnly((p) => !p)}
                      className={`px-3.5 py-2 rounded-full border text-xs font-semibold lowercase transition-colors cursor-pointer ${
                        wishlistOnly
                          ? 'bg-[var(--border-maroon)] text-white border-[var(--border-maroon)]'
                          : 'bg-[var(--card-bg)] text-[var(--text-dominant)] border-[var(--border-main)]'
                      }`}
                    >
                      saved in wishlist ({wishlistIds.length})
                    </button>
                  </div>
                </div>

                {/* Price Range */}
                <div className="space-y-3">
                  <span className="font-bold lowercase tracking-[0.12em] text-[var(--text-muted)] block">
                    price range (₹)
                  </span>
                  <div className="grid grid-cols-2 gap-2.5">
                    <input
                      type="number"
                      min={0}
                      placeholder="min ₹"
                      value={minPrice}
                      onChange={(e) => setMinPrice(e.target.value)}
                      className="w-full bg-[var(--card-bg)] border border-[var(--border-main)] rounded-xl px-3.5 py-2.5 text-xs font-mono tabular-nums focus:outline-none focus:border-[var(--border-maroon)]"
                    />
                    <input
                      type="number"
                      min={0}
                      placeholder="max ₹"
                      value={maxPrice}
                      onChange={(e) => setMaxPrice(e.target.value)}
                      className="w-full bg-[var(--card-bg)] border border-[var(--border-main)] rounded-xl px-3.5 py-2.5 text-xs font-mono tabular-nums focus:outline-none focus:border-[var(--border-maroon)]"
                    />
                  </div>
                  <div className="flex flex-wrap gap-1.5">
                    {[
                      { label: 'under ₹600', min: '', max: '600' },
                      { label: '₹600 – ₹1,200', min: '600', max: '1200' },
                      { label: 'above ₹1,200', min: '1200', max: '' },
                    ].map((preset) => (
                      <button
                        key={preset.label}
                        type="button"
                        onClick={() => {
                          setMinPrice(preset.min);
                          setMaxPrice(preset.max);
                        }}
                        className="px-3 py-1 rounded-full bg-[var(--card-bg)] border border-[var(--border-main)]/60 hover:border-[var(--border-maroon)] text-[11px] lowercase tabular-nums cursor-pointer"
                      >
                        {preset.label}
                      </button>
                    ))}
                  </div>
                </div>

                {/* Category Selection */}
                <div className="space-y-2.5">
                  <span className="font-bold lowercase tracking-[0.12em] text-[var(--text-muted)] block">
                    category
                  </span>
                  <div className="flex flex-wrap gap-1.5">
                    {filterTabs.map((cat) => (
                      <button
                        key={cat.slug}
                        type="button"
                        onClick={() => setActiveCategory(cat.slug)}
                        className={`px-3 py-1.5 rounded-full text-xs lowercase border transition-colors cursor-pointer ${
                          activeCategory === cat.slug
                            ? 'bg-[var(--border-maroon)] text-white border-[var(--border-maroon)] font-semibold'
                            : 'bg-[var(--card-bg)] text-[var(--text-dominant)] border-[var(--border-main)]/60 hover:border-[var(--border-maroon)]'
                        }`}
                      >
                        {cat.name.toLowerCase()}
                      </button>
                    ))}
                  </div>
                </div>

                {/* Material Selection */}
                {availableMaterials.length > 0 && (
                  <div className="space-y-2.5">
                    <span className="font-bold lowercase tracking-[0.12em] text-[var(--text-muted)] block">
                      material & finish
                    </span>
                    <div className="flex flex-wrap gap-1.5">
                      {availableMaterials.map((mat) => {
                        const active = selectedMaterials.includes(mat);
                        return (
                          <button
                            key={mat}
                            type="button"
                            onClick={() => toggleMaterial(mat)}
                            className={`px-3 py-1.5 rounded-full text-xs lowercase border transition-colors cursor-pointer ${
                              active
                                ? 'bg-[var(--velvet-noir)] text-white border-[var(--velvet-noir)] font-semibold'
                                : 'bg-[var(--card-bg)] text-[var(--text-dominant)] border-[var(--border-main)]/60 hover:border-[var(--border-maroon)]'
                            }`}
                          >
                            {mat}
                          </button>
                        );
                      })}
                    </div>
                  </div>
                )}
              </div>

              <div className="pt-4 border-t border-[var(--border-main)]/35 flex items-center gap-2.5">
                <button
                  type="button"
                  onClick={resetAllFilters}
                  className="px-4 py-3 rounded-full border border-[var(--border-main)] bg-[var(--card-bg)] text-xs font-semibold lowercase text-[var(--text-dominant)] hover:border-[var(--border-maroon)] transition-colors cursor-pointer"
                >
                  clear all
                </button>
                <button
                  type="button"
                  onClick={() => setIsFilterDrawerOpen(false)}
                  className="flex-1 py-3 rounded-full bg-[var(--border-maroon)] text-white text-xs font-semibold lowercase hover:bg-[var(--velvet-noir)] transition-colors cursor-pointer tabular-nums"
                >
                  show {filteredProducts.length} {filteredProducts.length === 1 ? 'piece' : 'pieces'}
                </button>
              </div>
            </motion.div>
          </div>
        )}
      </AnimatePresence>
    </div>
  );
};

interface ProductCardProps {
  product: Product;
  index: number;
  onOpenModal: () => void;
}

const ProductCard: React.FC<ProductCardProps> = memo(({ product, index, onOpenModal }) => {
  const { addToCart, isWishlisted, toggleWishlist, openLookbook } = useCollection();
  const [isHovered, setIsHovered] = useState(false);
  const [tilt, setTilt] = useState<{ rx: number; ry: number }>({ rx: 0, ry: 0 });
  const cardRef = useRef<HTMLDivElement | null>(null);
  const reducedMotionRef = useRef<boolean>(false);

  useEffect(() => {
    if (typeof window !== 'undefined' && window.matchMedia) {
      reducedMotionRef.current = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    }
  }, []);

  const totalStock = useMemo(() => getProductTotalStock(product), [product]);
  const isOutOfStock = totalStock <= 0;
  const isLowStock = !isOutOfStock && totalStock <= 5;
  const wishlisted = isWishlisted(product.id);

  const handleQuickAdd = (e: React.MouseEvent) => {
    e.stopPropagation();
    if (isOutOfStock) {
      onOpenModal();
      return;
    }
    const inStockVariant =
      product.variants?.find((v) => (typeof v.stock === 'number' ? v.stock > 0 : v.inStock)) ||
      product.variants?.[0];
    if (inStockVariant) {
      addToCart(product, inStockVariant);
    } else {
      onOpenModal();
    }
  };

  const handlePointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    if (reducedMotionRef.current || e.pointerType === 'touch') return;
    const el = cardRef.current;
    if (!el) return;
    const rect = el.getBoundingClientRect();
    if (!rect.width || !rect.height) return;
    const x = (e.clientX - rect.left) / rect.width - 0.5;
    const y = (e.clientY - rect.top) / rect.height - 0.5;
    setTilt({
      rx: Number((-y * 8).toFixed(2)),
      ry: Number((x * 8).toFixed(2)),
    });
  };

  const handlePointerLeave = () => {
    setIsHovered(false);
    setTilt({ rx: 0, ry: 0 });
  };

  return (
    <div style={{ perspective: '950px', contentVisibility: 'auto', containIntrinsicSize: '340px' }}>
      <div
        ref={cardRef}
        onClick={onOpenModal}
        onMouseEnter={() => setIsHovered(true)}
        onPointerMove={handlePointerMove}
        onPointerLeave={handlePointerLeave}
        style={{
          transform: `rotateX(${tilt.rx}deg) rotateY(${tilt.ry}deg) translateY(${isHovered ? '-4px' : '0px'})`,
          transition: isHovered
            ? 'transform 120ms ease-out, border-color 220ms ease'
            : 'transform 380ms cubic-bezier(0.16, 1, 0.3, 1), border-color 220ms ease',
          transformStyle: 'preserve-3d',
        }}
        className="group cursor-pointer flex flex-col h-full p-2.5 sm:p-3.5 rounded-[22px] sm:rounded-3xl bg-[var(--card-bg)] border border-[var(--border-main)]/40 hover:border-[var(--border-maroon)]/60 shadow-xs hover:shadow-lg"
      >
        {/* Image Frame */}
        <div className="relative aspect-[3/4] w-full overflow-hidden rounded-[14px] sm:rounded-2xl bg-[var(--card-inner)] mb-3">
          <ProductImage
            src={product.mainImage}
            alt={product.title}
            lifestyleSrc={product.lifestyleImage}
            isHovered={isHovered}
            priority={index < 2}
            width={480}
            quality={75}
            className="w-full h-full"
          />

          {/* Top-Left Card Utilities: Wishlist & Lookbook */}
          <div className="absolute top-2.5 left-2.5 z-10 flex items-center gap-1.5">
            <button
              type="button"
              onClick={(e) => {
                e.stopPropagation();
                toggleWishlist(product.id);
              }}
              aria-label={wishlisted ? `Remove ${product.title} from wishlist` : `Save ${product.title} to wishlist`}
              className={`w-8 h-8 rounded-full flex items-center justify-center transition-colors shadow-xs cursor-pointer border ${
                wishlisted
                  ? 'bg-[var(--border-maroon)] text-white border-[var(--border-maroon)]'
                  : 'bg-[var(--card-bg)]/92 text-[var(--text-dominant)] border-[var(--border-main)]/40 hover:border-[var(--border-maroon)] hover:text-[var(--border-maroon)]'
              }`}
            >
              <Heart className={`w-3.5 h-3.5 ${wishlisted ? 'fill-white' : ''}`} />
            </button>

            <button
              type="button"
              onClick={(e) => {
                e.stopPropagation();
                openLookbook(product);
              }}
              aria-label={`View styling notes for ${product.title}`}
              title="Styling notes & pairings"
              className="w-8 h-8 rounded-full bg-[var(--card-bg)]/92 text-[var(--text-dominant)] border border-[var(--border-main)]/40 hover:border-[var(--border-maroon)] hover:text-[var(--border-maroon)] flex items-center justify-center transition-colors shadow-xs cursor-pointer"
            >
              <Sparkles className="w-3.5 h-3.5" />
            </button>
          </div>

          {/* Top-Right Single Stock Badge */}
          {isOutOfStock ? (
            <div className="absolute top-2.5 right-2.5 bg-[var(--velvet-noir)]/90 text-[#FAF6F0] px-2.5 py-1 text-[10px] font-semibold lowercase tracking-wide rounded-full z-10 pointer-events-none">
              sold out
            </div>
          ) : isLowStock ? (
            <div className="absolute top-2.5 right-2.5 bg-[var(--card-bg)]/95 text-[var(--border-maroon)] border border-[var(--border-maroon)]/35 px-2.5 py-1 text-[10px] font-semibold lowercase tracking-wide rounded-full z-10 pointer-events-none tabular-nums">
              only {totalStock} left
            </div>
          ) : null}

          {/* Quick Add Overlay */}
          <div
            className={`absolute bottom-0 left-0 right-0 p-2.5 sm:p-3 transition-all duration-250 z-10 ${
              isHovered
                ? 'opacity-100 translate-y-0 pointer-events-auto'
                : 'opacity-100 sm:opacity-0 translate-y-0 sm:translate-y-2 pointer-events-auto sm:pointer-events-none sm:group-hover:opacity-100 sm:group-hover:translate-y-0 sm:group-hover:pointer-events-auto sm:group-focus-within:opacity-100 sm:group-focus-within:pointer-events-auto'
            }`}
          >
            <button
              type="button"
              onClick={handleQuickAdd}
              disabled={isOutOfStock}
              className={`w-full py-2.5 px-3 rounded-xl text-[11px] font-semibold lowercase tracking-[0.08em] transition-colors flex items-center justify-center gap-1.5 shadow-md cursor-pointer ${
                isOutOfStock
                  ? 'bg-neutral-800 text-neutral-400 cursor-not-allowed'
                  : 'bg-[var(--velvet-noir)] text-[#FAF6F0] hover:bg-[var(--border-maroon)]'
              }`}
            >
              <ShoppingBag className="w-3 h-3" />
              <span>{isOutOfStock ? 'sold out' : 'quick add'}</span>
            </button>
          </div>
        </div>

        {/* Clean Unboxed Card Footer */}
        <div className="flex flex-col flex-1 px-1">
          <div className="flex justify-between items-baseline gap-2 mb-1">
            <h3 className="text-[var(--text-dominant)] font-medium text-xs sm:text-sm leading-snug lowercase line-clamp-1">
              {product.title}
            </h3>
            <div className="flex items-baseline gap-1.5 shrink-0 tabular-nums">
              <span className="text-[var(--border-maroon)] font-mono font-semibold text-xs sm:text-sm">
                ₹{product.price.toLocaleString('en-IN')}
              </span>
              {product.original_price && product.original_price > product.price && (
                <span className="text-[10px] font-mono text-[var(--text-muted)] line-through">
                  ₹{product.original_price.toLocaleString('en-IN')}
                </span>
              )}
            </div>
          </div>

          <div className="flex items-center justify-between mt-auto pt-1 gap-2">
            <p className="text-[11px] text-[var(--text-muted)] lowercase truncate">
              {product.category}
              {product.material ? ` · ${product.material}` : ''}
            </p>
            <span
              className={`text-[10px] lowercase shrink-0 tabular-nums ${
                isOutOfStock
                  ? 'text-[var(--text-muted)] line-through'
                  : isLowStock
                  ? 'text-[var(--border-maroon)] font-semibold'
                  : 'text-[var(--text-muted)]'
              }`}
            >
              {isOutOfStock ? 'sold out' : isLowStock ? `${totalStock} left` : 'in stock'}
            </span>
          </div>
        </div>
      </div>
    </div>
  );
});

const ProductSkeletonCard: React.FC = () => {
  return (
    <div className="flex flex-col h-full p-2.5 sm:p-3.5 rounded-[22px] sm:rounded-3xl bg-[var(--card-bg)]/60 border border-[var(--border-main)]/20 animate-pulse">
      <div className="relative aspect-[3/4] w-full overflow-hidden rounded-[14px] sm:rounded-2xl bg-[var(--border-main)]/15 mb-3" />
      <div className="flex flex-col flex-1 px-1 gap-2">
        <div className="flex justify-between items-start gap-3">
          <div className="h-4 bg-[var(--border-main)]/20 rounded w-2/3" />
          <div className="h-4 bg-[var(--border-main)]/20 rounded w-1/4" />
        </div>
        <div className="flex items-center justify-between mt-auto pt-2">
          <div className="h-3 bg-[var(--border-main)]/15 rounded w-1/2" />
          <div className="h-3 bg-[var(--border-main)]/15 rounded w-1/5" />
        </div>
      </div>
    </div>
  );
};
