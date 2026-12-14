import React, { useMemo } from 'react';
import { motion, AnimatePresence } from 'motion/react';
import { useCollection } from '../context/CollectionContext';
import { Product } from '../types';
import { X, Sparkles, ShoppingBag, ArrowRight, Heart } from 'lucide-react';
import { OptimizedImage } from './OptimizedImage';

function buildStylingNotes(product: Product) {
  const cat = (product.category || '').toLowerCase();
  const mat = (product.material || 'solid 925 sterling silver').toLowerCase();
  const col = (product.collection || 'women').toLowerCase();

  if (cat.includes('ring') || cat.includes('band')) {
    return {
      mood: 'velvet noir · stacked permanence',
      note: `wear solo on the index finger against crisp ivory poplin or dark knitwear, or stack alongside a slim ${mat} band to catch low evening light.`,
      care: 'avoid abrasive polishes; rinse gently in warm water after late nights and buff dry with our cotton cloth.',
    };
  }
  if (cat.includes('cuff') || cat.includes('bangle') || cat.includes('bracelet')) {
    return {
      mood: 'sculpted wristline · day to dusk',
      note: `let it rest loosely just above the wrist bone with rolled trench sleeves or sheer evening textures. pairs cleanly with tonal ${mat} studs without crowding the collarbone.`,
      care: 'flex cuffs once to your contour rather than bending repeatedly at the hinge.',
    };
  }
  if (cat.includes('pendant') || cat.includes('chain') || cat.includes('neck')) {
    return {
      mood: 'close to the collarbone · layered warmth',
      note: `designed to sit at the hollow of the throat over open-collar linen or deep crimson silk. layer two inches above a heavier box chain to frame your neckline cleanly.`,
      care: 'unclasp before swimming; store flat inside the velvet pouch so links stay knot-free.',
    };
  }
  if (cat.includes('hoop') || cat.includes('stud') || cat.includes('ear')) {
    return {
      mood: 'tuesday morning ease · sculptural glint',
      note: `lightweight enough for fourteen-hour days yet sharp enough to catch low evening light. pull hair softly back to let the metalwork anchor your profile.`,
      care: 'wipe posts after wear and fasten backs snugly before slipping into travel pouches.',
    };
  }
  return {
    mood: `${col === 'men' ? 'architectural stone' : 'crimson & ivory'} · daily heirloom`,
    note: `crafted in ${mat} to soften gracefully with wear. pair with understated tailoring, raw denim, or monochrome velvet so the silhouette speaks without noise.`,
    care: 'keepsake pieces stay brightest with regular skin contact; gently buff whenever desired.',
  };
}

