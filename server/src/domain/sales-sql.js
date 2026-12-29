export function saleAmountSql(alias = '') {
  const p = alias ? `${alias}.` : '';
  return `(CASE WHEN ${p}platform='wb' THEN ${p}source_amount
    ELSE COALESCE(${p}source_amount, ${p}finished_price * COALESCE(${p}qty,1), ${p}price * COALESCE(${p}qty,1), ${p}price) END)`;
}

export function saleRevenueSql(alias = '') {
  const p = alias ? `${alias}.` : '';
  const active = `${p}is_cancel=0 AND ${p}is_return=0`;
  const amount = saleAmountSql(alias);
  return `CASE WHEN SUM(CASE WHEN ${active} AND ${amount} IS NULL THEN 1 ELSE 0 END)>0 THEN NULL
    ELSE COALESCE(SUM(CASE WHEN ${active} THEN ${amount} ELSE 0 END),0) END`;
}
