import { useState } from 'react'
import { Button } from '@/components/ui/button'
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover'
import { cn } from '@/lib/utils'

// en-US, because en-GB abbreviates September as "Sept"
const MONTHS = Array.from({ length: 12 }, (_, i) =>
  new Intl.DateTimeFormat('en-US', { month: 'short' }).format(new Date(2000, i, 1)),
)

function parse(value: string) {
  const [y, m] = value.split('-').map(Number)
  return y && m ? { y, m } : null
}

function label(value: string) {
  const p = parse(value)
  if (!p) return 'pick a month'
  return new Intl.DateTimeFormat('en-GB', { month: 'long', year: 'numeric' }).format(
    new Date(p.y, p.m - 1, 1),
  )
}

/** Picks a month as "YYYY-MM". Months before the current one are disabled. */
export default function MonthPicker({
  value,
  onChange,
  className,
}: {
  value: string
  onChange: (value: string) => void
  className?: string
}) {
  const now = new Date()
  const thisYear = now.getFullYear()
  const thisMonth = now.getMonth() + 1
  const selected = parse(value)

  const [open, setOpen] = useState(false)
  const [year, setYear] = useState(selected?.y ?? thisYear)

  return (
    <Popover
      open={open}
      onOpenChange={(o) => {
        // reopen on the selected year rather than wherever we left off
        if (o) setYear(parse(value)?.y ?? thisYear)
        setOpen(o)
      }}
    >
      <PopoverTrigger asChild>
        <button
          type="button"
          aria-label={`${label(value)}, change month`}
          className={cn('flex items-center justify-between text-left', className)}
        >
          <span>{label(value)}</span>
          <span aria-hidden className="text-xs">▾</span>
        </button>
      </PopoverTrigger>
      <PopoverContent
        align="start"
        className="w-64 p-3 rounded-none border-black/20 dark:border-white/20 bg-white text-black dark:bg-black dark:text-white shadow-none font-mono"
      >
        <div className="flex items-center justify-between mb-2">
          <Button
            variant="ghost"
            size="icon"
            aria-label="previous year"
            className="rounded-none hover:bg-transparent hover:text-hotpink dark:hover:bg-transparent"
            disabled={year <= thisYear}
            onClick={() => setYear((y) => y - 1)}
          >
            ‹
          </Button>
          <span className="font-semibold tabular-nums">{year}</span>
          <Button
            variant="ghost"
            size="icon"
            aria-label="next year"
            className="rounded-none hover:bg-transparent hover:text-hotpink dark:hover:bg-transparent"
            onClick={() => setYear((y) => y + 1)}
          >
            ›
          </Button>
        </div>
        <div className="grid grid-cols-4 gap-1">
          {MONTHS.map((name, i) => {
            const m = i + 1
            const isSelected = selected?.y === year && selected?.m === m
            const isPast = year < thisYear || (year === thisYear && m < thisMonth)
            return (
              <Button
                key={name}
                variant="ghost"
                size="sm"
                disabled={isPast}
                aria-pressed={isSelected}
                className={cn(
                  'rounded-none font-normal',
                  isSelected
                    ? 'bg-black text-white hover:bg-black hover:text-white dark:bg-white dark:text-black dark:hover:bg-white dark:hover:text-black'
                    : 'hover:bg-transparent hover:text-hotpink dark:hover:bg-transparent',
                )}
                onClick={() => {
                  onChange(`${year}-${String(m).padStart(2, '0')}`)
                  setOpen(false)
                }}
              >
                {name}
              </Button>
            )
          })}
        </div>
      </PopoverContent>
    </Popover>
  )
}
