import { wbFulfillment } from './monthly-finance-analysis.js';

export function parseWbFinanceJson(text) {
  // Finance report IDs may exceed JS's safe integer range. Keep their exact digits.
  const safe = text.replace(/"(rrdId|reportId)"\s*:\s*(-?\d+)(?=\s*[,}\]])/g, '"$1":"$2"');
  return JSON.parse(safe);
}

export function financeNumber(value) {
  if (value == null || value === '') return null;
  const number = Number(value);
  if (!Number.isFinite(number)) throw new Error('WB 财务金额格式异常');
  return number;
}

export function mapWbFinance(row) {
  if (!row || row.rrdId == null || row.reportId == null) throw new Error('WB 财务明细缺少报表或明细 ID');
  const forPay = financeNumber(row.forPay);
  const docType = String(row.docTypeName || '').trim().toLowerCase();
  const amount = forPay == null ? null : docType === 'продажа' ? forPay
    : docType === 'возврат' ? -forPay : forPay === 0 ? 0 : null;
  return {
    platform: 'wb', txn_id: `wb:daily:report:${row.reportId}:rrd:${row.rrdId}`,
    date: row.rrDate || row.rrDt || row.saleDt || row.createDate || row.dateTo || null,
    type: 'wb_settlement_detail', amount,
    comment: [row.sellerOperName, row.docTypeName, row.title || row.vendorCode].filter(Boolean).join(' · '),
    raw_json: JSON.stringify(row),
  };
}

export function financeViewRow(record) {
  let raw;
  try { raw = JSON.parse(record.raw_json); } catch { raw = {}; }
  const amount = key => {
    try { return financeNumber(raw[key]); } catch { return null; }
  };
  return {
    txn_id: record.txn_id, date: record.date, report_id: raw.reportId ?? null,
    row_id: raw.rrdId ?? null, currency: String(raw.currency || '未知').toUpperCase(),
    operation: raw.sellerOperName || '未分类', doc_type: raw.docTypeName || '',
    quantity: raw.quantity ?? null, product_name: raw.title || raw.vendorCode || raw.subjectName || '',
    nm_id: raw.nmId == null ? null : String(raw.nmId), goods_settlement: record.amount,
    sku:raw.vendorCode || '',warehouse:raw.officeName || '',order_id:raw.srid || raw.orderUid || '',
    fulfillment:wbFulfillment(raw.officeName,raw.deliveryMethod),
    delivery: amount('deliveryService'), storage: amount('paidStorage'),
    penalty: amount('penalty'), deduction: amount('deduction'), acceptance: amount('paidAcceptance'),
    additional_payment: amount('additionalPayment'),
    linked_order: Boolean(record.linked_order), reason: raw.bonusTypeName || '',
    points: amount('cashbackAmount'), points_commission: amount('cashbackCommissionChange'),
    payment_schedule: amount('paymentSchedule'),
    unclassified: record.amount == null && amount('forPay') !== 0,
  };
}

export function summarizeFinance(rows) {
  const groups = new Map();
  const fields = ['goods_settlement', 'delivery', 'storage', 'penalty', 'deduction', 'acceptance', 'additional_payment'];
  for (const row of rows) {
    if (!groups.has(row.currency)) groups.set(row.currency, { currency: row.currency, rows: 0, unclassified_rows: 0, ...Object.fromEntries(fields.map(key => [key, 0])) });
    const group = groups.get(row.currency);
    group.rows++;
    if (row.unclassified) group.unclassified_rows++;
    for (const key of fields) group[key] = group[key] == null || row[key] == null ? null : Math.round((group[key] + row[key]) * 100) / 100;
  }
  return [...groups.values()];
}
