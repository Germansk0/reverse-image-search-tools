import {startAiSearch} from './ai/composer';

const composerFrame = '[data-composer="true"]';

startAiSearch('perplexity', taskId, {
  // The editor can join programmatically inserted paragraphs without spaces.
  singleLinePrompt: true,
  editor:
    '#ask-input[contenteditable="true"], textarea#ask-input, [contenteditable="true"][data-lexical-editor="true"][role="textbox"]',
  // The attachment tray and the prompt row are siblings in this frame.
  composer: `${composerFrame}, :is(form, [data-testid="composer"], div:has(> [class~="group/composer-row"])):not(${composerFrame} *)`,
  selectSearch:
    'button[aria-label="Search"], [role="checkbox"][aria-label="Search"], button[data-testid="search-mode"]',
  fileInputs: ['input[type="file"][accept*=".png"]:enabled:not([capture])'],
  uploadLimit: '[role="dialog"] [data-testid="upgrade-to-pro-button"]',
  previews:
    '[data-testid="attachment-preview"], [data-testid="attached-file"], button[class~="group/thumb"]:has(img)',
  removeAttachment:
    ':is([class~="group/attachment"], [data-testid="attachment-preview"], [data-testid="attached-file"]) button:is([aria-label^="Remove" i], [title^="Remove" i])',
  send: 'button[data-testid="submit-button"], button[aria-label="Submit"]',
  thread: /^\/(?:search|thread|session)\/[^/]+\/?$/,
  response:
    '[data-testid="answer"], [data-testid="response"], button[aria-label="Stop generating"]'
});
