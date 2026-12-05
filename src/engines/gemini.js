import {startAiSearch} from './ai/composer';

startAiSearch('gemini', taskId, {
  editor: 'rich-textarea .ql-editor[contenteditable="true"]',
  composer: 'input-area-v2, input-area, .input-area, form',
  tools:
    'button[aria-label="Upload & tools"], button[data-test-id="upload-button"], button[aria-label="Add files"]',
  fileInputs: [
    'images-files-uploader > input[type="file"]:enabled:not([capture])',
    'uploader > input[type="file"][accept*="image/"]:enabled:not([capture])'
  ],
  previews:
    '[data-test-id="uploaded-image"], [data-test-id="file-preview"], image-preview, file-preview, uploaded-file-preview, img.preview-image',
  removeAttachment:
    'button[data-test-id="remove-file"], button[data-test-id="remove-uploaded-file"], :is(image-preview, file-preview, uploaded-file-preview, [data-test-id="file-preview"]) button[aria-label^="Remove" i]',
  send: '[data-test-id="send-button-container"] button, .send-button button, button[aria-label="Send message"]',
  thread: /^\/app\/[^/]+\/?$/,
  response:
    'model-response, [data-test-id="model-response"], button[aria-label="Stop response"]'
});
