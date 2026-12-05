<template>
  <vn-app v-show="dataLoaded" :class="`theme-${theme}`">
    <main v-show="!selectorOpen" class="sidebar-prototype" :aria-label="getText('extensionName')" @dragover.prevent="onSidebarDragOver" @dragleave="onSidebarDragLeave" @drop.prevent="onSidebarDrop" @keydown.esc="onCaptureEscape">
      <header class="panel-header">
        <div class="panel-heading">
          <h1 :class="{'source-heading': hasSource}" :title="hasSource ? panelTitle : undefined">{{ panelTitle }}</h1>
          <p v-if="hasSource" :class="sourceStatusClass" role="status">{{ sourceStatus }}</p>
        </div>
        <button v-if="panelCapture" ref="captureCancelButton" type="button" class="ui-button ui-quiet" @click="cancelPanelCapture()">{{ getText('buttonLabel_cancel') }}</button>
        <button v-else-if="hasSource" ref="newSearchButton" type="button" class="ui-button new-search-button" :class="searchComplete ? 'ui-primary' : 'ui-quiet'" :disabled="processing" @click="clearCurrentSource">{{ getText('panel_newSearch') }}</button>
        <button v-else type="button" class="ui-button ui-quiet ui-icon-button sidebar-settings" @click="showOptions" :aria-label="getText('ui_settings')" :title="getText('ui_settings')">
          <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" aria-hidden="true"><path d="M4 7h9m4 0h3M4 17h3m4 0h9"/><circle cx="15" cy="7" r="2"/><circle cx="9" cy="17" r="2"/></svg>
        </button>
      </header>

      <input ref="browseInput" type="file" accept="image/*" multiple class="sidebar-file" @change="onBrowseInputChange" />
      <section v-if="panelCapture" class="capture-step" :aria-label="getText('panel_pageCapture')">
        <p role="status">{{ captureStatus }}</p>
      </section>
      <section v-show="!hasSource && !panelCapture" class="source-editor" :class="{'is-dragging': isDragging}" :aria-label="getText('panel_chooseImage')">
        <div class="source-shortcuts">
          <button ref="chooseImageButton" type="button" class="ui-button" :disabled="processing" aria-describedby="drop-hint" @click="onBrowseButtonClick">{{ getText('panel_chooseFile') }}</button>
          <button v-if="pasteEnabled" ref="pasteButton" type="button" class="ui-button" :disabled="processing" :aria-label="getText('panel_pasteLabel')" @click="onPasteButtonClick">{{ getText('buttonLabel_paste') }}</button>
          <button v-if="captureEnabled" ref="captureSourceButton" type="button" class="ui-button" :disabled="processing" @click="startPanelCapture">{{ getText('panel_captureArea') }}</button>
        </div>
        <p id="drop-hint" class="sidebar-privacy">{{ getText('panel_dropHint') }}</p>

        <p v-if="!hasSource" :class="sourceStatusClass" role="status">{{ sourceStatus }}</p>

        <form class="image-link-form" @submit.prevent="submitImageUrl">
          <label for="sidebar-image-url">{{ getText('panel_imageLink') }}</label>
          <div class="image-link-entry">
            <input id="sidebar-image-url" ref="imageUrlInput" v-model="urlDraft" class="ui-input" :readonly="processing" :aria-invalid="urlDraftError ? 'true' : undefined" type="text" inputmode="url" placeholder="https://…" autocomplete="off" spellcheck="false" :aria-describedby="hasNewLinkDraft ? 'link-hint' : undefined" @blur="linkValidationRequested = Boolean(urlDraft.trim())" />
            <button v-if="hasNewLinkDraft" type="submit" class="ui-button link-submit" :disabled="processing">{{ getText('panel_previewLink') }}</button>
          </div>
          <p v-if="urlDraftError" id="link-hint" class="selection-notice" role="status">{{ urlDraftError }}</p>
          <p v-else-if="hasNewLinkDraft" id="link-hint" class="sidebar-privacy">{{ getText('panel_linkPrivacy') }}</p>
        </form>
      </section>

      <section v-show="hasSource" class="sidebar-source" :aria-label="getText('panel_selectedImage')">
        <div class="preview-frame" :class="{'is-dragging': isDragging}">
          <template v-if="filesActive">
            <img v-show="!previewImages[previewIndex].previewFailed" :key="previewImages[previewIndex].objectUrl" class="preview-image" :src="previewImages[previewIndex].objectUrl" :data-preview-src="previewImages[previewIndex].objectUrl" :alt="getText('panel_filePreview', previewImages[previewIndex].image.name)" @error="onFilePreviewError" />
            <p v-if="previewImages[previewIndex].previewFailed" class="preview-message" role="status">{{ getText('panel_filePreviewUnavailable') }}</p>
          </template>
          <template v-else-if="linkActive">
            <img v-if="urlPreviewSrc" v-show="urlPreviewState === 'ready'" :key="urlPreviewSrc" class="preview-image url-preview-image" :src="urlPreviewSrc" :data-preview-src="urlPreviewSrc" :alt="getText('panel_urlPreview')" referrerpolicy="no-referrer" @load="onUrlPreviewResult($event, 'ready')" @error="onUrlPreviewResult($event, 'unavailable')" />
            <p v-if="urlPreviewState === 'loading'" class="preview-message" role="status">{{ getText('panel_loadingPreview') }}</p>
            <p v-else-if="urlPreviewState === 'unavailable'" class="preview-message" role="status">{{ getText('panel_linkPreviewUnavailable') }}</p>
          </template>
        </div>
        <div v-if="filesActive && previewImages.length > 1" class="preview-thumbnails" role="group" :aria-label="getText('panel_imagePreviews')">
          <button v-for="(item, index) in previewImages" :key="item.objectUrl" type="button" class="ui-button preview-thumbnail" :aria-label="item.image.name" :title="item.image.name" :aria-pressed="previewIndex === index" @click="previewIndex = index">
            <img v-if="!item.previewFailed" :src="item.objectUrl" :data-preview-src="item.objectUrl" alt="" decoding="async" draggable="false" @error="onFilePreviewError" />
            <span v-else>{{ item.image.name }}</span>
          </button>
        </div>
      </section>

      <p v-if="settingsError" class="selection-notice" role="status">{{ getText('panel_openSettingsFailed') }}</p>
      <div v-show="hasSource" class="sidebar-controls">
        <button v-if="engines.length" id="engine-selector-button" ref="selectorButton" type="button" class="ui-button engine-selector-button" :class="{'ui-primary recovery-button': !searchableEngines.length && !uploadInstead}" :disabled="processing" aria-haspopup="dialog"
          :aria-label="selectedEngines.length ? `${getText('optionSectionTitle_engines')} ${engineSummary.allNames}` : undefined" @click="openSelector">
          <span v-if="!selectedEngines.length">{{ getText('panel_chooseEngines') }}</span>
          <span v-else class="engine-summary" :title="engineSummary.allNames">
            <span>{{ getText('optionSectionTitle_engines') }}</span>
            <strong class="engine-summary-names">{{ engineSummary.names }}</strong>
            <strong v-if="engineSummary.extra">+{{ engineSummary.extra }}</strong>
          </span>
          <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true"><path d="m9 6 6 6-6 6"/></svg>
        </button>
        <button v-else ref="enableEnginesButton" type="button" class="ui-button ui-primary recovery-button" @click="showOptions">{{ getText('panel_enableEngines') }}</button>
        <p v-if="selectionSaveFailed" class="selection-save-error" role="status">{{ getText('panel_selectionNotSaved') }} <button type="button" class="ui-button ui-link" @click="retrySelection">{{ getText('ui_retry') }}</button></p>
        <p v-if="unavailableUrlEngines.length" id="engine-compatibility" class="engine-compatibility" role="status">{{ getText(unavailableUrlEngines.length === 1 ? 'panel_requiresUpload' : 'panel_requireUpload', unavailableUrlLabel) }}</p>
        <button v-if="uploadInstead" ref="uploadInsteadButton" type="button" class="ui-button ui-primary recovery-button" :disabled="processing" aria-describedby="engine-compatibility" @click="onBrowseButtonClick">{{ getText('optionValue_searchModeAction_browse') }}</button>
      </div>
      <p :class="aiRetryConfirmation ? 'search-feedback' : 'visually-hidden'" role="status">{{ aiRetryConfirmation || aiRecoveryAnnouncement }}</p>
      <section v-if="aiRecoveryRows.length" ref="aiRecovery" class="ai-recovery"
        :aria-labelledby="aiSignInHeading ? 'ai-recovery-title' : undefined"
        :aria-label="aiSignInHeading ? undefined : getText('buttonLabel_search')">
        <h2 v-if="aiSignInHeading" id="ai-recovery-title">{{ aiSignInHeading }}</h2>
        <ul>
          <li v-for="row in aiRecoveryRows" :key="row.engine">
            <span>{{ getText(`engineName_${row.engine}`) }}</span>
            <button type="button" class="ui-button ui-link" :data-engine="row.engine"
              :aria-label="getAiRecoveryLabel(row)" :aria-disabled="row.opening || Boolean(row.retrying)"
              :aria-describedby="row.error === 'error_engineVerification' ? `ai-search-error-${row.engine}` : showAiSignInHint(row) ? 'ai-recovery-hint' : undefined"
              @click="onAiRecoveryClick(row)">
              {{ row.retrying ? getText('status_searchingImages') : canRetryAiSearch(row) ? getText('ui_retry') : getText('panel_aiOpenButton') }}
            </button>
          </li>
        </ul>
        <p v-if="aiRecoveryRows.some(showAiSignInHint)" id="ai-recovery-hint" class="sidebar-privacy">
          {{ getText('panel_aiSignInHint', getText('ui_retry')) }}
        </p>
      </section>
      <ul v-if="aiSearchErrors.length" class="ai-search-errors" role="status">
        <li v-for="row in aiSearchErrors" :id="`ai-search-error-${row.engine}`" :key="row.engine">{{ getAiSearchError(row) }}</li>
      </ul>
      <section v-if="hasSource && (searchableEngines.length || searchFeedback)" class="search-controls" :aria-label="getText('buttonLabel_search')">
        <button v-if="!bulkConfirmOpen && searchableEngines.length && !searchComplete" ref="searchButton" type="button" class="ui-button ui-primary sidebar-all" :disabled="!sidebarReady" aria-describedby="sidebar-privacy" @click="onEngineClick">
            <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" aria-hidden="true"><circle cx="10.5" cy="10.5" r="5.5"/><path d="m15 15 4.5 4.5"/></svg>
            {{ searchButtonLabel }}
        </button>
        <div v-if="bulkConfirmOpen" class="bulk-confirm" role="group" aria-labelledby="bulk-confirm-title" @keydown.esc.stop.prevent="cancelBulkSearch">
          <p id="bulk-confirm-title" role="status">{{ getText('panel_confirmTabs', String(maxSearchTabs)) }}</p>
          <div><button type="button" class="ui-button ui-quiet" @click="cancelBulkSearch">{{ getText('buttonLabel_cancel') }}</button><button ref="confirmBulkButton" type="button" class="ui-button ui-primary" @click="startSearch">{{ getText('panel_openTabs') }}</button></div>
        </div>
        <p v-if="searchFeedbackIsError || (!aiSearch?.showedRecovery && !aiSearchErrors.length)" class="search-feedback" :class="{'is-error': searchFeedbackIsError, 'visually-hidden': !searchFeedback}" role="status">{{ searchFeedbackText || (searchInProgress ? getText('status_searchingImages') : '') }}</p>
        <a v-if="$env.isChrome && searchFeedbackIsError" class="ui-button ui-link report-problem" :href="feedbackUrl" target="_blank" rel="noopener noreferrer">{{ getText('feedback_reportProblem') }}</a>
        <p v-if="searchableEngines.length && !searchComplete && !bulkConfirmOpen" id="sidebar-privacy" class="sidebar-privacy">
          <span v-if="maxSearchTabs > 1">{{ getText('panel_upToTabs', String(maxSearchTabs)) }} · </span>{{ getText('panel_searchPrivacy') }}
        </p>
      </section>
      <footer v-if="$env.isChrome && !panelCapture && !(hasSource && searchFeedbackIsError)" class="panel-feedback-footer">
        <a ref="feedbackLink" class="ui-button ui-link" :href="ratingPageUnavailable >= 4 ? reviewUrl : feedbackUrl" target="_blank" rel="noopener noreferrer">{{ getText(ratingPageUnavailable >= 4 ? 'feedback_writeReview' : 'feedback_sendFeedback') }}</a>
      </footer>
    </main>
    <feedback-prompt v-if="$env.isChrome && (feedbackPromptReady || ratingPreview)" :key="ratingPreview" :preview="ratingPreview" @dismissed="onFeedbackDismissed" />
    <section v-if="selectorOpen" class="engine-dialog" role="dialog" aria-modal="true" aria-labelledby="engine-dialog-title" @keydown="onSelectorKeydown">
      <header class="engine-dialog-header">
        <h2 id="engine-dialog-title" class="dialog-heading">{{ getText('optionSectionTitle_engines') }}</h2>
        <button v-if="engines.length" type="button" class="ui-button ui-link manage-engines" @click="showOptions">{{ getText('panel_manageEngines') }}</button>
      </header>
      <label v-if="engineSearchVisible" for="engine-search" class="visually-hidden">{{ getText('panel_filterEnabled') }}</label>
      <input v-if="engineSearchVisible" id="engine-search" ref="engineSearch" v-model="engineQuery" class="ui-input engine-search" type="search" :placeholder="getText('panel_filterEngines')" autocomplete="off" @input="$refs.engineChoices.scrollTop = 0" />
      <p v-if="selectionSaveFailed" class="selection-save-error" role="status">{{ getText('panel_selectionNotSaved') }} <button type="button" class="ui-button ui-link" @click="retrySelection">{{ getText('ui_retry') }}</button></p>
      <p v-if="settingsError" class="selection-save-error" role="status">{{ getText('panel_openSettingsFailed') }}</p>
      <label v-if="engines.length > 1" class="engine-row select-all"><input ref="allEnginesControl" class="ui-check" type="checkbox" :checked="allSelected" :indeterminate.prop="someSelected" @change="setAllEngines($event.target.checked)" /><span>{{ getText('optionValue_searchAllEnginesContextMenu_main') }}</span><span v-if="engineQuery.trim()" class="row-count">{{ engines.length }}</span></label>
      <div ref="engineChoices" class="engine-choices" role="group" :aria-label="getText('panel_availableEngines')">
        <div v-if="!visibleEngines.length" class="engine-no-results">
          <p role="status">{{ engines.length ? getText('panel_noMatchingEngines') : getText('panel_noEngines') }}</p>
          <button v-if="engines.length" type="button" class="ui-button ui-link" @click="clearEngineFilter">{{ getText('ui_clearFilter') }}</button>
          <button v-else type="button" class="ui-button ui-link" @click="showOptions">{{ getText('ui_openSettings') }}</button>
        </div>
        <div ref="engineChoiceGrid" class="engine-choice-grid" :class="{'single-choice': visibleEngines.length === 1}">
          <label v-for="engine in visibleEngines" :key="engine" class="engine-row" :title="getText(`menuItemTitle_${engine}`)">
            <input class="ui-check" type="checkbox" :checked="selectedEngines.includes(engine)" :aria-describedby="unavailableLinkEngines.includes(engine) ? `link-requirement-${engine}` : undefined" @change="setEngineSelected(engine, $event.target.checked)" />
            <img :src="getEngineIcon(engine, {variant:theme})" alt="" @error="$event.target.hidden = true" />
            <span class="engine-label">
              <span class="engine-title">
                <span class="engine-name">{{ getText(`menuItemTitle_${engine}`) }}</span>
                <small v-if="isAiChatEngine(engine)" class="ui-beta-badge">{{ getText('ui_beta') }}</small>
              </span>
              <small v-if="unavailableLinkEngines.includes(engine)" :id="`link-requirement-${engine}`" class="engine-requirement" aria-hidden="true">{{ getText('panel_uploadOnly') }}</small>
            </span>
          </label>
        </div>
      </div>
      <button ref="selectorDone" type="button" class="ui-button ui-primary dialog-done" @click="closeSelector">{{ getText('ui_done') }}<span v-if="engineSelectionStatus"> · {{ engineSelectionStatus }}</span></button>
    </section>
  </vn-app>
