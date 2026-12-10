import { formatCurrency } from '../currency'

describe('formatCurrency', () => {
  it('formats whole dollar amounts with cents', () => {
    expect(formatCurrency(175)).toBe('$175.00')
  })

  it('rounds to two decimal places', () => {
    expect(formatCurrency(42.5)).toBe('$42.50')
    expect(formatCurrency(19.999)).toBe('$20.00')
  })

  it('formats zero', () => {
    expect(formatCurrency(0)).toBe('$0.00')
  })

  it('adds thousands separators', () => {
    expect(formatCurrency(1234.5)).toBe('$1,234.50')
  })
})
