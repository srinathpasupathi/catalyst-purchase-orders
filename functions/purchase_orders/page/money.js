// Money and quantities as text and as whole numbers. No decimals are ever calculated.
// "1234.5" and "1 234,50" become 123450 with two decimals. Anything unclear gives undefined.
function parseMoney(text, decimals) {
  const [, whole, part = ''] = /^(\d{1,13})(?:[.,](\d{1,4}))?$/.exec(String(text).replace(/\s/g, '')) || [];
  if (!whole || part.length > decimals) return undefined;
  return Number(whole + part.padEnd(decimals, '0'));
}
function formatMoney(amount, currency, decimals) {
  if (decimals === undefined) return `${currency} ${amount} (smallest unit)`;
  const digits = String(Math.abs(amount)).padStart(decimals + 1, '0');
  const whole = digits.slice(0, digits.length - decimals).replace(/\B(?=(\d{3})+$)/g, '\u00a0');
  return `${amount < 0 ? '-' : ''}${currency}\u00a0${whole}${decimals ? `.${digits.slice(-decimals)}` : ''}`;
}
function parseQty(text) {
  const clean = String(text).replace(/\s/g, '');
  return /^-?\d{1,7}$/.test(clean) ? Number(clean) : undefined;
}
if (typeof module !== 'undefined') module.exports = { parseMoney, formatMoney, parseQty };
