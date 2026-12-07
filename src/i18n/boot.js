/* Activa el idioma antes de cargar el resto de scripts (algunos crean textos al cargarse). */
setLang(window.api && window.api.lang, window.EN);
document.documentElement.lang = lang();
// Textos fijos del HTML (barra lateral): <span data-t>Texto</span>
for (const el of document.querySelectorAll('[data-t]')) el.textContent = t(el.textContent.trim());
