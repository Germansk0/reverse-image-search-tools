# UI localization

The extension follows the browser's UI language by default. In Settings under
Preferences, **Interface language** can select a bundled catalog for this browser
profile. The choice is stored locally. Choose **Use browser language** to follow
Chrome again. The 52 source catalogs live in `src/assets/locales/<locale>/messages.json`.
Chrome adds the messages from each locale’s `messages-chrome.json` at build time.
English is the fallback.

All interface copy, including the side panel, Settings, feedback invitation,
startup messages, image viewer, capture controls, errors, tooltips, and screen
reader labels, comes from these catalogs. Provider names and technical values
such as URLs stay unchanged. Store descriptions, localized extension names,
and existing listing descriptions are maintained separately from UI copy.

Use `getText('messageKey', substitutions)` from `utils/uiLocale` in Vue components
and from `utils/common` in the background. Translate complete
sentences rather than joining English fragments. Keep named placeholders,
their `content` definitions, and numbered substitutions intact. Native
`Intl.ListFormat` handles lists of engine names. Chrome selects the catalog in
browser-language mode. A manual selection loads the same packaged catalogs. The
Chrome build maps Hebrew `iw` to `he` and also ships the Norwegian `nb` alias.

The document language, layout direction, and rating keyboard navigation follow
the selected locale. Arabic, Persian, and Hebrew use right-to-left layouts.
Image URL fields keep left-to-right input.

French and Polish have had a catalog-wide copy pass. Shared controls and the
main search, capture, settings, and feedback flows have had a contextual copy
pass across all catalogs. The AI engine sign-in and retry flows, provider errors,
usage statistics setting, and rating invitation have also had a contextual pass
in all 52 locales. Other messages still need editorial review. Browser
layout checks and catalog validation do not establish native fluency.

When reviewing a message, open the screen or trigger the action that uses it.
Use consistent terms for the browser tab, side panel, clipboard, and search
engine. Check that an instruction uses the exact label visible on its button,
and read the result with realistic substitutions. Keep locale conventions such
as Brazilian Portuguese *aba* and European Portuguese *separador*.

Checks:

- `node --test tests/locales.test.js` checks catalog completeness, substitutions,
  document direction, and static copy in the primary Vue screens.
- `npx playwright test localization.spec.js` exercises all 52 packaged catalogs
  in narrow panels and Settings, and tests changing languages in open views.
- `npx playwright test ai-engines.spec.js` checks the retry hint against the
  visible button in all 52 languages at 320 pixels and exercises sign-in recovery.
