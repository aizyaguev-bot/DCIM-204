/** @type {import('tailwindcss').Config} */
export default {
  content: ["./index.html", "./src/**/*.{js,jsx}", "!./src/.t1-test-temp/**"],
  theme: {
    extend: {
      borderRadius: { sm: "3px", DEFAULT: "4px", md: "5px", lg: "6px", xl: "6px", "2xl": "8px", "3xl": "8px" },
      boxShadow: {sm:"none",DEFAULT:"none",md:"none",lg:"none",xl:"none","2xl":"none"},
      colors: {
        // The site's own greens and greys (ui/kit.css): a page that still uses Tailwind's classes looks like the rest.
        zinc: { 50: "#fafcf8", 100: "#f5f7f3", 200: "#e6eae3", 300: "#c8cfc4", 400: "#a9b3a4", 500: "#9da797", 600: "#8a9485", 700: "#3b433b", 800: "#2b312b", 900: "#171b17", 950: "#0b0d0b" },
        nv: {
          50:  "#f2fbe6",
          100: "#dff7c2",
          300: "#a9e23f",
          400: "#76b900",
          500: "#5e9300",
        },
      },
      fontFamily: {
        mono: ["JetBrains Mono", "Consolas", "ui-monospace", "monospace"],
      },
    },
  },
  plugins: [],
};
