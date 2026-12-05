export const feedbackUrl =
  'https://reverse-image-search-tools.tilda.ws/feedback';
export const reviewUrl =
  'https://chromewebstore.google.com/detail/reverse-image-search-tool/hccicgceahocikgncfihpmkjamfpacpg/reviews';
export const feedbackStorageKey = 'feedbackPromptState';

const firstSearches = 3;
const reminderSearches = 5;
const reminderDelay = 7 * 24 * 60 * 60 * 1000;
const maxImpressions = 3;

export function reportSearchHandoff(submissionId) {
  if (submissionId) browser.runtime.sendMessage({id: 'searchHandoffComplete', submissionId}).catch(() => {});
}

export function isFeedbackEligible(state, now = Date.now()) {
  if (state.dismissed || state.impressionCount >= maxImpressions) return false;
  if (!state.impressionCount) return state.successfulSearches >= firstSearches;
  return state.successfulSearches >= reminderSearches && now - state.lastPromptAt >= reminderDelay;
}

// Only the background worker owns mutations. Serializing the read/write pair
// prevents simultaneous panels from claiming the same invitation.
export function createFeedbackController({storage, openTab, reportRating, now = Date.now}) {
  let pending = Promise.resolve();

  function serialize(action) {
    const result = pending.then(action);
    pending = result.catch(() => {});
    return result;
  }

  async function readState() {
    const stored = (await storage.get(feedbackStorageKey))[feedbackStorageKey];
    // Older searchCount values included failed attempts. Keep previous choices
    // and impressions, and start the successful-search count at zero on upgrade.
    const {successfulSearches = 0, submissionIds = [], impressionCount = 0,
      lastPromptAt = 0, dismissed = false} = stored || {};
    return {successfulSearches, submissionIds, impressionCount, lastPromptAt, dismissed};
  }

  function saveState(state) {
    return storage.set({[feedbackStorageKey]: state});
  }

  return {
    recordSearch(submissionId) {
      return serialize(async () => {
        const state = await readState();
        if (
          state.dismissed ||
          state.impressionCount >= maxImpressions ||
          state.submissionIds.includes(submissionId)
        ) return;
        state.successfulSearches += 1;
        state.submissionIds = [...state.submissionIds.slice(-49), submissionId];
        await saveState(state);
      });
    },

    status() {
      return serialize(async () =>
        isFeedbackEligible(await readState(), now())
      );
    },

    claim() {
      return serialize(async () => {
        const state = await readState();
        if (!isFeedbackEligible(state, now())) return false;
        state.impressionCount += 1;
        state.successfulSearches = 0;
        state.lastPromptAt = now();
        await saveState(state);
        return true;
      });
    },

    dismiss() {
      return serialize(async () => {
        const state = await readState();
        if (!state.dismissed && state.impressionCount && state.impressionCount < maxImpressions) {
          state.successfulSearches = 0;
          state.lastPromptAt = now();
          await saveState(state);
        }
      });
    },

    rate(score, {preview = false} = {}) {
      return serialize(async () => {
        if (!Number.isInteger(score) || score < 1 || score > 5) return false;
        if (!preview) {
          const state = await readState();
          if (state.dismissed) return true;
          state.dismissed = true;
          await saveState(state);
        }
        reportRating?.(score, {preview});
        try {
          await openTab({url: score >= 4 ? reviewUrl : feedbackUrl});
        } catch {
          return 'openFailed';
        }
        return true;
      });
    }
  };
}
