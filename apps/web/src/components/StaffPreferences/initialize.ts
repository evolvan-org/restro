/**
 * Runs before first paint: applies the saved staff language. The theme is fixed (Espresso, always
 * dark via `<html className="dark">`), so there is no theme preference to restore.
 */
export const initializeStaffPreferences = `
(() => {
  const root = document.documentElement;
  const read = () => {
    try {
      const locale = localStorage.getItem('restro-locale');
      root.lang = locale === 'es' || locale === 'fr' ? locale : 'en';
    } catch {}
  };
  read();
  addEventListener('storage', (event) => {
    if (event.key === null || event.key === 'restro-locale') read();
  });
})();
`;
