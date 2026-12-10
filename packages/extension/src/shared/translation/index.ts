/** Translation module exports */

export type { TranslationProvider } from './providers';
export {
  LibreTranslateProvider,
  DeepLProvider,
  GoogleTranslateProvider,
  YandexTranslateProvider,
  getProvider,
  getAvailableProviders,
  getDefaultProvider,
} from './providers';

export type {
  TranslationResult,
  DictionaryDefinition,
} from '../types';