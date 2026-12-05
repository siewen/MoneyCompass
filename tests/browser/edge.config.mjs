// MC-RELEASE-01 (§48): the same specs in the installed Microsoft Edge (channel "msedge", disposable contexts, never the user's own profile).
// Usage: npx playwright test -c tests/browser/edge.config.mjs smoke release-features …      Not part of the gates (they use the bundled Chromium).
import base from "../../playwright.config.mjs";
export default { ...base, testDir: ".", outputDir: "../.artifacts/playwright-edge", projects: [{ name: "msedge", use: { browserName: "chromium", channel: "msedge" } }] };
