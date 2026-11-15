import { readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import fontkit from '@pdf-lib/fontkit';
import { PDFDocument, rgb, type PDFFont } from 'pdf-lib';

export type CommercialReceiptFormat = 'A4' | 'THERMAL_58' | 'THERMAL_80';
export type CommercialReceiptLineV1 = {
  description: string;
  sku: string | null;
  quantity: string;
  unit: string;
  unitPrice: string;
  discountAmount: string;
  taxCode: string | null;
  taxRate: string;
  netAmount: string;
  taxAmount: string;
  grossAmount: string;
};
export type CommercialReceiptSnapshotV1 = {
  version: 1;
  sourceType: 'POS_SALE' | 'POS_REFUND';
  sourceId: string;
  organizationId: string;
  establishmentId: string;
  productCode: 'MONARQUE_CONNECT';
  sourceNumber: string;
  invoiceNumber: string;
  occurredAt: string;
  sellerName: string;
  establishmentName: string;
  currency: string;
  lines: CommercialReceiptLineV1[];
  totalNet: string;
  totalTax: string;
  totalGross: string;
  tender: { method: 'CASH'; amountTendered: string; amountApplied: string; changeDue: string } | null;
  refund: { originalSaleNumber: string; reason: string; amount: string } | null;
};
export type ReceiptLayoutLine = { text: string; size: number; bold?: boolean; align?: 'center' | 'right'; gapAfter?: number };

const MAX_LINES = 200;
const MAX_LABEL_LENGTH = 200;
const MAX_OUTPUT_BYTES = 4_000_000;
const A4 = { width: 595.28, height: 841.89, margin: 36 };
const THERMAL_WIDTH: Record<Exclude<CommercialReceiptFormat, 'A4'>, number> = { THERMAL_58: 164.41, THERMAL_80: 226.77 };
const FONT_URL = new URL('./fonts/NotoSans-Variable.ttf', import.meta.url);
const labels = {
  'fr-CD': { sale: 'REÇU COMMERCIAL', refund: 'REÇU DE REMBOURSEMENT', invoice: 'Facture interne', date: 'Date', quantity: 'Qté', unitPrice: 'Prix unitaire', discount: 'Remise', net: 'Sous-total', tax: 'Taxes snapshotées', total: 'TOTAL', tendered: 'Espèces remises', change: 'Monnaie rendue', original: 'Vente d’origine', reason: 'Motif', notice: 'Document commercial interne — non fiscal' },
  'fr-FR': { sale: 'REÇU COMMERCIAL', refund: 'REÇU DE REMBOURSEMENT', invoice: 'Facture interne', date: 'Date', quantity: 'Qté', unitPrice: 'Prix unitaire', discount: 'Remise', net: 'Sous-total', tax: 'Taxes snapshotées', total: 'TOTAL', tendered: 'Espèces remises', change: 'Monnaie rendue', original: 'Vente d’origine', reason: 'Motif', notice: 'Document commercial interne — non fiscal' },
  'en-US': { sale: 'COMMERCIAL RECEIPT', refund: 'REFUND RECEIPT', invoice: 'Internal invoice', date: 'Date', quantity: 'Qty', unitPrice: 'Unit price', discount: 'Discount', net: 'Subtotal', tax: 'Snapshotted taxes', total: 'TOTAL', tendered: 'Cash tendered', change: 'Change due', original: 'Original sale', reason: 'Reason', notice: 'Internal commercial document — not a tax invoice' },
} as const;

function assertText(value: unknown, field: string, maximum = MAX_LABEL_LENGTH): asserts value is string {
  const containsControl = typeof value === 'string' && [...value].some((character) => {
    const code = character.charCodeAt(0);
    return code <= 8 || (code >= 11 && code <= 12) || (code >= 14 && code <= 31);
  });
  if (typeof value !== 'string' || value.trim().length === 0 || value.length > maximum || containsControl) {
    throw new Error(`Invalid commercial receipt snapshot: ${field}`);
  }
}

function assertDecimal(value: unknown, field: string, scale: number, nonNegative = true): asserts value is string {
  const pattern = nonNegative ? new RegExp(`^(?:0|[1-9][0-9]{0,14})(?:\\.[0-9]{1,${scale}})?$`) : new RegExp(`^-?(?:0|[1-9][0-9]{0,14})(?:\\.[0-9]{1,${scale}})?$`);
  if (typeof value !== 'string' || !pattern.test(value)) throw new Error(`Invalid commercial receipt snapshot: ${field}`);
}

function validateSnapshot(value: CommercialReceiptSnapshotV1): void {
  if (!value || value.version !== 1 || !['POS_SALE', 'POS_REFUND'].includes(value.sourceType) || value.productCode !== 'MONARQUE_CONNECT') throw new Error('Invalid commercial receipt snapshot: version/source/product');
  for (const [field, id] of [['sourceId', value.sourceId], ['organizationId', value.organizationId], ['establishmentId', value.establishmentId]] as const) {
    if (typeof id !== 'string' || !/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(id)) throw new Error(`Invalid commercial receipt snapshot: ${field}`);
  }
  for (const [field, text] of [['sourceNumber', value.sourceNumber], ['invoiceNumber', value.invoiceNumber], ['sellerName', value.sellerName], ['establishmentName', value.establishmentName]] as const) assertText(text, field);
  if (typeof value.occurredAt !== 'string' || !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,3})?Z$/.test(value.occurredAt) || Number.isNaN(Date.parse(value.occurredAt))) throw new Error('Invalid commercial receipt snapshot: occurredAt');
  if (typeof value.currency !== 'string' || !/^[A-Z]{3}$/.test(value.currency)) throw new Error('Invalid commercial receipt snapshot: currency');
  if (!Array.isArray(value.lines) || value.lines.length < 1 || value.lines.length > MAX_LINES) throw new Error('Invalid commercial receipt snapshot: line limit');
  value.lines.forEach((line, index) => {
    assertText(line.description, `lines[${index}].description`, 160);
    assertText(line.unit, `lines[${index}].unit`, 32);
    if (line.sku !== null) assertText(line.sku, `lines[${index}].sku`, 80);
    if (line.taxCode !== null) assertText(line.taxCode, `lines[${index}].taxCode`, 80);
    assertDecimal(line.quantity, `lines[${index}].quantity`, 6, false);
    if (line.quantity.startsWith('-') || /^0(?:\.0+)?$/.test(line.quantity)) throw new Error(`Invalid commercial receipt snapshot: lines[${index}].quantity`);
    for (const key of ['unitPrice', 'discountAmount', 'taxRate', 'netAmount', 'taxAmount', 'grossAmount'] as const) assertDecimal(line[key], `lines[${index}].${key}`, 4);
  });
  for (const key of ['totalNet', 'totalTax', 'totalGross'] as const) assertDecimal(value[key], key, 4);
  if (value.sourceType === 'POS_SALE') {
    if (!value.tender || value.tender.method !== 'CASH' || value.refund !== null) throw new Error('Invalid commercial receipt snapshot: sale tender/refund');
    for (const key of ['amountTendered', 'amountApplied', 'changeDue'] as const) assertDecimal(value.tender[key], `tender.${key}`, 4);
  } else {
    if (value.tender !== null || !value.refund) throw new Error('Invalid commercial receipt snapshot: refund tender');
    assertText(value.refund.originalSaleNumber, 'refund.originalSaleNumber');
    assertText(value.refund.reason, 'refund.reason', 500);
    assertDecimal(value.refund.amount, 'refund.amount', 4);
  }
  const units = (amount: string) => {
    const [whole = '0', fraction = ''] = amount.split('.');
    return BigInt(whole) * 10_000n + BigInt(fraction.padEnd(4, '0'));
  };
  if (value.lines.some((line) => units(line.grossAmount) !== units(line.netAmount) + units(line.taxAmount))) throw new Error('Invalid commercial receipt snapshot: line gross does not reconcile');
  const sum = (field: 'netAmount' | 'taxAmount' | 'grossAmount') => value.lines.reduce((total, line) => total + units(line[field]), 0n);
  if (sum('netAmount') !== units(value.totalNet) || sum('taxAmount') !== units(value.totalTax) || sum('grossAmount') !== units(value.totalGross)) throw new Error('Invalid commercial receipt snapshot: line totals do not reconcile');
  if (value.tender && (units(value.tender.amountApplied) !== units(value.totalGross) || units(value.tender.amountTendered) < units(value.tender.amountApplied) || units(value.tender.changeDue) !== units(value.tender.amountTendered) - units(value.tender.amountApplied))) throw new Error('Invalid commercial receipt snapshot: cash tender does not reconcile');
  if (value.refund && units(value.refund.amount) !== units(value.totalGross)) throw new Error('Invalid commercial receipt snapshot: refund amount does not reconcile');
}