</template>

<script>
import {markRaw} from 'vue';
import {App} from 'vueton';

import storage from 'storage/storage';
import {
  getEnabledEngines,
  showNotification,
  normalizeImages,
  processImages,
  validateUrl,
  showOptionsPage,
  getClipboardContent,
  getClipboardFiles,
  getEngineIcon,
  sendLargeMessage,
  getAppTheme,
  requestClipboardReadPermission
} from 'utils/app';
import {aiChatUrls, isAiChatEngine, isAiSignInPage, supportsAiSignInRecovery} from 'utils/aiProviders';
import {getText} from 'utils/uiLocale';
import {
  getActiveTab,
  getBrowserVersion,
  dataUrlToBlob
} from 'utils/common';
import {optionKeys, engines as engineDefinitions} from 'utils/data';
import {releaseBuild} from 'utils/config';
import {releaseEngines} from 'utils/releaseEngines';
import {resolveSelection, selectionForSave} from './engineSelection';
import {consumeSelectedFiles} from './fileInput';
import {createUrlPreviewController, isValidWebUrl, MAX_IMAGE_URL_LENGTH} from './urlPreview';
import {getDroppedWebUrl} from './dropInput';
import FeedbackPrompt from './FeedbackPrompt';
import {feedbackUrl, reviewUrl} from 'utils/feedback';

