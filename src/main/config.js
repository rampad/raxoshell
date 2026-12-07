// Direcciones del servicio de RaxoShell. Vacías mientras no exista el portal.
// RAXOSHELL_FEEDBACK_URL permite probar con otro servidor sin tocar el código.
module.exports = {
  // POST JSON con cada error, sugerencia o solicitud (ver docs/feedback-api.md).
  feedbackUrl: process.env.RAXOSHELL_FEEDBACK_URL || '',
  // Página del portal que el usuario puede abrir (seguimiento de sus envíos, novedades…).
  portalUrl: process.env.RAXOSHELL_PORTAL_URL || '',
};
