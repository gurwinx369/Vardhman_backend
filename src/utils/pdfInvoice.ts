import PDFDocument from 'pdfkit';
import { paiseToRupees } from './money';

export interface InvoiceItemInput {
  nameSnapshot: string;
  size: string;
  schoolSnapshot: string;
  qty: number;
  pricePaise: number;
}

export interface InvoiceAddressSnapshot {
  name?: string;
  phone?: string;
  line?: string;
  city?: string;
  state?: string;
  pincode?: string;
}

export interface InvoiceData {
  orderNumber: string;
  createdAt: Date;
  status: string;
  paymentMethod: string;
  paymentStatus: string;
  subtotalPaise: number;
  discountPaise: number;
  deliveryFeePaise: number;
  totalPaise: number;
  couponCode: string | null;
  address: InvoiceAddressSnapshot;
  items: InvoiceItemInput[];
  seller: {
    name: string;
    address?: string;
    gstin?: string;
  };
}

export function sanitizeInvoiceText(value: string): string {
  return value.replace(/[\x00-\x08\x0B\x0C\x0E-\x1F\x7F]/g, '').trim();
}

export function sanitizeInvoiceFilename(orderNumber: string): string {
  const safe = orderNumber.replace(/[^A-Za-z0-9._-]/g, '');
  return `invoice-${safe || 'order'}.pdf`;
}

function formatInr(paise: number): string {
  return `Rs. ${paiseToRupees(paise).toFixed(2)}`;
}

function formatIstDate(date: Date): string {
  return new Intl.DateTimeFormat('en-IN', {
    dateStyle: 'medium',
    timeStyle: 'short',
    timeZone: 'Asia/Kolkata',
  }).format(date);
}

/**
 * Generates an invoice PDF strictly from immutable order snapshots using pdfkit.
 * Uses standard Helvetica with "Rs." for clean cross-platform rendering.
 */
export function generateInvoicePdfBuffer(data: InvoiceData): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    const doc = new PDFDocument({ size: 'A4', margin: 48, info: { Title: `Invoice ${sanitizeInvoiceText(data.orderNumber)}` } });
    const chunks: Buffer[] = [];

    doc.on('data', (chunk: Buffer) => chunks.push(chunk));
    doc.on('end', () => resolve(Buffer.concat(chunks)));
    doc.on('error', reject);

    // Header
    doc.font('Helvetica-Bold').fontSize(20).fillColor('#111827').text(sanitizeInvoiceText(data.seller.name));
    if (data.seller.address) {
      doc.font('Helvetica').fontSize(9).fillColor('#4B5563').text(sanitizeInvoiceText(data.seller.address));
    }
    if (data.seller.gstin) {
      doc.font('Helvetica').fontSize(9).fillColor('#4B5563').text(`GSTIN: ${sanitizeInvoiceText(data.seller.gstin)}`);
    }

    doc.moveDown(0.5);
    doc.font('Helvetica-Bold').fontSize(14).fillColor('#111827').text('ORDER INVOICE');
    doc.font('Helvetica').fontSize(10).fillColor('#374151');
    doc.text(`Invoice / Order No: ${sanitizeInvoiceText(data.orderNumber)}`);
    doc.text(`Order Date (IST): ${formatIstDate(data.createdAt)}`);
    doc.text(`Order Status: ${sanitizeInvoiceText(data.status)}`);
    doc.text(`Payment: ${sanitizeInvoiceText(data.paymentMethod.toUpperCase())} (${sanitizeInvoiceText(data.paymentStatus)})`);

    // Customer Shipping Address
    doc.moveDown(1);
    doc.font('Helvetica-Bold').fontSize(10).fillColor('#111827').text('Bill / Ship To:');
    doc.font('Helvetica').fontSize(10).fillColor('#374151');
    const addrLines = [
      data.address.name,
      data.address.line,
      [data.address.city, data.address.state, data.address.pincode].filter(Boolean).join(', '),
      data.address.phone ? `Phone: ${data.address.phone}` : '',
    ]
      .filter((l): l is string => Boolean(l && l.trim()))
      .map(sanitizeInvoiceText);
    for (const line of addrLines) {
      doc.text(line);
    }

    // Items Table Header
    doc.moveDown(1.2);
    const tableLeft = 48;
    const colItem = tableLeft;
    const colSize = 290;
    const colQty = 350;
    const colPrice = 400;
    const colTotal = 475;

    let y = doc.y;
    doc.rect(tableLeft, y - 4, 499, 20).fill('#F3F4F6');
    doc.fillColor('#111827').font('Helvetica-Bold').fontSize(9);
    doc.text('Item', colItem + 4, y + 2, { width: 235 });
    doc.text('Size', colSize, y + 2, { width: 55 });
    doc.text('Qty', colQty, y + 2, { width: 40 });
    doc.text('Price', colPrice, y + 2, { width: 70, align: 'right' });
    doc.text('Amount', colTotal, y + 2, { width: 68, align: 'right' });
    y += 24;

    doc.font('Helvetica').fontSize(9).fillColor('#1F2937');
    for (const item of data.items) {
      if (y > 720) {
        doc.addPage();
        y = 48;
      }
      const lineTitle = `${sanitizeInvoiceText(item.nameSnapshot)} (${sanitizeInvoiceText(item.schoolSnapshot)})`;
      const rowHeight = Math.max(18, doc.heightOfString(lineTitle, { width: 235 }) + 6);
      doc.text(lineTitle, colItem + 4, y, { width: 235 });
      doc.text(sanitizeInvoiceText(item.size), colSize, y, { width: 55 });
      doc.text(String(item.qty), colQty, y, { width: 40 });
      doc.text(formatInr(item.pricePaise), colPrice, y, { width: 70, align: 'right' });
      doc.text(formatInr(item.pricePaise * item.qty), colTotal, y, { width: 68, align: 'right' });
      y += rowHeight;
      doc.moveTo(tableLeft, y - 2).lineTo(tableLeft + 499, y - 2).strokeColor('#E5E7EB').lineWidth(0.5).stroke();
    }

    // Totals
    y += 12;
    if (y > 700) {
      doc.addPage();
      y = 48;
    }

    const drawTotalRow = (label: string, value: string, bold = false) => {
      doc.font(bold ? 'Helvetica-Bold' : 'Helvetica').fontSize(bold ? 11 : 10).fillColor('#111827');
      doc.text(label, 320, y, { width: 140, align: 'right' });
      doc.text(value, 465, y, { width: 82, align: 'right' });
      y += bold ? 20 : 16;
    };

    drawTotalRow('Subtotal:', formatInr(data.subtotalPaise));
    if (data.discountPaise > 0) {
      const label = data.couponCode
        ? `Discount (${sanitizeInvoiceText(data.couponCode)}):`
        : 'Discount:';
      drawTotalRow(label, `-${formatInr(data.discountPaise)}`);
    }
    drawTotalRow('Delivery Fee:', formatInr(data.deliveryFeePaise));
    doc.moveTo(350, y).lineTo(547, y).strokeColor('#9CA3AF').lineWidth(0.8).stroke();
    y += 6;
    drawTotalRow('Total:', formatInr(data.totalPaise), true);

    // Footer
    doc.moveDown(2);
    doc.font('Helvetica').fontSize(8).fillColor('#6B7280').text(
      'This is a computer-generated invoice based on immutable order snapshots.',
      tableLeft,
      Math.max(y + 24, 760),
      { align: 'center', width: 499 }
    );

    doc.end();
  });
}
