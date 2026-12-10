import overlayCss from './styles.css?inline';

/**
 * Creates a custom-tag Shadow DOM host completely isolated from host-page / video-player CSS.
 * Using a custom tag name (<esl-*>) prevents host selectors like `div` or `button` from matching.
 */
export function createShadowWidget(tagName: string): {
  host: HTMLElement;
  shadow: ShadowRoot;
} {
  const host = document.createElement(tagName);
  const shadow = host.attachShadow({ mode: 'open' });
  const style = document.createElement('style');
  style.textContent = `
    :host {
      all: initial !important;
      display: block !important;
      box-sizing: border-box !important;
      margin: 0 !important;
      padding: 0 !important;
      border: 0 !important;
      pointer-events: none !important;
      z-index: 2147483647 !important;
      font-family: -apple-system, BlinkMacSystemFont, 'SF Pro Display', 'Segoe UI', Roboto, sans-serif !important;
    }
    ${overlayCss}
  `;
  shadow.appendChild(style);
  return { host, shadow };
}
