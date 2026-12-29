export const FINANCE_SCALE=100000000n;
export function financeDecimal(value) {
  const text=String(value);
  if (!/^\d+(?:\.\d{1,18})?$/.test(text)) throw new Error('金额和汇率须为非负数字');
  const [whole,fraction='']=text.split('.');
  return BigInt(whole)*FINANCE_SCALE+BigInt((fraction+'00000000').slice(0,8))+(Number(fraction[8]||0)>=5?1n:0n);
}
export const financeNumber=value=>Number(value)/Number(FINANCE_SCALE);
export const financeMoney=value=>Number(value<0n?-((-value+500000n)/1000000n):(value+500000n)/1000000n)/100;
