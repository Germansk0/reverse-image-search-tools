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
  ...(process.env.TARGET_ENV === 'chrome' ? ['chatgpt'] : [])
];
