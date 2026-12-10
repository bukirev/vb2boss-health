/**
 * Стартовый скрипт темы: применяется до первой отрисовки, чтобы не было
 * вспышки светлой темы. Читает только локальные настройки, ничего не отправляет.
 */
(() => {
  const root = document.documentElement;
  try {
    const raw = localStorage.getItem("vb2health.settings.v1");
    const settings = raw ? JSON.parse(raw) : null;
    root.dataset.theme = ["auto", "dark", "light"].includes(settings?.theme)
      ? settings.theme
      : "auto";
    root.dataset.density = ["comfortable", "compact", "minimal"].includes(settings?.density)
      ? settings.density
      : "comfortable";
  } catch {
    root.dataset.theme = "auto";
    root.dataset.density = "comfortable";
  }
})();
