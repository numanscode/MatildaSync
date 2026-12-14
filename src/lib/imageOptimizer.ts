import type { SupabaseClient } from '@supabase/supabase-js';

export interface ImageTransformOptions {
  width: number;
  height?: number;
  quality?: number;
  resize?: 'cover' | 'contain' | 'fill';
}

const SUPABASE_PUBLIC_OBJECT_SEGMENT = '/storage/v1/object/public/';
const SUPABASE_RENDER_IMAGE_SEGMENT = '/storage/v1/render/image/public/';

/**
 * Tracks whether Supabase Pro Image Transformations (/render/image/) failed at runtime
 * so we seamlessly fall back to /object/public/ without breaking images on free-tier buckets.
 */
let transformEndpointDisabled = false;

export function markImageTransformUnavailable(): void {
  transformEndpointDisabled = true;
}

export function isSupabaseStorageUrl(url: string | null | undefined): boolean {
  if (!url || typeof url !== 'string') return false;
  return (
    url.includes('.supabase.co/storage/v1/object/public/') ||
    url.includes('.supabase.co/storage/v1/render/image/public/')
  );
}

/**
 * Converts a Supabase Storage public object URL into a resized, quality-optimized
 * Supabase Image Transformation URL so thumbnails and grids never download full-resolution originals.
 */
export function getOptimizedImageUrl(
  url: string | null | undefined,
  options: ImageTransformOptions
): string {
  if (!url || typeof url !== 'string') return '';
  const trimmed = url.trim();
  if (!trimmed || trimmed.startsWith('data:') || trimmed.startsWith('blob:')) {
    return trimmed;
  }

  if (transformEndpointDisabled) {
    return getOriginalStorageUrl(trimmed);
  }

  if (trimmed.includes(SUPABASE_PUBLIC_OBJECT_SEGMENT)) {
    const baseTransformed = trimmed.replace(
      SUPABASE_PUBLIC_OBJECT_SEGMENT,
      SUPABASE_RENDER_IMAGE_SEGMENT
    );
    const sep = baseTransformed.includes('?') ? '&' : '?';
    const params = new URLSearchParams();
    params.set('width', String(Math.round(options.width)));
    if (options.height) params.set('height', String(Math.round(options.height)));
    params.set('quality', String(options.quality ?? 75));
    params.set('resize', options.resize ?? 'contain');
    return `${baseTransformed}${sep}${params.toString()}`;
  }

  return trimmed;
}

/**
 * Reverts a Supabase Image Transformation URL back to the original object URL
 * (used as an automatic fallback if image transformations are not enabled on the project plan).
 */
export function getOriginalStorageUrl(url: string | null | undefined): string {
  if (!url || typeof url !== 'string') return '';
  if (!url.includes(SUPABASE_RENDER_IMAGE_SEGMENT)) return url;
  const [base] = url.split('?');
  return base.replace(SUPABASE_RENDER_IMAGE_SEGMENT, SUPABASE_PUBLIC_OBJECT_SEGMENT);
}

/**
 * Wrapper around supabase.storage.from(bucket).getPublicUrl(path, { transform })
 * that applies width & quality=75 transformation when requested.
 */
export function getTransformedSupabasePublicUrl(
  client: SupabaseClient,
  bucket: string,
  path: string,
  transform?: { width: number; height?: number; quality?: number; resize?: 'cover' | 'contain' | 'fill' }
): string {
  const { data } = transform && !transformEndpointDisabled
    ? client.storage.from(bucket).getPublicUrl(path, {
        transform: {
          width: transform.width,
          height: transform.height,
          quality: transform.quality ?? 75,
          resize: transform.resize ?? 'contain',
        },
      })
    : client.storage.from(bucket).getPublicUrl(path);

  return data?.publicUrl || '';
}

/**
 * Compresses and converts an uploaded image File to WebP (resized to maxWidth)
 * before uploading to Supabase Storage, reducing stored file sizes and egress by 60-85%.
 */
export async function compressImageToWebP(
  file: File,
  maxWidth = 1280,
  quality = 0.78
): Promise<File> {
  if (typeof window === 'undefined' || !file || !file.type.startsWith('image/')) {
    return file;
  }
  // Skip SVG / GIF animations to preserve vector/frame integrity
  if (file.type === 'image/svg+xml' || file.type === 'image/gif') {
    return file;
  }

  try {
    const objectUrl = URL.createObjectURL(file);
    try {
      const img = await new Promise<HTMLImageElement>((resolve, reject) => {
        const image = new Image();
        image.onload = () => resolve(image);
        image.onerror = reject;
        image.src = objectUrl;
      });

      const scale = img.naturalWidth > maxWidth ? maxWidth / img.naturalWidth : 1;
      const targetWidth = Math.max(1, Math.round(img.naturalWidth * scale));
      const targetHeight = Math.max(1, Math.round(img.naturalHeight * scale));

      const canvas = document.createElement('canvas');
      canvas.width = targetWidth;
      canvas.height = targetHeight;
      const ctx = canvas.getContext('2d');
      if (!ctx) return file;

      ctx.drawImage(img, 0, 0, targetWidth, targetHeight);

      const webpBlob = await new Promise<Blob | null>((resolve) =>
        canvas.toBlob(resolve, 'image/webp', quality)
      );

      if (webpBlob && webpBlob.size > 0 && webpBlob.size < file.size) {
        const baseName = file.name.replace(/\.[^.]+$/, '') || 'image';
        return new File([webpBlob], `${baseName}.webp`, {
          type: 'image/webp',
          lastModified: Date.now(),
        });
      }
      return file;
    } finally {
      URL.revokeObjectURL(objectUrl);
    }
  } catch {
    return file;
  }
}
