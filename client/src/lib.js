export function money(value, currency = 'USD') {
  const amount = Number(value) || 0;
  try {
    return new Intl.NumberFormat(undefined, { style: 'currency', currency }).format(amount);
  } catch (err) {
    console.error(JSON.stringify({ msg: 'currency_format_failed', error: err.message }));
    return amount.toFixed(2);
  }
}

export function previewSale(lines, discountType, discountValue, taxRate) {
  const subtotalCents = lines.reduce((sum, line) => sum + line.qty * Math.round(Number(line.price) * 100), 0);
  let discountCents = discountType === 'percent'
    ? Math.round((subtotalCents * Number(discountValue || 0)) / 100)
    : Math.round(Number(discountValue || 0) * 100);
  if (discountCents > subtotalCents) discountCents = subtotalCents;
  const taxable = subtotalCents - discountCents;
  const tax = Math.round((taxable * Number(taxRate || 0)) / 100);
  return {
    subtotal: subtotalCents / 100,
    discount: discountCents / 100,
    tax: tax / 100,
    total: (taxable + tax) / 100,
  };
}

export async function saveBlob(blob, filename) {
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = filename;
  document.body.appendChild(link);
  link.click();
  link.remove();
  URL.revokeObjectURL(url);
}

export function classNames(...parts) {
  return parts.filter(Boolean).join(' ');
}
