<template>
  <dialog
    v-if="visible"
    ref="dialog"
    class="feedback-card"
    aria-labelledby="feedback-question"
    @cancel.prevent="dismiss"
    @paste.stop.prevent
    @dragover.prevent
    @drop.prevent
  >
    <header class="feedback-heading">
      <h2 id="feedback-question" tabindex="-1" autofocus>{{ getText('feedback_question') }}</h2>
      <button
        class="ui-button ui-quiet ui-icon-button feedback-close"
        type="button"
        :aria-label="getText('feedback_dismiss')"
        @click="dismiss"
      >
        <svg viewBox="0 0 24 24" aria-hidden="true" focusable="false">
          <path d="m7 7 10 10M17 7 7 17" />
        </svg>
      </button>
    </header>
    <div
      ref="stars"
      class="feedback-stars"
      role="group"
      :aria-busy="busy || undefined"
      :aria-label="getText('feedback_question')"
      @mouseleave="hoveredScore = 0"
    >
      <button
        v-for="score in 5"
        :key="score"
        type="button"
        class="ui-button ui-quiet feedback-star"
        :class="{'is-highlighted': score <= previewScore}"
        :aria-label="
          getText(
            score === 1 ? 'feedback_oneStar' : 'feedback_stars',
            String(score)
          )
        "
        :disabled="busy"
        @mouseenter="hoveredScore = score"
        @focus="focusedScore = score"
        @blur="focusedScore = 0"
        @click="rate(score)"
        @keydown="onStarKeydown($event, score)"
      >
        <svg viewBox="0 0 24 24" aria-hidden="true" focusable="false">
          <path
            d="m12 3 2.78 5.63L21 9.54l-4.5 4.39 1.06 6.2L12 17.2l-5.56 2.93 1.06-6.2L3 9.54l6.22-.91Z"
          />
        </svg>
      </button>
    </div>
    <span v-if="busy" class="feedback-spinner" aria-hidden="true"></span>
    <p
      v-if="busy || error"
      class="feedback-status"
      :class="{'visually-hidden': !error}"
      role="status"
    >
      {{ getText(error || 'feedback_opening') }}
    </p>
  </dialog>
</template>

<script>
import {getText} from 'utils/uiLocale';
import {feedbackStorageKey, isFeedbackEligible} from 'utils/feedback';

export default {
  props: {preview: Boolean},
  emits: ['dismissed'],
  data() {
    return {
      visible: false,
      busy: false,
      hoveredScore: 0,
      focusedScore: 0,
      pendingScore: 0,
      error: '',
      disposed: false
    };
  },

  computed: {
    previewScore() {
      return this.pendingScore || this.hoveredScore || this.focusedScore;
    }
  },

  methods: {
    getText,

    onStarKeydown(event, score) {
      if (event.altKey || event.ctrlKey || event.metaKey) return;
      const step = document.documentElement.dir === 'rtl' ? -1 : 1;
      const nextScore = {
        ArrowLeft: score - step,
        ArrowRight: score + step,
        Home: 1,
        End: 5
      }[event.key];
      if (nextScore === undefined) return;
      event.preventDefault();
      this.$refs.stars.children[
        Math.max(1, Math.min(5, nextScore)) - 1
      ]?.focus();
    },

    async claimWhenVisible() {
      if (this.disposed || this.visible || document.visibilityState !== 'visible') return;
      const claimed = await browser.runtime.sendMessage({id: 'feedbackPromptClaim'}).catch(() => false);
      if (!claimed || this.disposed) return;
      await this.showDialog();
    },

    async showDialog() {
      this.visible = true;
      await this.$nextTick();
      this.$refs.dialog?.showModal();
    },

    onStorageChange(changes, area) {
      const state = changes[feedbackStorageKey]?.newValue;
      if (area !== 'local' || !state) return;
      if (state.dismissed && this.visible && !this.busy) this.close();
      else if (isFeedbackEligible(state)) this.claimWhenVisible();
    },

    async rate(score) {
      if (this.busy) return;
      this.pendingScore = score;
      this.busy = true;
      this.error = '';
      try {
        const opened = await browser.runtime.sendMessage({
          id: 'feedbackRate',
          score,
          preview: this.preview
        });
        if (!this.visible) return;
        if (this.preview && opened === 'openFailed') {
          this.error = 'feedback_openError';
          return;
        }
        if (!opened) throw new Error('Rating choice was not saved');
        this.close(opened === 'openFailed' ? score : undefined);
      } catch {
        this.error = this.preview ? 'feedback_openError' : 'feedback_saveError';
      } finally {
        this.busy = false;
        this.pendingScore = 0;
        if (this.error) this.$nextTick(() => this.$refs.stars?.children[score - 1]?.focus());
      }
    },

    close(failedScore) {
      this.$refs.dialog?.close();
      this.visible = false;
      this.$emit('dismissed', failedScore);
    },

    dismiss() {
      if (!this.preview) browser.runtime.sendMessage({id: 'feedbackDismiss'}).catch(() => {});
      this.close();
    }
  },

  mounted() {
    if (this.preview) {
      this.showDialog();
      return;
    }
    document.addEventListener('visibilitychange', this.claimWhenVisible);
    browser.storage.onChanged.addListener(this.onStorageChange);
    this.claimWhenVisible();
  },

  beforeUnmount() {
    this.disposed = true;
    browser.storage.onChanged.removeListener(this.onStorageChange);
    document.removeEventListener('visibilitychange', this.claimWhenVisible);
  }
};
</script>

