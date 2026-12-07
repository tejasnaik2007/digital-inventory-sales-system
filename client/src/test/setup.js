import '@testing-library/jest-dom/vitest';

class Observer {
  observe() {}
  unobserve() {}
  disconnect() {}
}

globalThis.IntersectionObserver = Observer;
globalThis.ResizeObserver = Observer;
window.matchMedia = () => ({
  matches: false,
  addEventListener() {},
  removeEventListener() {},
});
window.scrollTo = () => {};
