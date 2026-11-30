<template>
  <section
    v-if="candidate"
    ref="card"
    class="feedback-card"
    :class="{'feedback-pending': !visible}"
    :inert="!visible || undefined"
    :aria-hidden="!visible || undefined"
    aria-labelledby="feedback-question"
    @keydown.esc.stop.prevent="dismiss"
  >
    <header class="feedback-heading">
      <h2 id="feedback-question">{{ getText('feedback_question') }}</h2>
      <button
        ref="closeButton"
        class="ui-button ui-quiet ui-icon-button feedback-close"
        type="button"
        :disabled="busy"
        :aria-label="getText('feedback_dismiss')"
        @click="dismiss"
      >
        <span v-if="busy" class="feedback-spinner" aria-hidden="true"></span>
        <svg v-else viewBox="0 0 24 24" aria-hidden="true" focusable="false">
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
    <p
      v-if="busy || error"
      class="feedback-status"
      :class="{'visually-hidden': !error}"
      role="status"
    >
      {{
        error || getText(pendingScore ? 'feedback_opening' : 'feedback_saving')
      }}
    </p>
  </section>
</template>

<script>
import {getText} from 'utils/common';

export default {
  emits: ['dismissed'],
  data() {
    return {
      candidate: false,
      visible: false,
      busy: false,
      hoveredScore: 0,
      focusedScore: 0,
      pendingScore: 0,
      error: '',
      observer: null,
      claiming: false,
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
      if (
        this.disposed ||
        this.visible ||
        this.claiming ||
        document.visibilityState !== 'visible'
      )
        return;
      const card = this.$refs.card;
      const bounds = card?.getBoundingClientRect();
      if (!bounds) return;
      const viewport = card.closest('main').getBoundingClientRect();
      const visibleTop = Math.max(0, viewport.top, bounds.top);
      const visibleBottom = Math.min(
        window.innerHeight,
        viewport.bottom,
        bounds.bottom
      );
      if (visibleBottom - visibleTop < bounds.height * 0.75) return;

      this.claiming = true;
      try {
        const claimed = await browser.runtime.sendMessage({
          id: 'feedbackPromptClaim'
        });
        if (this.disposed) return;
        this.visible = claimed === true;
        this.candidate = this.visible;
      } catch {
        this.candidate = false;
      } finally {
        this.observer?.disconnect();
        document.removeEventListener('visibilitychange', this.claimWhenVisible);
      }
    },

    async rate(score) {
      if (this.busy) return;
      this.pendingScore = score;
      this.busy = true;
      this.error = '';
      try {
        const opened = await browser.runtime.sendMessage({
          id: 'feedbackRate',
          score
        });
        if (!opened) throw new Error('Destination unavailable');
        this.candidate = false;
      } catch {
        this.error = getText('feedback_openError');
      } finally {
        this.busy = false;
        this.pendingScore = 0;
        if (this.error)
          this.$nextTick(() => {
            if (!this.disposed && document.activeElement === document.body) {
              this.$refs.stars?.children[score - 1]?.focus();
            }
          });
      }
    },

    async dismiss() {
      if (this.busy) return;
      this.busy = true;
      this.error = '';
      try {
        const saved = await browser.runtime.sendMessage({
          id: 'feedbackDismiss',
          permanent: false
        });
        if (!saved) throw new Error('Dismissal unavailable');
        this.candidate = false;
        this.$emit('dismissed');
      } catch {
        this.error = getText('feedback_saveError');
      } finally {
        this.busy = false;
        if (this.error)
          this.$nextTick(() => {
            if (!this.disposed && document.activeElement === document.body) {
              this.$refs.closeButton?.focus();
            }
          });
      }
    }
  },

  async mounted() {
    try {
      const eligible = await browser.runtime.sendMessage({
        id: 'feedbackPromptStatus'
      });
      if (this.disposed || !eligible) return;
      this.candidate = true;
      await this.$nextTick();
      if (this.disposed) return;
      this.observer = new IntersectionObserver(this.claimWhenVisible, {
        threshold: 0.75
      });
      this.observer.observe(this.$refs.card);
      document.addEventListener('visibilitychange', this.claimWhenVisible);
    } catch {
      this.candidate = false;
    }
  },

  beforeUnmount() {
    this.disposed = true;
    this.observer?.disconnect();
    document.removeEventListener('visibilitychange', this.claimWhenVisible);
  }
};
</script>

<style scoped>
.feedback-card {
  min-width: 0;
  padding: 12px;
  border: 1px solid var(--ui-border);
  border-radius: var(--ui-surface-radius);
  background: var(--ui-surface);
  color: var(--ui-text);
  overflow-wrap: anywhere;
}
.feedback-pending {
  visibility: hidden;
}
.feedback-heading {
  display: grid;
  grid-template-columns: var(--ui-control-height) minmax(0, 1fr) var(
      --ui-control-height
    );
  align-items: center;
  gap: 8px;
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
  width: min(100%, 180px);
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
  width: 14px;
  height: 14px;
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
