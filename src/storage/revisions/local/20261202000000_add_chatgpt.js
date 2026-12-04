import {targetEnv} from 'utils/config';

const message = 'Add ChatGPT as an optional image search engine';
const revision = '20261202000000_add_chatgpt';

async function upgrade() {
  const changes = {storageVersion: revision};
  if (targetEnv === 'chrome') {
    const {engines, disabledEngines} = await browser.storage.local.get([
      'engines',
      'disabledEngines'
    ]);
    if (!engines.includes('chatgpt')) {
      changes.engines = [...engines, 'chatgpt'];
      changes.disabledEngines = [...new Set([...disabledEngines, 'chatgpt'])];
    }
  }
  return browser.storage.local.set(changes);
}

export {message, revision, upgrade};
