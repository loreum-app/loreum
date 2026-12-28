const RADIUS = 7;

/**
 * A moon as it looks: `cycle` is 0 when new and 0.5 when full. Decorative;
 * the text beside it, or the day's own label, says the phase.
 */
export function MoonIcon({
  cycle,
  color,
  className,
}: {
  cycle: number;
  color: string;
  className?: string;
}) {
  const waxing = cycle < 0.5;
  // The edge of the lit side is half an ellipse, which is a line at a quarter.
  const edge = Math.abs(Math.cos(2 * Math.PI * cycle)) * RADIUS;
  const crescent = cycle < 0.25 || cycle > 0.75;
  const lit = `M 0 ${-RADIUS} A ${RADIUS} ${RADIUS} 0 0 ${waxing ? 1 : 0} 0 ${RADIUS} A ${edge} ${RADIUS} 0 0 ${waxing === crescent ? 0 : 1} 0 ${-RADIUS} Z`;
  return (
    <svg viewBox="-8 -8 16 16" aria-hidden className={className}>
      <circle
        r={RADIUS}
        fill="var(--muted)"
        stroke="var(--muted-foreground)"
        strokeWidth={1}
      />
      <path
        d={lit}
        fill={color}
        stroke="var(--muted-foreground)"
        strokeWidth={0.5}
      />
    </svg>
  );
}
