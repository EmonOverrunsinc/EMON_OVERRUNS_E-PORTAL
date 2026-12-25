// Finds a name in the portal's scripts that does not exist (a page then stops with "... is not defined") and other
// plain mistakes. Run: npx --yes eslint@9 -c tools/eslint.config.mjs "public/*.js"   (also run by .github/workflows/tests.yml)
// the names of the browser the portal uses (a new one is added here)
const BROWSER = `AbortController Audio Blob CSS CustomEvent DOMMatrix DataTransfer Event File FileReader HTMLInputElement HTMLTextAreaElement Headers Image MediaRecorder MutationObserver Node NodeFilter Notification ResizeObserver TextDecoder TextEncoder URL URLSearchParams addEventListener atob btoa caches clearInterval
  clearTimeout console createImageBitmap crypto document fetch getComputedStyle getSelection history innerHeight localStorage location matchMedia navigator removeEventListener requestAnimationFrame requestIdleCallback screen self sessionStorage setInterval setTimeout window`.split(/\s+/);

export default [
  { ignores: ["public/*.min.js", "public/vendor/**"] },
  {
    files: ["public/*.js"],
    languageOptions: { ecmaVersion: 2024, sourceType: "script", globals: Object.fromEntries(BROWSER.map((n) => [n, "readonly"])) },
    linterOptions: { reportUnusedDisableDirectives: "off" },
    rules: {
      "no-undef": "error", "no-dupe-keys": "error", "no-dupe-args": "error", "no-dupe-else-if": "error", "no-unreachable": "error",
      "no-const-assign": "error", "no-redeclare": "error", "no-func-assign": "error", "no-self-assign": "error", "use-isnan": "error",
      "no-unused-vars": ["error", { args: "none", caughtErrors: "none" }]
    }
  }
];
