import { moscowDay } from './moscow.js';
const DAY_MS = 86400000;

// WB calls its platform-warehouse model FBW; the stored normalized value is fbo.
export function dashboardOrderCountsSql() {
  const model = `LOWER(TRIM(COALESCE(fulfillment,'')))`;
  const warehouse = `(${model}='fbo' OR (platform='wb' AND ${model}='fbw'))`;
  return `COUNT(DISTINCT order_id) order_count,
    COUNT(DISTINCT CASE WHEN ${warehouse} THEN order_id END) order_fbo_count,
    COUNT(DISTINCT CASE WHEN ${model}='fbs' THEN order_id END) order_fbs_count,
    COUNT(DISTINCT CASE WHEN NOT ${warehouse} AND ${model}<>'fbs' THEN order_id END) order_other_count`;
}

// Optional WB Club comparison only. Order Feed sellerPrice
// excludes that discount; Statistics priceWithDisc may already include it.
// This is a comparison estimate, never a change to stored orders or settlements.
export const WB_DASHBOARD_CLUB_DISCOUNT = 5;
export function clubEstimateSql() {
  return `CASE WHEN platform='wb' AND conversion_policy='wb_order_feed_seller_price'
    THEN ROUND(source_amount * (100 - ${WB_DASHBOARD_CLUB_DISCOUNT}) / 100.0,2) ELSE source_amount END`;
}

// Each WB feed row is one item. Ozon postings can contain multiple lines and units.
export const orderedUnitsSql = `SUM(CASE WHEN platform='wb' THEN 1
  ELSE COALESCE((SELECT SUM(COALESCE(json_extract(item.value,'$.quantity'),1))
    FROM json_each(CASE WHEN json_valid(products_json) THEN products_json ELSE '[]' END) item),1) END)`;

export function dashboardRange(query = {}, now = new Date()) {
  const today = moscowDay(now.toISOString());
  const end = query.end ?? today;
  const validateDate = value => {
    if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)
      || !Number.isFinite(Date.parse(value)) || new Date(value).toISOString().slice(0, 10) !== value) {
      throw new Error('请选择有效的开始和结束日期');
    }
  };
  validateDate(end);
  const start = query.start ?? new Date(Date.parse(end) - 13 * DAY_MS).toISOString().slice(0, 10);
  validateDate(start);
  const days = Math.round((Date.parse(end) - Date.parse(start)) / DAY_MS) + 1;
  if (days < 1 || days > 92) throw new Error('日期范围须在 1 至 92 天之间');
  if (end > today) throw new Error('结束日期不能晚于今天');
  return { start, end, days };
}

// An incomplete currency conversion must never appear as a complete zero or subtotal.
export function completeTotal(values) {
  if (!values.length || values.some(value => value == null || !Number.isFinite(value))) return null;
  return values.reduce((total, value) => total + value, 0);
}
