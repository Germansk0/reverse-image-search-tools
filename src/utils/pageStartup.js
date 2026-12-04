import {createApp, ref, watchEffect} from 'vue';
import {configApp, loadFonts} from 'utils/app';
import {configVuetify} from 'utils/vuetify';
import {getText, initializeDocumentLocale} from 'utils/uiLocale';

export async function mountExtensionPage(Component) {
  await initializeDocumentLocale();
  const startup = document.getElementById('page-startup');
  const status = startup.querySelector('[role="status"]');
  const reloadButton = startup.querySelector('button');
  const page = startup.dataset.page;
  const startupFailed = ref(false);
  watchEffect(() => {
    status.textContent = getText(`pageStartup_${page}${startupFailed.value ? 'Error' : 'Opening'}`);
    reloadButton.textContent = getText('ui_reload');
    reloadButton.hidden = !startupFailed.value;
  });
  reloadButton.addEventListener('click', () => window.location.reload());

  function showError(error) {
    console.error('Could not open extension page', error);
    startupFailed.value = true;
  }

  const app = createApp(Component, {
    onReady: () => { startup.hidden = true; },
    onStartupError: showError
  });

  try {
    await loadFonts(['400 14px Roboto', '500 14px Roboto']);
    await configApp(app);
    await configVuetify(app);
    app.mount('#app');
  } catch (error) {
    showError(error);
  }
}
