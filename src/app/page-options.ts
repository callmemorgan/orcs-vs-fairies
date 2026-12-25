const query = new URLSearchParams(location.search);
const local = location.hostname === '127.0.0.1';

/** Address options for development and measurements. They work only on this computer. */
export const pageOptions = {
  /** `?benchmark=1` runs the synthetic 100 unit battle. */
  benchmark: local && query.get('benchmark') === '1',
  /** `?lab=1` opens a battle in progress. Only the development server and `vite build --mode measure` have it. */
  lab: (import.meta.env.DEV || import.meta.env.MODE === 'measure') && local && query.get('lab') === '1',
  /** `?qa` reports the running match to the development server every five seconds. */
  qa: local && query.has('qa'),
  placeholderArt: query.get('art') === 'placeholder',
  editor: location.pathname.endsWith('/editor.html'),
};
