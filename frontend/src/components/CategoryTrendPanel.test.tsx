import { cleanup, render, screen } from '@testing-library/react'
import '@testing-library/jest-dom/vitest'
import userEvent from '@testing-library/user-event'
import { afterEach, describe, expect, it, vi } from 'vitest'
import CategoryTrendPanel from './CategoryTrendPanel'

afterEach(() => {
  cleanup()
  vi.restoreAllMocks()
})

describe('CategoryTrendPanel', () => {
  it('shows a loading state while the household trend request is pending', () => {
    vi.spyOn(globalThis, 'fetch').mockReturnValue(new Promise(() => {}))
    render(<CategoryTrendPanel householdId="house-1" />)
    expect(screen.getByText('Loading category trends…')).toBeInTheDocument()
  })

  it('shows a safe error message when the trend service is unavailable', async () => {
    vi.spyOn(globalThis, 'fetch').mockResolvedValue(Response.json({ error: 'Trends are temporarily unavailable.' }, { status: 503 }))
    render(<CategoryTrendPanel householdId="house-1" />)
    expect(await screen.findByText('Trends are temporarily unavailable.')).toBeInTheDocument()
    expect(screen.getByRole('status')).toBeInTheDocument()
  })

  it('shows the empty state when no categorized transaction history is available', async () => {
    vi.spyOn(globalThis, 'fetch').mockResolvedValue(Response.json({
      fromMonth: null, toMonth: null, currency: 'USD', months: [], totals: [], categories: [],
    }))
    render(<CategoryTrendPanel householdId="house-1" />)
    expect(await screen.findByText('Import and review categorized transactions to build category trends.')).toBeInTheDocument()
    expect(screen.queryByRole('combobox')).not.toBeInTheDocument()
  })

  it('switches from one category to all categories and exposes the values table', async () => {
    vi.spyOn(globalThis, 'fetch').mockResolvedValue(Response.json({
      fromMonth: '2026-01', toMonth: '2026-02', currency: 'USD', months: ['2026-01', '2026-02'],
      totals: [{ month: '2026-01', amountMinor: 2500 }, { month: '2026-02', amountMinor: 3500 }],
      categories: [
        { id: 'food', name: 'Food', amounts: [{ month: '2026-01', amountMinor: 2500 }, { month: '2026-02', amountMinor: 3500 }] },
        { id: 'housing', name: 'Housing', amounts: [{ month: '2026-01', amountMinor: 0 }, { month: '2026-02', amountMinor: 0 }] },
      ],
    }))
    render(<CategoryTrendPanel householdId="house-1" />)
    expect(await screen.findByRole('img', { name: 'Food monthly spending trend across all available months' })).toBeInTheDocument()
    expect(screen.getByText('February 2026')).toBeInTheDocument()
    const user = userEvent.setup()
    await user.selectOptions(screen.getByRole('combobox', { name: 'Choose category trends to display' }), '__all_categories__')
    expect(screen.getByRole('img', { name: 'All household category spending trends across all available months' })).toBeInTheDocument()
    expect(screen.getByRole('list', { name: 'Category legend' })).toBeInTheDocument()
    await user.click(screen.getByText('View monthly values as a table'))
    expect(screen.getByRole('table')).toBeInTheDocument()
    expect(screen.getAllByRole('row')).toHaveLength(2)
  })
})
