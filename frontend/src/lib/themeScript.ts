// Kept free of React imports so the server-rendered layout can inline it.

export const THEME_STORAGE_KEY = "skipp.theme";

/** Zine prints on one of two stocks. Kept apart from the theme, so a student
 *  who leaves Zine and comes back finds the stock they chose. */
export const ZINE_STOCK_KEY = "skipp.zine-stock";

/** The night run's status bar: its page as composited under the paper grain,
 *  for the same reason Zine's day bar is (see THEMES). */
export const ZINE_NIGHT_BAR = "#16285d";

/** Glass runs by day (Style 2's Calm, a fog ground) or by night (its Night, on
 *  near black). Kept apart from the theme for the reason Zine's stock is. */
export const GLASS_MOOD_KEY = "skipp.glass-mood";

/** Glass by night: the ground, which is flat, so it is also the bar. */
export const GLASS_NIGHT_BAR = "#0b0b0c";

/** Renames. A saved preference must survive one, or the student silently gets
 *  Ink back on their next launch. */
export const LEGACY_THEMES: Record<string, string> = {
  dark: "ink",
  light: "paper",
  concrete: "stone",
  // Arcade was removed on request (2026-10-26), and Handheld before it. A
  // device still on either keeps a dark structural look rather than dropping
  // to the default, and Terminal is the nearest one in spirit.
  handheld: "terminal",
  arcade: "terminal",
};

const VALID = [
  "ink",
  "slate",
  "mono",
  "paper",
  "sand",
  "brutal",
  "clay",
  "terminal",
  "stone",
  "register",
  "ticket",
  "zine",
  "glass",
  "rose",
  "ember",
  "gold",
  "fern",
  "teal",
  "azure",
  "indigo",
  "violet",
  "bloom",
  "meadow",
];

/** Status bar colour per theme, applied before paint so it never flashes. */
const BARS: Record<string, string> = {
  ink: "#000000",
  slate: "#0a0f16",
  mono: "#000000",
  paper: "#f9f6f0",
  sand: "#ede6dc",
  brutal: "#fdf6e3",
  clay: "#eceefa",
  terminal: "#040705",
  stone: "#32322e",
  register: "#eefafc",
  ticket: "#f6f3ec",
  zine: "#eed7dc",
  glass: "#e6e9e6",
  rose: "#3f0323",
  ember: "#3b1100",
  gold: "#272000",
  fern: "#002909",
  teal: "#002727",
  azure: "#00223d",
  indigo: "#20144a",
  violet: "#340a3a",
  bloom: "#ffe7ef",
  meadow: "#dcf7df",
};

/**
 * Runs before paint. Marks the document as JS-capable (so animated elements can
 * start hidden without ever hiding content from a no-JS reader) and applies the
 * saved theme, defaulting to dark. Zine's stock rides on `data-stock` and
 * Glass's mood on `data-glass`, each set whatever the theme and read only by
 * its own look's rules.
 */
export const THEME_INIT_SCRIPT = `(function(){var d=document.documentElement;d.classList.add("js");var L=${JSON.stringify(LEGACY_THEMES)},V=${JSON.stringify(
  VALID,
)},B=${JSON.stringify(BARS)};try{var t=localStorage.getItem("${THEME_STORAGE_KEY}");t=L[t]||t;t=V.indexOf(t)>-1?t:"ink";d.dataset.theme=t;var s=localStorage.getItem("${ZINE_STOCK_KEY}")==="night";if(s)d.dataset.stock="night";var g=localStorage.getItem("${GLASS_MOOD_KEY}")==="night";if(g)d.dataset.glass="night";var m=document.querySelector('meta[name="theme-color"]');if(m)m.setAttribute("content",t==="zine"&&s?"${ZINE_NIGHT_BAR}":t==="glass"&&g?"${GLASS_NIGHT_BAR}":B[t])}catch(e){d.dataset.theme="ink"}})();`;
