import {targetEnv} from 'utils/config';

const message =
  'Add Gemini, Claude, and Perplexity as optional image search engines';
const revision = '20261205000000_add_ai_chat_engines';
const newEngines = ['gemini', 'claude', 'perplexity'];

async function upgrade() {
  const changes = {storageVersion: revision};
  if (targetEnv === 'chrome') {
    const {engines, disabledEngines} = await browser.storage.local.get([
      'engines',
      'disabledEngines'
    ]);
    const missing = newEngines.filter(engine => !engines.includes(engine));
    if (missing.length) {
      changes.engines = [...engines, ...missing];
      changes.disabledEngines = [...new Set([...disabledEngines, ...missing])];
    }
  }
  return browser.storage.local.set(changes);
}

export {message, revision, upgrade};
