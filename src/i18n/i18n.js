/* Traducción: t('Texto en español', ...args) devuelve el texto en el idioma activo.
   Las claves son el propio texto en español; {0}, {1}… se sustituyen por los argumentos.
   tn(n, '{0} fila', '{0} filas', …) elige singular o plural (n va en {0}).
   Sirve en el renderer (script) y en el proceso principal (require). */
(function (root) {
  const I18N = { lang: 'es', dict: {} };

  function fmt(s, args) {
    return s.replace(/\{(\d+)\}/g, (m, i) => (args[i] === undefined || args[i] === null ? '' : String(args[i])));
  }

  // En Windows los textos escritos para Mac se adaptan al vuelo: ⌘ → Ctrl, «Mac» → «PC», Finder → Explorador…
  // (se aplica a la plantilla, nunca a los argumentos: el nombre de un servidor no cambia)
  const IS_WIN = typeof process !== 'undefined' && process.platform
    ? process.platform === 'win32'
    : typeof navigator !== 'undefined' && /Windows/.test(navigator.userAgent);
  const GLYPH = { '⌃': 'Ctrl', '⌘': 'Ctrl', '⌥': 'Alt', '⇧': 'Shift' };
  const WIN_RULES = {
    es: [[/(en|con) el Llavero de macOS/g, '$1 el almacén seguro de Windows'], [/\ben Finder\b/g, 'en el Explorador de archivos'],
      [/barra de menús/g, 'bandeja del sistema'], [/\bmacOS\b/g, 'Windows'], [/\bMac\b/g, 'PC']],
    en: [[/the macOS Keychain/g, 'Windows encrypted storage'], [/\bmacOS Keychain\b/g, 'Windows encrypted storage'], [/\bin Finder\b/g, 'in File Explorer'],
      [/\bmenu bar\b/g, 'system tray'], [/\bmacOS\b/g, 'Windows'], [/\bMac\b/g, 'PC']],
  };
  const winCache = new Map();
  function forWin(s) {
    if (!/[⌃⌘⌥⇧]|[Mm]ac|Finder|menú|menu bar|Llavero|Keychain/.test(s)) return s;
    const key = I18N.lang + s;
    if (winCache.has(key)) return winCache.get(key);
    const shift = I18N.lang === 'es' ? 'Mayús' : 'Shift';
    let r = s.replace(/[⌃⌘⌥⇧]+/g, (m) => {
      const set = new Set([...m].map((c) => GLYPH[c]));
      return ['Ctrl', 'Alt', 'Shift'].filter((x) => set.has(x)).map((x) => (x === 'Shift' ? shift : x)).join('+') + '+';
    });
    for (const [re, to] of WIN_RULES[I18N.lang] || []) r = r.replace(re, to);
    winCache.set(key, r);
    return r;
  }

  function t(s, ...args) {
    if (s === null || s === undefined) return s;
    let out = (I18N.lang !== 'es' && I18N.dict[s]) || s;
    if (IS_WIN) out = forWin(out);
    return args.length ? fmt(out, args) : out;
  }

  function tn(n, one, many, ...rest) {
    return t(Number(n) === 1 ? one : many, n, ...rest);
  }

  // Como t(), pero los {n} pueden ser nodos del DOM: devuelve una lista para h(…, ...lista).
  function tx(s, ...parts) {
    return t(s).split(/(\{\d+\})/).map((p) => {
      const m = p.match(/^\{(\d+)\}$/);
      return m ? parts[Number(m[1])] : p;
    }).filter((x) => x !== '' && x !== undefined && x !== null);
  }

  function setLang(lang, dict) {
    I18N.lang = lang === 'en' ? 'en' : 'es';
    if (dict) I18N.dict = dict;
  }

  // Locale para fechas y números
  function locale() {
    return I18N.lang === 'en' ? 'en-US' : 'es';
  }

  const api = { _t: t, t, tn, tx, setLang, locale, lang: () => I18N.lang, isWin: IS_WIN, forWin };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else Object.assign(root, api);
})(typeof window !== 'undefined' ? window : this);
