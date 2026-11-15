import React, { useState, useEffect, useCallback } from 'react';
import { useLocation, useNavigate } from 'react-router-dom';
import { useCollection } from '../context/CollectionContext';
import { ShoppingBag, Search, Heart } from 'lucide-react';
import { motion, AnimatePresence } from 'motion/react';
import { getSupabase } from '../lib/supabaseClient';
import { subscribeToSync } from '../lib/syncChannel';
import { OrderStatusPanel } from './OrderStatusPanel';

export const Navbar: React.FC = () => {
  const {
    collection,
    viewMode,
    openBrand,
    openShop,
    cartCount,
    setIsCartOpen,
    wishlistCount,
    setIsWishlistOpen,
    setIsSearchOpen,
  } = useCollection();

  const location = useLocation();
  const navigate = useNavigate();
  const isCheckout =
    location.pathname === '/app/checkout' ||
    location.pathname === '/checkout' ||
    location.pathname.startsWith('/order-confirmation') ||
    location.pathname.startsWith('/order-success') ||
    location.pathname.startsWith('/order');

  const [saleActive, setSaleActive] = useState(false);
  const [saleText, setSaleText] = useState('');

  const loadStoreSettings = useCallback(async () => {
    let settingsObj: Record<string, any> = {};
    let apiSucceeded = false;

    try {
      const res = await fetch(`/api/store/settings?_t=${Date.now()}`, { cache: 'no-store' });
      if (res.ok) {
        settingsObj = await res.json();
        apiSucceeded = true;
      }
    } catch {}

    if (!apiSucceeded) {
      try {
        const client = getSupabase();
        const { data: storeData } = await client.from('store_settings').select('*');
        if (Array.isArray(storeData)) {
          const found = storeData.find((s) => s.id === 'sale' || s.id === 'current');
          if (found) settingsObj = found;
        }
      } catch {}

      if (!settingsObj.sale_active && !settingsObj.sale_text) {
        try {
          const localSettings = localStorage.getItem('matilda_store_settings');
          if (localSettings) {
            settingsObj = JSON.parse(localSettings);
          }
        } catch {}
      }
    }

    const isActive = settingsObj.sale_active === 'true' || settingsObj.sale_active === true;
    setSaleActive(isActive);
    setSaleText(settingsObj.sale_text || '');
  }, []);

  useEffect(() => {
    loadStoreSettings();

    const handleSettingsUpdate = () => loadStoreSettings();
    window.addEventListener('matilda-settings-updated', handleSettingsUpdate);
    window.addEventListener('storage', handleSettingsUpdate);

    const unsubscribe = subscribeToSync((msg) => {
      if (msg.type === 'SETTINGS_UPDATED') {
        loadStoreSettings();
      }
    });

    return () => {
      window.removeEventListener('matilda-settings-updated', handleSettingsUpdate);
      window.removeEventListener('storage', handleSettingsUpdate);
      unsubscribe();
    };
  }, [loadStoreSettings]);

  const handleStoryClick = () => {
    if (location.pathname !== '/') {
      navigate('/');
      setTimeout(() => {
        openBrand();
        setTimeout(() => document.getElementById('about-us')?.scrollIntoView({ behavior: 'smooth' }), 150);
      }, 100);
      return;
    }
    if (viewMode !== 'brand') {
      openBrand();
      setTimeout(() => document.getElementById('about-us')?.scrollIntoView({ behavior: 'smooth' }), 220);
    } else {
      document.getElementById('about-us')?.scrollIntoView({ behavior: 'smooth' });
    }
  };

  return (
    <>
      {/* Global Sale Banner */}
      <AnimatePresence>
        {saleActive && !isCheckout && (
          <motion.div
            initial={{ height: 0, opacity: 0 }}
            animate={{ height: 'auto', opacity: 1 }}
            exit={{ height: 0, opacity: 0 }}
            className="sticky top-0 left-0 right-0 w-full bg-[var(--velvet-noir)] text-[#FAF6F0] text-[10px] sm:text-xs font-semibold lowercase tracking-[0.18em] py-2 px-4 text-center z-50 border-b border-[#8E1025]/40"
          >
            {saleText}
          </motion.div>
        )}
      </AnimatePresence>

      {/* 3-Zone Top Bar Navigation */}
      <header
        className={`sticky ${
          saleActive && !isCheckout ? 'top-8' : 'top-0'
        } left-0 right-0 z-40 w-full transition-colors duration-300`}
      >
        <div className="w-full h-14 sm:h-16 backdrop-blur-md bg-[var(--bg-primary)]/82 border-b border-[var(--border-main)]/35">
          <div className="max-w-[1440px] mx-auto h-full px-3 sm:px-8 lg:px-12 flex items-center justify-between gap-2">
            {/* Zone 1: Brand Wordmark + Order Tracker */}
            <div className="flex items-center gap-2.5 sm:gap-4 shrink-0">
              <button
                type="button"
                onClick={() => {
                  if (location.pathname !== '/') navigate('/');
                  openBrand();
                }}
                className="font-matilda text-2xl sm:text-[28px] font-normal lowercase tracking-tight text-[var(--border-maroon)] hover:opacity-85 transition-opacity cursor-pointer whitespace-nowrap shrink-0 leading-none"
              >
                matilda.
              </button>
              {!isCheckout && (
                <div className="hidden sm:block">
                  <OrderStatusPanel />
                </div>
              )}
            </div>

            {/* Zone 2: Primary Collection Navigation (Desktop) */}
            {!isCheckout && (
              <nav
                aria-label="Primary navigation"
                className="hidden md:flex items-center gap-7 text-xs font-medium lowercase tracking-[0.08em]"
              >
                <button
                  type="button"
                  onClick={() => {
                    if (location.pathname !== '/') navigate('/');
                    openShop('women');
                  }}
                  className={`py-1 transition-colors cursor-pointer whitespace-nowrap shrink-0 border-b ${
                    viewMode === 'shop' && collection === 'women'
                      ? 'text-[var(--border-maroon)] border-[var(--border-maroon)] font-semibold'
                      : 'text-[var(--text-dominant)] border-transparent hover:text-[var(--border-maroon)]'
                  }`}
                >
                  women
                </button>
                <button
                  type="button"
                  onClick={() => {
                    if (location.pathname !== '/') navigate('/');
                    openShop('men');
                  }}
                  className={`py-1 transition-colors cursor-pointer whitespace-nowrap shrink-0 border-b ${
                    viewMode === 'shop' && collection === 'men'
                      ? 'text-[var(--border-maroon)] border-[var(--border-maroon)] font-semibold'
                      : 'text-[var(--text-dominant)] border-transparent hover:text-[var(--border-maroon)]'
                  }`}
                >
                  men
                </button>
                <button
                  type="button"
                  onClick={handleStoryClick}
                  className="py-1 text-[var(--text-dominant)] border-b border-transparent hover:text-[var(--border-maroon)] transition-colors cursor-pointer whitespace-nowrap shrink-0"
                >
                  story
                </button>
              </nav>
            )}

            {/* Zone 3: Search, Track (mobile), Wishlist & Bag Actions */}
            {!isCheckout && (
              <div className="flex items-center gap-1.5 sm:gap-2 shrink-0">
                <div className="sm:hidden">
                  <OrderStatusPanel />
                </div>

                <button
                  type="button"
                  onClick={() => setIsSearchOpen(true)}
                  className="inline-flex items-center justify-center w-8 h-8 sm:w-9 sm:h-9 rounded-full bg-[var(--card-bg)] border border-[var(--border-main)]/60 hover:border-[var(--border-maroon)] text-[var(--text-dominant)] transition-colors cursor-pointer shrink-0"
                  title="Search pieces"
                  aria-label="Search pieces"
                >
                  <Search className="w-3.5 h-3.5 text-[var(--border-maroon)]" />
                </button>

                <button
                  type="button"
                  onClick={() => setIsWishlistOpen(true)}
                  className="relative inline-flex items-center justify-center w-8 h-8 sm:w-9 sm:h-9 rounded-full bg-[var(--card-bg)] border border-[var(--border-main)]/60 hover:border-[var(--border-maroon)] text-[var(--text-dominant)] transition-colors cursor-pointer shrink-0"
                  title="Saved pieces"
                  aria-label={`Saved pieces (${wishlistCount})`}
                >
                  <Heart
                    className={`w-3.5 h-3.5 ${
                      wishlistCount > 0
                        ? 'text-[var(--border-maroon)] fill-[var(--border-maroon)]'
                        : 'text-[var(--border-maroon)]'
                    }`}
                  />
                  {wishlistCount > 0 && (
                    <span className="absolute -top-1 -right-1 min-w-[16px] h-4 px-1 rounded-full bg-[var(--velvet-noir)] text-[#FAF6F0] text-[9px] font-mono font-bold flex items-center justify-center tabular-nums">
                      {wishlistCount}
                    </span>
                  )}
                </button>

                <button
                  type="button"
                  onClick={() => setIsCartOpen(true)}
                  className="inline-flex items-center gap-1.5 px-3 sm:px-3.5 py-1.5 sm:py-2 rounded-full bg-[var(--border-maroon)] text-white text-xs font-semibold hover:bg-[var(--velvet-noir)] transition-colors shrink-0 cursor-pointer whitespace-nowrap"
                >
                  <ShoppingBag className="w-3.5 h-3.5" />
                  <span className="lowercase tabular-nums">bag ({cartCount})</span>
                </button>
              </div>
            )}
          </div>
        </div>
      </header>
    </>
  );
};
