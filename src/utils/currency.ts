const usdFormatter = new Intl.NumberFormat('en-US', {
  style: 'currency',
  currency: 'USD',
})

/** Formats a dollar amount for display, e.g. 1234.5 -> "$1,234.50". */
export function formatCurrency(amount: number): string {
  return usdFormatter.format(amount)
}
