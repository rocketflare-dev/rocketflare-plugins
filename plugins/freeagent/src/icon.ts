/** FreeAgent's own mark, as its site publishes it, inside the page: no request leaves the app to draw it. */
const SVG = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 400 400">
<linearGradient id="fa" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#008cff"/><stop offset="1" stop-color="#0069bf"/></linearGradient>
<rect width="400" height="400" rx="80.7" fill="url(#fa)"/>
<path fill="#fff" d="M65.8 45.3c2.4 6.5 13.1 13.6 26.6 19.8L89.8 64l56.9 26.2c25.2 11.6 36.8 29.8 35.7 51.1-10.8-16.9-29.9-28.4-59.6-28.4H88.5C56 99.6 52.4 63.6 65.8 45.3zM122.9 129.1H60.2c-13 0-27-1.3-32.4-6.8-3.7 21.7 10.2 47.1 51.4 47.1h39.6c18.7 0 31.2 6.3 33 19.9-4.8-2.4-11.4-3.6-22.7-3.6H81.5c6.3 20.7 21.9 33.8 47.6 33.8H150c14.4 0 21 1.6 25.8 6.4 12-25.7-5.6-63.8-52.9-63.8zM247.1 219.6l9.1-67.6h50.2c30.5 0 55.7-12.7 54.7-52.9H205.4L169.8 364h57.9l12.8-94.8h38.3c32.3 0 50.1-19.9 49-49.6z"/>
</svg>`

export const FREEAGENT_ICON = `data:image/svg+xml,${encodeURIComponent(SVG)}`
