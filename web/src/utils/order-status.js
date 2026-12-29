export const orderStatusOptions = [
  { value: 'new', label: '新订单' },
  { value: 'sold', label: '已成交' },
  { value: 'cancelled', label: '已取消' },
  { value: 'refused', label: '拒收' },
  { value: 'returned', label: '退货' },
];

const labels = {
  new:'新订单', created:'新订单', sold:'已成交', buyout:'已成交', delivered:'已成交',
  cancelled:'已取消', canceled:'已取消', cancel:'已取消',
  refused:'拒收', rejected:'拒收', refusal:'拒收',
  returned:'退货', return:'退货', returndefective:'退货',
  shipped:'已发货', awaiting_packaging:'待备货', awaiting_deliver:'待发货', delivering:'配送中',
};
export const orderStatusLabel = value => labels[String(value || '').trim().toLowerCase()] || value || '待确认';
