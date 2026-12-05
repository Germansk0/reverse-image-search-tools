import {
  convertProcessedImage,
  dataToImage,
  fetchImageFromBackgroundScript,
  getMaxImageUploadSize,
  processImage,
  validateUrl
} from 'utils/app';
import {runOnce, sleep} from 'utils/common';
import {
  EngineError,
  initSearch,
  prepareImageForUpload,
  sendReceipt,
  setFileInputData
} from 'utils/engines';
import {aiChatUrls, isAiChatDestination, isAiSignInPage} from 'utils/aiProviders';
import {accountControls, checkAiAccount} from 'utils/aiAccount';

import {prompt} from './prompt';
import {clearDraftAttachments, singleDraftAttachment} from './draft';

const fileSelector = 'input[type="file"]:enabled:not([capture])';
const attachmentNames = [
  'alt',
  'title',
  'aria-label',
  'data-file-name',
  'data-filename'
];
const attachmentNameSelector = attachmentNames
  .map(name => `[${name}]`)
  .join(',');
const attachmentSelector =
  'img[src^="blob:"], img[src^="data:image/png"], img[src^="data:image/jpeg"], [data-testid="attachment-thumbnail"], [data-testid="file-thumbnail"], [data-upload-state="ready"], [data-upload-state="uploaded"]';
const uploadProgress =
  'progress, [role="progressbar"], [aria-busy="true"], [data-upload-state="uploading"], .animate-spin';
const uploadError =
  '[data-upload-state="error"], [data-testid="upload-error"], [data-test-id="upload-error"]';
const unselectedMode = '[aria-pressed="false"], [aria-checked="false"]';
const inputEvents = [
  'pointerdown',
  'keydown',
  'beforeinput',
  'paste',
  'drop',
  'pagehide'
];

function normalize(text) {
  return text.replace(/\s+/g, ' ').trim();
}

function draftText(editor) {
  return normalize(editor.value ?? editor.innerText);
}

function visible(node) {
  return node?.checkVisibility({visibilityProperty: true});
}

function enabled(node) {
  return node && !node.matches(':disabled, [aria-disabled="true"]');
}

function findVisible(scope, selector) {
  return Array.from(scope.querySelectorAll(selector)).find(visible);
}

function findImageInput(scope, selector, image) {
  if (!selector) return;
  const extension = image.imageFilename.split('.').pop();
  const acceptedTypes = ['image/*', image.imageType, `.${extension}`];
  if (extension === 'jpg') acceptedTypes.push('.jpeg');
  const inputs = Array.from(scope.querySelectorAll(selector)).filter(
    input =>
      !input.accept ||
      input.accept
        .toLowerCase()
        .split(',')
        .some(value => acceptedTypes.includes(value.trim()))
  );
  // An unrelated uploader must never receive the image.
  if (inputs.length === 1) return inputs[0];
}

async function prepareImage(assetType, image, engine) {
  if (assetType === 'url') {
    const blob =
      validateUrl(image.imageUrl) &&
      (await fetchImageFromBackgroundScript(image.imageUrl));
    const file = blob && (await dataToImage({blob}));
    image = file && (await processImage(file));
    if (!image) throw new EngineError('error_engine');
  }

  const maxSize = getMaxImageUploadSize(engine);
  if (!['image/png', 'image/jpeg'].includes(image.imageType)) {
    image = await convertProcessedImage(image, {
      newType: 'image/png',
      maxSize,
      setBlob: true
    });
    if (!image) throw new EngineError('error_engine');
  }
  if (!image.imageBlob) image = await prepareImageForUpload({image, engine});
  if (image.imageBlob.size > maxSize) {
    throw new EngineError('error_invalidImageSize', {maxSize});
  }
  const suffix = image.imageType === 'image/jpeg' ? 'jpg' : 'png';
  return {...image, imageFilename: `image-${crypto.randomUUID()}.${suffix}`};
}

async function waitFor(getValue, timeout) {
  const deadline = Date.now() + timeout;
  do {
    const result = getValue();
    if (result) return result;
    await sleep(200);
  } while (Date.now() < deadline);
}