export default {
  emits: ['ready', 'startupError'],
  components: {
    FeedbackPrompt,
    [App.name]: App
  },

  data: function () {
    return {
      dataLoaded: false,
      feedbackUrl,
      reviewUrl,
      ratingPageUnavailable: 0,
      ratingPreview: false,
      feedbackInvitationAllowed: true,
      processing: false,
      searchInProgress: false,
      panelCapture: null,
      captureEnabled: !this.$env.isMobile &&
        !new URLSearchParams(window.location.search).has('workspace') &&
        typeof browser.tabs.captureVisibleTab === 'function',

      searchModeAction: '',
      initialFocusMode: 'browse',
      urlDraft: '',
      linkValidationRequested: false,
      imageUrl: '',
      imageSource: '',
      urlPreviewSrc: '',
      urlPreviewState: 'empty',
      urlPreviewController: null,
      previewImages: null,
      previewIndex: 0,
      selectionNotice: null,
      sourceProgress: '',
      settingsOpening: false,
      settingsError: false,
      searchFeedback: null,
      searchFeedbackIsError: false,
      aiSearch: null,
      lastSearchEngines: [],
      bulkConfirmOpen: false,
      isDragging: false,

      engines: [],
      selectorOpen: false,
      engineSearchVisible: false,
      enginePickerResizeObserver: null,
      engineQuery: '',
      selection: {mode: 'all'},
      selectionWrite: null,
      selectionWritesPending: 0,
      selectionRevision: 0,
      selectionSaveFailed: false,

      theme: '',
      pasteEnabled: false
    };
  },

  computed: {
    feedbackPromptReady: function () {
      return this.dataLoaded && this.feedbackInvitationAllowed &&
        !this.hasSource && !this.urlDraft.trim() && !this.processing &&
        !this.panelCapture && !this.selectorOpen && !this.searchFeedbackIsError &&
        !this.selectionNotice && !this.settingsError;
    },
    imageCount: function () {
      return this.searchModeAction === 'browse' ? (this.previewImages?.length || 0) : (isValidWebUrl(this.imageUrl) ? 1 : 0);
    },
    maxSearchTabs: function () { return this.imageCount * this.searchableEngines.length; },
    filesActive: function () {
      return this.searchModeAction === 'browse' && Boolean(this.previewImages?.length);
    },
    linkActive: function () {
      return this.searchModeAction === 'url' && Boolean(this.imageUrl);
    },
    hasSource: function () { return this.filesActive || this.linkActive; },
    panelTitle: function () {
      if (this.panelCapture) return this.getText('panel_captureArea');
      if (!this.hasSource) return this.getText('panel_findMatches');
      if (this.filesActive) return this.previewImages[this.previewIndex]?.image.name || this.getText('panel_yourImage');
      return new URL(this.imageUrl).hostname;
    },
    captureStatus: function () {
      if (this.panelCapture?.stage === 'opening') return this.getText('panel_openingCapture');
      if (this.panelCapture?.stage === 'preparing') return this.getText('panel_preparingCapture');
      return this.getText('panel_captureInstruction');
    },
    validUrlDraft: function () { return isValidWebUrl(this.urlDraft.trim()); },
    hasNewLinkDraft: function () { return Boolean(this.urlDraft.trim()); },
    urlDraftError: function () {
      const draft = this.urlDraft.trim();
      if (!this.linkValidationRequested || !draft || this.validUrlDraft) return '';
      return draft.length > MAX_IMAGE_URL_LENGTH
        ? this.getText('panel_linkTooLong')
        : this.getText('panel_invalidLink');
    },
    linkCompatibleEngines: function () {
      return this.engines.filter(engine => engineDefinitions[engine]?.url);
    },
    unavailableLinkEngines: function () {
      return this.linkActive ? this.engines.filter(engine => !this.linkCompatibleEngines.includes(engine)) : [];
    },
    selectedEngines: function () {
      return resolveSelection(this.engines, this.selection, {
        releaseEngines: releaseBuild ? releaseEngines : undefined,
        recommendedEngines: this.linkActive && this.linkCompatibleEngines.length
          ? this.linkCompatibleEngines
          : this.engines
      });
    },
    engineSummary: function () {
      const engines = this.searchableEngines.length ? this.searchableEngines : this.selectedEngines;
      const visibleNames = engines.length > 2 ? 1 : 2;
      const names = engines.map(engine => this.getText(`menuItemTitle_${engine}`));
      return {
        names: names.slice(0, visibleNames).join(', '),
        allNames: this.formatEngineList(names),
        extra: Math.max(0, engines.length - visibleNames)
      };
    },
    unavailableUrlEngines: function () {
      return this.selectedEngines.filter(engine => this.unavailableLinkEngines.includes(engine));
    },
    searchableEngines: function () {
      const unavailable = new Set(this.unavailableUrlEngines);
      return this.selectedEngines.filter(engine => !unavailable.has(engine));
    },
    uploadInstead: function () {
      return this.unavailableUrlEngines.length > 0 && !this.searchableEngines.length;
    },
    unavailableUrlLabel: function () {
      const names = this.unavailableUrlEngines.map(engine => this.getText(`engineName_${engine}`));
      return names.length > 2 ? this.formatEngineList([...names.slice(0, 2), this.getText('ui_moreCount', String(names.length - 2))]) : this.formatEngineList(names);
    },
    allSelected: function () {
      return this.engines.length > 0 && this.selectedEngines.length === this.engines.length;
    },
    someSelected: function () {
      return this.selectedEngines.length > 0 && !this.allSelected;
    },
    visibleEngines: function () {
      const query = this.engineQuery.trim().toLocaleLowerCase();
      if (!query) return this.engines;
      return this.engines.filter(engine =>
        this.getText(`menuItemTitle_${engine}`).toLocaleLowerCase().includes(query) ||
        this.getText(`engineName_${engine}`).toLocaleLowerCase().includes(query)
      );
    },
    engineSelectionStatus: function () {
      if (this.unavailableUrlEngines.length) {
        return this.searchableEngines.length ? this.getText('panel_availableCount', String(this.searchableEngines.length)) : this.getText('panel_uploadNeeded');
      }
      return this.selectedEngines.length ? this.getText('panel_selectedCount', String(this.selectedEngines.length)) : '';
    },
    sourceStatusClass: function () {
      if (this.sourceProgress) return 'source-progress';
      return this.selectionNotice ? 'selection-notice' : 'visually-hidden';
    },
    sourceStatus: function () {
      if (this.sourceProgress) return this.getText(this.sourceProgress);
      if (!this.selectionNotice) return '';
      const {key, skipped, hasPrevious} = this.selectionNotice;
      const notice = this.getText(key, skipped ? String(skipped) : undefined);
      return hasPrevious ? `${notice} ${this.getText('panel_previousSelection')}` : notice;
    },
    searchFeedbackText: function () {
      if (!this.searchFeedback) return '';
      const {key, openedKey, count, incomplete = []} = this.searchFeedback;
      const opened = openedKey && !this.aiSearch?.showedRecovery ? this.getText(openedKey, String(count)) : '';
      if (!incomplete.length) return opened || this.getText(key);
      const names = incomplete.map(engine => this.getText(`engineName_${engine}`));
      const incompleteLabel = names.length > 2
        ? this.formatEngineList([...names.slice(0, 2), this.getText('ui_moreCount', String(names.length - 2))])
        : this.formatEngineList(names);
      return this.getText(openedKey && !opened ? 'panel_enginesUnconfirmed' : key, opened ? [opened, incompleteLabel] : incompleteLabel);
    },
    aiRecoveryRows: function () {
      return this.aiSearch?.rows.filter(row => row.retrying || row.items.some(item => item.state === 'blocked')) ?? [];
    },
    aiSignInHeading: function () {
      const needsSignIn = this.aiRecoveryRows.some(row => row.items.some(item => !item.verification &&
        (item.state === 'blocked' || (item.state === 'pending' && item.attemptId === row.retrying))));
      return needsSignIn ? this.getText('panel_aiSignInHeading') : '';
    },
    aiRecoveryAnnouncement: function () {
      const actions = this.aiRecoveryRows.filter(row => !row.retrying).map(this.getAiRecoveryLabel);
      if (!actions.length) return '';
      const labels = this.formatEngineList(actions);
      return this.aiSignInHeading ? `${this.aiSignInHeading}. ${labels}` : labels;
    },
    aiSearchErrors: function () {
      return this.aiSearch?.rows.filter(row => row.error) ?? [];
    },
    aiRetryConfirmation: function () {
      if (!this.aiSearch?.showedRecovery || this.aiRecoveryRows.length || this.aiSearchErrors.length) return '';
      const recovered = this.aiSearch.rows.filter(row => row.recovered).map(row => this.getText(`engineName_${row.engine}`));
      return recovered.length ? this.getText('panel_aiSearchSent', this.formatEngineList(recovered)) : '';
    },
    searchComplete: function () {
      return this.lastSearchEngines.length > 0 &&
        this.lastSearchEngines.length === this.searchableEngines.length &&
        this.lastSearchEngines.every(engine => this.searchableEngines.includes(engine));
    },
    searchButtonLabel: function () {
      if (this.searchInProgress) return this.getText('status_searchingImages');
      if (this.processing) return this.getText('panel_preparingImage');
      return this.imageCount > 1 ? this.getText('panel_searchImages', String(this.imageCount)) : this.getText('panel_searchImage');
    },
    sidebarReady: function () {
      return !this.processing && this.imageCount > 0 && !this.searchComplete;
    }
  },

  methods: {
    isAiChatEngine,
    getText,

    getEngineIcon,

    formatEngineList(names) {
      return new Intl.ListFormat(document.documentElement.lang, {type: 'conjunction'}).format(names);
    },

    startPanelCapture: async function () {
      if (!this.startProcessing()) return;
      const id = crypto.randomUUID();
      this.panelCapture = {id, stage: 'opening'};
      this.selectionNotice = null;
      this.$nextTick(() => this.$refs.captureCancelButton?.focus());

      const tab = await getActiveTab({currentWindow: true}).catch(() => null);
      if (this.panelCapture?.id !== id) return;
      if (!Number.isInteger(tab?.id) || tab.id < 0) {
        this.finishPanelCapture(id, 'panel_captureNoPage');
        return;
      }
      this.panelCapture.tabId = tab.id;
      this.panelCapture.windowId = tab.windowId;
      this.panelCapture.pageUrl = tab.url;

      const opened = await browser.runtime.sendMessage({
        id: 'startPanelCapture', captureRequestId: id, tabId: tab.id
      }).catch(() => false);
      if (this.panelCapture?.id !== id) {
        if (opened === true) this.requestCaptureClose(id, tab.id);
        return;
      }
      if (!opened) {
        this.finishPanelCapture(id, 'panel_captureUnavailable');
        return;
      }
      if (this.panelCapture.stage === 'opening') this.panelCapture.stage = 'selecting';
    },

    requestCaptureClose: function (id, tabId) {
      if (!Number.isInteger(tabId)) return;
      browser.runtime.sendMessage({
        id: 'cancelPanelCapture', captureRequestId: id, tabId
      }).catch(() => {});
    },

    cancelPanelCapture: function (notice = '') {
      if (!this.panelCapture) return;
      const {id, tabId} = this.panelCapture;
      this.finishPanelCapture(id, notice);
      this.requestCaptureClose(id, tabId);
    },

    finishPanelCapture: function (id, notice = '') {
      if (this.panelCapture?.id !== id) return;
      this.panelCapture = null;
      this.stopProcessing();
      this.setSelectionNotice(notice);
      this.$nextTick(() => this.$refs.captureSourceButton?.focus());
    },

    onCaptureTabActivated: function ({tabId, windowId}) {
      const capture = this.panelCapture;
      if (capture && capture.windowId === windowId && capture.tabId !== tabId) {
        this.cancelPanelCapture('panel_captureTabChanged');
      }
    },

    onCaptureTabUpdated: function (tabId, changes) {
      const capture = this.panelCapture;
      if (capture?.tabId === tabId && ((changes.url && changes.url !== capture.pageUrl) ||
          (changes.status === 'loading' && capture.stage === 'selecting'))) {
        this.cancelPanelCapture('panel_capturePageChanged');
      }
    },

    onCaptureTabRemoved: function (tabId) {
      if (this.panelCapture?.tabId === tabId) this.cancelPanelCapture('panel_captureTabClosed');
    },

    onCapturePageHide: function () {
      this.cancelPanelCapture();
    },

    onPanelMessage: function (message, sender) {
      if (message.id === 'panelAiOutcome' && sender.id === browser.runtime.id && !sender.tab) {
        if (this.applyAiOutcome(message)) return Promise.resolve(true);
      }
      if (message.id === 'panelCaptureResult' && this.panelCapture?.id === message.captureRequestId) {
        this.loadPanelCapture(message);
      }
    },

    loadPanelCapture: async function ({captureRequestId: id, storageId, cancelled}) {
      if (cancelled) {
        this.finishPanelCapture(id);
        return;
      }
      try {
        if (!storageId) throw new Error('No captured image');
        this.panelCapture.stage = 'preparing';
        const image = await sendLargeMessage({
          message: {id: 'storageRequest', storageId, asyncResponse: true, saveReceipt: true},
          transferResponse: true
        });
        if (this.panelCapture?.id !== id) return;
        if (!image?.imageDataUrl) throw new Error('Capture preview expired');
        const blob = dataUrlToBlob(image.imageDataUrl);
        this.finishPanelCapture(id);
        this.showPreviewImages([new File([blob], `${this.getText('panel_pageCapture')}.png`, {type: blob.type})], 'capture');
        this.$nextTick(this.focusReadyAction);
      } catch {
        this.finishPanelCapture(id, 'panel_captureFailed');
      }
    },

    resetSearchFeedback: function ({keepLastSearch = false} = {}) {
      this.clearAiSearch();
      this.searchFeedback = null;
      this.searchFeedbackIsError = false;
      if (!keepLastSearch) this.lastSearchEngines = [];
    },

    clearAiSearch: function () {
      if (!this.aiSearch) return;
      for (const timer of this.aiSearch.timers) clearTimeout(timer);
      this.aiSearch = null;
    },

    startAiOutcomeTimer: function (scope, attemptId, isRetry = false) {
      const timer = setTimeout(() => {
        scope.timers.delete(timer);
        if (this.aiSearch !== scope) return;
        this.settleAiLaunch(scope, attemptId, [], 'panel_enginesUnconfirmed', isRetry);
      }, 300000);
      scope.timers.add(timer);
    },

    settleAiLaunch: function (scope, attemptId, launches, error, isRetry = false) {
      for (const row of scope.rows) {
        for (const item of row.items) {
          if (item.state !== 'pending' || item.attemptId !== attemptId) continue;
          const launch = launches.find(entry => entry.engine === row.engine && entry.index === item.index);
          if (launch) {
            item.tabId = launch.tabId;
            this.checkAiTabSignIn(launch.tabId);
          } else {
            item.state = 'finished';
            if (isRetry || error === 'panel_enginesUnconfirmed') row.error = error;
          }
        }
        this.finishAiRetry(row);
      }
    },

    isAiRecoveryPage: function (engine, url) {
      return url && (new URL(url).origin === new URL(aiChatUrls[engine]).origin || isAiSignInPage(engine, url));
    },

    canRetryAiSearch: function (row) {
      return Boolean(this.isAiRecoveryPage(row.engine, this.aiSearch?.activeTabUrl));
    },

    showAiSignInHint: function (row) {
      return !row.retrying && this.canRetryAiSearch(row) &&
        row.items.some(item => item.state === 'blocked' && !item.verification);
    },

    getAiRecoveryLabel: function (row) {
      const engine = this.getText(`engineName_${row.engine}`);
      if (row.retrying) return `${this.getText('status_searchingImages')} · ${engine}`;
      return this.canRetryAiSearch(row) ? `${this.getText('ui_retry')} · ${engine}` : this.getText('panel_aiOpenEngine', engine);
    },

    getAiSearchError: function (row) {
      return this.getText(row.error, this.getText(`engineName_${row.engine}`));
    },

    finishAiRetry: function (row) {
      if (!row.retrying || row.items.some(item => item.attemptId === row.retrying && item.state === 'pending')) return;
      row.retrying = null;
      const focus = document.activeElement;
      if (focus?.dataset.engine === row.engine && this.$refs.aiRecovery?.contains(focus)) {
        this.$nextTick(() => {
          if (!focus.isConnected && document.activeElement === document.body) {
            (this.$refs.aiRecovery?.querySelector('button[aria-disabled="false"]') || this.$refs.newSearchButton)?.focus();
          }
        });
      }
    },

    checkAiTabSignIn: function (tabId) {
      const scope = this.aiSearch;
      browser.tabs.get(tabId).then(tab => {
        if (this.aiSearch === scope) this.onAiTabUpdated(tab.id, {url: tab.url}, tab);
      }).catch(() => {
        if (this.aiSearch === scope) this.onAiTabRemoved(tabId);
      });
    },

    refreshAiActiveTab: async function (windowId) {
      const scope = this.aiSearch;
      if (!scope || scope.windowId !== windowId) return;
      const request = ++scope.activeTabRequest;
      const [tab] = await browser.tabs.query({windowId, active: true}).catch(() => []);
      if (this.aiSearch === scope && scope.activeTabRequest === request) {
        scope.activeTabUrl = tab?.url;
      }
    },

    onAiTabActivated: function ({windowId}) {
      this.refreshAiActiveTab(windowId);
    },

    onAiTabUpdated: function (tabId, {url}, tab) {
      if (!url || !this.aiSearch) return;
      if (tab?.active) this.refreshAiActiveTab(tab.windowId);
      for (const row of this.aiSearch.rows) {
        const item = row.items.find(entry => entry.tabId === tabId &&
          (entry.state === 'pending' || entry.state === 'preSubmitFailed' ||
            (entry.state === 'blocked' && entry.verification)));
        if (item && isAiSignInPage(row.engine, url)) {
          this.applyAiOutcome({
            engine: row.engine, panelAttempt: {id: item.attemptId, index: item.index},
            tabId,
            errorId: item.submitting ? 'error_engine' : 'error_engineSignIn',
            stage: item.submitting ? 'submit' : 'access'
          });
          return;
        }
      }
    },

    onAiTabRemoved: function (tabId) {
      for (const row of this.aiSearch?.rows ?? []) {
        const item = row.items.find(entry => entry.tabId === tabId && entry.state === 'pending');
        if (!item) continue;
        this.applyAiOutcome({
          engine: row.engine, panelAttempt: {id: item.attemptId, index: item.index},
          tabId, errorId: 'panel_aiTabClosed'
        });
        return;
      }
    },

    applyAiOutcome: function ({engine, panelAttempt, tabId, errorId, stage, submitting}) {
      const scope = this.aiSearch;
      const row = scope?.rows.find(entry => entry.engine === engine);
      if (!panelAttempt) return false;
      const item = row?.items.find(entry => entry.index === panelAttempt.index &&
        entry.attemptId === panelAttempt.id);
      if (!item || (item.tabId != null && item.tabId !== tabId)) return false;
      const signIn = errorId === 'error_engineSignIn';
      const verification = errorId === 'error_engineVerification' && !item.submitting;
      const canResolveSignIn = item.state === 'preSubmitFailed' || (item.state === 'blocked' && item.verification);
      if (item.state !== 'pending' && !(signIn && canResolveSignIn)) return true;
      item.tabId = tabId;
      if (submitting) {
        item.submitting = true;
        return true;
      }
      if (signIn || verification) {
        scope.showedRecovery = true;
        item.state = 'blocked';
        item.verification = verification;
        row.tabId = tabId;
        if (verification) {
          row.error = errorId;
          row.errorIndex = item.index;
        } else if (row.errorIndex === item.index && ['error_engine', 'error_engineVerification'].includes(row.error)) {
          row.error = null;
        }
      } else {
        const preSubmitFailed = errorId === 'error_engine' && !item.submitting &&
          ['handoff', 'prepare', 'upload'].includes(stage);
        item.state = preSubmitFailed ? 'preSubmitFailed' : 'finished';
        if (errorId) {
          row.error = errorId === 'error_engineUploadRestricted' || errorId === 'panel_aiTabClosed' ? errorId
            : stage === 'submit' ? 'panel_enginesUnconfirmed' : 'error_engine';
          row.errorIndex = item.index;
        } else if (row.retrying === item.attemptId) {
          row.recovered = true;
        }
        if (preSubmitFailed) this.checkAiTabSignIn(tabId);
      }
      this.finishAiRetry(row);
      return true;
    },

    onAiRecoveryClick: async function (row) {
      const scope = this.aiSearch;
      if (!scope || row.opening || row.retrying) return;
      if (this.canRetryAiSearch(row)) {
        await this.retryAiSearch(scope, row);
        return;
      }
      row.opening = true;
      if (row.error === 'error_engineSignIn') row.error = null;
      try {
        const tab = await browser.tabs.get(row.tabId).catch(() => null);
        if (this.aiSearch !== scope) return;
        if (tab?.windowId === scope.windowId && this.isAiRecoveryPage(row.engine, tab.url)) {
          const opened = await browser.tabs.update(tab.id, {active: true}).catch(() => null);
          if (opened || this.aiSearch !== scope) return;
        }
        const opened = await browser.tabs.create({windowId: scope.windowId, url: aiChatUrls[row.engine]});
        row.tabId = opened.id;
      } catch {
        row.error ||= 'error_engineSignIn';
      } finally {
        row.opening = false;
        if (this.aiSearch === scope) this.refreshAiActiveTab(scope.windowId);
      }
    },

    retryAiSearch: async function (scope, row) {
      const items = row.items.filter(item => item.state === 'blocked');
      if (!items.length) return;
      const {images, imageUrl, imageSource, searchModeOverride} = scope.source;
      if (!this.hasSource || (!imageUrl && items.some(item => !images?.[item.index]))) {
        row.error = 'error_imageNotFound';
        return;
      }
      const attemptId = crypto.randomUUID();
      row.retrying = attemptId;
      row.error = null;
      for (const item of items) {
        Object.assign(item, {attemptId, tabId: null, state: 'pending', submitting: false});
      }
      this.startAiOutcomeTimer(scope, attemptId, true);
      try {
        const [tab] = await browser.tabs.query({windowId: scope.windowId, active: true});
        if (this.aiSearch !== scope) return;
        if (!Number.isInteger(tab?.id)) {
          this.settleAiLaunch(scope, attemptId, [], 'panel_noActiveTab', true);
          return;
        }
        const result = await sendLargeMessage({
          avoidReplay: true,
          message: {
            id: 'panelSearchSubmit',
            selectedEngines: [row.engine],
            sourceTabId: tab.id,
            images: images && items.map(item => images[item.index]),
            imageUrl, imageSource, searchModeOverride,
            panelAttemptId: attemptId,
            feedbackSubmissionId: scope.submissionId,
            imageIndexes: items.map(item => item.index)
          }
        });
        if (this.aiSearch === scope) this.settleAiLaunch(scope, attemptId, result?.aiLaunches ?? [], 'error_engine', true);
      } catch {
        if (this.aiSearch === scope) this.settleAiLaunch(scope, attemptId, [], 'panel_enginesUnconfirmed', true);
      }
    },

    initSearch: async function (engine) {
      const searchMode = this.searchModeAction;
      const imageUrl = searchMode === 'url' ? this.imageUrl : undefined;
      const imageSource = this.imageSource;
      const previewImages = this.previewImages;
      this.resetSearchFeedback({keepLastSearch: true});
      try {
        const tab = await getActiveTab({currentWindow: true}).catch(() => null);
        if (!Number.isInteger(tab?.id) || tab.id < 0) {
          this.searchFeedbackIsError = true;
          this.searchFeedback = {key: 'panel_noActiveTab'};
          return;
        }
        const sourceTabId = tab.id;
        let images;

        if (searchMode === 'url') {
          if (!validateUrl(imageUrl)) {
            this.focusImageUrlInput();
            await showNotification({messageId: 'error_invalidImageUrl'});
            return;
          }
        } else if (searchMode === 'browse') {
          if (previewImages) {
            const files = previewImages.map(item => item.image);
            images = await processImages(files);
            if (!images || images.length !== files.length) {
              this.searchFeedbackIsError = true;
              this.searchFeedback = {key: 'panel_prepareFailed'};
              return;
            }
          }
        }

        const aiEngines = this.$env.isChrome ? engine.filter(supportsAiSignInRecovery) : [];
        const panelAttemptId = aiEngines.length ? crypto.randomUUID() : undefined;
        if (panelAttemptId) {
          this.aiSearch = {
            submissionId: panelAttemptId,
            windowId: tab.windowId,
            activeTabUrl: tab.url,
            activeTabRequest: 0,
            source: markRaw({images, imageUrl, imageSource, searchModeOverride: searchMode}),
            timers: markRaw(new Set()),
            showedRecovery: false,
            rows: aiEngines.map(engine => ({
              engine,
              opening: false,
              retrying: null,
              error: null,
              items: Array.from({length: images?.length ?? 1}, (_, index) => ({
                index, attemptId: panelAttemptId, tabId: null, state: 'pending'
              }))
            }))
          };
          this.refreshAiActiveTab(tab.windowId);
          this.startAiOutcomeTimer(this.aiSearch, panelAttemptId);
        }
        const scope = this.aiSearch;
        const result = await sendLargeMessage({
          avoidReplay: true,
          message: {
            id: 'panelSearchSubmit',
            searchModeOverride: searchMode,
            selectedEngines: engine,
            sourceTabId,
            images,
            imageUrl,
            imageSource,
            panelAttemptId
          }
        });
        if (scope && this.aiSearch === scope) this.settleAiLaunch(scope, panelAttemptId, result?.aiLaunches ?? []);

        const incomplete = [...new Set([...(result?.failed || []), ...(result?.unsupported || [])])];
        if (result?.accepted === false) {
          this.searchFeedbackIsError = true;
          this.searchFeedback = {key: incomplete.length ? 'panel_enginesUnconfirmed' : 'panel_searchFailed', incomplete};
          return;
        }
        if (typeof result?.openedCount === 'number') {
          const count = result.openedCount;
          if (count > 0) this.lastSearchEngines = [...engine];
          const openedKey = result.grouped ? (count === 1 ? 'panel_openedOneGrouped' : 'panel_openedGrouped') : (count === 1 ? 'panel_openedOne' : 'panel_openedTabs');
          this.searchFeedbackIsError = incomplete.length > 0;
          this.searchFeedback = {key: 'panel_partialResults', openedKey, count, incomplete};
        } else {
          this.searchFeedback = {key: 'panel_searchRequested'};
        }
      } catch (err) {
        this.searchFeedbackIsError = true;
        this.searchFeedback = {key: 'panel_searchUnconfirmed'};
        console.error('Could not send search', err);
      }
    },

    setSelectionNotice: function (key, {skipped = 0, hasPrevious = false} = {}) {
      this.selectionNotice = key ? {key, skipped, hasPrevious} : null;
    },

    startProcessing: function (progress = '') {
      if (!this.processing) {
        this.processing = true;
        this.sourceProgress = progress;
        this.isDragging = false;
        return true;
      }
    },

    stopProcessing: function () {
      this.processing = false;
      this.sourceProgress = '';
    },

    onSearchModeChange: function () {
      this.resetSearchFeedback();
      this.bulkConfirmOpen = false;
    },

    onUrlPreviewResult: function (event, status) {
      this.urlPreviewController.result(event.currentTarget.dataset.previewSrc, status);
    },

    onSidebarDragOver: function (event) {
      this.isDragging = !this.processing;
      if (this.processing && event.dataTransfer) event.dataTransfer.dropEffect = 'none';
    },

    onSidebarDrop: function (event) {
      this.isDragging = false;
      if (this.processing) return;
      // Drag payloads can be cleared as soon as the drop event returns.
      const files = [...(event.dataTransfer?.files || [])];
      if (files.length) {
        this.acceptFiles(files);
        return;
      }
      const url = getDroppedWebUrl(event.dataTransfer);
      if (url) {
        this.acceptImageUrl(url);
      } else {
        this.setSelectionNotice('panel_dropFailed');
      }
    },

    onSidebarDragLeave: function (event) {
      if (!event.relatedTarget || !event.currentTarget.contains(event.relatedTarget)) this.isDragging = false;
    },

    onPasteFromKeyboard: function (event) {
      if (this.processing || this.selectorOpen || document.querySelector('.feedback-card:modal') || !event.clipboardData) return;
      const clipboard = event.clipboardData;
      const files = getClipboardFiles(clipboard, 4);
      if (files.length) {
        event.preventDefault();
        this.acceptFiles(files, 'clipboard_image');
        return;
      }
      const target = event.target;
      const editing = target?.isContentEditable || (['INPUT', 'TEXTAREA'].includes(target?.tagName) && !['checkbox', 'radio'].includes(target.type));
      if ((editing && target !== this.$refs.imageUrlInput) || this.processing) return;
      const text = clipboard.getData('text/plain').trim();
      if (isValidWebUrl(text)) {
        event.preventDefault();
        this.acceptImageUrl(text);
      }
    },

    onBrowseButtonClick: function () {
      if (!this.processing) {
        this.$refs.browseInput.click();
      }
    },

    onPasteButtonClick: async function () {
      if (!this.startProcessing('panel_readingClipboard')) return;
      let content;
      this.selectionNotice = null;
      try {
        if (!(await requestClipboardReadPermission())) {
          this.setSelectionNotice('panel_clipboardDenied');
          return;
        }
        // Read one extra file so an oversized batch can be reported.
        content = await getClipboardContent({maxFiles: 4, includeText: true});
        if (!content?.files.length && !isValidWebUrl(content?.text)) {
          this.setSelectionNotice('panel_clipboardEmpty');
        }
      } catch {
        this.setSelectionNotice('panel_clipboardFailed');
      } finally {
        this.stopProcessing();
        if (this.selectionNotice && document.activeElement === document.body) {
          this.$nextTick(() => this.$refs.pasteButton?.focus());
        }
      }
      if (content?.files.length) {
        await this.acceptFiles(content.files, 'clipboard_image');
      } else if (isValidWebUrl(content?.text)) {
        this.acceptImageUrl(content.text);
      }
    },

    openSelector: async function () {
      if (this.processing) return;
      this.engineQuery = '';
      this.engineSearchVisible = false;
      this.selectorOpen = true;
      await this.$nextTick();
      if (!this.selectorOpen) return;

      const observer = new window.ResizeObserver(this.revealEngineFilter);
      observer.observe(this.$refs.engineChoices);
      observer.observe(this.$refs.engineChoiceGrid);
      this.enginePickerResizeObserver = markRaw(observer);
      this.revealEngineFilter();
      await this.$nextTick();
      if (this.selectorOpen) this.focusSelector();
    },

    closeSelector: function () {
      this.enginePickerResizeObserver?.disconnect();
      this.enginePickerResizeObserver = null;
      this.selectorOpen = false;
      this.engineQuery = '';
      this.$nextTick(() => (this.$refs.selectorButton || this.$refs.enableEnginesButton)?.focus());
    },

    focusSelector: function () {
      (this.$refs.engineSearch || this.$refs.engineChoices?.querySelector('input:checked') ||
        this.$refs.engineChoices?.querySelector('input, button') || this.$refs.selectorDone)?.focus();
    },

    revealEngineFilter: function () {
      const choices = this.$refs.engineChoices;
      if (!this.engineSearchVisible && choices && this.engines.length && choices.scrollHeight > choices.clientHeight) {
        this.engineSearchVisible = true;
      }
    },

    clearEngineFilter: function () {
      this.engineQuery = '';
      this.$refs.engineChoices.scrollTop = 0;
      this.$refs.engineSearch?.focus();
    },

    onSelectorKeydown: function (event) {
      if (event.key === 'Escape') {
        event.preventDefault();
        event.stopPropagation();
        if (event.target === this.$refs.engineSearch && this.engineQuery) {
          this.clearEngineFilter();
        } else {
          this.closeSelector();
        }
      } else if (event.key === 'Tab') {
        const controls = [...event.currentTarget.querySelectorAll('button:not(:disabled), input:not(:disabled)')];
        if (!controls.length) return;
        if (event.shiftKey && document.activeElement === controls[0]) { event.preventDefault(); controls[controls.length - 1].focus(); }
        else if (!event.shiftKey && document.activeElement === controls[controls.length - 1]) { event.preventDefault(); controls[0].focus(); }
      }
    },

    applyStoredSelection: function (saved) {
      const next = saved || {mode: 'all'};
      if (JSON.stringify(this.selection) === JSON.stringify(next)) return;
      this.selection = next;
      if (this.bulkConfirmOpen) {
        this.bulkConfirmOpen = false;
        this.$nextTick(() => {
          const button = this.$refs.searchButton;
        (button && !button.disabled ? button : this.$refs.selectorButton || this.$refs.enableEnginesButton)?.focus();
        });
      }
    },

    saveSelection: function (chosen) {
      this.bulkConfirmOpen = false;
      this.selection = selectionForSave(this.engines, chosen);
      const saved = JSON.parse(JSON.stringify(this.selection));
      this.selectionRevision += 1;
      this.selectionWritesPending += 1;
      this.selectionWrite = (this.selectionWrite || Promise.resolve()).then(async () => {
        try {
          await storage.set({sidebarEngineSelection: saved});
          this.selectionSaveFailed = false;
        } catch (err) {
          this.selectionSaveFailed = true;
          console.error('Could not save engine selection', err);
        }
        this.selectionWritesPending -= 1;
        if (!this.selectionWritesPending && !this.selectionSaveFailed) {
          const revision = this.selectionRevision;
          try {
            const latest = await storage.get('sidebarEngineSelection');
            if (!this.selectionWritesPending && !this.selectionSaveFailed && revision === this.selectionRevision) {
              this.applyStoredSelection(latest.sidebarEngineSelection);
            }
          } catch (err) {
            console.warn('Could not refresh engine selection', err);
          }
        }
      });
    },

    setAllEngines: function (checked) { this.saveSelection(checked ? this.engines : []); },
    retrySelection: async function () {
      this.saveSelection(this.selectedEngines);
      await this.selectionWrite;
      await this.$nextTick();
      if (!this.selectionSaveFailed && document.activeElement === document.body) {
        if (this.selectorOpen) this.focusSelector();
        else (this.$refs.selectorButton || this.$refs.enableEnginesButton)?.focus();
      }
    },
    setEngineSelected: function (engine, checked) {
      const chosen = this.selectedEngines.filter(item => item !== engine);
      if (checked) chosen.push(engine);
      this.saveSelection(chosen);
    },

    onEngineClick: function () {
      if (!this.sidebarReady || !this.searchableEngines.length) return;
      if (this.maxSearchTabs > 12) {
        this.bulkConfirmOpen = true;
        this.$nextTick(() => this.$refs.confirmBulkButton?.focus());
        return;
      }
      this.startSearch();
    },

    cancelBulkSearch: function () {
      this.bulkConfirmOpen = false;
      this.$nextTick(() => this.$refs.searchButton?.focus());
    },

    startSearch: function () {
      this.bulkConfirmOpen = false;
      if (!this.sidebarReady || !this.searchableEngines.length || !this.startProcessing()) return;
      this.searchInProgress = true;

      this.initSearch(this.searchableEngines).finally(() => {
        this.searchInProgress = false;
        this.stopProcessing();
        this.$nextTick(() => {
          const active = document.activeElement;
          if (active === document.body || active === this.$refs.searchButton) {
            (this.$refs.searchButton || this.$refs.newSearchButton)?.focus();
          }
        });
      });
    },

    onBrowseInputChange: function (ev) {
      // Copy the files before clearing the input so the same file can be
      // selected again after it has been removed or replaced.
      const files = consumeSelectedFiles(ev.target);
      this.acceptFiles(files);
    },

    acceptFiles: async function (files, imageSource = 'upload') {
      if (!files.length || !this.startProcessing('panel_preparingImages')) return;
      const previous = this.previewImages;
      const uploadButton = this.$refs.uploadInsteadButton;
      const usingUploadButton = document.activeElement === uploadButton;
      const shouldMoveFocus = !this.hasSource || usingUploadButton;
      try {
        await this.processSelectedImages(files, imageSource);
      } finally {
        this.stopProcessing();
      }
      if (shouldMoveFocus && this.previewImages !== previous) this.$nextTick(this.focusReadyAction);
      else if (shouldMoveFocus && document.activeElement === document.body) {
        this.$nextTick(() => (usingUploadButton ? uploadButton : this.$refs.chooseImageButton)?.focus());
      }
    },

    processSelectedImages: async function (files, imageSource) {
      try {
        if (!files.length) return;
        this.bulkConfirmOpen = false;
        this.selectionNotice = null;
        const hasPrevious = this.hasSource;
        if (files.length > 3) {
          this.setSelectionNotice('panel_maxImages', {hasPrevious});
          return;
        }

        const images = await normalizeImages(files);
        this.showPreviewImages(images, imageSource);

        if (images && images.length < files.length) {
          const skipped = files.length - images.length;
          this.setSelectionNotice(skipped === 1 ? 'panel_skippedOne' : 'panel_skippedFiles', {skipped});
        }

        if (!images) {
          const message = [...files].some(file => file.size > 300 * 1024 * 1024)
            ? 'panel_imageTooLarge'
            : 'panel_invalidFile';
          this.setSelectionNotice(message, {hasPrevious});
        }
      } catch (err) {
        this.setSelectionNotice('panel_readFilesFailed');
      }
    },

    showOptions: async function () {
      if (this.settingsOpening) return;
      this.settingsOpening = true;
      this.settingsError = false;
      try {
        await showOptionsPage({reuseTab: true});
      } catch (error) {
        this.settingsError = true;
        console.error('Could not open Settings', error);
      } finally {
        this.settingsOpening = false;
      }
    },

    showPreviewImages: function (images, imageSource) {
      if (images) {
        this.imageUrl = '';
        this.imageSource = imageSource;
        this.searchModeAction = 'browse';
        this.urlDraft = '';
        this.resetSearchFeedback();
        this.addPreviewImages(images);
        this.selectionNotice = null;
      }
    },

    onFilePreviewError: function (event) {
      const source = event.currentTarget.dataset.previewSrc;
      const image = this.previewImages?.find(item => item.objectUrl === source);
      if (image) image.previewFailed = true;
    },

    addPreviewImages: function (images) {
      if (images) {
        this.removePreviewImages();
        this.previewImages = images.map(image => ({
          image: markRaw(image),
          objectUrl: URL.createObjectURL(image),
          previewFailed: false
        }));
      }
    },

    removePreviewImages: function () {
      if (this.previewImages) {
        this.previewImages.forEach(image =>
          URL.revokeObjectURL(image.objectUrl)
        );
        this.previewImages = null;
      }
      this.previewIndex = 0;
    },

    useImageUrl: function (url) {
      if (this.processing) return;
      this.selectionNotice = null;
      if (url) this.removePreviewImages();
      this.imageUrl = url;
      this.imageSource = url ? 'image_url' : '';
      this.searchModeAction = url ? 'url' : 'browse';
    },

    submitImageUrl: function () {
      if (this.processing) return;
      this.linkValidationRequested = true;
      if (!this.validUrlDraft) {
        this.focusImageUrlInput();
        return;
      }
      this.acceptImageUrl(this.urlDraft.trim());
    },

    acceptImageUrl: function (url) {
      if (this.processing) return;
      const editorHadFocus = document.activeElement?.closest('.source-editor');
      this.useImageUrl(url);
      this.resetSearchFeedback();
      this.bulkConfirmOpen = false;
      this.urlDraft = '';
      if (editorHadFocus) this.$nextTick(this.focusReadyAction);
    },

    focusReadyAction: function () {
      const search = this.$refs.searchButton;
      (search && !search.disabled ? search : this.$refs.uploadInsteadButton ||
        this.$refs.selectorButton || this.$refs.enableEnginesButton)?.focus();
    },

    onCaptureEscape: function (event) {
      if (!this.panelCapture) return;
      event.stopPropagation();
      this.cancelPanelCapture();
    },

    clearCurrentSource: function () {
      if (this.processing) return;
      this.feedbackInvitationAllowed = this.searchComplete && !this.searchFeedbackIsError &&
        !this.aiSearchErrors.length && !this.aiRecoveryRows.length &&
        !this.aiSearch?.rows.some(row => row.items.some(item => item.state === 'pending'));
      const clearingLink = this.linkActive;
      this.imageUrl = '';
      this.imageSource = '';
      this.removePreviewImages();
      this.resetSearchFeedback();
      this.bulkConfirmOpen = false;
      this.urlDraft = '';
      this.linkValidationRequested = false;
      this.selectionNotice = null;
      this.settingsError = false;
      this.$nextTick(() => {
        if (clearingLink) this.focusImageUrlInput();
        else this.$refs.chooseImageButton?.focus();
      });
    },

    focusImageUrlInput: function () {
      this.$refs.imageUrlInput?.focus();
    },

    onFeedbackDismissed: function (failedScore) {
      if (this.ratingPreview) {
        this.ratingPreview = false;
        this.$nextTick(this.focusInitialControl);
        return;
      }
      this.ratingPageUnavailable = failedScore || 0;
      this.$nextTick(() => {
        if (failedScore) this.$refs.feedbackLink?.focus();
        else this.focusInitialControl();
      });
    },

    focusInitialControl: function () {
      if (this.$env.isMobile || !this.dataLoaded || !document.hasFocus() ||
          this.hasSource || this.panelCapture || this.selectorOpen || this.processing) return;

      const active = document.activeElement;
      if (active && active !== document.body && active !== document.documentElement) return;

      const control = this.initialFocusMode === 'url'
        ? this.$refs.imageUrlInput
        : this.$refs.chooseImageButton;
      control?.focus({preventScroll: true});
    },

    setup: async function () {
      const options = await storage.get(optionKeys);
      const enEngines = await getEnabledEngines(options);

      this.engines = enEngines;
      const savedSelection = await storage.get('sidebarEngineSelection');
      this.selection = savedSelection.sidebarEngineSelection || {mode: 'all'};
      browser.storage.onChanged.addListener(async (changes, area) => {
        if (area === 'local' && (changes.engines || changes.disabledEngines)) {
          const hadConfirmation = this.bulkConfirmOpen;
          const activeControl = document.activeElement;
          const focusedInSelector = this.selectorOpen && activeControl?.closest('.engine-dialog');
          const focusedOnEngineControl = activeControl === this.$refs.selectorButton || activeControl === this.$refs.enableEnginesButton;
          const latestOptions = await storage.get(optionKeys);
          this.engines = await getEnabledEngines(latestOptions);
          if (this.selectorOpen && !this.engines.length) {
            this.engineSearchVisible = false;
            this.engineQuery = '';
          }
          if (focusedInSelector) this.$nextTick(() => {
            const active = document.activeElement;
            if (this.selectorOpen && (!active?.closest('.engine-dialog') || active.disabled)) {
              this.focusSelector();
            }
          });
          if (focusedOnEngineControl) this.$nextTick(() => {
            if (document.activeElement === document.body) (this.$refs.selectorButton || this.$refs.enableEnginesButton)?.focus();
          });
          if (hadConfirmation) {
            this.bulkConfirmOpen = false;
            this.$nextTick(() => {
              const button = this.$refs.searchButton;
              (button && !button.disabled ? button : this.$refs.selectorButton || this.$refs.enableEnginesButton)?.focus();
            });
          }
        }
        if (area === 'local' && changes.sidebarEngineSelection) {
          this.selectionRevision += 1;
          if (!this.selectionWritesPending && !this.selectionSaveFailed) this.applyStoredSelection(changes.sidebarEngineSelection.newValue);
        }
      });
      this.searchModeAction = ['browse', 'url'].includes(options.searchModeAction) ? options.searchModeAction : 'browse';
      this.initialFocusMode = this.searchModeAction;
      const isOutdatedFirefoxMobile =
        this.$env.isMobile &&
        this.$env.isFirefox &&
        (await getBrowserVersion()) < 140;

      this.pasteEnabled = !this.$env.isSamsung && !isOutdatedFirefoxMobile;

      this.$watch('searchModeAction', this.onSearchModeChange);
      this.$watch('urlDraft', draft => {
        if (!draft.trim()) this.linkValidationRequested = false;
      });
      this.$watch('imageUrl', value => { this.resetSearchFeedback(); this.bulkConfirmOpen = false; this.urlPreviewController.update(value); });

      this.theme = await getAppTheme(options.appTheme);
      document.addEventListener('themeChange', ev => {
        this.theme = ev.detail;
      });

      this.dataLoaded = true;
      this.$nextTick(this.focusInitialControl);
    }
  },

  created: function () {
    this.$watch(() => getText('extensionName'), title => {
      document.title = title;
    }, {immediate: true});
    this.urlPreviewController = markRaw(createUrlPreviewController({
      onState: ({src, status}) => {
        this.urlPreviewSrc = src;
        this.urlPreviewState = status;
      }
    }));
    this.setup()
      .then(() => this.$emit('ready'))
      .catch(error => this.$emit('startupError', error));
  },

  beforeUnmount: function () {
    if (this.captureEnabled) {
      this.cancelPanelCapture();
      window.removeEventListener('pagehide', this.onCapturePageHide);
      browser.tabs.onActivated?.removeListener(this.onCaptureTabActivated);
      browser.tabs.onUpdated?.removeListener(this.onCaptureTabUpdated);
      browser.tabs.onRemoved?.removeListener(this.onCaptureTabRemoved);
    }
    browser.runtime.onMessage.removeListener(this.onPanelMessage);
    if (this.$env.isChrome) {
      delete window.previewRating;
      browser.tabs.onActivated.removeListener(this.onAiTabActivated);
      browser.tabs.onUpdated.removeListener(this.onAiTabUpdated);
      browser.tabs.onRemoved.removeListener(this.onAiTabRemoved);
    }
    this.clearAiSearch();
    this.enginePickerResizeObserver?.disconnect();
    window.removeEventListener('focus', this.focusInitialControl);
    window.removeEventListener('paste', this.onPasteFromKeyboard);
    this.urlPreviewController?.dispose();
    this.removePreviewImages();
  },

  mounted: function () {
    window.addEventListener('focus', this.focusInitialControl);
    window.addEventListener('paste', this.onPasteFromKeyboard);
    browser.runtime.onMessage.addListener(this.onPanelMessage);
    if (this.$env.isChrome) {
      window.previewRating = () => { this.ratingPreview = true; };
      browser.tabs.onActivated.addListener(this.onAiTabActivated);
      browser.tabs.onUpdated.addListener(this.onAiTabUpdated);
      browser.tabs.onRemoved.addListener(this.onAiTabRemoved);
    }
    if (this.captureEnabled) {
      window.addEventListener('pagehide', this.onCapturePageHide);
      browser.tabs.onActivated?.addListener(this.onCaptureTabActivated);
      browser.tabs.onUpdated?.addListener(this.onCaptureTabUpdated);
      browser.tabs.onRemoved?.addListener(this.onCaptureTabRemoved);
    }
  }
};
</script>

