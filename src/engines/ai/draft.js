import {sleep} from 'utils/common';
import {EngineError} from 'utils/engines';

const removeFile =
  'button[aria-label="Remove file" i], button[aria-label="Remove image" i], button[aria-label="Remove attachment" i], button[data-testid="remove-attachment"], button[data-testid="remove-file"]';

export function singleDraftAttachment(composer, previews) {
  const matches = Array.from(composer.querySelectorAll(previews)).filter(node =>
    node.checkVisibility({visibilityProperty: true})
  );
  // A file card and its nested thumbnail represent the same attachment.
  const cards = matches.filter(
    node => !matches.some(other => other !== node && other.contains(node))
  );
  if (cards.length > 1)
    throw new EngineError('error_engine', {stage: 'upload'});
  return cards[0];
}

export async function clearDraftAttachments(
  composer,
  previews,
  removeButton,
  checkComposer
) {
  const controls = [removeFile, removeButton].filter(Boolean).join(',');
  const visible = node => node.checkVisibility({visibilityProperty: true});
  const deadline = Date.now() + 10000;
  let lastButton;
  let lastCount;
  do {
    checkComposer();
    const buttons = Array.from(composer.querySelectorAll(controls)).filter(
      visible
    );
    if (
      !buttons.length &&
      !Array.from(composer.querySelectorAll(previews)).some(visible)
    )
      return;
    const button = buttons.find(
      node => !node.matches(':disabled, [aria-disabled="true"]')
    );
    if (button && (button !== lastButton || buttons.length !== lastCount)) {
      // Let the provider update its draft model before removing the next file.
      lastButton = button;
      lastCount = buttons.length;
      button.click();
    }
    await sleep(100);
  } while (Date.now() < deadline);
  throw new EngineError('error_engine', {stage: 'upload'});
}