<style scoped>
.feedback-card {
  box-sizing: border-box;
  position: fixed;
  inset: 0;
  margin: auto;
  width: min(320px, calc(100% - 24px));
  max-width: none;
  max-height: calc(100dvh - 24px);
  overflow: auto;
  padding: 16px 12px;
  font-family: var(--ui-font);
  border: 1px solid var(--ui-border);
  border-radius: var(--ui-surface-radius);
  background: var(--ui-surface);
  color: var(--ui-text);
  overflow-wrap: anywhere;
}
.feedback-card::backdrop {
  background: rgb(0 0 0 / 54%);
}
.feedback-heading {
  display: grid;
  grid-template-columns: var(--ui-control-height) minmax(0, 1fr) var(--ui-control-height);
  align-items: center;
}
.feedback-heading h2 {
  grid-column: 2;
  min-width: 0;
  margin: 0;
  text-align: center;
  font-size: 14px;
  font-weight: 600;
  line-height: 1.4;
}
.feedback-heading h2:focus {
  outline: none;
}
.feedback-close {
  grid-column: 3;
  color: var(--ui-muted);
}
.feedback-close svg {
  fill: none;
  stroke: currentColor;
  stroke-width: 1.8;
  stroke-linecap: round;
}
.feedback-stars {
  display: grid;
  grid-template-columns: repeat(5, minmax(0, 1fr));
  width: min(100%, 220px);
  margin-top: 4px;
  margin-inline: auto;
}
.feedback-star {
  min-width: 0;
  min-height: 44px;
  padding: 0;
  color: var(--ui-muted);
}
.feedback-star svg {
  width: 24px;
  height: 24px;
  fill: none;
  stroke: currentColor;
  stroke-width: 1.6;
  stroke-linecap: round;
  stroke-linejoin: round;
}
.feedback-star.is-highlighted {
  color: var(--ui-accent);
}
.feedback-star.is-highlighted svg {
  fill: currentColor;
}
.feedback-spinner {
  position: absolute;
  inset-block-end: 4px;
  inset-inline-start: calc(50% - 6px);
  width: 12px;
  height: 12px;
  border: 2px solid var(--ui-border);
  border-top-color: var(--ui-accent);
  border-radius: 50%;
  animation: feedback-spin 700ms linear infinite;
}
.feedback-status {
  margin: 8px 0 0;
  color: var(--ui-notice);
  font-size: 12px;
  line-height: 1.4;
}
@keyframes feedback-spin {
  to {
    transform: rotate(360deg);
  }
}
@media (prefers-reduced-motion: reduce) {
  .feedback-spinner {
    animation: none;
  }
}
@media (forced-colors: active) {
  .feedback-card {
    border-color: CanvasText;
  }
  .feedback-star,
  .feedback-close {
    color: ButtonText;
  }
  .feedback-star.is-highlighted {
    color: Highlight;
  }
  .feedback-spinner {
    border-color: CanvasText;
    border-top-color: Highlight;
  }
}
</style>