<style lang="scss">
@use 'vueton/styles' as vueton;

@include vueton.theme-base;

body,
.vn-app,
.v-application__wrap {
  height: 100%;
}

.v-application__wrap {
  display: flex;
  flex-direction: column;

  min-height: initial;
}

html.firefox.android {
  height: 100%;
}

html.samsung {
  & .v-application__wrap {
    height: initial;
  }
}

// Safari 17: the popover opens after a delay the first time the action
// button is clicked on macOS 14, unless the height is declared.
@if $target-env == 'safari' {
  html {
    min-height: 56px;
  }
}
</style>

<style>
html, body {
  min-width: 0 !important;
  height: 100%;
  overflow: hidden !important;
  background: var(--ui-bg);
}

.sidebar-prototype,
.engine-dialog {
  box-sizing: border-box;
  min-width: 0;
  padding: 20px;
  background: var(--ui-bg);
  color: var(--ui-text);
  font: 14px/1.4 var(--ui-font);
}

.sidebar-prototype {
  display: flex;
  flex-direction: column;
  gap: 14px;
  height: 100dvh;
  overflow-y: auto;
}

.sidebar-prototype > * {flex-shrink: 0}
.panel-feedback-footer {display: flex; justify-content: center; margin-top: auto; padding-top: 4px}
.panel-feedback-footer .ui-button {font-weight: 400; text-decoration: none}
.report-problem {justify-self: start}
.panel-header,
.engine-dialog-header {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
}
.engine-dialog-header {flex-wrap: wrap}
.panel-heading {min-width: 0}
.panel-header h1,
.dialog-heading {
  margin: 0;
  font-size: 18px;
  line-height: 1.25;
  font-weight: 700;
  letter-spacing: -.02em;
}
.panel-header svg,
.engine-selector-button svg,
.sidebar-all svg {width: 16px; height: 16px; flex: none}
.panel-header .sidebar-settings svg {width: 20px; height: 20px}
.panel-header .new-search-button {
  flex: none;
  min-height: var(--ui-control-height);
  font-size: 13px;
}
.panel-header .source-heading {
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  font-size: 16px;
  font-weight: 650;
}
.source-editor,
.sidebar-controls,
.search-controls {display: grid; gap: 8px; min-width: 0}
.sidebar-prototype > .sidebar-source {
  --preview-min-height: 48px;
  --preview-gap: 8px;
  display: flex;
  flex-direction: column;
  flex-shrink: 1;
  gap: var(--preview-gap);
  min-width: 0;
  min-height: var(--preview-min-height);
}
.sidebar-source:has(.preview-thumbnails) {
  min-height: calc(var(--preview-min-height) + var(--ui-control-height) + var(--preview-gap));
}
.source-editor {gap: 10px}
.capture-step {padding: 12px; border-radius: var(--ui-surface-radius); background: var(--ui-subtle)}
.capture-step p {margin: 0}

