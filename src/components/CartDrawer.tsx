import React from 'react';
import { motion, AnimatePresence } from 'motion/react';
import { useCollection } from '../context/CollectionContext';
import { X, ShoppingBag, ArrowRight, Trash2 } from 'lucide-react';
import { useNavigate } from 'react-router-dom';
import { OptimizedImage } from './OptimizedImage';

const MAX_BAG_ORDER_AMOUNT = 2000;

export const CartDrawer: React.FC = () => {
  const {
    isCartOpen,
    setIsCartOpen,
    cart,
    products,
    removeFromCart,
    updateQuantity,
    cartTotal,
  } = useCollection();
  const navigate = useNavigate();

  return (
    <AnimatePresence>
      {isCartOpen && (
        <div className="fixed inset-0 z-[100] flex justify-end">
          {/* Backdrop overlay */}
          <motion.div
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            transition={{ duration: 0.22 }}
            onClick={() => setIsCartOpen(false)}
            className="absolute inset-0 bg-[#12090B]/45 backdrop-blur-sm"
          />

          {/* Drawer Container */}
          <motion.div
            initial={{ x: '100%' }}
            animate={{ x: 0 }}
            exit={{ x: '100%' }}
            transition={{ duration: 0.24, ease: [0.16, 1, 0.3, 1] }}
            className="relative z-10 w-full sm:w-[420px] h-full bg-[var(--bg-primary)] text-[var(--text-primary)] border-l border-[var(--border-main)]/40 shadow-2xl flex flex-col justify-between p-6 overflow-hidden"
          >
            {/* Header */}
            <div className="flex items-center justify-between pb-3 border-b border-[var(--border-main)]/35">
              <h2 className="font-matilda text-2xl font-normal lowercase tracking-tight text-[var(--text-dominant)] flex items-center gap-2.5">
                <ShoppingBag className="w-4 h-4 text-[var(--border-maroon)]" />
                <span className="tabular-nums">
                  shopping bag ({cart.reduce((a, b) => a + b.quantity, 0)})
                </span>
              </h2>
              <button
                type="button"
                onClick={() => setIsCartOpen(false)}
                className="w-8 h-8 rounded-full bg-[var(--card-bg)] border border-[var(--border-main)]/50 flex items-center justify-center text-[var(--text-dominant)] hover:bg-[var(--border-maroon)] hover:text-white transition-colors cursor-pointer"
                aria-label="Close bag"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            {/* Cart Items List */}
            <div className="flex-1 overflow-y-auto py-4 space-y-3 custom-scrollbar">
              {cart.length === 0 ? (
                <div className="text-center py-20 text-xs text-[var(--text-muted)] space-y-2">
                  <p className="font-matilda text-2xl lowercase text-[var(--text-dominant)]">
                    your bag is empty.
                  </p>
                  <p className="lowercase">pieces you add will stay saved here.</p>
                </div>
              ) : (
                cart.map((item) => {
                  const liveProd = products.find((p) => p.id === item.product.id);
                  const liveVariant =
                    liveProd?.variants?.find((v) => v.id === item.selectedVariant.id) ||
                    item.selectedVariant;
                  const maxStock =
                    typeof liveVariant.stock === 'number'
                      ? liveVariant.stock
                      : liveVariant.inStock === false
                      ? 0
                      : 25;

                  return (
                    <div
                      key={`${item.product.id}-${item.selectedVariant.id}`}
                      className="flex items-center justify-between gap-3 rounded-2xl bg-[var(--card-bg)] border border-[var(--border-main)]/40 p-3.5 shadow-2xs"
                    >
                      <div className="w-16 h-16 aspect-square rounded-xl overflow-hidden bg-[var(--card-inner)] shrink-0">
                        <OptimizedImage
                          src={item.product.mainImage}
                          alt={item.product.title}
                          width={160}
                          quality={75}
                          className="w-full h-full aspect-square object-cover"
                        />
                      </div>

                      <div className="flex-1 flex flex-col justify-between text-xs min-w-0">
                        <div>
                          <div className="flex justify-between items-start gap-2">
                            <h4 className="font-medium text-xs lowercase truncate text-[var(--text-dominant)]">
                              {item.product.title}
                            </h4>
                            <button
                              type="button"
                              onClick={() => removeFromCart(item.product.id, item.selectedVariant.id)}
                              className="text-[var(--text-muted)] hover:text-[var(--border-maroon)] p-0.5 cursor-pointer shrink-0"
                              title="Remove item"
                            >
                              <Trash2 className="w-3.5 h-3.5" />
                            </button>
                          </div>
                          <span className="text-[11px] text-[var(--border-maroon)] font-medium lowercase block mt-0.5">
                            {item.selectedVariant.name}
                          </span>
                        </div>

                        <div className="flex items-center justify-between mt-3">
                          <div className="flex items-center gap-1 bg-[var(--bg-primary)] border border-[var(--border-main)]/50 px-2.5 py-0.5 rounded-full text-xs font-mono font-semibold tabular-nums">
                            <button
                              type="button"
                              onClick={() =>
                                updateQuantity(item.product.id, item.selectedVariant.id, -1)
                              }
                              className="hover:text-[var(--border-maroon)] px-1 cursor-pointer"
                            >
                              -
                            </button>
                            <span className="px-1.5">{item.quantity}</span>
                            <button
                              type="button"
                              disabled={item.quantity >= maxStock}
                              onClick={() =>
                                updateQuantity(item.product.id, item.selectedVariant.id, 1)
                              }
                              className="hover:text-[var(--border-maroon)] disabled:opacity-30 disabled:cursor-not-allowed px-1 cursor-pointer"
                            >
                              +
                            </button>
                          </div>
                          <span className="font-mono font-semibold text-[var(--text-dominant)] tabular-nums">
                            ₹{(item.product.price * item.quantity).toLocaleString('en-IN')}
                          </span>
                        </div>
                      </div>
                    </div>
                  );
                })
              )}
            </div>

            {/* Bottom Total & Checkout Handoff */}
            <div className="pt-3 space-y-3 text-xs">
              {cart.length > 0 && (
                <div className="space-y-1.5 border-t border-[var(--border-main)]/35 pt-3">
                  <div className="flex justify-between items-center text-xs text-[var(--text-muted)] lowercase">
                    <span>items subtotal</span>
                    <span className="font-mono font-semibold text-[var(--text-dominant)] tabular-nums">
                      ₹{cartTotal.toLocaleString('en-IN')}
                    </span>
                  </div>
                  <div className="flex justify-between items-center text-xs text-[var(--text-muted)] lowercase">
                    <span>shipping</span>
                    <span className="font-medium italic">calculated at checkout</span>
                  </div>
                  <div className="flex justify-between items-center text-xs font-bold text-[var(--text-dominant)] pt-2 border-t border-[var(--border-main)]/20 lowercase">
                    <span>bag total</span>
                    <span className="text-sm font-mono font-bold text-[var(--border-maroon)] tabular-nums">
                      ₹{cartTotal.toLocaleString('en-IN')}
                    </span>
                  </div>
                </div>
              )}

              {cartTotal > MAX_BAG_ORDER_AMOUNT && (
                <div className="p-2.5 rounded-xl bg-[var(--border-maroon)]/10 border border-[var(--border-maroon)]/25 text-[var(--border-maroon)] text-[11px] lowercase text-center font-medium">
                  bag exceeds ₹{MAX_BAG_ORDER_AMOUNT.toLocaleString('en-IN')} UPI order limit at once.
                </div>
              )}

              <button
                type="button"
                disabled={cart.length === 0 || cartTotal > MAX_BAG_ORDER_AMOUNT}
                onClick={() => {
                  setIsCartOpen(false);
                  navigate('/app/checkout');
                }}
                className="w-full py-3.5 rounded-full bg-[var(--border-maroon)] text-white font-semibold lowercase tracking-wide hover:bg-[var(--velvet-noir)] disabled:opacity-40 disabled:cursor-not-allowed transition-colors text-xs flex items-center justify-center gap-2 shadow-sm cursor-pointer"
              >
                <span>
                  {cartTotal > MAX_BAG_ORDER_AMOUNT
                    ? `exceeds ₹${MAX_BAG_ORDER_AMOUNT.toLocaleString('en-IN')} limit`
                    : 'proceed to checkout'}
                </span>
                <ArrowRight className="w-4 h-4" />
              </button>
            </div>
          </motion.div>
        </div>
      )}
    </AnimatePresence>
  );
};
