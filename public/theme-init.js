/* Apply the saved light/dark choice before first paint (no flash of the wrong theme).
 * External file because the CSP forbids inline scripts. Mirrors useTheme() in src/App.tsx. */
try {
  var t = localStorage.getItem("fude-theme");
  if (t === "light" || t === "dark") document.documentElement.setAttribute("data-theme", t);
} catch (e) {
  /* storage unavailable: follow the system theme */
}