function groupedDecimal(value: string): string {
  const negative = value.startsWith('-');
  const unsigned = negative ? value.slice(1) : value;
  const [whole = '0', rawFraction] = unsigned.split('.');
  const fraction = rawFraction?.replace(/0+$/u, '') || undefined;
  const grouped = whole.replace(/\B(?=(\d{3})+(?!\d))/g, ' ');
  return `${negative ? '-' : ''}${grouped}${fraction === undefined ? '' : `.${fraction}`}`;
}

export function buildReceiptLayout(snapshot: CommercialReceiptSnapshotV1, format: CommercialReceiptFormat, locale: string): ReceiptLayoutLine[] {
  validateSnapshot(snapshot);
  if (!['A4', 'THERMAL_58', 'THERMAL_80'].includes(format)) throw new Error('Unsupported receipt format');
  if (!Object.hasOwn(labels, locale)) throw new Error('Invalid commercial receipt locale');
  const l = labels[locale as keyof typeof labels];
  const out: ReceiptLayoutLine[] = [
    { text: snapshot.sourceType === 'POS_SALE' ? l.sale : l.refund, size: format === 'A4' ? 17 : 12, bold: true, align: 'center', gapAfter: 8 },
    { text: snapshot.sellerName, size: format === 'A4' ? 13 : 10, bold: true, align: 'center' },
    { text: snapshot.establishmentName, size: 9, align: 'center', gapAfter: 8 },
    { text: `${l.date}: ${snapshot.occurredAt}`, size: 8 },
    { text: `${snapshot.sourceNumber}  ·  ${l.invoice}: ${snapshot.invoiceNumber}`, size: 8, gapAfter: 5 },
  ];
  if (snapshot.refund) {
    out.push({ text: `${l.original}: ${snapshot.refund.originalSaleNumber}`, size: 9 }, { text: `${l.reason}: ${snapshot.refund.reason}`, size: 9, gapAfter: 6 });
  }
  for (const line of snapshot.lines) {
    out.push({ text: line.description, size: 9, bold: true });
    if (line.sku) out.push({ text: line.sku, size: 7 });
    out.push({ text: `${l.quantity}: ${groupedDecimal(line.quantity)} ${line.unit}`, size: 8 });
    out.push({ text: `${l.unitPrice}: ${groupedDecimal(line.unitPrice)} ${snapshot.currency}`, size: 8 });
    if (line.discountAmount !== '0' && line.discountAmount !== '0.0000') out.push({ text: `${l.discount}: ${groupedDecimal(line.discountAmount)} ${snapshot.currency}`, size: 8 });
    if (line.taxCode) out.push({ text: `${line.taxCode} ${groupedDecimal(line.taxRate)}%: ${groupedDecimal(line.taxAmount)} ${snapshot.currency}`, size: 8 });
    out.push({ text: `${groupedDecimal(line.grossAmount)} ${snapshot.currency}`, size: 9, bold: true, align: 'right', gapAfter: 6 });
  }
  out.push({ text: `${l.net}: ${groupedDecimal(snapshot.totalNet)} ${snapshot.currency}`, size: 9 });
  out.push({ text: `${l.tax}: ${groupedDecimal(snapshot.totalTax)} ${snapshot.currency}`, size: 9 });
  out.push({ text: `${l.total}: ${groupedDecimal(snapshot.sourceType === 'POS_REFUND' ? snapshot.refund!.amount : snapshot.totalGross)} ${snapshot.currency}`, size: 12, bold: true, gapAfter: 7 });
  if (snapshot.tender) out.push({ text: `${l.tendered}: ${groupedDecimal(snapshot.tender.amountTendered)} ${snapshot.currency}`, size: 9 }, { text: `${l.change}: ${groupedDecimal(snapshot.tender.changeDue)} ${snapshot.currency}`, size: 9 });
  out.push({ text: l.notice, size: 7, align: 'center', gapAfter: 4 });
  return out;
}

