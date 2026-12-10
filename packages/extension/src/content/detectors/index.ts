/** Detectors barrel export */

export * from './base';
export { YouTubeAdapter } from './youtube';
export { HDRezkaAdapter } from './hdrezka';
export { LordSerialsAdapter } from './lordserials';
export { KinoGoAdapter } from './kinogo';
export { SeasonvarAdapter } from './seasonvar';
export { GenericAdapter } from './generic';
export { KinopoiskAdapter } from './kinopoisk';

// Import to trigger registration (specific sites first, generic last)
import './youtube';
import './hdrezka';
import './lordserials';
import './kinogo';
import './seasonvar';
import './kinopoisk';
import './generic';