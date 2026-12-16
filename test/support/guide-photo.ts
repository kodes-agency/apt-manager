import sharp from 'sharp'

// Drawn fixture for browser tests. No real address, people or door codes.
// Deliberately larger than the stored version, with camera metadata to strip.
export function samplePhoto(day = true) {
  const sky = day ? '#9ccfdd' : '#2c4151'
  const pane = day ? '#374d52' : '#f9d793'
  return sharp(
    Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" width="2160" height="1440" viewBox="0 0 720 480">
 <rect width="720" height="480" fill="${sky}"/>
 <circle cx="82" cy="82" r="37" fill="#ffefc2"/>
 <path d="M0 370V165l185-40 270 105 205-78 60 15v240H0" fill="#b5ac94"/>
 <rect y="380" width="720" height="100" fill="#c6bdab"/>
 <path d="M158 480l185-108h63l161 108" fill="#e2dbcd"/>
 <path d="M131 382V55h462v327" fill="#efd5b2"/><path d="M410 55h183v326H514Z" fill="#d9b78c"/>
 <g fill="${pane}">
 ${[0, 1, 2, 3, 4].map((n) => `<rect x="${167 + 82 * n}" y="90" width="58" height="94"/>`).join('')}
 <rect x="176" y="228" width="72" height="130"/><rect x="478" y="228" width="72" height="130"/>
 </g>
 <g fill="#fdf2d9"><path d="M113 49h494v15H113zM124 197h476v14H124z"/>
 ${[0, 1, 2, 3, 4].map((n) => `<rect x="${194 + 82 * n}" y="90" width="4" height="94"/>`).join('')}</g>
 <rect x="297" y="217" width="125" height="163" rx="60" fill="#347065"/>
 <path d="M297 275h125v106H297z" fill="#1e5046"/><path d="M360 275v104" stroke="#92b9a2" stroke-width="3"/>
 <path d="M279 211h161l33 41H245z" fill="#184338"/><path d="M245 252h228v12H245z" fill="#306b53"/>
 <g fill="#c18d4d"><circle cx="350" cy="315" r="5"/><circle cx="370" cy="315" r="5"/></g>
 ${[82, 257, 462, 646].map((x) => `<path d="M${x - 25} 359h50l-10 45h-30z" fill="#a4573a"/><ellipse cx="${x}" cy="306" rx="31" ry="64" fill="#344e39"/><ellipse cx="${x - 8}" cy="295" rx="23" ry="58" fill="#607b50"/>`).join('')}
 </svg>`),
  )
    .withMetadata()
    .jpeg({ quality: 90 })
    .toBuffer()
}