function wrap(text: string, font: PDFFont, size: number, width: number): string[] {
  const words = text.split(/\s+/u);
  const lines: string[] = [];
  let current = '';
  for (const word of words) {
    const candidate = current ? `${current} ${word}` : word;
    if (current && font.widthOfTextAtSize(candidate, size) > width) { lines.push(current); current = word; }
    else current = candidate;
  }
  if (current) lines.push(current);
  return lines.length ? lines : [''];
}

export async function renderReceiptPdf(snapshot: CommercialReceiptSnapshotV1, format: CommercialReceiptFormat, locale: string): Promise<Uint8Array> {
  const layout = buildReceiptLayout(snapshot, format, locale);
  const document = await PDFDocument.create({ updateMetadata: false });
  document.registerFontkit(fontkit);
  const fontBytes = await readFile(fileURLToPath(FONT_URL));
  const font = await document.embedFont(fontBytes, { subset: true });
  const regular = font;
  // pdf-lib's custom-font subset contains a ToUnicode map; use it for every
  // weight so accented seller and line labels never fall back to WinAnsi.
  const bold = font;
  const width = format === 'A4' ? A4.width : THERMAL_WIDTH[format];
  const margin = format === 'A4' ? A4.margin : 10;
  const maxWidth = width - margin * 2;
  const prepared = layout.flatMap((item) => wrap(item.text, item.bold ? bold : regular, item.size, maxWidth).map((text, index, lines) => ({ ...item, text, gapAfter: index === lines.length - 1 ? item.gapAfter ?? 2 : 0 })));
  if (prepared.length > 1_000) throw new Error('Commercial receipt layout exceeds line limit');
  const lineHeight = (item: ReceiptLayoutLine) => item.size * 1.45 + (item.gapAfter ?? 2);
  let page = document.addPage(format === 'A4' ? [A4.width, A4.height] : [width, 1000]);
  let y = page.getHeight() - margin;
  const newPage = () => {
    page = document.addPage(format === 'A4' ? [A4.width, A4.height] : [width, 1000]);
    y = page.getHeight() - margin;
  };
  for (const item of prepared) {
    const height = lineHeight(item);
    if (format !== 'A4' && y - height < margin) throw new Error('Commercial receipt exceeds thermal page height limit');
    if (format === 'A4' && y - height < margin) newPage();
    const selectedFont = item.bold ? bold : regular;
    const textWidth = selectedFont.widthOfTextAtSize(item.text, item.size);
    const x = item.align === 'center' ? Math.max(margin, (width - textWidth) / 2) : item.align === 'right' ? Math.max(margin, width - margin - textWidth) : margin;
    page.drawText(item.text, { x, y: y - item.size, size: item.size, font: selectedFont, color: rgb(0.08, 0.08, 0.08), maxWidth });
    y -= height;
  }
  document.setTitle(snapshot.sourceType === 'POS_SALE' ? 'Commercial receipt' : 'Refund receipt');
  document.setAuthor(snapshot.sellerName);
  document.setSubject(`Internal commercial document ${snapshot.sourceNumber}`);
  document.setCreator('Monarque Connect commercial receipt renderer v1');
  document.setProducer('Monarque Connect commercial receipt renderer v1');
  const timestamp = new Date(snapshot.occurredAt);
  document.setCreationDate(timestamp);
  document.setModificationDate(timestamp);
  const bytes = await document.save({ useObjectStreams: false, addDefaultPage: false });
  if (bytes.byteLength > MAX_OUTPUT_BYTES) throw new Error('Commercial receipt PDF exceeds output size limit');
  return bytes;
}
