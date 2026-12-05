import {startAiSearch} from './ai/composer';

startAiSearch('claude', taskId, {
  editor:
    '[data-testid="chat-input"][contenteditable="true"], [data-testid="chat-input"] [contenteditable="true"], [data-testid="chat-input"] textarea, textarea[data-testid="chat-input"], .ProseMirror[contenteditable="true"]',
  composer:
    'form, [data-testid="chat-composer"], [data-testid="chat-input-container"], div:has(> fieldset), div:has(> div > button[data-testid="chat-input-send"])',
  tools:
    'button[data-testid="add-menu-trigger"], button[data-testid="composer-add-button"], button[aria-label="Add content"], button[aria-label="Add files, tools, and more"]',
  webSearch:
    '[data-testid="web-search"], [role="menuitemcheckbox"][aria-label="Web search"], [role="menuitemcheckbox"][data-value="web_search"]',
  fileInputs: [
    'input[type="file"][data-testid="file-upload"]:enabled:not([capture])',
    'input[type="file"][multiple]:enabled:not([capture])'
  ],
  namedAttachment:
    '[data-testid="file-thumbnail"], [data-testid="attachment-preview"], [data-testid="uploaded-file"]',
  removeAttachment:
    ':is([data-testid="file-thumbnail"], [data-testid="attachment-preview"], [data-testid="uploaded-file"]) button[aria-label^="Remove " i]',
  send: 'button[data-testid="chat-input-send"], button[data-testid="send-button"], button[aria-label="Send message"]',
  thread: /^\/chat\/[^/]+\/?$/,
  response:
    '[data-is-streaming="true"], [data-testid="assistant-message"], button[aria-label="Stop response"]'
});
