import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import test from 'node:test';
import {runInNewContext} from 'node:vm';
import {prompt} from '../src/engines/ai/prompt.js';
import {isAiChatDestination} from '../src/utils/aiProviders.js';

const source = readFileSync(new URL('../src/engines/chatgpt.js', import.meta.url), 'utf8');
const script = source.slice(source.indexOf("const engine = 'chatgpt'"));

function fixture({draft, guest = false, editDuringUpload}) {
  const sent = [];
  const window = {};
  window.top = window;
  let replaceText = true;
  let attached = false;
  let uploading = editDuringUpload !== undefined;
  let selectors;

  const editor = {
    ...(guest ? {value: draft} : {innerText: draft}),
    isContentEditable: !guest,
    isConnected: true,
    matches: () => guest,
    closest: () => form,
    querySelector: () => null,
    focus() {},
    dispatchEvent() {}
  };
  const currentText = () => editor.value ?? editor.innerText;
  function writeText(text) {
    editor[guest ? 'value' : 'innerText'] = text;
  }
  const input = {
    type: 'file',
    isConnected: true,
    files: [],
    get form() {return form;},
    dispatchEvent(event) {if (event.type === 'change') attached = true;}
  };
  const send = {
    checkVisibility: () => true,
    getAttribute: () => null,
    click() {
      sent.push({text: currentText(), attached});
      writeText('');
    }
  };
  const photoAction = {
    checkVisibility: () => true,
    matches: () => false,
    getAttribute: () => 'photo-input'
  };
  const form = {
    querySelector(selector) {
      if (selector === selectors.desktopFileSelector) return input;
      if (selector.includes('data-octane-native-image-menu-trigger')) return {matches: () => false, click() {}};
      return null;
    },
    querySelectorAll(selector) {
      if (selector === selectors.sendSelector) return [send];
      if (selector === selectors.progressSelector && uploading) return [{checkVisibility: () => true}];
      if (selector.includes('data-octane-native-image-picker-input-id')) return [photoAction];
      if (attached && [selectors.guestPreviewSelector, selectors.attachmentSelector].includes(selector)) {
        return [{getAttribute: name => name === 'alt' ? input.files[0].name : null, querySelectorAll: () => []}];
      }
      return [];
    }
  };

  const document = {
    getElementById: () => input,
    getSelection: () => ({selectAllChildren() {replaceText = true;}, collapseToEnd() {replaceText = false;}}),
    execCommand(_command, _unused, prompt) {
      writeText(replaceText ? prompt : currentText() + prompt);
      return true;
    },
    querySelector: selector => selector === selectors.responseSelector && sent.length ? {} : null
  };

  const result = runInNewContext(`${script}\n({search, selectors: {editorSelector, desktopFileSelector, sendSelector, guestPreviewSelector, attachmentSelector, responseSelector, progressSelector}})`, {
    runOnce: () => false,
    window,
    document,
    location: {href: 'https://chatgpt.com/'},
    prompt,
    isAiChatDestination,
    Event,
    InputEvent: Event,
    EngineError: Error,
    crypto,
    sendReceipt: async () => {},
    clearDraftAttachments: async () => {},
    singleDraftAttachment: (form, selector) => form.querySelectorAll(selector)[0],
    findNode: async selector => selector === selectors.editorSelector ? editor : input,
    async sleep() {
      if (uploading) {
        writeText(editDuringUpload);
        uploading = false;
      }
    },
    async setFileInputData(_selector, input, image) {
      input.files = [{name: image.imageFilename}];
    }
  });
  selectors = result.selectors;
  const search = () => result.search({
    search: {assetType: 'image'}, image: {imageType: 'image/png', imageBlob: new Blob(['image'])}, storageIds: []
  });
  return {search, sent, currentText};
}

for (const guest of [false, true]) {
  test(`ChatGPT replaces a restored ${guest ? 'guest' : 'desktop'} draft and sends the image search once`, async () => {
    const draft = 'A previous draft\nwith two lines';
    const {search, sent, currentText} = fixture({draft, guest});
    await search();
    assert.equal(sent.length, 1);
    assert.equal(sent[0].attached, true);
    assert.match(sent[0].text, /^Search the web for the attached image\./);
    assert.ok(!sent[0].text.includes(draft));
    assert.equal(currentText(), '');
  });
}

test('ChatGPT replaces text typed during upload before sending the prompt', async () => {
  const {search, sent} = fixture({draft: 'An old draft', editDuringUpload: 'A new edit'});
  await search();
  assert.equal(sent.length, 1);
  assert.equal(sent[0].attached, true);
  assert.match(sent[0].text, /^Search the web for the attached image\./);
  assert.doesNotMatch(sent[0].text, /An old draft|A new edit/);
});
