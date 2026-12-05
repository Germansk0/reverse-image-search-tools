export const aiChatUrls = {
  chatgpt: 'https://chatgpt.com/',
  gemini: 'https://gemini.google.com/app',
  claude: 'https://claude.ai/new',
  perplexity: 'https://www.perplexity.ai/'
};

export function isAiChatEngine(engine) {
  return Object.hasOwn(aiChatUrls, engine);
}

export function isAiChatDestination(engine, address) {
  if (!isAiChatEngine(engine) || !address) return false;

  const url = new URL(address);
  return url.origin + url.pathname === aiChatUrls[engine];
}

export function supportsAiSignInRecovery(engine) {
  return ['claude', 'gemini', 'perplexity'].includes(engine);
}

export function isAiSignInPage(engine, address) {
  if (!supportsAiSignInRecovery(engine) || !address) return false;
  const {origin, pathname} = new URL(address);
  if (engine === 'gemini' && origin === 'https://accounts.google.com') {
    return /^\/(?:ServiceLogin|(?:v3\/)?signin)(?:\/|$)/i.test(pathname);
  }
  return (
    origin === new URL(aiChatUrls[engine]).origin &&
    /^\/(?:login|sign-in|signin)\/?$/.test(pathname)
  );
}
