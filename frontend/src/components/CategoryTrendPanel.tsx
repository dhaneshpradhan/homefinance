import { useEffect, useRef, useState } from 'react'
import { monthLabel, responseError } from '../app-utils'

type CategoryTrend = {
  fromMonth: string | null
  toMonth: string | null
  currency: string
  months: string[]
  totals: { month: string; amountMinor: number }[]
  categories: { id: string; name: string; amounts: { month: string; amountMinor: number }[] }[]
}

export default function CategoryTrendPanel({ householdId }: { householdId: string }) {
  const allCategoriesOption = '__all_categories__'
  const lineColors = ['#27805b', '#4267b2', '#b85a43', '#8056a8', '#bf861c', '#247d8a', '#a04471', '#687d3e']
  const [trend, setTrend] = useState<CategoryTrend | null>(null)
  const [selectedCategoryId, setSelectedCategoryId] = useState('')
  const [error, setError] = useState('')
  const [chartWidth, setChartWidth] = useState(360)
  const chartContainerRef = useRef<HTMLDivElement>(null)

  useEffect(() => {
    let active = true
    async function load() {
      try {
        const response = await fetch(`/api/households/${householdId}/analytics/category-trends`, { credentials: 'include' })
        if (!response.ok) throw new Error(await responseError(response, 'Spending trends could not be loaded.'))
        const data = await response.json() as CategoryTrend
        if (active) {
          setTrend(data)
          setSelectedCategoryId((selected) => data.categories.some((category) => category.id === selected)
            ? selected
            : data.categories.find((category) => category.amounts.some((amount) => amount.amountMinor !== 0))?.id
              ?? data.categories[0]?.id ?? '')
          setError('')
        }
      } catch (loadError) {
        if (active) setError(loadError instanceof Error ? loadError.message : 'Spending trends could not be loaded.')
      }
    }
    void load()
    return () => { active = false }
  }, [householdId])

  useEffect(() => {
    const container = chartContainerRef.current
    if (!container || typeof ResizeObserver === 'undefined') return
    const updateWidth = () => setChartWidth(Math.max(300, Math.floor(container.clientWidth)))
    updateWidth()
    const observer = new ResizeObserver(updateWidth)
    observer.observe(container)
    return () => observer.disconnect()
  }, [trend])

  const allCategories = selectedCategoryId === allCategoriesOption
  const category = trend?.categories.find((item) => item.id === selectedCategoryId)
  const displayedCategories = allCategories
    ? trend?.categories.filter((item) => item.amounts.some((amount) => amount.amountMinor !== 0)) ?? []
    : category ? [category] : []
  const values = displayedCategories.flatMap((item) => item.amounts.map((amount) => amount.amountMinor))
  const max = Math.max(100, ...values)
  const min = Math.min(0, ...values)
  const width = chartWidth
  const monthLabelInterval = trend?.months.length
    ? Math.max(1, Math.ceil(trend.months.length / Math.max(1, Math.floor((width - 76) / 44))))
    : 1
  const showValueLabels = width >= (trend?.months.length ?? 0) * 76 + 80
  const pointsByCategory = displayedCategories.map((item, categoryIndex) => ({
    category: item,
    color: lineColors[categoryIndex % lineColors.length],
    points: item.amounts.map((itemAmount, index) => ({
      x: trend && trend.months.length > 1 ? 52 + index * ((width - 80) / (trend.months.length - 1)) : width / 2,
      y: 224 - ((itemAmount.amountMinor - min) / (max - min)) * 178,
      amount: itemAmount.amountMinor,
      month: itemAmount.month,
    })),
  }))
  const money = (amountMinor: number) => new Intl.NumberFormat(undefined, {
    style: 'currency', currency: trend?.currency ?? 'USD', maximumFractionDigits: 0,
  }).format(amountMinor / 100)

  return (
    <section className="insight-card trend-insight-card" aria-labelledby="category-trend-title">
      <div className="review-section-heading insight-heading">
        <div><h2 id="category-trend-title">Category trend</h2><p>All available months · independent of the review month</p></div>
        {trend && trend.categories.length > 0 && <label className="trend-category-picker"><span className="sr-only">Choose category trends to display</span><select value={selectedCategoryId} onChange={(event) => setSelectedCategoryId(event.target.value)}><option value={allCategoriesOption}>All categories</option>{trend.categories.map((item) => <option key={item.id} value={item.id}>{item.name}</option>)}</select></label>}
      </div>
      {error ? <p className="chart-empty" role="status">{error}</p> : !trend ? <p className="chart-empty" role="status">Loading category trends…</p> : displayedCategories.length === 0 || trend.months.length === 0 ? <p className="chart-empty">Import and review categorized transactions to build category trends.</p> : <>
        <div className="trend-chart-scroll" ref={chartContainerRef}><svg className="trend-chart" viewBox={`0 0 ${width} 270`} role="img" aria-label={allCategories ? 'All household category spending trends across all available months' : `${category?.name} monthly spending trend across all available months`}>
          {[0, 1, 2, 3].map((line) => {
            const y = 46 + line * 58
            const axisValue = min + ((max - min) * (3 - line)) / 3
            return <g key={line}><line x1="50" x2={width - 20} y1={y} y2={y} className="trend-gridline" /><text x="42" y={y + 4} textAnchor="end" className="trend-axis-label">{money(Math.round(axisValue))}</text></g>
          })}
          {pointsByCategory.map(({ category: item, color, points }) => <g key={item.id}>
            {points.length > 1 && <polyline className="trend-line" style={{ stroke: color }} points={points.map((point) => `${point.x},${point.y}`).join(' ')} />}
            {points.map((point) => <circle key={point.month} className="trend-point" style={{ stroke: color }} cx={point.x} cy={point.y} r={allCategories ? 4 : 5}>
              <title>{`${item.name} · ${monthLabel(point.month, 'long')}: ${money(point.amount)}`}</title>
            </circle>)}
          </g>)}
          {trend.months.map((month, index) => {
            const x = trend.months.length > 1 ? 52 + index * ((width - 80) / (trend.months.length - 1)) : width / 2
            const amount = category?.amounts[index]?.amountMinor ?? 0
            const showMonthLabel = index % monthLabelInterval === 0 || index === trend.months.length - 1
            return <g key={month}>{showValueLabels && !allCategories && <text className="trend-value-label" x={x} y={(pointsByCategory[0]?.points[index]?.y ?? 224) - 12} textAnchor="middle">{money(amount)}</text>}{showMonthLabel && <text className="trend-axis-label" x={x} y="253" textAnchor="middle">{monthLabel(month)}</text>}</g>
          })}
        </svg></div>
        {allCategories && <ul className="trend-legend" aria-label="Category legend">{pointsByCategory.map(({ category: item, color }) => <li key={item.id}><span className="trend-legend-swatch" style={{ backgroundColor: color }} aria-hidden="true" />{item.name}</li>)}</ul>}
        <details className="trend-data-details">
          <summary>View monthly values as a table</summary>
          <div className="trend-table-scroll" role="region" aria-label="Monthly category spending values" tabIndex={0}>
            <table className="trend-data-table">
              <caption className="sr-only">Reviewed net spending by category and month in {trend.currency}</caption>
              <thead><tr><th scope="col">Category</th>{trend.months.map((month) => <th scope="col" key={month}>{monthLabel(month, 'long')}</th>)}</tr></thead>
              <tbody>{displayedCategories.map((item) => <tr key={item.id}><th scope="row">{item.name}</th>{item.amounts.map((amount) => <td key={amount.month}>{money(amount.amountMinor)}</td>)}</tr>)}</tbody>
            </table>
          </div>
        </details>
        <p className="chart-footnote">Reviewed expenses only. Transfers are excluded; linked refunds reduce the category in the month the refund posts.</p>
      </>}
    </section>
  )
}

