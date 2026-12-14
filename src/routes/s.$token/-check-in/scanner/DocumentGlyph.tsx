import type { FlowDocument } from '#/modules/mrz'

/** Show the same side and highlighted rows in the picker and beside the live camera. */
export function DocumentGlyph({ doc }: { readonly doc: FlowDocument }) {
  const page = doc === 'passport'
  return (
    <svg
      className="scan-choice__glyph"
      viewBox="0 0 84 60"
      aria-hidden="true"
      focusable="false"
    >
      <rect
        className="scan-choice__paper"
        x="2"
        y={page ? 2 : 5}
        width="80"
        height={page ? 56 : 50}
        rx={page ? 2 : 6}
      />
      <g fill="currentColor" opacity=".55">
        {page ? (
          <>
            <circle cx="18" cy="17" r="6" />
            <path d="M8 33a10 9 0 0 1 20 0Z" />
            <path d="M34 11h39v3H34zm0 8h26v3H34zm0 8h33v3H34z" />
          </>
        ) : (
          <>
            <path d="M9 12h33v3H9zm0 7h23v3H9zm0 7h46v3H9z" />
            <circle
              cx="67"
              cy="20"
              r="8"
              fill="none"
              stroke="currentColor"
              strokeWidth="2"
            />
          </>
        )}
      </g>
      <rect
        className="scan-choice__mrz"
        x="6"
        y={page ? 38 : 32}
        width="72"
        height={page ? 16 : 20}
        rx="2"
      />
      {(page ? [45, 51] : [39, 44, 49]).map((y) => (
        <text
          key={y}
          x="10"
          y={y}
          className="scan-choice__sample"
          textLength="64"
          lengthAdjust="spacingAndGlyphs"
        >
          {'AB12<<<34<<<<<<<<<'}
        </text>
      ))}
    </svg>
  )
}
