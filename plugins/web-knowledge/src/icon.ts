/** A globe, inside the page: no request leaves the app to draw it. Its grey reads on light and dark. */
const SVG = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" fill="none" stroke="#64748b" stroke-width="1.5" stroke-linecap="round">
<circle cx="12" cy="12" r="9"/><ellipse cx="12" cy="12" rx="4" ry="9"/><path d="M3.6 9h16.8M3.6 15h16.8"/>
</svg>`

export const WEB_ICON = `data:image/svg+xml,${encodeURIComponent(SVG)}`