.source-shortcuts {display: flex; flex-wrap: wrap; gap: 6px}
.source-shortcuts .ui-button {flex: 1 1 0; min-width: min-content; max-width: 100%; padding-inline: 6px; overflow-wrap: break-word}
.sidebar-file {display: none}

.image-link-form {display: grid; gap: 5px; min-width: 0}
.image-link-form label {font-size: 13px; font-weight: 650}
.image-link-entry {display: flex; align-items: stretch; gap: 6px; min-width: 0}
.image-link-entry input {width: 0; flex: 1}
.link-submit {flex: 0 1 45%; overflow-wrap: anywhere}

.preview-frame {
  box-sizing: border-box;
  display: flex;
  align-items: center;
  justify-content: center;
  min-width: 0;
  min-height: var(--preview-min-height);
  height: clamp(150px, 32dvh, 180px);
  padding: 6px;
  border: 1px solid var(--ui-border);
  border-radius: var(--ui-surface-radius);
  background: var(--ui-surface);
}
.preview-frame .preview-image {
  display: block;
  max-width: 100%;
  max-height: 100%;
  width: auto;
  height: auto;
  border-radius: calc(var(--ui-control-radius) - 2px);
  object-fit: contain;
}
.source-editor.is-dragging,
.preview-frame.is-dragging {outline: 2px solid var(--ui-focus); outline-offset: 2px}
.preview-message {margin: 0; max-width: 30ch; color: var(--ui-muted); text-align: center; font-size: 13px}
.preview-thumbnails {display: flex; flex: none; justify-content: center; gap: 6px}
.preview-thumbnail {
  width: calc(var(--ui-control-height) * 1.4);
  height: var(--ui-control-height);
  min-width: 0;
  padding: 2px;
  overflow: hidden;
}
.preview-thumbnail[aria-pressed="true"] {
  border-color: var(--ui-accent);
  box-shadow: 0 0 0 1px var(--ui-accent);
}
.preview-thumbnail img {
  width: 100%;
  height: 100%;
  object-fit: contain;
  border-radius: calc(var(--ui-control-radius) - 3px);
}
.preview-thumbnail span {overflow: hidden; text-overflow: ellipsis; white-space: nowrap; font-size: 11px}