function replaceDraft(editor, text) {
  editor.focus({preventScroll: true});
  if (editor.isContentEditable) {
    const selection = document.getSelection();
    selection.selectAllChildren(editor);
    if (!draftText(editor)) selection.collapseToEnd();
  } else {
    editor.select();
  }
  if (!document.execCommand(text ? 'insertText' : 'delete', false, text)) {
    throw new EngineError('error_engine', {stage: 'submit'});
  }
}

function expectedAttachment(composer, filename, previews, namedAttachment) {
  const attachment = singleDraftAttachment(
    composer,
    namedAttachment || previews
  );
  if (!attachment && namedAttachment) return false;
  const scope = attachment || composer;
  return (
    scope.innerText.includes(filename) ||
    [scope, ...scope.querySelectorAll(attachmentNameSelector)].some(
      node =>
        visible(node) &&
        attachmentNames.some(name =>
          node.getAttribute(name)?.includes(filename)
        )
    ) ||
    (!namedAttachment && attachment)
  );
}

async function configureTools(composer, provider, checkDraft) {
  if (provider.selectSearch) {
    const search = findVisible(composer, provider.selectSearch);
    if (enabled(search) && search.matches(unselectedMode)) search.click();
  }

  const trigger = provider.tools && findVisible(composer, provider.tools);
  if (!enabled(trigger)) return;

  trigger.click();
  if (provider.webSearch) {
    const webSearch = await waitFor(() => {
      checkDraft();
      return findVisible(document, provider.webSearch);
    }, 1200);
    if (
      enabled(webSearch) &&
      [
        webSearch.getAttribute('aria-checked'),
        webSearch.getAttribute('aria-pressed')
      ].includes('false')
    ) {
      webSearch.click();
    }
  }
  return trigger;
}

