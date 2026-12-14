import React, { useState, useEffect } from 'react';
import {
  getOptimizedImageUrl,
  getOriginalStorageUrl,
  markImageTransformUnavailable,
} from '../lib/imageOptimizer';

interface OptimizedImageProps extends Omit<React.ImgHTMLAttributes<HTMLImageElement>, 'src' | 'width' | 'resize'> {
  src: string;
  alt: string;
  width?: number;
  quality?: number;
  resize?: 'cover' | 'contain' | 'fill';
  priority?: boolean;
}

/**
 * Drop-in optimized <img> component that:
 * 1. Serves resized Supabase Image Transformation URLs (quality=75 by default).
 * 2. Defaults to native lazy loading (`loading="lazy"`) and async decoding.
 * 3. Automatically falls back to the original storage object URL if transformations are unavailable.
 */
export const OptimizedImage: React.FC<OptimizedImageProps> = ({
  src,
  alt,
  width = 400,
  quality = 75,
  resize = 'contain' as const,
  priority = false,
  onError,
  loading,
  decoding = 'async',
  referrerPolicy = 'no-referrer',
  ...rest
}) => {
  const transformedSrc = getOptimizedImageUrl(src, { width, quality, resize });
  const [currentSrc, setCurrentSrc] = useState<string>(transformedSrc);

  useEffect(() => {
    setCurrentSrc(getOptimizedImageUrl(src, { width, quality, resize }));
  }, [src, width, quality, resize]);

  const handleError = (e: React.SyntheticEvent<HTMLImageElement, Event>) => {
    const fallback = getOriginalStorageUrl(currentSrc);
    if (fallback && fallback !== currentSrc) {
      markImageTransformUnavailable();
      setCurrentSrc(fallback);
      return;
    }
    onError?.(e);
  };

  return (
    <img
      src={currentSrc}
      alt={alt}
      loading={loading ?? (priority ? 'eager' : 'lazy')}
      decoding={decoding}
      referrerPolicy={referrerPolicy}
      onError={handleError}
      {...rest}
    />
  );
};