.sidebar-prototype .engine-selector-button {
  justify-content: space-between;
  gap: 8px;
  min-width: 0;
  padding: 7px 10px;
  text-align: start;
}
.engine-summary {display: flex; align-items: baseline; gap: 6px; min-width: 0}
.engine-summary span {flex: none; font-size: 12px; color: var(--ui-muted); font-weight: 400}
.engine-summary strong {white-space: nowrap; font-weight: 650}
.engine-summary-names {min-width: 0; overflow: hidden; text-overflow: ellipsis}
.engine-selector-button svg {color: var(--ui-muted)}
.recovery-button svg {color: inherit}
.sidebar-all {width: 100%}
.sidebar-privacy,
.source-progress,
.search-feedback {margin: 0; color: var(--ui-muted); font-size: 12px; line-height: 1.35}
.search-controls .sidebar-privacy,
.search-feedback {text-align: center}
.selection-notice,
.selection-save-error,
.engine-compatibility,
.search-feedback.is-error {margin: 0; color: var(--ui-notice); font-size: 12px; line-height: 1.35}

.ai-recovery h2 {margin: 0 0 3px; font-size: 13px; font-weight: 650}
.ai-recovery ul,
.ai-search-errors {margin: 0; padding: 0; list-style: none}
.ai-recovery li {display: flex; align-items: center; justify-content: space-between; gap: 8px; font-size: 13px}
.ai-recovery li + li {border-top: 1px solid var(--ui-border)}
.ai-recovery li span {overflow-wrap: anywhere}
.ai-recovery .ui-button {padding-inline: 8px; max-width: 62%; text-align: end; overflow-wrap: anywhere}
.ai-recovery .ui-button[aria-disabled="true"] {opacity: .6; cursor: default}
.ai-recovery .sidebar-privacy {margin-top: 4px}
.ai-search-errors {display: grid; gap: 4px; color: var(--ui-notice); font-size: 12px}
.selection-save-error .ui-link {min-height: 28px; padding: 2px 6px; color: inherit; font-size: inherit}

