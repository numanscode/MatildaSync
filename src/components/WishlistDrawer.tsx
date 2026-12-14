import React from 'react';
import { motion, AnimatePresence } from 'motion/react';
import { useCollection } from '../context/CollectionContext';
import { Heart, X, ShoppingBag, Trash2, ArrowRight } from 'lucide-react';
import { OptimizedImage } from './OptimizedImage';

export const WishlistDrawer: React.FC = () => {
  const {
    isWishlistOpen,
    setIsWishlistOpen,
    wishlistProducts,
    toggleWishlist,
    addToCart,
    openProductModal,
    openShop,
  } = useCollection();

  return (
    <AnimatePresence>
      {isWishlistOpen && (
        <div className="fixed inset-0 z-[100] flex justify-end">
          {/* Backdrop */}
          <motion.div
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            transition={{ duration: 0.22 }}
            onClick={() => setIsWishlistOpen(false)}
            className="absolute inset-0 bg-[#12090B]/45 backdrop-blur-sm"
          />

          {/* Drawer */}
          <motion.div
            initial={{ x: '100%' }}
            animate={{ x: 0 }}
            exit={{ x: '100%' }}
            transition={{ type: 'spring', damping: 28, stiffness: 250 }}
            className="relative z-10 w-full sm:w-[420px] h-full bg-[var(--bg-primary)] text-[var(--text-primary)] border-l border-[var(--border-main)]/40 shadow-2xl flex flex-col justify-between p-6 overflow-hidden"
          >
            {/* Header */}
            <div className="flex items-center justify-between pb-4 border-b border-[var(--border-main)]/35">
              <div className="flex items-center gap-2.5">
                <Heart className="w-4 h-4 text-[var(--border-maroon)] fill-[var(--border-maroon)]" />
                <div>
                  <h2 className="font-matilda text-2xl font-normal lowercase tracking-tight text-[var(--text-dominant)] leading-none">
                    saved pieces
                  </h2>
                  <p className="text-[11px] text-[var(--text-muted)] lowercase mt-1 tabular-nums">
                    {wishlistProducts.length} {wishlistProducts.length === 1 ? 'piece' : 'pieces'} in your edit
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setIsWishlistOpen(false)}
                className="w-8 h-8 rounded-full bg-[var(--card-bg)] border border-[var(--border-main)]/50 flex items-center justify-center text-[var(--text-dominant)] hover:bg-[var(--border-maroon)] hover:text-white transition-colors cursor-pointer"
                aria-label="Close wishlist"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            {/* Body */}
            <div className="flex-1 overflow-y-auto py-4 space-y-3 custom-scrollbar">
              {wishlistProducts.length === 0 ? (
                <div className="h-full flex flex-col items-center justify-center text-center py-16 px-4 space-y-4">
                  <div className="w-12 h-12 rounded-full bg-[var(--card-bg)] border border-[var(--border-main)]/50 flex items-center justify-center text-[var(--border-maroon)]">
                    <Heart className="w-5 h-5" />
                  </div>
                  <div className="space-y-1.5">
                    <p className="font-matilda text-2xl lowercase text-[var(--text-dominant)]">
                      nothing saved yet.
                    </p>
                    <p className="text-xs text-[var(--text-muted)] lowercase max-w-[240px]">
                      tap the heart on any sterling silver piece to keep it close for later.
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={() => {
                      setIsWishlistOpen(false);
                      openShop('women');
                    }}
                    className="inline-flex items-center gap-2 px-5 py-2.5 rounded-full bg-[var(--border-maroon)] text-white text-xs font-semibold lowercase hover:bg-[var(--velvet-noir)] transition-colors cursor-pointer"
                  >
                    <span>browse women's edit</span>
                    <ArrowRight className="w-3.5 h-3.5" />
                  </button>
                </div>
              ) : (
                wishlistProducts.map((product) => {
                  const totalStock =
                    product.variants && product.variants.length > 0
                      ? product.variants.reduce(
                          (sum, v) => sum + (typeof v.stock === 'number' ? v.stock : v.inStock ? 5 : 0),
                          0
                        )
                      : typeof product.stock_count === 'number'
                      ? product.stock_count
                      : 10;
                  const outOfStock = totalStock <= 0;
                  const firstAvailableVariant =
                    product.variants?.find((v) => (typeof v.stock === 'number' ? v.stock > 0 : v.inStock)) ||
                    product.variants?.[0];

                  return (
                    <div
                      key={product.id}
                      className="flex gap-3.5 p-3 rounded-2xl bg-[var(--card-bg)] border border-[var(--border-main)]/40 hover:border-[var(--border-maroon)]/45 transition-colors"
                    >
                      <button
                        type="button"
                        onClick={() => {
                          setIsWishlistOpen(false);
                          openProductModal(product);
                        }}
                        className="w-20 h-24 rounded-xl overflow-hidden bg-[var(--card-inner)] shrink-0 cursor-pointer"
                      >
                        <OptimizedImage
                          src={product.mainImage}
                          alt={product.title}
                          width={200}
                          quality={75}
                          className="w-full h-full object-cover"
                        />
                      </button>

                      <div className="flex-1 min-w-0 flex flex-col justify-between">
                        <div>
                          <div className="flex items-start justify-between gap-2">
                            <button
                              type="button"
                              onClick={() => {
                                setIsWishlistOpen(false);
                                openProductModal(product);
                              }}
                              className="text-left font-medium text-xs sm:text-sm lowercase text-[var(--text-dominant)] hover:text-[var(--border-maroon)] transition-colors truncate cursor-pointer"
                            >
                              {product.title}
                            </button>
                            <button
                              type="button"
                              onClick={() => toggleWishlist(product.id)}
                              className="text-[var(--text-muted)] hover:text-[var(--border-maroon)] p-0.5 transition-colors cursor-pointer shrink-0"
                              title="Remove from wishlist"
                            >
                              <Trash2 className="w-3.5 h-3.5" />
                            </button>
                          </div>

                          <p className="text-[11px] text-[var(--text-muted)] lowercase mt-0.5">
                            {product.category}
                            {product.material ? ` · ${product.material}` : ''}
                          </p>
                        </div>

                        <div className="flex items-center justify-between gap-2 pt-2">
                          <div className="space-y-0.5">
                            <span className="font-mono font-semibold text-xs text-[var(--text-dominant)] tabular-nums block">
                              ₹{product.price.toLocaleString('en-IN')}
                            </span>
                            <span
                              className={`text-[10px] lowercase block tabular-nums ${
                                outOfStock
                                  ? 'text-[var(--text-muted)] line-through'
                                  : totalStock <= 5
                                  ? 'text-[var(--border-maroon)] font-semibold'
                                  : 'text-[var(--text-muted)]'
                              }`}
                            >
                              {outOfStock ? 'sold out' : totalStock <= 5 ? `only ${totalStock} left` : 'in stock'}
                            </span>
                          </div>

                          <button
                            type="button"
                            disabled={outOfStock || !firstAvailableVariant}
                            onClick={() => {
                              if (firstAvailableVariant && !outOfStock) {
                                setIsWishlistOpen(false);
                                addToCart(product, firstAvailableVariant);
                              }
                            }}
                            className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-full bg-[var(--border-maroon)] text-white text-[11px] font-semibold lowercase hover:bg-[var(--velvet-noir)] disabled:opacity-40 disabled:cursor-not-allowed transition-colors cursor-pointer shrink-0"
                          >
                            <ShoppingBag className="w-3 h-3" />
                            <span>{outOfStock ? 'sold out' : 'add to bag'}</span>
                          </button>
                        </div>
                      </div>
                    </div>
                  );
                })
              )}
            </div>

            {/* Footer */}
            {wishlistProducts.length > 0 && (
              <div className="pt-4 border-t border-[var(--border-main)]/35">
                <button
                  type="button"
                  onClick={() => {
                    setIsWishlistOpen(false);
                    openShop('women');
                  }}
                  className="w-full py-3 rounded-full border border-[var(--border-main)] bg-[var(--card-bg)] text-[var(--text-dominant)] text-xs font-semibold lowercase hover:border-[var(--border-maroon)] hover:text-[var(--border-maroon)] transition-colors flex items-center justify-center gap-2 cursor-pointer"
                >
                  <span>continue exploring catalogue</span>
                  <ArrowRight className="w-3.5 h-3.5" />
                </button>
              </div>
            )}
          </motion.div>
        </div>
      )}
    </AnimatePresence>
  );
};
