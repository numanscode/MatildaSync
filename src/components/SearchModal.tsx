import React, { useState, useEffect, useRef } from 'react';
import { motion, AnimatePresence } from 'motion/react';
import { useCollection } from '../context/CollectionContext';
import { Search, X, ShoppingBag } from 'lucide-react';
import { OptimizedImage } from './OptimizedImage';

export const SearchModal: React.FC = () => {
  const { isSearchOpen, setIsSearchOpen, openProductModal, addToCart, products } = useCollection();
  const [query, setQuery] = useState('');
  const inputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (isSearchOpen) {
      setTimeout(() => inputRef.current?.focus(), 100);
    } else {
      setQuery('');
    }
  }, [isSearchOpen]);

  const results =
    query.trim() === ''
      ? []
      : products.filter((p) => {
          const q = query.toLowerCase();
          return (
            p.title.toLowerCase().includes(q) ||
            p.description.toLowerCase().includes(q) ||
            p.category.toLowerCase().includes(q) ||
            p.material.toLowerCase().includes(q) ||
            p.collection.toLowerCase().includes(q)
          );
        });

  return (
    <AnimatePresence>
      {isSearchOpen && (
        <div className="fixed inset-0 z-[100] flex items-start justify-center pt-12 sm:pt-20 px-4">
          <motion.div
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            onClick={() => setIsSearchOpen(false)}
            className="absolute inset-0 bg-[#12090B]/55 backdrop-blur-sm"
          />

          <motion.div
            initial={{ scale: 0.96, opacity: 0, y: -10 }}
            animate={{ scale: 1, opacity: 1, y: 0 }}
            exit={{ scale: 0.96, opacity: 0, y: -10 }}
            transition={{ duration: 0.22, ease: [0.16, 1, 0.3, 1] }}
            className="relative z-10 w-full max-w-2xl bg-[var(--bg-primary)] text-[var(--text-primary)] border border-[var(--border-main)]/50 rounded-3xl shadow-2xl overflow-hidden p-5 sm:p-6"
          >
            {/* Header */}
            <div className="flex items-center justify-between pb-3 border-b border-[var(--border-main)]/40">
              <span className="font-matilda text-xl lowercase text-[var(--text-dominant)]">
                search catalogue
              </span>
              <button
                type="button"
                onClick={() => setIsSearchOpen(false)}
                className="w-8 h-8 rounded-full border border-[var(--border-main)]/50 bg-[var(--card-bg)] flex items-center justify-center text-[var(--text-dominant)] hover:bg-[var(--border-maroon)] hover:text-white transition-colors cursor-pointer"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            </div>

            {/* Search Input */}
            <div className="relative mt-4">
              <Search className="absolute left-4 top-1/2 -translate-y-1/2 w-4 h-4 text-[var(--border-maroon)]" />
              <input
                ref={inputRef}
                type="text"
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                placeholder="search rings, 925 silver, pearl, studs..."
                className="w-full bg-[var(--card-bg)] border border-[var(--border-main)] rounded-2xl pl-11 pr-14 py-3 text-xs text-[var(--text-primary)] placeholder-[var(--text-muted)] focus:outline-none focus:border-[var(--border-maroon)] transition-colors lowercase"
              />
              {query && (
                <button
                  type="button"
                  onClick={() => setQuery('')}
                  className="absolute right-3.5 top-1/2 -translate-y-1/2 text-xs text-[var(--text-muted)] hover:text-[var(--border-maroon)] lowercase cursor-pointer"
                >
                  clear
                </button>
              )}
            </div>

            {/* Search Results */}
            {query.trim() !== '' && (
              <div className="max-h-[52vh] overflow-y-auto space-y-2.5 pt-3 pr-1 custom-scrollbar">
                {results.length > 0 ? (
                  results.map((product) => {
                    const availableVariant =
                      product.variants?.find((v) =>
                        typeof v.stock === 'number' ? v.stock > 0 : v.inStock
                      ) || product.variants?.[0];
                    const totalStock =
                      product.variants && product.variants.length > 0
                        ? product.variants.reduce(
                            (sum, v) =>
                              sum + (typeof v.stock === 'number' ? v.stock : v.inStock ? 5 : 0),
                            0
                          )
                        : typeof product.stock_count === 'number'
                        ? product.stock_count
                        : 10;
                    const outOfStock = totalStock <= 0;

                    return (
                      <div
                        key={product.id}
                        onClick={() => {
                          openProductModal(product);
                          setIsSearchOpen(false);
                        }}
                        className="group flex items-center justify-between gap-3 p-3 rounded-2xl border border-[var(--border-main)]/40 bg-[var(--card-bg)] hover:border-[var(--border-maroon)] cursor-pointer transition-colors"
                      >
                        <div className="flex items-center gap-3 min-w-0">
                          <OptimizedImage
                            src={product.mainImage}
                            alt={product.title}
                            width={140}
                            quality={75}
                            className="w-12 h-14 object-cover rounded-xl border border-[var(--border-main)]/40 shrink-0"
                          />
                          <div className="min-w-0">
                            <h4 className="font-medium text-xs sm:text-sm lowercase text-[var(--text-dominant)] group-hover:text-[var(--border-maroon)] transition-colors truncate">
                              {product.title}
                            </h4>
                            <p className="text-[11px] text-[var(--text-muted)] line-clamp-1 lowercase">
                              {product.description}
                            </p>
                            <span className="text-[var(--border-maroon)] font-mono text-xs font-semibold lowercase tabular-nums block mt-0.5">
                              {product.category} · ₹{product.price.toLocaleString('en-IN')}
                            </span>
                          </div>
                        </div>

                        <button
                          type="button"
                          disabled={outOfStock || !availableVariant}
                          onClick={(e) => {
                            e.stopPropagation();
                            if (availableVariant && !outOfStock) {
                              setIsSearchOpen(false);
                              addToCart(product, availableVariant);
                            }
                          }}
                          className="px-3.5 py-1.5 rounded-full bg-[var(--border-maroon)] text-white text-xs font-semibold hover:bg-[var(--velvet-noir)] disabled:opacity-40 disabled:cursor-not-allowed transition-colors shrink-0 flex items-center gap-1 cursor-pointer lowercase"
                        >
                          <ShoppingBag className="w-3 h-3" />
                          <span>{outOfStock ? 'sold out' : 'add'}</span>
                        </button>
                      </div>
                    );
                  })
                ) : (
                  <div className="py-10 text-center text-xs text-[var(--text-muted)] lowercase">
                    nothing found for &quot;{query}&quot;. try searching silver, pearl, rings, or cuffs.
                  </div>
                )}
              </div>
            )}
          </motion.div>
        </div>
      )}
    </AnimatePresence>
  );
};