.bulk-confirm {
  padding: 10px;
  border: 1px solid var(--ui-border);
  border-radius: var(--ui-surface-radius);
  background: var(--ui-subtle);
}
.bulk-confirm p {margin: 0 0 8px; font-weight: 650}
.bulk-confirm div {display: flex; justify-content: flex-end; gap: 8px}

.visually-hidden {position: absolute; width: 1px; height: 1px; padding: 0; margin: -1px; overflow: hidden; clip: rect(0,0,0,0); white-space: nowrap; border: 0}

.engine-dialog {
  position: fixed;
  inset: 0;
  z-index: 10;
  display: flex;
  flex-direction: column;
  gap: 8px;
  overflow: hidden;
}
.engine-dialog-header {flex: none}
.dialog-heading {min-width: 0}
.engine-dialog .manage-engines {flex: none; padding-inline: 5px}
.engine-search {flex: none; width: 100%}
.engine-no-results {margin: 6px 2px; color: var(--ui-muted); font-size: 13px}
.engine-no-results p {margin: 0}
.engine-no-results .ui-link {min-height: 28px; padding: 0 4px; font-size: inherit}
.engine-row {
  box-sizing: border-box;
  display: flex;
  align-items: center;
  gap: 8px;
  min-height: var(--ui-control-height);
  width: 100%;
  padding: 5px 8px;
  border-radius: var(--ui-control-radius);
  text-align: start;
  cursor: pointer;
}
.engine-row:hover,
.engine-row:focus-within {background: var(--ui-subtle)}
.engine-row:has(input:checked) {background: var(--ui-hover)}
.engine-row img {width: 16px; height: 16px; object-fit: contain; flex: none}
.engine-title {display: flex; align-items: center; flex-wrap: wrap; gap: 2px 6px}
.engine-name {max-width: 100%; display: block; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; font-size: 13px; line-height: 1.2}
.row-count {margin-inline-start: auto; white-space: nowrap; color: var(--ui-muted); font-size: 12px}
.select-all {flex: none; background: var(--ui-subtle)}
.engine-requirement {display: block; color: var(--ui-muted); font-size: 11px; line-height: 1.25}
.engine-label {min-width: 0}
.engine-choices {
  flex: 0 1 auto;
  min-height: 0;
  overflow-y: auto;
  overscroll-behavior: contain;
  overflow-anchor: none;
  scroll-padding-block: 4px;
  scrollbar-width: thin;
}
.engine-search ~ .engine-choices {flex: 1}
.engine-choice-grid {display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); grid-auto-rows: var(--ui-control-height); gap: 4px}
.engine-choice-grid:has(.engine-requirement) {grid-auto-rows: calc(var(--ui-control-height) + 6px)}
.engine-choice-grid:has(.ui-beta-badge) {grid-auto-rows: minmax(var(--ui-control-height), 1fr)}
.engine-choice-grid.single-choice {grid-template-columns: minmax(0, 1fr)}
.engine-choice-grid .engine-row {min-width: 0; padding-block: 4px}
.dialog-done {flex: none}

