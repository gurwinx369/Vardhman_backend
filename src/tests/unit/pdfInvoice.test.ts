import { describe, expect, it } from 'vitest';
import {
  generateInvoicePdfBuffer,
  sanitizeInvoiceFilename,
  sanitizeInvoiceText,
} from '../../utils/pdfInvoice';

describe('pdfInvoice utility', () => {
  it('generates a valid PDF document buffer and handles multi-item orders', async () => {
    const items = Array.from({ length: 30 }, (_, i) => ({
      nameSnapshot: `School Uniform Shirt #${i + 1}`,
      size: '28',
      schoolSnapshot: 'DPS',
      qty: 1,
      pricePaise: 45_000,
    }));

    const buf = await generateInvoicePdfBuffer({
      orderNumber: 'VU-1042',
      createdAt: new Date('2026-12-24T05:30:00Z'),
      status: 'delivered',
      paymentMethod: 'upi',
      paymentStatus: 'paid',
      subtotalPaise: 1_350_000,
      discountPaise: 50_000,
      deliveryFeePaise: 0,
      totalPaise: 1_300_000,
      couponCode: 'SAVE500',
      address: {
        name: 'Parent A',
        phone: '+919876543210',
        line: '12 MG Road',
        city: 'Jaipur',
        state: 'RJ',
        pincode: '302001',
      },
      items,
      seller: { name: 'Vardhman School Uniforms' },
    });

    const head = buf.subarray(0, 8).toString('ascii');
    const tail = buf.subarray(buf.length - 16).toString('ascii');
    expect(head.startsWith('%PDF-')).toBe(true);
    expect(tail).toContain('%%EOF');
    expect(buf.length).toBeGreaterThan(1000);
  });

  it('sanitizes filenames and strips ASCII control characters', () => {
    expect(sanitizeInvoiceFilename('VU-1001\r\n../evil')).toBe('invoice-VU-1001..evil.pdf');
    expect(sanitizeInvoiceFilename('///')).toBe('invoice-order.pdf');
    expect(sanitizeInvoiceText('Hello\x00World\x07!')).toBe('HelloWorld!');
  });
});
