const STATUS_GROUPS = {
  new: ['new', 'created'],
  sold: ['sold', 'buyout', 'delivered'],
  cancelled: ['cancelled', 'canceled', 'cancel'],
  refused: ['refused', 'rejected', 'refusal'],
  returned: ['returned', 'return', 'returndefective'],
};

export function orderStatusFilter(status) {
  const key = String(status).trim().toLowerCase();
  const values = STATUS_GROUPS[key] || [key];
  return { sql: `LOWER(TRIM(status)) IN (${values.map(() => '?').join(',')})`, params: values };
}
