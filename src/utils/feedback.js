export const feedbackUrl =
  'https://reverse-image-search-tools.tilda.ws/feedback';
export const reviewUrl =
  'https://chromewebstore.google.com/detail/reverse-image-search-tool/hccicgceahocikgncfihpmkjamfpacpg/reviews';
export const feedbackStorageKey = 'feedbackPromptState';

const day = 24 * 60 * 60 * 1000;

function initialState() {
  return {
    searchCount: 0,
    firstSearchAt: 0,
    firstSearchDay: '',
    usedOnMultipleDays: false,
    submissionIds: [],
    impressionCount: 0,
    lastPromptAt: 0,
    dismissed: false
  };
}

export function isFeedbackEligible(state, now = Date.now()) {
  return Boolean(
    state &&
    !state.dismissed &&
    state.searchCount >= 5 &&
    state.usedOnMultipleDays &&
    state.firstSearchAt > 0 &&
    now - state.firstSearchAt >= 7 * day &&
    state.impressionCount < 2 &&
    (!state.lastPromptAt || now - state.lastPromptAt >= 30 * day)
  );
}

// Only the background worker owns mutations. Serializing the read/write pair
// prevents simultaneous panels from claiming the same invitation.
export function createFeedbackController({storage, openTab, now = Date.now}) {
  let pending = Promise.resolve();

  function serialize(action) {
    const result = pending.then(action);
    pending = result.catch(() => {});
    return result;
  }

  async function readState() {
    const stored = (await storage.get(feedbackStorageKey))[feedbackStorageKey];
    return {...initialState(), ...stored};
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
          state.impressionCount >= 2 ||
          (state.searchCount >= 5 && state.usedOnMultipleDays) ||
          state.submissionIds.includes(submissionId)
        )
          return;

        const timestamp = now();
        const date = new Date(timestamp);
        const localDay = `${date.getFullYear()}-${date.getMonth() + 1}-${date.getDate()}`;
        if (!state.firstSearchAt) {
          state.firstSearchAt = timestamp;
          state.firstSearchDay = localDay;
        }
        state.usedOnMultipleDays ||= localDay !== state.firstSearchDay;
        state.searchCount = Math.min(5, state.searchCount + 1);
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
        state.lastPromptAt = now();
        await saveState(state);
        return true;
      });
    },

    dismiss(permanent) {
      return serialize(async () => {
        if (permanent) {
          const state = await readState();
          state.dismissed = true;
          await saveState(state);
        }
        return true;
      });
    },

    rate(score) {
      return serialize(async () => {
        if (!Number.isInteger(score) || score < 1 || score > 5) return false;
        const previous = await readState().catch(() => null);
        if (previous?.dismissed) return true;
        await openTab({url: score >= 4 ? reviewUrl : feedbackUrl});
        // Opening succeeded. A storage failure must not invite a second click
        // that would open the destination twice.
        try {
          const state = previous || (await readState());
          state.dismissed = true;
          await saveState(state);
        } catch {
          // The current panel still closes its invitation.
        }
        return true;
      });
    }
  };
}