export const LookbookDrawer: React.FC = () => {
  const {
    lookbookProduct,
    closeLookbook,
    products,
    addToCart,
    openProductModal,
    isWishlisted,
    toggleWishlist,
  } = useCollection();

  const pairings = useMemo(() => {
    if (!lookbookProduct) return [];
    const targetCol = (lookbookProduct.collection || 'women').toLowerCase();
    const targetCat = (lookbookProduct.category || '').toLowerCase();

    return products
      .filter((p) => {
        if (p.id === lookbookProduct.id) return false;
        const pCol = (p.collection || 'women').toLowerCase();
        const sameEdit = pCol === targetCol || pCol === 'both' || targetCol === 'both';
        if (!sameEdit) return false;
        const totalStock =
          p.variants && p.variants.length > 0
            ? p.variants.reduce((sum, v) => sum + (typeof v.stock === 'number' ? v.stock : v.inStock ? 5 : 0), 0)
            : typeof p.stock_count === 'number'
            ? p.stock_count
            : 10;
        return totalStock > 0;
      })
      .sort((a, b) => {
        const aDiffCat = (a.category || '').toLowerCase() !== targetCat ? 1 : 0;
        const bDiffCat = (b.category || '').toLowerCase() !== targetCat ? 1 : 0;
        return bDiffCat - aDiffCat;
      })
      .slice(0, 3);
  }, [lookbookProduct, products]);

  const styling = lookbookProduct ? buildStylingNotes(lookbookProduct) : null;

  return (
    <AnimatePresence>
      {lookbookProduct && styling && (
        <div className="fixed inset-0 z-[105] flex justify-end">
          <motion.div
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            transition={{ duration: 0.22 }}
            onClick={closeLookbook}
            className="absolute inset-0 bg-[#12090B]/50 backdrop-blur-sm"
          />

          <motion.div
            initial={{ x: '100%' }}
            animate={{ x: 0 }}
            exit={{ x: '100%' }}
            transition={{ type: 'spring', damping: 28, stiffness: 250 }}
            className="relative z-10 w-full sm:w-[440px] h-full bg-[var(--bg-primary)] text-[var(--text-primary)] border-l border-[var(--border-main)]/40 shadow-2xl flex flex-col overflow-hidden"
          >
            {/* Header */}
            <div className="flex items-center justify-between px-6 py-5 border-b border-[var(--border-main)]/35 bg-[var(--card-bg)]">
              <div className="flex items-center gap-2.5">
                <Sparkles className="w-4 h-4 text-[var(--border-maroon)]" />
                <div>
                  <h2 className="font-matilda text-2xl font-normal lowercase text-[var(--text-dominant)] leading-tight">
                    {lookbookProduct.title}
                  </h2>
                </div>
              </div>
              <button
                type="button"
                onClick={closeLookbook}
                className="w-8 h-8 rounded-full bg-[var(--bg-primary)] border border-[var(--border-main)]/50 flex items-center justify-center text-[var(--text-dominant)] hover:bg-[var(--border-maroon)] hover:text-white transition-colors cursor-pointer"
                aria-label="Close lookbook"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            {/* Scrollable Editorial Body */}
            <div className="flex-1 overflow-y-auto p-6 space-y-6 custom-scrollbar">
              {/* Featured Silhouette Pair */}
              <div className="grid grid-cols-2 gap-3">
                <div className="aspect-[3/4] rounded-2xl overflow-hidden bg-[var(--card-inner)] border border-[var(--border-main)]/35">
                  <OptimizedImage
                    src={lookbookProduct.mainImage}
                    alt={lookbookProduct.title}
                    width={480}
                    quality={75}
                    className="w-full h-full object-cover"
                  />
                </div>
                <div className="aspect-[3/4] rounded-2xl overflow-hidden bg-[var(--card-inner)] border border-[var(--border-main)]/35">
                  <OptimizedImage
                    src={lookbookProduct.lifestyleImage || lookbookProduct.mainImage}
                    alt={`${lookbookProduct.title} worn`}
                    width={480}
                    quality={75}
                    className="w-full h-full object-cover"
                  />
                </div>
              </div>

              {/* Velvet-Noir Styling Card */}
              <div className="rounded-2xl bg-[var(--velvet-noir)] text-[#FAF6F0] p-5 space-y-3 border border-[#3B171E]">
                <span className="text-[10px] lowercase tracking-[0.22em] text-[#D8A7B1] font-medium block">
                  {styling.mood}
                </span>
                <p className="font-serif-italic italic text-base sm:text-lg leading-relaxed text-[#FAF6F0]">
                  "{styling.note}"
                </p>
                <div className="pt-2 border-t border-[#FAF6F0]/15 text-[11px] text-[#D8CFC4] lowercase leading-relaxed">
                  <strong className="text-[#FAF6F0] font-semibold">care note: </strong>
                  {styling.care}
                </div>
              </div>

              {/* Quick Actions for Primary Piece */}
              <div className="flex items-center justify-between gap-3 p-4 rounded-2xl bg-[var(--card-bg)] border border-[var(--border-main)]/40">
                <div>
                  <span className="text-[11px] text-[var(--text-muted)] lowercase block">
                    {lookbookProduct.category} · {lookbookProduct.material || '925 silver'}
                  </span>
                  <span className="font-mono font-bold text-base text-[var(--border-maroon)] tabular-nums">
                    ₹{lookbookProduct.price.toLocaleString('en-IN')}
                  </span>
                </div>
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={() => toggleWishlist(lookbookProduct.id)}
                    className={`w-9 h-9 rounded-full border flex items-center justify-center transition-colors cursor-pointer ${
                      isWishlisted(lookbookProduct.id)
                        ? 'bg-[var(--border-maroon)] border-[var(--border-maroon)] text-white'
                        : 'bg-[var(--bg-primary)] border-[var(--border-main)] text-[var(--text-dominant)] hover:border-[var(--border-maroon)]'
                    }`}
                    title="Save to wishlist"
                  >
                    <Heart className={`w-4 h-4 ${isWishlisted(lookbookProduct.id) ? 'fill-white' : ''}`} />
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      closeLookbook();
                      openProductModal(lookbookProduct);
                    }}
                    className="inline-flex items-center gap-1.5 px-4 py-2.5 rounded-full bg-[var(--border-maroon)] text-white text-xs font-semibold lowercase hover:bg-[var(--velvet-noir)] transition-colors cursor-pointer"
                  >
                    <span>select size</span>
                    <ArrowRight className="w-3.5 h-3.5" />
                  </button>
                </div>
              </div>

              {/* Curated Outfit Pairings */}
              {pairings.length > 0 && (
                <div className="space-y-3">
                  <div className="flex items-center justify-between">
                    <h3 className="text-xs font-bold lowercase tracking-[0.14em] text-[var(--text-dominant)]">
                      complete the pairing
                    </h3>
                  </div>

                  <div className="space-y-2.5">
                    {pairings.map((item) => {
                      const firstVar =
                        item.variants?.find((v) => (typeof v.stock === 'number' ? v.stock > 0 : v.inStock)) ||
                        item.variants?.[0];

                      return (
                        <div
                          key={item.id}
                          className="flex items-center justify-between gap-3 p-2.5 rounded-2xl bg-[var(--card-bg)] border border-[var(--border-main)]/35 hover:border-[var(--border-maroon)]/45 transition-colors"
                        >
                          <div
                            onClick={() => {
                              closeLookbook();
                              openProductModal(item);
                            }}
                            className="flex items-center gap-3 min-w-0 cursor-pointer flex-1"
                          >
                            <OptimizedImage
                              src={item.mainImage}
                              alt={item.title}
                              width={140}
                              quality={75}
                              className="w-12 h-14 rounded-xl object-cover bg-[var(--card-inner)] shrink-0"
                            />
                            <div className="min-w-0">
                              <p className="text-xs font-semibold lowercase text-[var(--text-dominant)] truncate">
                                {item.title}
                              </p>
                              <p className="text-[11px] text-[var(--text-muted)] lowercase tabular-nums">
                                {item.category} · ₹{item.price.toLocaleString('en-IN')}
                              </p>
                            </div>
                          </div>

                          {firstVar && (
                            <button
                              type="button"
                              onClick={() => {
                                closeLookbook();
                                addToCart(item, firstVar);
                              }}
                              className="inline-flex items-center gap-1 px-3 py-1.5 rounded-full bg-[var(--bg-primary)] border border-[var(--border-main)] hover:bg-[var(--border-maroon)] hover:text-white hover:border-[var(--border-maroon)] text-[11px] font-semibold lowercase transition-colors cursor-pointer shrink-0"
                            >
                              <ShoppingBag className="w-3 h-3" />
                              <span>add</span>
                            </button>
                          )}
                        </div>
                      );
                    })}
                  </div>
                </div>
              )}
            </div>
          </motion.div>
        </div>
      )}
    </AnimatePresence>
  );
};
