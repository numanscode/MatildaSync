import React, { useState, useEffect } from 'react';
import { motion, AnimatePresence } from 'motion/react';
import { useCollection } from '../context/CollectionContext';
import { ProductVariant } from '../types';
import {
  ShoppingBag,
  X,
  Check,
  Zap,
  ChevronLeft,
  ChevronRight,
  Info,
  Share2,
  Heart,
  Sparkles,
} from 'lucide-react';
import { useNavigate } from 'react-router-dom';
import { SocialShareModal } from './SocialShareModal';
import { OptimizedImage } from './OptimizedImage';
import {
  getOptimizedImageUrl,
  getOriginalStorageUrl,
  markImageTransformUnavailable,
} from '../lib/imageOptimizer';

export const ProductModal: React.FC = () => {
  const {
    selectedProduct,
    closeProductModal,
    addToCart,
    setIsCartOpen,
    isWishlisted,
    toggleWishlist,
    openLookbook,
  } = useCollection();
  const navigate = useNavigate();
  const [selectedVariant, setSelectedVariant] = useState<ProductVariant | null>(null);
  const [activeImageIndex, setActiveImageIndex] = useState<number>(0);
  const [showFullDetails, setShowFullDetails] = useState<boolean>(false);
  const [isZoomed, setIsZoomed] = useState<boolean>(false);
  const [isShareOpen, setIsShareOpen] = useState<boolean>(false);

  useEffect(() => {
    if (selectedProduct) {
      if (selectedProduct.variants.length > 0) {
        const firstAvailable =
          selectedProduct.variants.find((v) =>
            typeof v.stock === 'number' ? v.stock > 0 : v.inStock
          ) || selectedProduct.variants[0];
        setSelectedVariant(firstAvailable);
      } else {
        setSelectedVariant(null);
      }
      setActiveImageIndex(0);
      setShowFullDetails(false);
      setIsZoomed(false);
    }
  }, [selectedProduct]);

  const images = selectedProduct
    ? [
        selectedProduct.mainImage,
        selectedProduct.lifestyleImage,
        ...(selectedProduct.galleryImages || []),
      ].filter(Boolean) as string[]
    : [];

  const nextImage = () => {
    if (images.length === 0) return;
    setActiveImageIndex((prev) => (prev + 1) % images.length);
  };

  const prevImage = () => {
    if (images.length === 0) return;
    setActiveImageIndex((prev) => (prev - 1 + images.length) % images.length);
  };

  return (
    <AnimatePresence>
      {selectedProduct && (
        <div className="fixed inset-0 z-[100] flex items-center justify-center p-3 sm:p-6">
          {/* Backdrop */}
          <motion.div
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            transition={{ duration: 0.2 }}
            onClick={closeProductModal}
            className="absolute inset-0 bg-[#12090B]/55 backdrop-blur-md"
          />

          {/* Modal Content Container */}
          <motion.div
            initial={{ scale: 0.96, opacity: 0, y: 12 }}
            animate={{ scale: 1, opacity: 1, y: 0 }}
            exit={{ scale: 0.96, opacity: 0, y: 12 }}
            transition={{ duration: 0.24, ease: [0.16, 1, 0.3, 1] }}
            className="relative z-10 w-full max-w-4xl max-h-[90vh] bg-[var(--bg-primary)] text-[var(--text-primary)] border border-[var(--border-main)]/40 rounded-3xl shadow-2xl flex flex-col md:grid md:grid-cols-2 overflow-hidden"
          >
            {/* Top-Right Utilities: Wishlist, Share, Close */}
            <div className="absolute top-3.5 right-3.5 z-30 flex items-center gap-2">
              <button
                type="button"
                onClick={() => toggleWishlist(selectedProduct.id)}
                className={`w-9 h-9 rounded-full flex items-center justify-center transition-colors shadow-sm cursor-pointer border ${
                  isWishlisted(selectedProduct.id)
                    ? 'bg-[var(--border-maroon)] text-white border-[var(--border-maroon)]'
                    : 'bg-[var(--card-bg)] text-[var(--text-dominant)] border-[var(--border-main)]/40 hover:border-[var(--border-maroon)] hover:text-[var(--border-maroon)]'
                }`}
                title={isWishlisted(selectedProduct.id) ? 'Remove from wishlist' : 'Save to wishlist'}
              >
                <Heart
                  className={`w-4 h-4 ${isWishlisted(selectedProduct.id) ? 'fill-white' : ''}`}
                />
              </button>

              <button
                type="button"
                onClick={() => setIsShareOpen(true)}
                className="w-9 h-9 rounded-full bg-[var(--card-bg)] border border-[var(--border-main)]/40 flex items-center justify-center text-[var(--text-dominant)] hover:bg-[var(--border-maroon)] hover:text-white transition-colors shadow-sm cursor-pointer"
                title="Share this piece"
              >
                <Share2 className="w-4 h-4" />
              </button>

              <button
                type="button"
                onClick={closeProductModal}
                className="w-9 h-9 rounded-full bg-[var(--card-bg)] border border-[var(--border-main)]/40 flex items-center justify-center text-[var(--text-dominant)] hover:bg-[var(--border-maroon)] hover:text-white transition-colors shadow-sm cursor-pointer"
                title="Close modal"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            {/* Left Pane: 1:1 Image Carousel */}
            <div className="relative aspect-square w-full max-w-full bg-[var(--card-inner)]/50 p-3 sm:p-4 flex flex-col items-center justify-center select-none overflow-hidden mx-auto">
              <div className="relative w-full h-full aspect-square rounded-2xl overflow-hidden shadow-sm border border-[var(--border-main)]/30 group">
                <AnimatePresence mode="wait">
                  <motion.img
                    key={activeImageIndex}
                    src={getOptimizedImageUrl(images[activeImageIndex] || selectedProduct.mainImage, {
                      width: 900,
                      quality: 80,
                    })}
                    alt={`${selectedProduct.title} - Image ${activeImageIndex + 1}`}
                    decoding="async"
                    referrerPolicy="no-referrer"
                    onError={(e) => {
                      const imgEl = e.currentTarget;
                      const fallback = getOriginalStorageUrl(imgEl.src);
                      if (fallback && fallback !== imgEl.src) {
                        markImageTransformUnavailable();
                        imgEl.src = fallback;
                      }
                    }}
                    initial={{ opacity: 0.4, scale: 0.98 }}
                    animate={{ opacity: 1, scale: 1 }}
                    exit={{ opacity: 0.4, scale: 1.02 }}
                    transition={{ duration: 0.2 }}
                    className="w-full h-full aspect-square object-cover cursor-zoom-in"
                    onClick={() => setIsZoomed(true)}
                  />
                </AnimatePresence>

                {selectedProduct.material && (
                  <div className="absolute top-3 left-3 bg-[var(--card-bg)]/95 px-3 py-1 rounded-full text-[10px] font-semibold lowercase text-[var(--border-maroon)] shadow-xs border border-[var(--border-main)]/30">
                    {selectedProduct.material}
                  </div>
                )}

                {images.length > 1 && (
                  <>
                    <button
                      type="button"
                      onClick={(e) => {
                        e.stopPropagation();
                        prevImage();
                      }}
                      className="absolute left-2.5 top-1/2 -translate-y-1/2 w-9 h-9 rounded-full bg-[var(--card-bg)]/90 hover:bg-[var(--border-maroon)] text-[var(--text-dominant)] hover:text-white flex items-center justify-center shadow-md transition-colors cursor-pointer"
                      title="Previous image"
                    >
                      <ChevronLeft className="w-5 h-5" />
                    </button>

                    <button
                      type="button"
                      onClick={(e) => {
                        e.stopPropagation();
                        nextImage();
                      }}
                      className="absolute right-2.5 top-1/2 -translate-y-1/2 w-9 h-9 rounded-full bg-[var(--card-bg)]/90 hover:bg-[var(--border-maroon)] text-[var(--text-dominant)] hover:text-white flex items-center justify-center shadow-md transition-colors cursor-pointer"
                      title="Next image"
                    >
                      <ChevronRight className="w-5 h-5" />
                    </button>

                    <div className="absolute bottom-3 left-1/2 -translate-x-1/2 flex items-center gap-1.5 px-3 py-1 rounded-full bg-black/45">
                      {images.map((_, idx) => (
                        <button
                          key={idx}
                          type="button"
                          onClick={() => setActiveImageIndex(idx)}
                          className={`h-1.5 rounded-full transition-all cursor-pointer ${
                            activeImageIndex === idx
                              ? 'w-5 bg-white'
                              : 'w-1.5 bg-white/50 hover:bg-white/80'
                          }`}
                        />
                      ))}
                    </div>
                  </>
                )}
              </div>
            </div>

            {/* Right Pane: Info & Action Bar */}
            <div className="flex flex-col justify-between max-h-[calc(90vh-16rem)] md:max-h-[90vh] overflow-hidden bg-[var(--bg-primary)]">
              <div className="p-5 sm:p-6 overflow-y-auto space-y-4 flex-1 custom-scrollbar">
                <div className="pr-28 space-y-2">
                  <div className="flex flex-wrap items-center gap-2 text-xs lowercase">
                    <span className="text-[var(--border-maroon)] font-semibold tracking-wide">
                      {selectedProduct.category}
                    </span>
                    <span className="text-[var(--text-muted)]" aria-hidden="true">
                      ·
                    </span>
                    <span
                      className={`font-semibold tabular-nums ${
                        selectedVariant &&
                        (selectedVariant.stock !== undefined
                          ? selectedVariant.stock <= 0
                          : !selectedVariant.inStock)
                          ? 'text-[var(--text-muted)] line-through'
                          : 'text-[var(--text-dominant)]'
                      }`}
                    >
                      {selectedVariant &&
                      (selectedVariant.stock !== undefined
                        ? selectedVariant.stock <= 0
                        : !selectedVariant.inStock)
                        ? 'out of stock'
                        : 'in stock'}
                    </span>
                  </div>

                  <h2 className="font-matilda text-2xl sm:text-3xl font-normal tracking-tight text-[var(--text-dominant)] lowercase break-words leading-tight">
                    {selectedProduct.title}
                  </h2>

                  <div className="flex items-baseline gap-2.5 pt-1 tabular-nums">
                    <span className="text-xl sm:text-2xl font-mono font-bold text-[var(--border-maroon)]">
                      ₹{selectedProduct.price.toLocaleString('en-IN')}
                    </span>
                    {selectedProduct.original_price &&
                      selectedProduct.original_price > selectedProduct.price && (
                        <span className="text-sm font-mono text-[var(--text-muted)] line-through">
                          ₹{selectedProduct.original_price.toLocaleString('en-IN')}
                        </span>
                      )}
                    <span className="text-[11px] text-[var(--text-muted)] lowercase">
                      (incl. taxes)
                    </span>
                  </div>
                </div>

                {/* Clean Editorial Description (no border-l-2) */}
                <p className="text-xs sm:text-[13px] text-[var(--text-primary)] leading-relaxed lowercase pt-1">
                  {selectedProduct.description}
                </p>

                {/* Craft Specifications & Lookbook Notes Triggers */}
                <div className="pt-2 flex flex-wrap items-center gap-4">
                  <button
                    type="button"
                    onClick={() => setShowFullDetails(!showFullDetails)}
                    className="inline-flex items-center gap-1.5 text-xs font-semibold text-[var(--border-maroon)] hover:underline lowercase cursor-pointer"
                  >
                    <Info className="w-3.5 h-3.5" />
                    <span>
                      {showFullDetails ? 'hide craft details' : 'craft specifications'}
                    </span>
                  </button>

                  <button
                    type="button"
                    onClick={() => {
                      const prod = selectedProduct;
                      closeProductModal();
                      openLookbook(prod);
                    }}
                    className="inline-flex items-center gap-1.5 text-xs font-semibold text-[var(--text-dominant)] hover:text-[var(--border-maroon)] transition-colors lowercase cursor-pointer"
                  >
                    <Sparkles className="w-3.5 h-3.5 text-[var(--border-maroon)]" />
                    <span>styling notes & pairings</span>
                  </button>
                </div>

                {showFullDetails && (
                  <motion.div
                    initial={{ opacity: 0, height: 0 }}
                    animate={{ opacity: 1, height: 'auto' }}
                    className="p-3.5 rounded-2xl bg-[var(--card-bg)] border border-[var(--border-main)]/35 space-y-1.5 text-xs"
                  >
                    {selectedProduct.details.map((detail, idx) => (
                      <div
                        key={idx}
                        className="flex items-center gap-2 text-[var(--text-primary)] lowercase text-[11px]"
                      >
                        <Check className="w-3.5 h-3.5 text-[var(--border-maroon)] shrink-0" />
                        <span>{detail}</span>
                      </div>
                    ))}
                  </motion.div>
                )}
              </div>

              {/* Sticky Variant & Action Bar */}
              <div className="p-4 sm:p-5 border-t border-[var(--border-main)]/35 bg-[var(--card-bg)] space-y-3 shrink-0">
                {selectedProduct.variants && selectedProduct.variants.length > 0 && (
                  <div className="space-y-1.5">
                    <div className="flex justify-between items-center text-[11px]">
                      <span className="font-semibold text-[var(--text-dominant)] lowercase">
                        select option:
                      </span>
                      <span className="text-[var(--text-muted)] lowercase font-medium flex items-center gap-1 tabular-nums">
                        {selectedVariant?.name}
                        {selectedVariant &&
                          (() => {
                            const stock =
                              typeof selectedVariant.stock === 'number'
                                ? selectedVariant.stock
                                : selectedVariant.inStock
                                ? 10
                                : 0;
                            if (stock <= 0)
                              return (
                                <span className="text-[10px] text-[var(--text-muted)] line-through font-semibold">
                                  (sold out)
                                </span>
                              );
                            if (stock <= 5)
                              return (
                                <span className="text-[10px] text-[var(--border-maroon)] font-bold">
                                  (only {stock} left)
                                </span>
                              );
                            return (
                              <span className="text-[10px] text-[var(--text-muted)]">
                                ({stock} in stock)
                              </span>
                            );
                          })()}
                      </span>
                    </div>

                    <div className="flex flex-wrap gap-1.5 text-xs">
                      {selectedProduct.variants.map((v) => {
                        const vStock =
                          typeof v.stock === 'number' ? v.stock : v.inStock ? 10 : 0;
                        const vOutOfStock = vStock <= 0;
                        const isSelected = selectedVariant?.id === v.id;
                        return (
                          <button
                            key={v.id}
                            type="button"
                            onClick={() => setSelectedVariant(v)}
                            className={`px-3 py-1 rounded-full text-xs lowercase transition-colors font-medium flex items-center gap-1 cursor-pointer border ${
                              isSelected
                                ? 'bg-[var(--border-maroon)] text-white border-[var(--border-maroon)] font-semibold'
                                : vOutOfStock
                                ? 'bg-[var(--bg-primary)] text-[var(--text-muted)] border-[var(--border-main)]/40 opacity-55'
                                : 'bg-[var(--bg-primary)] border-[var(--border-main)] text-[var(--text-primary)] hover:border-[var(--border-maroon)]'
                            }`}
                          >
                            <span className={vOutOfStock ? 'line-through' : ''}>{v.name}</span>
                            {vOutOfStock && (
                              <span className="text-[9px] text-[var(--border-maroon)]">
                                (sold out)
                              </span>
                            )}
                          </button>
                        );
                      })}
                    </div>
                  </div>
                )}

                {(() => {
                  const isSelectedOutOfStock = selectedVariant
                    ? selectedVariant.stock !== undefined
                      ? selectedVariant.stock <= 0
                      : !selectedVariant.inStock
                    : true;

                  return (
                    <div className="grid grid-cols-2 gap-2.5 pt-1">
                      <button
                        type="button"
                        disabled={isSelectedOutOfStock}
                        onClick={() => {
                          if (selectedVariant && !isSelectedOutOfStock) {
                            addToCart(selectedProduct, selectedVariant);
                            closeProductModal();
                            setIsCartOpen(true);
                          }
                        }}
                        className={`w-full py-3 px-4 rounded-full text-xs lowercase font-semibold transition-colors flex items-center justify-center gap-2 cursor-pointer border ${
                          isSelectedOutOfStock
                            ? 'bg-neutral-200 text-neutral-400 border-neutral-300 cursor-not-allowed'
                            : 'bg-[var(--bg-primary)] hover:bg-[var(--card-inner)] text-[var(--text-dominant)] border-[var(--border-main)]'
                        }`}
                      >
                        <ShoppingBag
                          className={`w-4 h-4 ${
                            isSelectedOutOfStock
                              ? 'text-neutral-400'
                              : 'text-[var(--border-maroon)]'
                          }`}
                        />
                        <span>{isSelectedOutOfStock ? 'out of stock' : 'add to bag'}</span>
                      </button>

                      <button
                        type="button"
                        disabled={isSelectedOutOfStock}
                        onClick={() => {
                          if (selectedVariant && !isSelectedOutOfStock) {
                            addToCart(selectedProduct, selectedVariant);
                            closeProductModal();
                            setIsCartOpen(false);
                            navigate('/app/checkout');
                          }
                        }}
                        className={`w-full py-3 px-4 rounded-full text-xs lowercase font-semibold transition-colors flex items-center justify-center gap-2 shadow-sm cursor-pointer ${
                          isSelectedOutOfStock
                            ? 'bg-neutral-300 text-neutral-500 cursor-not-allowed'
                            : 'bg-[var(--border-maroon)] text-white hover:bg-[var(--velvet-noir)]'
                        }`}
                      >
                        <Zap className="w-4 h-4" />
                        <span>{isSelectedOutOfStock ? 'out of stock' : 'buy now'}</span>
                      </button>
                    </div>
                  );
                })()}
              </div>
            </div>
          </motion.div>

          {/* Zoom Overlay */}
          <AnimatePresence>
            {isZoomed && (
              <motion.div
                initial={{ opacity: 0 }}
                animate={{ opacity: 1 }}
                exit={{ opacity: 0 }}
                className="fixed inset-0 z-[110] bg-black/90 backdrop-blur-sm flex items-center justify-center p-4"
                onClick={() => setIsZoomed(false)}
              >
                <button
                  type="button"
                  onClick={(e) => {
                    e.stopPropagation();
                    setIsZoomed(false);
                  }}
                  className="absolute top-6 right-6 w-10 h-10 bg-white/10 hover:bg-white/20 rounded-full flex items-center justify-center text-white transition-colors cursor-pointer"
                >
                  <X className="w-5 h-5" />
                </button>
                <OptimizedImage
                  src={images[activeImageIndex] || selectedProduct.mainImage}
                  alt={selectedProduct.title}
                  width={1600}
                  quality={85}
                  className="max-w-full max-h-full object-contain cursor-zoom-out"
                />
              </motion.div>
            )}
          </AnimatePresence>

          <SocialShareModal
            isOpen={isShareOpen}
            onClose={() => setIsShareOpen(false)}
            title={`matilda. — ${selectedProduct.title}`}
            description={`${selectedProduct.tagline || selectedProduct.description} Crafted in ${selectedProduct.material}. ₹${selectedProduct.price.toLocaleString('en-IN')}`}
            url={
              typeof window !== 'undefined'
                ? `${window.location.origin}/?product=${selectedProduct.slug || selectedProduct.id}`
                : ''
            }
          />
        </div>
      )}
    </AnimatePresence>
  );
};
