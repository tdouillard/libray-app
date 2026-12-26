/** @type {import('tailwindcss').Config} */
export default {
  content: [
    "./index.html",
    "./src/**/*.{js,ts,jsx,tsx}",
  ],
  // The dark variant follows the Hub kit's theme: data-theme="dark" on <html> (set by the kit, see src/theme.ts).
  darkMode: ["class", '[data-theme="dark"]'],
  // Hover styles only where there is a mouse: on a touch screen they stay stuck after a tap.
  future: { hoverOnlyWhenSupported: true },
  theme: {
    extend: {},
  },
  plugins: [],
}