@media (max-height: 480px), (max-width: 320px) {
  .sidebar-prototype,
  .engine-dialog {padding: 12px; gap: 10px}
  .engine-dialog {gap: 5px}
}
@media (max-height: 480px) {
  .sidebar-prototype,
  .engine-dialog {--ui-control-height: 34px}
}
@media (max-height: 360px) {
  .sidebar-prototype,
  .engine-dialog {--ui-control-height: 32px; --ui-action-height: 40px}
  .sidebar-prototype {padding-block: 6px; gap: 6px}
  .panel-header h1,
  .dialog-heading {font-size: 16px}
  .source-editor,
  .search-controls {gap: 5px}
  .sidebar-prototype > .sidebar-source {--preview-gap: 5px}
  .preview-frame {height: clamp(72px, calc(100dvh - 244px), 112px); padding: 4px}
  .sidebar-prototype .engine-selector-button {padding-block: 5px}
  .bulk-confirm {padding: 6px 8px}
  .bulk-confirm p {margin-bottom: 4px}
}
@media (max-height: 300px) {
  .engine-dialog {overflow-y: auto}
  .engine-choices {min-height: min(80px, 28vh)}
}
@media (max-height: 280px) {
  .sidebar-prototype {padding-block: 4px; gap: 4px}
  .sidebar-prototype > .sidebar-source {--preview-min-height: 40px}
  .sidebar-prototype:has(.source-heading) {
    --ui-action-height: 34px;
    padding: 3px 8px;
    gap: 2px;
  }
  .search-controls {gap: 3px}
  .search-controls .sidebar-privacy {line-height: 1.25}
  .sidebar-prototype:has(.source-heading) .panel-feedback-footer .ui-link {min-height: 24px; padding: 1px 3px}
  .bulk-confirm {padding: 3px 5px}
  .bulk-confirm p {margin-bottom: 3px; font-size: 13px; line-height: 1.3}
  .bulk-confirm div {gap: 4px}
  .bulk-confirm .ui-button {padding-inline: 5px}
  .sidebar-prototype > .sidebar-source:has(.preview-thumbnails) {
    --preview-min-height: var(--ui-control-height);
    display: grid;
    grid-template-columns: minmax(0, 1fr) auto;
    align-items: center;
    min-height: var(--preview-min-height);
  }
  .sidebar-source:has(.preview-thumbnails) .preview-frame {height: var(--preview-min-height)}
  .panel-feedback-footer {padding-top: 0}
}
@media (max-width: 320px) {
  .panel-header h1,
  .dialog-heading {font-size: 16px}
  .source-shortcuts {flex-wrap: nowrap; gap: 4px}
  .source-shortcuts .ui-button {
    flex-basis: max-content;
    min-width: 0;
    padding-inline: 4px;
    overflow-wrap: anywhere;
  }
  .engine-choice-grid .engine-row {gap: 6px; padding-inline: 6px}
  .engine-choice-grid .engine-row img {display: none}
}
</style>
