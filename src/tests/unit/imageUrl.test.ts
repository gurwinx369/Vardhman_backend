import { describe, expect, it, vi, afterEach } from 'vitest';
import { isAllowedImageUrl, createImageUrlSchema } from '../../validators/imageUrl';
import * as unifiedConfig from '../../config/unifiedConfig';

describe('imageUrl validator', () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('always allows https:// URLs in production and development', () => {
    expect(isAllowedImageUrl('https://cdn.vardhman.in/products/shirt.webp', true)).toBe(true);
    expect(isAllowedImageUrl('https://cdn.vardhman.in/products/shirt.webp', false)).toBe(true);
    expect(isAllowedImageUrl('HTTPS://cdn.vardhman.in/products/shirt.webp', true)).toBe(true);
  });

  it('allows http:// loopback and Android emulator URLs only in non-production', () => {
    const devUrls = [
      'http://localhost:4000/api/v1/uploads/files/products/abc.jpg',
      'http://127.0.0.1:4000/api/v1/uploads/files/schools/logo.png',
      'http://10.0.2.2:4000/api/v1/uploads/files/banners/hero.webp',
    ];
    for (const url of devUrls) {
      expect(isAllowedImageUrl(url, false)).toBe(true);
      expect(isAllowedImageUrl(url, true)).toBe(false);
    }
  });

  it('always rejects non-loopback http:// and unsafe schemes', () => {
    const badUrls = [
      'http://evil.example.com/image.png',
      'http://192.168.1.50:4000/api/v1/uploads/files/products/a.jpg',
      'javascript:alert(1)',
      'data:image/png;base64,abc',
      'file:///tmp/photo.jpg',
      'not-a-url',
    ];
    for (const url of badUrls) {
      expect(isAllowedImageUrl(url, false)).toBe(false);
      expect(isAllowedImageUrl(url, true)).toBe(false);
    }
  });

  it('Zod schema delegates production check to getConfig() for http:// URLs', () => {
    const schema = createImageUrlSchema('logoUrl');
    expect(schema.safeParse('https://cdn.example.com/logo.png').success).toBe(true);

    vi.spyOn(unifiedConfig, 'getConfig').mockReturnValue({
      isProduction: false,
    } as unifiedConfig.UnifiedConfig);
    expect(schema.safeParse('http://localhost:4000/api/v1/uploads/files/schools/x.png').success).toBe(true);
    expect(schema.safeParse('http://evil.example.com/x.png').success).toBe(false);

    vi.spyOn(unifiedConfig, 'getConfig').mockReturnValue({
      isProduction: true,
    } as unifiedConfig.UnifiedConfig);
    expect(schema.safeParse('http://localhost:4000/api/v1/uploads/files/schools/x.png').success).toBe(false);
  });
});
