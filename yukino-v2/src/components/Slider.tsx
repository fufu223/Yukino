interface SliderProps {
  value: number
  min: number
  max: number
  step?: number
  onChange: (value: number) => void
  onCommit?: (value: number) => void
  label: string
  format?: (value: number) => string
  disabled?: boolean
}

export function Slider({ value, min, max, step = 1, onChange, onCommit, label, format, disabled }: SliderProps) {
  const pct = max > min ? ((value - min) / (max - min)) * 100 : 0
  return (
    <div className="w-full">
      <div className="mb-1.5 flex items-center justify-between text-[12px]">
        <span className="font-medium text-ink-soft">{label}</span>
        <span className="tabular-nums font-semibold text-ink">{format ? format(value) : value}</span>
      </div>
      <input
        type="range"
        aria-label={label}
        min={min}
        max={max}
        step={step}
        value={value}
        disabled={disabled}
        onChange={(e) => onChange(Number(e.target.value))}
        onPointerUp={(e) => onCommit?.(Number((e.target as HTMLInputElement).value))}
        onKeyUp={(e) => onCommit?.(Number((e.target as HTMLInputElement).value))}
        className="h-[18px] w-full cursor-pointer appearance-none bg-transparent disabled:cursor-not-allowed disabled:opacity-40
          [&::-webkit-slider-runnable-track]:h-[4px] [&::-webkit-slider-runnable-track]:rounded-full
          [&::-webkit-slider-thumb]:mt-[-6px] [&::-webkit-slider-thumb]:h-[16px] [&::-webkit-slider-thumb]:w-[16px]
          [&::-webkit-slider-thumb]:appearance-none [&::-webkit-slider-thumb]:rounded-full
          [&::-webkit-slider-thumb]:border [&::-webkit-slider-thumb]:border-black/10 [&::-webkit-slider-thumb]:bg-white
          [&::-webkit-slider-thumb]:shadow-[0_2px_6px_rgba(17,38,52,0.22)]"
        style={{
          // Dynamic track gradient keeps the filled portion in the accent color.
          ['--track' as string]: `linear-gradient(to right, var(--accent) 0%, var(--accent) ${pct}%, rgba(23,33,43,0.12) ${pct}%, rgba(23,33,43,0.12) 100%)`,
        }}
      />
    </div>
  )
}
