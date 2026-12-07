# API de comentarios (portal de RaxoShell)

La app envía cada reporte de error, sugerencia o solicitud con una petición HTTP al portal.
La dirección se configura en `src/main/config.js` (`feedbackUrl`) o con la variable de entorno `RAXOSHELL_FEEDBACK_URL`.
Mientras está vacía, los envíos quedan guardados en la app como «Pendiente» y se mandan solos cuando se configure
(al arrancar y cada 30 minutos).

## Petición

```
POST {feedbackUrl}
Content-Type: application/json
User-Agent: RaxoShell/<versión>
```

```json
{
  "schema": 1,
  "id": "6f1c…-uuid",                // generado por la app; úsalo para no duplicar si llega dos veces
  "type": "bug",                      // "bug" | "idea" | "request"
  "title": "La terminal se queda en blanco al reconectar",
  "description": "…",
  "steps": "1. …",                    // solo en "bug", opcional
  "expected": "…",                    // solo en "bug", opcional
  "email": "persona@ejemplo.com",     // opcional, para responder
  "createdAt": "2026-11-29T08:30:00.000Z",
  "app": { "name": "RaxoShell", "version": "0.1.0", "channel": "direct", "lang": "es" },
  "diagnostics": {                    // solo si el usuario marcó «Incluir información técnica»
    "os": "macOS 26.2", "arch": "arm64", "electron": "38.8.6", "chrome": "140.0…",
    "channel": "direct", "lang": "es",
    "servers": { "count": 3, "profiles": 2, "postgres": 1, "redis": 0, "auth": { "key": 3 } },
    "settings": { "pollSeconds": 3, "termTheme": "raxoshell", "termNewConnection": true, "language": "auto" },
    "keys": 2,
    "recentErrors": [
      { "at": "2026-11-29T08:29:12.000Z", "source": "term:open", "message": "Autenticación fallida…", "count": 1 }
    ]
  }
}
```

Privacidad: los textos de `recentErrors` se anonimizan antes de guardarse. Nombres de servidores, hosts y usuarios pasan a
«servidor1»/«usuario», las IPs a `x.x.x.x`, los correos a `[email]` y la carpeta personal a `~`. El usuario puede ver
exactamente lo que se envía («Ver qué se envía») antes de mandarlo.

## Respuesta

| Código | Qué hace la app |
|---|---|
| `2xx` | Lo marca como **Enviado**. Si el cuerpo es `{ "id": "…", "url": "…" }` los guarda (para enlazar al seguimiento en el portal). |
| `4xx` | Lo marca como **Rechazado** (no reintenta solo; el usuario puede reintentar). |
| `5xx`, sin red o >15 s | Sigue **Pendiente** y se reintenta más tarde. |

Recomendado en el portal: aceptar el mismo `id` dos veces sin duplicar (idempotencia) y limitar el tamaño (la app ya
recorta: título 200, descripción 10 000, pasos 5 000 caracteres).
