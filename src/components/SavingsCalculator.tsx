import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import MonthPicker from './MonthPicker'

type Item = { id: string; name: string; amount: number }
type Source = { id: string; name: string; now: number; monthly: number }

type State = {
  target: string // YYYY-MM
  sources: Source[]
  goals: Item[]
  offsets: Item[] // paid from elsewhere: CPF OA, grants, etc.
}

const STORAGE_KEY = 'savings-calculator:v3'
const LEGACY_KEYS = ['saving-calculator:v2', 'saving-calculator:v1']

const DEFAULTS: State = {
  target: '2027-10',
  sources: [{ id: 'bank', name: 'Bank', now: 30000, monthly: 5000 }],
  goals: [
    { id: 'hdb', name: 'HDB 4 room', amount: 550000 },
    { id: 'reno', name: 'Renovations', amount: 50000 },
  ],
  offsets: [
    { id: 'cpf-oa', name: 'CPF OA', amount: 100000 },
    { id: 'grants', name: 'HDB grants', amount: 100000 },
  ],
}

const sgd = new Intl.NumberFormat('en-SG', {
  style: 'currency',
  currency: 'SGD',
  maximumFractionDigits: 0,
})

function monthsUntil(target: string) {
  const [y, m] = target.split('-').map(Number)
  if (!y || !m) return 0
  const now = new Date()
  return Math.max(0, (y - now.getFullYear()) * 12 + (m - 1 - now.getMonth()))
}

// Carry over values saved by earlier versions of this page.
function migrate(old: any): State {
  const target = old.target ?? DEFAULTS.target
  const goals = old.goals ?? DEFAULTS.goals
  if (Array.isArray(old.sources)) {
    const cpf = old.sources.find((x: Source) => x.id === 'cpf-oa')
    const n = monthsUntil(target)
    return {
      target,
      goals,
      sources: old.sources.filter((x: Source) => x.id !== 'cpf-oa'),
      offsets: [
        { ...DEFAULTS.offsets[0], amount: cpf ? cpf.now + cpf.monthly * n : 0 },
        DEFAULTS.offsets[1],
      ],
    }
  }
  return {
    ...DEFAULTS,
    target,
    goals,
    sources: [{ id: 'bank', name: 'Bank', now: old.current ?? 0, monthly: old.monthly ?? 0 }],
  }
}

function load(): State | null {
  const raw = localStorage.getItem(STORAGE_KEY)
  if (raw) return { ...DEFAULTS, ...JSON.parse(raw) }
  for (const key of LEGACY_KEYS) {
    const legacy = localStorage.getItem(key)
    if (legacy) return migrate(JSON.parse(legacy))
  }
  return null
}

function targetLabel(target: string, style: 'long' | 'short' = 'long') {
  const [y, m] = target.split('-').map(Number)
  if (!y || !m) return '—'
  return new Intl.DateTimeFormat('en-GB', { month: style, year: 'numeric' }).format(
    new Date(y, m - 1, 1),
  )
}

const grouped = new Intl.NumberFormat('en-SG', { maximumFractionDigits: 0 })

const inputCls =
  'w-full bg-transparent border-b border-dashed border-black/40 dark:border-white/40 py-1 outline-none focus:border-hotpink tabular-nums'

function NumberInput({
  value,
  onChange,
  className = '',
}: {
  value: number
  onChange: (n: number) => void
  className?: string
}) {
  // Text input rather than type="number": a number input keeps "01" on screen
  // because it equals 1, so React never rewrites it. Here the shown string is
  // always derived from the parsed value, so leading zeros disappear and
  // thousands separators are added.
  const ref = useRef<HTMLInputElement>(null)
  // digits to the left of the caret, so it stays put when commas shift
  const caretDigits = useRef<number | null>(null)

  useLayoutEffect(() => {
    const el = ref.current
    const want = caretDigits.current
    if (!el || want === null || document.activeElement !== el) return
    caretDigits.current = null
    let pos = 0
    if (el.value === '0') pos = 1 // typing after a lone 0 replaces it
    else for (let seen = 0; pos < el.value.length && seen < want; pos++) {
      if (/\d/.test(el.value[pos])) seen++
    }
    el.setSelectionRange(pos, pos)
  })

  return (
    <input
      ref={ref}
      type="text"
      inputMode="numeric"
      className={`${inputCls} ${className}`}
      value={grouped.format(Number.isFinite(value) ? value : 0)}
      onFocus={(e) => e.target.select()}
      onChange={(e) => {
        let raw = e.target.value
        let caret = e.target.selectionStart ?? raw.length
        // a lone 0 is a placeholder: typing on either side of it replaces it
        if (value === 0 && raw.length > 1) {
          const at = raw.startsWith('0') ? 0 : raw.endsWith('0') ? raw.length - 1 : -1
          if (at >= 0) {
            raw = raw.slice(0, at) + raw.slice(at + 1)
            if (at < caret) caret--
          }
        }
        const digits = raw.replace(/\D/g, '')
        const n = digits === '' ? 0 : Number(digits)
        // leading zeros are dropped from the shown value, so don't count them
        const leading = digits.length - String(n).length
        caretDigits.current = Math.max(0, raw.slice(0, caret).replace(/\D/g, '').length - leading)
        onChange(n)
      }}
    />
  )
}

