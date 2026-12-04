import {
  convertProcessedImage,
  dataToImage,
  fetchImageFromBackgroundScript,
  processImage,
  validateUrl
} from 'utils/app';
import {findNode, runOnce, sleep} from 'utils/common';
import {
  EngineError,
  initSearch,
  prepareImageForUpload,
  sendReceipt,
  setFileInputData
} from 'utils/engines';

const engine = 'chatgpt';
const prompt = `Search the web for the attached image. Find copies of the same underlying image and identify its original source or earliest verifiable publication. Prioritize accuracy over the number of results.

**Search strategy**

- First, examine any available filename, metadata, unique identifiers, visible text, logos, watermarks, landmarks, and distinctive visual details.
- Use multiple relevant search strategies, including exact identifiers, quoted text, combinations of visual clues, and searches in relevant languages.
- Follow promising results through creator websites, stock photography platforms, official catalogs, archives, and credited reposts.
- If a candidate image is inaccessible, try alternative image URLs, CDN versions, or other publicly accessible copies when available.
- Use actual reverse image search capabilities if available. Do not imply that you performed a reverse image search if you only used text-based searches.

**Verification**

Before confirming a visual match, open the result page, inspect the actual candidate image, and compare it with the attachment. Look for multiple distinctive details in the same relative positions, including shapes, lettering, small marks, reflections, shadows, and background objects.

Classify each result as:

- **Exact visual match:** The same framing and visible image content. Resized or compressed versions qualify. Claim pixel-for-pixel identity only after an actual pixel comparison.
- **Edited copy:** The same underlying image with detectable changes, such as cropping, mirroring, recoloring, or added watermarks.
- **Source attribution:** Credible evidence links the attachment to a particular source or creator through a unique identifier, filename, metadata, or documented attribution, but an independent visual comparison was not possible.
- **Similar image:** A different image with relevant visual similarities. Identify the differences.
- **Unverified lead:** A potentially relevant result with insufficient evidence to establish a match or source attribution.

**Results**

Lead with the strongest result. For each result, provide:

- Direct source page link.
- Creator or publisher, if known.
- Verified publication date, if available.
- Match classification.
- Specific evidence supporting the classification.

Distinguish the confirmed original source, likely original source, and earliest verified publication. Do not assume the oldest discovered copy is necessarily the original.

Exclude duplicates and weak or irrelevant results. Include similar images and unverified leads only if they meaningfully help locate the original.

Never invent links, dates, sources, visual details, or verification steps. Clearly distinguish observations from inferences.

If no exact visual match can be confirmed, state: “No exact match verified.” If a credible source attribution exists, still present it prominently.

If the original source remains unresolved, suggest three targeted follow-up searches.

Keep the response concise, evidence-based, and focused on locating the original image.`;

const normalizedPrompt = prompt.replace(/\s+/g, ' ');

const guestEditorSelector = 'form textarea[data-mobile-composer-prompt]';
const editorSelector =
  guestEditorSelector +
  ', form [data-composer-markdown][contenteditable="true"], form #prompt-textarea[contenteditable="true"], form textarea#prompt-textarea';
const desktopFileSelector =
  'input[type="file"][multiple]:not([accept]):not([capture]):enabled';
const photoFileSelector =
  'input[type="file"][accept*="image"]:not([capture]):enabled';
const fileSelector = desktopFileSelector + ', ' + photoFileSelector;
const searchPillSelector =
  '[data-system-hint-type="search"][contenteditable="false"]';
const sendSelector = 'button[data-testid="send-button"], button[type="submit"]';
const attachmentSelector =
  '.composer-attachment-surface[role="button"], [data-testid^="attachment-"], img[alt]';
const guestPreviewSelector = 'img[data-composer-image-attachment-preview]';
const responseSelector =
  '[data-conversation-transcript] [data-message-role="assistant"]:not([data-conversation-recovery]), [data-conversation-role="assistant"], [data-chatgpt-assistant-response], [data-message-author-role="assistant"], [data-turn="assistant"], [data-testid="stop-button"], button[aria-label="Stop"]';
const progressSelector = '[role="progressbar"], progress, [aria-busy="true"]';

function newChat() {
  return (
    window === window.top &&
    location.origin === 'https://chatgpt.com' &&
    location.pathname === '/'
  );
}

