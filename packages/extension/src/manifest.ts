import packageJson from '../package.json';

const isDev = (globalThis as any).process?.env?.NODE_ENV === 'development';

export default {
  manifest_version: 3,
  name: isDev ? '[DEV] English Subtitle Learner' : 'English Subtitle Learner',
  version: packageJson.version,
  description: 'Dual interactive subtitles for YouTube and HTML5/HLS video players. Click or drag words to translate, listen, and sync to Telegram.',
  icons: {
    16: 'src/assets/icons/icon-16.png',
    32: 'src/assets/icons/icon-32.png',
    48: 'src/assets/icons/icon-48.png',
    128: 'src/assets/icons/icon-128.png',
  },
  action: {
    default_popup: 'src/popup/index.html',
    default_title: 'English Subtitle Learner',
    default_icon: {
      16: 'src/assets/icons/icon-16.png',
      32: 'src/assets/icons/icon-32.png',
      48: 'src/assets/icons/icon-48.png',
      128: 'src/assets/icons/icon-128.png',
    },
  },
  options_page: 'src/options/index.html',
  background: {
    service_worker: 'src/background/index.ts',
    type: 'module',
  },
  content_scripts: [
    {
      matches: ['<all_urls>'],
      js: ['src/content/main-bridge.ts'],
      run_at: 'document_start',
      match_about_blank: true,
      all_frames: true,
      world: 'MAIN',
    },
    {
      matches: ['<all_urls>'],
      js: ['src/content/index.ts'],
      css: ['src/content/overlay/styles.css'],
      run_at: 'document_idle',
      match_about_blank: true,
      all_frames: true,
    },
  ],
  permissions: [
    'storage',
    'activeTab',
    'scripting',
    'contextMenus',
    'notifications',
  ],
  host_permissions: [
    '<all_urls>',
  ],
  web_accessible_resources: [
    {
      resources: ['src/assets/*', 'src/content/overlay/styles.css'],
      matches: ['<all_urls>'],
    },
  ],
  content_security_policy: {
    extension_pages: "script-src 'self' 'wasm-unsafe-eval'; object-src 'self'",
  },
};
