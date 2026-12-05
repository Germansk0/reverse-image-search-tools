import {targetEnv} from 'utils/config';
import {supportsAiSignInRecovery} from 'utils/aiProviders';

const message = 'Verify previously enabled AI engines on their next activation';
const revision = '20261205000001_verify_ai_activation';

async function upgrade() {
  const changes = {storageVersion: revision};
  if (targetEnv === 'chrome') {
    const {engines, disabledEngines} = await browser.storage.local.get(['engines', 'disabledEngines']);
    changes.disabledEngines = [...new Set([...disabledEngines, ...engines.filter(supportsAiSignInRecovery)])];
  }
  return browser.storage.local.set(changes);
}

export {message, revision, upgrade};