function draftText(editor) {
  const content = editor.value ?? editor.innerText;
  // Read rendered line breaks and exclude the inline Web search chip.
  const pill = editor.querySelector(searchPillSelector);
  return (
    pill?.innerText ? content.replace(pill.innerText, '') : content
  ).trim();
}

async function uploadImage(assetType, image) {
  if (assetType === 'url') {
    const blob =
      validateUrl(image.imageUrl) &&
      (await fetchImageFromBackgroundScript(image.imageUrl));
    const file = blob && (await dataToImage({blob}));
    image = file && (await processImage(file));
    if (!image) throw new EngineError('error_engine');
  }

  // Normalize unsupported formats, including animated GIFs from direct links.
  if (!['image/png', 'image/jpeg'].includes(image.imageType)) {
    image = await convertProcessedImage(image, {
      newType: 'image/png',
      setBlob: true
    });
    if (!image) throw new EngineError('error_engine');
  }
  if (!image.imageBlob) image = await prepareImageForUpload({image, engine});
  if (image.imageBlob.size > 20 * 1024 * 1024) {
    throw new EngineError('error_invalidImageSize', {
      maxSize: 20 * 1024 * 1024
    });
  }
  const suffix = image.imageBlob.type === 'image/jpeg' ? 'jpg' : 'png';
  return {...image, imageFilename: `image-${crypto.randomUUID()}.${suffix}`};
}

// The site also offers web search in the composer menu. The explicit prompt
// works on layouts where the tool is unavailable or has a different label.
async function selectWebSearch(form, checkDraft) {
  const trigger = form.querySelector(
    '[data-composer-navigation-target="add-context"], [data-testid="composer-plus-btn"]'
  );
  if (!trigger || trigger.disabled || form.querySelector(searchPillSelector))
    return;
  trigger.click();
  const selector =
    'button[data-list-navigation-item], [role="menuitem"], [data-testid="web-search"]';
  await findNode(selector, {timeout: 2000, throwError: false});
  checkDraft();
  const names =
    /^(web search|search the web|wyszukiwanie w (?:sieci|internecie)|recherche (?:sur le )?web|buscar en (?:la )?web|búsqueda (?:en la )?web|websuche|im web suchen|pesquisar na web|cerca sul web|ウェブ検索|网页搜索|網頁搜尋)$/iu;
  const item = Array.from(document.querySelectorAll(selector)).find(
    row =>
      row.checkVisibility() &&
      (row.dataset.testid === 'web-search' ||
        Array.from(row.querySelectorAll('span'), span =>
          span.textContent.trim()
        ).some(label => names.test(label)) ||
        names.test(row.textContent.trim()))
  );
  if (item) item.click();
  else if (trigger.getAttribute('aria-expanded') === 'true') trigger.click();
}

// The guest composer exposes its photo input through Add photos. Its other
// inputs include a camera and a separate, account-only Add files action.
async function guestPhotoInput(form, checkDraft) {
  await findNode('html[data-octane-home-behavior-ready]', {
    timeout: 30000,
    observerOptions: {
      attributes: true,
      attributeFilter: ['data-octane-home-behavior-ready']
    }
  });
  checkDraft();
  const menu = form.querySelector(
    'button[data-octane-native-image-menu-trigger]'
  );
  if (!menu || menu.matches(':disabled, [aria-disabled="true"]'))
    throw new EngineError('error_engineSignIn');
  menu.click();
  const photoAction = Array.from(
    form.querySelectorAll(
      'button[data-octane-native-image-picker-input-id]:not([data-octane-native-image-picker-source="camera"]):not([data-octane-composer-auth-tool])'
    )
  ).find(
    button =>
      button.checkVisibility() &&
      !button.matches(':disabled, [aria-disabled="true"]')
  );
  const input =
    photoAction &&
    document.getElementById(
      photoAction.getAttribute('data-octane-native-image-picker-input-id')
    );
  if (
    !input ||
    input.form !== form ||
    input.type !== 'file' ||
    input.disabled
  ) {
    menu.click();
    throw new EngineError('error_engineSignIn');
  }
  const webSearch = form.querySelector('button[data-octane-web-search-toggle]');
  if (
    webSearch?.checkVisibility() &&
    !webSearch.disabled &&
    webSearch.getAttribute('aria-pressed') !== 'true'
  ) {
    webSearch.click();
  }
  if (photoAction.checkVisibility()) menu.click();
  return input;
}

