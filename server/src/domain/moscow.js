export function moscowDay(value){
  if(typeof value!=='string' || !value)return null;
  const source=value.length===10?value+'T00:00:00+03:00':/(?:Z|[+-]\d{2}:\d{2})$/.test(value)?value:value+'+03:00';
  const stamp=Date.parse(source);
  return Number.isFinite(stamp)?new Date(stamp+3*3600000).toISOString().slice(0,10):null;
}

// WB Statistics sends local wall times. Only convert explicit UTC/offset timestamps.
export function moscowDateSql(column) {
  return `(CASE WHEN ${column} GLOB '*[Zz]' OR ${column} GLOB '*[+-]??:??'
    THEN date(${column}, '+3 hours') ELSE substr(${column},1,10) END)`;
}
