import {aiChatUrls} from './aiProviders.js';

export const releaseEngines = [
  'googleLens',
  'bing',
  'yandex',
  'tineye',
  'baidu',
  'sogou',
  'pinterest',
  'saucenao',
  'shein',
  'wildberries',
  ...(process.env.TARGET_ENV === 'chrome' ? Object.keys(aiChatUrls) : [])
];
