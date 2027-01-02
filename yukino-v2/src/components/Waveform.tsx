interface WaveformProps {
  rms: number
  active: boolean
  bars?: number
  className?: string
}

const OFFSETS = [0.55, 0.85, 1, 0.72, 0.9, 0.6, 1, 0.78, 0.66, 0.92, 0.58, 0.8]

/** Restrained 12-bar waveform driven by the real 60Hz rodio RMS envelope. */
export function Waveform({ rms, active, bars = 12, className = '' }: WaveformProps) {
  const level = Math.max(0, Math.min(1, rms))
  const boosted = Math.min(1, Math.pow(level, 0.65) * 1.15)
  return (
    <div className={`flex h-[18px] items-center gap-[2.5px] ${className}`} aria-hidden="true">
      {Array.from({ length: bars }, (_, i) => {
        const off = OFFSETS[i % OFFSETS.length]
        const height = active ? Math.max(3, 3 + boosted * 15 * off) : 3
        return (
          <span
            key={i}
            className="wave-bar"
            style={{ height: `${height}px`, opacity: active ? 0.55 + boosted * 0.45 : 0.28 }}
          />
        )
      })}
    </div>
  )
}