function RemoveButton({ label, onClick }: { label: string; onClick: () => void }) {
  return (
    <button
      type="button"
      aria-label={`remove ${label}`}
      className="pb-1 text-fg-secondary/60 dark:text-white/50 hover:text-hotpink"
      onClick={onClick}
    >
      ×
    </button>
  )
}

const muted = 'text-fg-secondary/80 dark:text-fg-dark-secondary'

export default function SavingsCalculator() {
  const [s, setS] = useState<State>(DEFAULTS)
  const [loaded, setLoaded] = useState(false)

  useEffect(() => {
    try {
      const stored = load()
      if (stored) setS(stored)
    } catch {}
    setLoaded(true)
  }, [])

  useEffect(() => {
    if (loaded) localStorage.setItem(STORAGE_KEY, JSON.stringify(s))
  }, [s, loaded])

  const set = <K extends keyof State>(k: K, v: State[K]) => setS((p) => ({ ...p, [k]: v }))

  const listOps = <T extends { id: string }>(key: 'sources' | 'goals' | 'offsets', blank: Omit<T, 'id'>) => {
    const list = s[key] as unknown as T[]
    return {
      update: (id: string, patch: Partial<T>) =>
        set(key, list.map((x) => (x.id === id ? { ...x, ...patch } : x)) as any),
      add: () => set(key, [...list, { id: crypto.randomUUID(), ...blank }] as any),
      remove: (id: string) => set(key, list.filter((x) => x.id !== id) as any),
    }
  }
  const sources = listOps<Source>('sources', { name: '', now: 0, monthly: 0 })
  const goals = listOps<Item>('goals', { name: '', amount: 0 })
  const offsets = listOps<Item>('offsets', { name: '', amount: 0 })

  const n = monthsUntil(s.target)
  const haveNow = s.sources.reduce((sum, x) => sum + (x.now || 0), 0)
  const perMonth = s.sources.reduce((sum, x) => sum + (x.monthly || 0), 0)
  const saved = haveNow + perMonth * n
  const total = s.goals.reduce((sum, g) => sum + (g.amount || 0), 0)
  const offsetTotal = s.offsets.reduce((sum, o) => sum + (o.amount || 0), 0)
  const diff = saved + offsetTotal - total
  const needMonthly = n > 0 ? Math.max(0, (total - offsetTotal - haveNow) / n) : 0

  return (
    <div>
      <div className="grid gap-12 md:grid-cols-2">
        <section>
          <h2 className="font-semibold text-xl mb-4">## savings</h2>
          <div className={`flex gap-3 text-xs ${muted}`}>
            <span className="flex-1" />
            <span className="w-20 shrink-0">now</span>
            <span className="w-16 shrink-0">/month</span>
            <span className="w-[1ch]" />
          </div>
          <ul className="space-y-3">
            {s.sources.map((x) => (
              <li key={x.id} className="flex items-end gap-3">
                <input
                  className={`${inputCls} flex-1 min-w-0`}
                  placeholder="account"
                  value={x.name}
                  onChange={(e) => sources.update(x.id, { name: e.target.value })}
                />
                <div className="w-20 shrink-0">
                  <NumberInput value={x.now} onChange={(v) => sources.update(x.id, { now: v })} />
                </div>
                <div className="w-16 shrink-0">
                  <NumberInput
                    value={x.monthly}
                    onChange={(v) => sources.update(x.id, { monthly: v })}
                  />
                </div>
                <RemoveButton label={x.name || 'account'} onClick={() => sources.remove(x.id)} />
              </li>
            ))}
          </ul>
          <button type="button" className="mt-4 text-sm hover:text-hotpink" onClick={sources.add}>
            + add account
          </button>
          <div className={`mt-6 ${muted}`}>
            <span className="text-sm">by</span>
            <MonthPicker
              className={`${inputCls} cursor-pointer`}
              value={s.target}
              onChange={(v) => set('target', v)}
            />
          </div>
          <div className="mt-6">
            <p className={`text-sm ${muted}`}>
              by {targetLabel(s.target)} ({n} months)
            </p>
            <p className="text-2xl font-semibold tabular-nums">{sgd.format(saved)}</p>
          </div>
        </section>

        <section>
          <h2 className="font-semibold text-xl mb-4">## goals</h2>
          <ul className="space-y-3">
            {s.goals.map((g) => (
              <li key={g.id} className="flex items-end gap-3">
                <input
                  className={`${inputCls} flex-1 min-w-0`}
                  placeholder="something"
                  value={g.name}
                  onChange={(e) => goals.update(g.id, { name: e.target.value })}
                />
                <div className="w-28 shrink-0">
                  <NumberInput value={g.amount} onChange={(v) => goals.update(g.id, { amount: v })} />
                </div>
                <RemoveButton label={g.name || 'item'} onClick={() => goals.remove(g.id)} />
              </li>
            ))}
          </ul>
          <button type="button" className="mt-4 text-sm hover:text-hotpink" onClick={goals.add}>
            + add item
          </button>
          <div className="mt-6">
            <p className={`text-sm ${muted}`}>total</p>
            <p className="text-2xl font-semibold tabular-nums">{sgd.format(total)}</p>
          </div>
        </section>
      </div>

      {/* receipt */}
      <div className="mt-12 border-t border-dashed border-black/30 dark:border-white/30 pt-6 tabular-nums">
        <div className="flex justify-between py-1 pr-[calc(1ch+0.75rem)]">
          <span>goals</span>
          <span>{sgd.format(total)}</span>
        </div>
        <div className="flex justify-between py-1 pr-[calc(1ch+0.75rem)]">
          <span>savings by {targetLabel(s.target, 'short')}</span>
          <span>−{sgd.format(saved)}</span>
        </div>
        <ul>
          {s.offsets.map((o) => (
            <li key={o.id} className="flex items-end gap-3 py-1">
              <input
                className={`${inputCls} flex-1 min-w-0`}
                placeholder="offset"
                value={o.name}
                onChange={(e) => offsets.update(o.id, { name: e.target.value })}
              />
              <span className="pb-1">−</span>
              <div className="w-28 shrink-0">
                <NumberInput
                  className="text-right"
                  value={o.amount}
                  onChange={(v) => offsets.update(o.id, { amount: v })}
                />
              </div>
              <RemoveButton label={o.name || 'offset'} onClick={() => offsets.remove(o.id)} />
            </li>
          ))}
        </ul>
        <button type="button" className="mt-2 text-sm hover:text-hotpink" onClick={offsets.add}>
          + add offset
        </button>

        <div className="mt-4 border-t border-black dark:border-white pt-4 flex justify-between items-baseline">
          <span className={`text-sm ${muted}`}>{diff >= 0 ? 'left over' : 'short by'}</span>
          <span className={`text-2xl font-semibold ${diff < 0 ? 'text-hotpink' : 'text-green-500'}`}>
            {sgd.format(Math.abs(diff))}
          </span>
        </div>
          <p className={`mt-2 text-sm text-right ${muted}`}>
            {diff < 0 && n > 0
              ? (`save ${sgd.format(Math.ceil(needMonthly))}/month in total to get there`)
              : ( 'Yeayyy we can buy our dream home'
              )}
          </p>
        <button
          type="button"
          className="mt-6 text-sm text-fg-secondary/60 dark:text-white/50 hover:text-hotpink"
          onClick={() => setS(DEFAULTS)}
        >
          reset
        </button>
      </div>
    </div>
  )
}