export function startAiSearch(engine, taskId, provider) {
  if (!runOnce('search')) return;

  const freshChat = () =>
    window === window.top && isAiChatDestination(engine, location.href);

  async function search({search, image, storageIds, beforeSubmit}) {
    // The background worker already claimed this destination document.
    await sendReceipt(storageIds);

    let interrupted = false;
    let stage = 'handoff';
    const controller = new AbortController();
    const interrupt = event => {
      if (event.isTrusted) interrupted = true;
    };
    for (const event of inputEvents) {
      window.addEventListener(event, interrupt, {
        capture: true,
        signal: controller.signal
      });
    }

    const origin = new URL(aiChatUrls[engine]).origin;
    function checkAccess(waitForAccount = false) {
      if (isAiSignInPage(engine, location.href))
        throw new EngineError('error_engineSignIn');
      if (interrupted || !freshChat()) throw new EngineError('error_engine');
      if (document.querySelector('meta[http-equiv="refresh" i]') &&
          document.querySelector('script[src*="/cdn-cgi/challenge-platform/"]')) {
        throw new EngineError('error_engineVerification', {stage: 'access'});
      }
      const state = checkAiAccount(origin, accountControls[engine]);
      if (state === 'guest') throw new EngineError('error_engineSignIn');
      if (provider.uploadLimit && findVisible(document, provider.uploadLimit)) {
        throw new EngineError('error_engineUploadRestricted', {
          stage: 'upload'
        });
      }
      if (state === 'unknown' && !waitForAccount) throw new EngineError('error_engine', {stage: 'access'});
      return state === 'member';
    }

    try {
      const previews = [
        attachmentSelector,
        provider.previews,
        provider.namedAttachment
      ]
        .filter(Boolean)
        .join(',');
      let editor = await waitFor(() => checkAccess(true) && findVisible(document, provider.editor), 30000);
      const composer = editor?.closest(provider.composer);
      if (!composer) throw new EngineError('error_engine');

      function checkEditor() {
        checkAccess();
        if (!editor.isConnected || !composer.contains(editor)) {
          throw new EngineError('error_engine');
        }
      }

      stage = 'prepare';
      const prepared = await prepareImage(search.assetType, image, engine);
      checkEditor();
      stage = 'upload';
      await clearDraftAttachments(
        composer,
        previews,
        provider.removeAttachment,
        checkAccess
      );
      editor = findVisible(composer, provider.editor);
      if (!editor) throw new EngineError('error_engine');
      checkEditor();
      if (draftText(editor)) replaceDraft(editor, '');
      const trigger = await configureTools(composer, provider, checkEditor);
      const input = await waitFor(() => {
        checkEditor();
        return (
          findImageInput(composer, fileSelector, prepared) ||
          provider.fileInputs
            .map(selector => findImageInput(document, selector, prepared))
            .find(Boolean)
        );
      }, 10000);

      if (!input || findVisible(composer, previews))
        throw new EngineError('error_engine');
      await setFileInputData(fileSelector, input, prepared);
      checkEditor();
      input.dispatchEvent(new Event('input', {bubbles: true}));
      input.dispatchEvent(new Event('change', {bubbles: true}));
      if (trigger?.getAttribute('aria-expanded') === 'true') trigger.click();

      function uploadReady() {
        if (findVisible(composer, uploadError)) {
          throw new EngineError('error_engine', {stage: 'upload'});
        }
        return (
          !findVisible(composer, uploadProgress) &&
          expectedAttachment(
            composer,
            prepared.imageFilename,
            previews,
            provider.namedAttachment
          )
        );
      }
      if (provider.namedAttachment) {
        // Claude can remount its editor while accepting the file.
        const accepted = await waitFor(() => {
          checkAccess();
          const current = findVisible(composer, provider.editor);
          if (!current) return;
          editor = current;
          return uploadReady();
        }, 90000);
        if (!accepted) throw new EngineError('error_engine');
      }
      checkEditor();
      const expected = normalize(prompt);
      const promptText = provider.singleLinePrompt ? expected : prompt;
      replaceDraft(editor, promptText);
      // Lexical may return from insertText before rendering the new draft.
      // Once the text has appeared, clearing it must cancel the search.
      let awaitingPrompt = true;
      let replacedRestoredDraft = false;
      const send = await waitFor(() => {
        checkEditor();
        const text = draftText(editor);
        const promptReady = text === expected;
        if (!promptReady && (text || !awaitingPrompt)) {
          if (replacedRestoredDraft) throw new EngineError('error_engine');
          replacedRestoredDraft = true;
          awaitingPrompt = true;
          replaceDraft(editor, promptText);
          return;
        }
        if (promptReady) awaitingPrompt = false;
        const button = findVisible(composer, provider.send);
        const searchMode =
          provider.selectSearch && findVisible(composer, provider.selectSearch);
        const attachmentReady = uploadReady();
        stage = attachmentReady ? 'submit' : 'upload';
        if (
          promptReady &&
          attachmentReady &&
          enabled(button) &&
          !searchMode?.matches(unselectedMode)
        ) {
          return button;
        }
      }, 90000);
      if (!send) throw new EngineError('error_engine');

      if (beforeSubmit) await beforeSubmit();
      checkEditor();
      if (
        draftText(editor) !== expected ||
        !composer.contains(send) ||
        !visible(send) ||
        !enabled(send) ||
        !uploadReady()
      ) throw new EngineError('error_engine');
      send.click();
      // A click can succeed without an acknowledgment. Never click again.
      const submitted = await waitFor(() => {
        if (provider.thread.test(location.pathname)) return true;
        return (
          (!editor.isConnected || !draftText(editor)) &&
          findVisible(document, provider.response)
        );
      }, 30000);
      if (!submitted) throw new EngineError('error_engine');
    } catch (error) {
      // The engine framework sends only the engine ID and the existing stage.
      if (error instanceof EngineError) {
        error.stage ??= stage;
        throw error;
      }
      throw new EngineError('error_engine', {stage});
    } finally {
      controller.abort();
    }
  }

  initSearch(search, engine, taskId, {documentLoad: 'dom'}).catch(() => {
    // initSearch reports the failure and releases the temporary image data.
  });
}
