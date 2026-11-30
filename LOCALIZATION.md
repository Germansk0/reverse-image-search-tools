# UI localization

The extension follows the browser's UI language. Its 52 source catalogs live in
`src/assets/locales/<locale>/messages.json`; English is the fallback. There is
no network translation or language preference stored by the extension.

All interface copy, including the side panel, Settings, feedback invitation,
startup messages, image viewer, capture controls, errors, tooltips, and screen
reader labels, comes from these catalogs. Provider names and technical values
such as URLs stay unchanged. Store descriptions, localized extension names,
and existing listing descriptions are maintained separately from UI copy.

Use `getText('messageKey', substitutions)` for UI copy. Translate complete
sentences rather than joining English fragments. Keep named placeholders,
their `content` definitions, and numbered substitutions intact. Native
`Intl.ListFormat` handles lists of engine names. Native Chrome localization
selects the catalog; the build maps Hebrew `iw` to `he` and also ships the
Norwegian `nb` alias.

The document language, layout direction, and rating keyboard navigation follow
the browser locale. Arabic, Persian, and Hebrew use right-to-left layouts;
image URL fields keep left-to-right input.

French and Polish have had a catalog-wide copy pass. Shared controls and the
main search, capture, settings, and feedback flows have had a contextual copy
pass across all catalogs. Other messages still need editorial review. Browser
layout checks and catalog validation do not establish native fluency.

When reviewing a message, open the screen or trigger the action that uses it.
Use consistent terms for the browser tab, side panel, clipboard, and search
engine. Check that an instruction uses the exact label visible on its button,
and read the result with realistic substitutions. Keep locale conventions such
as Brazilian Portuguese *aba* and European Portuguese *separador*.

Checks:

- `node --test tests/locales.test.js` checks catalog completeness, substitutions,
  document direction, and static copy in the primary Vue screens.
- `npx playwright test localization.spec.js` exercises all 52 catalogs in narrow
  panels and Settings, including image selection and translated save status.
  The test supplies each catalog through the i18n API so it does not depend on
  the test machine's UI language; other extension APIs remain native.
