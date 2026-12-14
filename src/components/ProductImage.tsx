import React, { useState, useEffect } from 'react';
import {
  getOptimizedImageUrl,
  getOriginalStorageUrl,
  markImageTransformUnavailable,
} from '../lib/imageOptimizer';

interface ProductImageProps {
  src: string;
  alt: string;
  className?: string;
  priority?: boolean;
  lifestyleSrc?: string;
  isHovered?: boolean;
  /** Target display width in px for Supabase Image Transformations (default 480 for cards) */
  width?: number;
  quality?: number;
}

/**
 * High-performance, egress-optimized product image with smooth blur-up placeholder effect.
 * - Serves resized, quality-optimized images via Supabase Image Transformations (with automatic fallback).
 * - Defers mounting/fetching the secondary lifestyle image until the user actually hovers over the card.
 * - Lazy-loads all below-the-fold cards while honoring priority for above-the-fold LCP items.
 */
export const ProductImage: React.FC<ProductImageProps> = ({
  src,
  alt,
  className = '',
  priority = false,
  lifestyleSrc,
  isHovered = false,
  width = 480,
  quality = 75,
}) => {
  const [isMainLoaded, setIsMainLoaded] = useState(false);
  const [isLifestyleLoaded, setIsLifestyleLoaded] = useState(false);
  const [hasError, setHasError] = useState(false);
  const [hasHoveredOnce, setHasHoveredOnce] = useState(false);

  const optimizedMain = getOptimizedImageUrl(src, { width, quality });
  const [mainSrc, setMainSrc] = useState(optimizedMain);

  const hasDistinctLifestyle = Boolean(lifestyleSrc && lifestyleSrc !== src);
  const optimizedLifestyle = hasDistinctLifestyle
    ? getOptimizedImageUrl(lifestyleSrc, { width, quality })
    : '';
  const [hoverSrc, setHoverSrc] = useState(optimizedLifestyle);

  useEffect(() => {
    setMainSrc(getOptimizedImageUrl(src, { width, quality }));
    setHasError(false);
    setIsMainLoaded(false);
  }, [src, width, quality]);

  useEffect(() => {
    if (hasDistinctLifestyle) {
      setHoverSrc(getOptimizedImageUrl(lifestyleSrc, { width, quality }));
      setIsLifestyleLoaded(false);
    } else {
      setHoverSrc('');
    }
  }, [lifestyleSrc, hasDistinctLifestyle, width, quality]);

  useEffect(() => {
    if (isHovered && !hasHoveredOnce) {
      setHasHoveredOnce(true);
    }
  }, [isHovered, hasHoveredOnce]);

  const handleMainError = () => {
    const fallback = getOriginalStorageUrl(mainSrc);
    if (fallback && fallback !== mainSrc) {
      markImageTransformUnavailable();
      setMainSrc(fallback);
      return;
    }
    setHasError(true);
  };

  const handleLifestyleError = () => {
    const fallback = getOriginalStorageUrl(hoverSrc);
    if (fallback && fallback !== hoverSrc) {
      markImageTransformUnavailable();
      setHoverSrc(fallback);
    }
  };

  return (
    <div className={`relative overflow-hidden bg-[var(--card-inner,#e8e5dc)] ${className}`}>
      {/* Warm Ambient Blur-up Placeholder Skeleton */}
      <div
        aria-hidden="true"
        className={`absolute inset-0 z-0 bg-neutral-200/70 dark:bg-neutral-800/70 transition-opacity duration-700 pointer-events-none ${
          isMainLoaded || hasError ? 'opacity-0' : 'opacity-100'
        }`}
      >
        <div className="w-full h-full animate-pulse bg-gradient-to-r from-transparent via-white/20 dark:via-white/5 to-transparent" />
      </div>

      {/* Main Product Image or Graceful Fallback */}
      {!hasError && mainSrc ? (
        <img
          src={mainSrc}
          alt={alt}
          loading={priority ? 'eager' : 'lazy'}
          decoding="async"
          fetchPriority={priority ? 'high' : 'auto'}
          onLoad={() => setIsMainLoaded(true)}
          onError={handleMainError}
          referrerPolicy="no-referrer"
          className={`w-full h-full object-cover transition-all duration-700 ease-out will-change-[filter,opacity,transform] ${
            isMainLoaded
              ? 'filter-none opacity-100 scale-100'
              : 'filter blur-md opacity-40 scale-105'
          } ${hasDistinctLifestyle && isHovered && isLifestyleLoaded ? 'opacity-0 scale-98' : 'opacity-100'}`}
        />
      ) : (
        <div className="w-full h-full flex flex-col items-center justify-center bg-gradient-to-br from-[var(--card-bg)] to-[var(--bg-primary)] p-4 text-center">
          <div className="w-12 h-12 rounded-full border border-[var(--border-main)]/20 flex items-center justify-center text-[var(--border-maroon)] mb-2">
            <svg className="w-6 h-6 opacity-60" fill="none" viewBox="0 0 24 24" stroke="currentColor">
              <path strokeLinecap="round" strokeLinejoin="round" strokeWidth="1.5" d="M12 2l3.09 6.26L22 9.27l-5 4.87 1.18 6.88L12 17.77l-6.18 3.25L7 14.14 2 9.27l6.91-1.01L12 2z" />
            </svg>
          </div>
          <span className="text-[11px] font-display uppercase tracking-widest text-[var(--text-muted)] line-clamp-1">
            {alt || 'Studio Piece'}
          </span>
        </div>
      )}

      {/* Secondary Lifestyle Image: only mounted/downloaded once the user actually hovers */}
      {!hasError && hasDistinctLifestyle && hasHoveredOnce && hoverSrc && (
        <img
          src={hoverSrc}
          alt={`${alt} on model`}
          loading="lazy"
          decoding="async"
          onLoad={() => setIsLifestyleLoaded(true)}
          onError={handleLifestyleError}
          referrerPolicy="no-referrer"
          className={`absolute inset-0 w-full h-full object-cover transition-all duration-700 ease-out pointer-events-none will-change-[filter,opacity,transform] ${
            isHovered && isLifestyleLoaded ? 'opacity-100' : 'opacity-0'
          } ${
            isLifestyleLoaded
              ? 'filter-none scale-100'
              : 'filter blur-md opacity-30 scale-105'
          }`}
        />
      )}
    </div>
  );
};
