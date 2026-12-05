// Only account controls identify a signed-in page. Guests can also see a composer.
const perplexitySignIn = '[data-sidebar-session-row] > button:not([aria-label]):has(use[*|href="#pplx-icon-user-circle"]), button[data-testid="sign-in-button"]';
const geminiSignIn = '[data-test-id="sign-in-button"], a[href^="https://accounts.google.com/ServiceLogin"]';
export const accountControls = {
  claude: {
    account: '[data-testid="user-menu-button"], [data-testid="user-menu-trigger"], [data-testid="account-menu-button"]',
    guest: 'button#google, button#apple, [data-testid="login-with-google"], [data-testid="login-with-apple"]'
  },
  gemini: {
    account: 'a[href^="https://accounts.google.com/SignOutOptions"], [data-test-id="google-account-button"], [aria-label^="Google Account:" i]',
    guest: '[data-test-id="sign-out-banner"], ' + geminiSignIn,
    signInButton: geminiSignIn
  },
  perplexity: {
    account: 'button[aria-label="Profile avatar" i], [data-sidebar-session-row] :is([aria-label="Profile avatar" i], img[alt="Profile avatar" i])',
    guest: perplexitySignIn,
    signInButton: perplexitySignIn
  }
};

// Also injected by Settings. Keep the check self-contained and return only state.
export function checkAiAccount(origin, controls, openSignIn = false) {
  if (location.origin !== origin || window !== window.top) return 'unknown';
  const visible = selector => Array.from(document.querySelectorAll(selector)).find(
    node => node.checkVisibility({visibilityProperty: true})
  );
  if (/^\/(?:login|sign-in|signin)\/?$/.test(location.pathname) ||
      visible('[role="dialog"] input[type="email"], [data-testid="login-modal"]')) {
    return 'guest';
  }
  if (visible(controls.guest)) {
    const signInButton = openSignIn && controls.signInButton && visible(controls.signInButton);
    if (signInButton) {
      signInButton.click();
      return 'signInOpened';
    }
    return 'guest';
  }
  return visible(controls.account) ? 'member' : 'unknown';
}