async function search({search, image, storageIds}) {
  // The worker has claimed this document. Release its image and setup data.
  await sendReceipt(storageIds);
  const prepared = await uploadImage(search.assetType, image);
  const editor = await findNode(editorSelector, {
    timeout: 30000,
    throwError: false
  });
  const login = document.querySelector(
    '[data-testid="login-button"], a[href*="/auth/login"]'
  );
  if (
    !editor ||
    (login &&
      !editor.matches(guestEditorSelector) &&
      !editor.closest('form').querySelector(fileSelector))
  ) {
    throw new EngineError(login ? 'error_engineSignIn' : 'error_engine');
  }
  const form = editor.closest('form');
  const guest = editor.matches(guestEditorSelector);
  const previews = guest ? guestPreviewSelector : attachmentSelector;
  let interrupted = false;
  const controller = new AbortController();
  const interrupt = event => {
    if (event.isTrusted) interrupted = true;
  };
  for (const event of ['pointerdown', 'keydown', 'paste', 'drop', 'pagehide']) {
    window.addEventListener(event, interrupt, {
      capture: true,
      signal: controller.signal
    });
  }

  function checkDraft(expected = '') {
    if (
      interrupted ||
      !newChat() ||
      !editor.isConnected ||
      draftText(editor).replace(/\s+/g, ' ') !== expected
    ) {
      throw new EngineError('error_engine');
    }
  }

  try {
    checkDraft();
    if (form.querySelector(previews)) throw new EngineError('error_engine');
    let input;
    if (guest) {
      input = await guestPhotoInput(form, checkDraft);
    } else {
      await selectWebSearch(form, checkDraft);
      await findNode(fileSelector, {rootNode: form, timeout: 10000});
      // Desktop's Add photos & files action uses the general file input.
      input =
        form.querySelector(desktopFileSelector) ||
        form.querySelector(photoFileSelector);
    }
    checkDraft();
    if (form.querySelector(previews)) throw new EngineError('error_engine');
    await setFileInputData(fileSelector, input, prepared);
    if (guest) input.dispatchEvent(new Event('input', {bubbles: true}));
    input.dispatchEvent(new Event('change', {bubbles: true}));

    editor.focus();
    if (guest) {
      editor.value = prompt;
      editor.dispatchEvent(
        new InputEvent('input', {
          bubbles: true,
          inputType: 'insertText',
          data: prompt
        })
      );
    } else {
      if (editor.isContentEditable) {
        const selection = document.getSelection();
        selection.selectAllChildren(editor);
        selection.collapseToEnd();
      }
      if (!document.execCommand('insertText', false, prompt))
        throw new EngineError('error_engine');
    }
    checkDraft(normalizedPrompt);

    const deadline = Date.now() + 90000;
    while (Date.now() < deadline) {
      checkDraft(normalizedPrompt);
      const send = Array.from(form.querySelectorAll(sendSelector)).find(
        button => button.checkVisibility()
      );
      const preview = Array.from(form.querySelectorAll(previews)).find(
        item =>
          item.getAttribute('alt') === prepared.imageFilename ||
          item.getAttribute('aria-label') === prepared.imageFilename
      );
      if (
        preview &&
        !Array.from(form.querySelectorAll(progressSelector)).some(node =>
          node.checkVisibility()
        ) &&
        send &&
        !send.disabled &&
        send.getAttribute('aria-disabled') !== 'true'
      ) {
        send.click();
        // Confirm the transition away from the draft. Never resend if the
        // website accepted the click but its acknowledgment was lost.
        const sentDeadline = Date.now() + 30000;
        while (Date.now() < sentDeadline) {
          if (
            (document.querySelector(responseSelector) ||
              (guest &&
                send.dataset.stopLabel &&
                send.getAttribute('aria-label') === send.dataset.stopLabel)) &&
            (!editor.isConnected || !draftText(editor))
          )
            return;
          await sleep(200);
        }
        break;
      }
      await sleep(200);
    }
    throw new EngineError('error_engine');
  } finally {
    controller.abort();
  }
}

if (runOnce('search')) {
  initSearch(search, engine, taskId, {
    documentLoad: 'dom',
    engineAccess: () => newChat() || 'error_engineSignIn'
  }).catch(() => {}); // initSearch reports provider errors through the standard notification.
}
