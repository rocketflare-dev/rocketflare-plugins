/** Echo's mark, inside the page: no request leaves the app to draw it. */
const SVG = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" fill="none" stroke="#5a6b1f" stroke-width="1.75" stroke-linecap="round">
<circle cx="12" cy="12" r="2" fill="#e8743b" stroke="none"/><path d="M8.5 8.5a5 5 0 0 0 0 7M15.5 8.5a5 5 0 0 1 0 7M5.5 5.5a9.2 9.2 0 0 0 0 13M18.5 5.5a9.2 9.2 0 0 1 0 13"/>
</svg>`

export const ECHO_ICON = `data:image/svg+xml,${encodeURIComponent(SVG)}`
