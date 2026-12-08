<div align="center">

<img src="icons/icon128.png" width="96" alt="Grabadora de Llamadas">

# Grabadora de Llamadas

**Graba el audio de tus videollamadas en Chrome, en archivos ligeros, y conviértelas en transcripciones y minutas con IA.**

Gratis · Código abierto · Sin servidores · Para Chrome y Edge

[English](README.md) · **Español**

[Cómo funciona (artículo)](https://danielamoros.com/grabar-videollamadas-chrome/) · [Instalar](#instalar) · [Usar](#usar) · [IA](#transcribir-y-resumir-con-ia) · [Privacidad](#privacidad)

</div>

<p align="center">
  <img src="https://danielamoros.com/wp-content/uploads/2026/12/grabadora-llamadas-biblioteca.webp" alt="Biblioteca de la Grabadora de Llamadas" width="760">
</p>

## Por qué existe

Grabar tus reuniones es una gran práctica: puedes retomar cualquier tema semanas después, con las palabras exactas de quien lo dijo. Pero las opciones que había no me convencían. Los resúmenes automáticos de las plataformas te dan un resumen, no la llamada completa, y grabar con OBS deja archivos de unos 3 GB por hora.

Esta extensión graba **solo el audio**: la pestaña de la llamada mezclada con tu micrófono, en MP3. Una hora pesa unos **15 MB**.

La historia completa, con tutorial paso a paso, está en el blog: **[Grabar videollamadas en Chrome: así funciona mi grabadora gratis y de código abierto](https://danielamoros.com/grabar-videollamadas-chrome/)**.

## Qué hace

| | |
| --- | --- |
| 🎙️ **Graba pestaña + micrófono** | Meet, Zoom web, Teams web o cualquier pestaña, en segundo plano, con una ventanita flotante. |
| 🪶 **Archivos ligeros** | MP3 calidad voz (~15 MB por hora) o WAV si lo prefieres. |
| 🗣️ **Sabe quién habla** | Mapa de tramos Tú / Otros y, en Google Meet, nombres de participantes y subtítulos. |
| 📝 **Transcribe y resume** | Con Gemini u OpenAI usando tu propia clave, o con un prompt listo para la IA que ya pagas. |
| ⏱️ **Reproductor sincronizado** | Toca cualquier `[mm:ss]` de la transcripción y escuchas ese momento. |
| 🛟 **No pierdes nada** | Autoguardado: si Chrome se cierra a media llamada, lo grabado se recupera. |
| 📂 **Carga audios** | Sube MP3, M4A, WAV, MP4 o WebM grabados en otro lado y transcríbelos igual. |

## Instalar

**[Instalar desde Chrome Web Store](https://chromewebstore.google.com/detail/grabadora-de-llamadas/fnllgbmiblbghlnfahmbgkffaombniho)** (se actualiza sola).

Mientras tanto, desde el código:

1. Descarga este repositorio (**Code → Download ZIP**) y descomprímelo, o clónalo.
2. Abre `chrome://extensions` (o `edge://extensions`).
3. Activa **Modo de desarrollador**.
4. **Cargar descomprimida** y elige la carpeta.
5. En la página de bienvenida, pulsa **Permitir micrófono**.

## Usar

1. Entra a tu llamada en una pestaña del navegador.
2. Icono de la extensión → **Grabar esta pestaña**, o el atajo:

   | Sistema | Atajo |
   | --- | --- |
   | Windows y Linux | `Alt` + `Shift` + `R` |
   | Mac | `⌥ Option` + `Shift` + `R` |

   Puedes cambiarlo en `chrome://extensions/shortcuts`. En Linux, si `Alt+Shift` cambia la distribución del teclado, asigna otro ahí.
3. Cierra el menú si quieres: la grabación sigue. La ventanita flotante se arrastra, se minimiza a un punto, se oculta o se saca a una mini-ventana siempre al frente.
4. Termina con el botón, con el mismo atajo, cerrando la pestaña o colgando en Google Meet (se detecta solo).

El archivo queda en `Descargas/Grabaciones/` y también en la **Biblioteca** de la extensión.

> Solo graba llamadas abiertas en el navegador. Las apps de escritorio (Zoom o Teams instalados) no.

## Transcribir y resumir con IA

Tres caminos, elige el que te acomode:

- **Whisper en tu computadora** (gratis, sin internet): descarga el MP3 y transcríbelo con [Whisper](https://github.com/openai/whisper).
- **Dentro de la extensión, con tu propia clave**:
  - **Gemini (Google):** transcribe distinguiendo hablantes. Tiene capa gratuita ([Google AI Studio](https://aistudio.google.com)).
  - **ChatGPT (OpenAI):** transcribe en partes de 10 minutos, sin distinguir hablantes.
  - **Claude (Anthropic):** solo analiza texto (su API no acepta audio).
- **Solo prompt:** genera las instrucciones listas para pegar en ChatGPT, Gemini o Claude junto con el audio o la transcripción.

Con la transcripción pides resumen, minuta, pendientes o recomendaciones. Las instrucciones se pueden editar y se guardan, y puedes regenerar un resumen sin volver a pagar la transcripción.

## Privacidad

- **No hay servidor del autor.** Las grabaciones y transcripciones viven solo en tu navegador (IndexedDB) y en tu carpeta de Descargas.
- Si usas la IA, el audio va **directo** de tu computadora al proveedor que elijas. El que se sube a Gemini se borra de Google al terminar.
- Las claves de API se guardan cifradas con **AES-256-GCM** y una llave no exportable que crea el navegador. PIN opcional (PBKDF2-SHA256, 600 000 iteraciones). Recomendado: pon un límite de gasto en cada proveedor.
- Avisa siempre a los participantes antes de grabar; las leyes cambian según el país.

## Estructura del código

| Archivo | Qué hace |
| --- | --- |
| `background.js` | Service worker, orquesta todo. |
| `offscreen.js`, `pcm-worklet.js` | Captura, mezcla y guardado PCM en IndexedDB. |
| `encoder-worker.js`, `vendor/lame.min.js` | Exporta a WAV y MP3. |
| `content/widget.js`, `content/meet-detector.js` | Ventanita flotante y detección de fin de llamada en Meet. |
| `popup.*`, `onboarding.*`, `recordings.*` | Interfaz y Biblioteca. |
| `recordings-ai.js`, `lib/ai.js`, `lib/prompts.js` | Transcripción y resúmenes con Gemini, OpenAI y Claude. |
| `lib/vault.js` | Cifrado de las claves de API. |

¿Encontraste un error o tienes una idea? Abre un [issue](https://github.com/danielamorosm/grabadorachrome/issues) o un pull request.

## Licencia

[MIT](LICENSE): úsala, revísala y adáptala libremente. `vendor/lame.min.js` es [lamejs](https://github.com/zhuker/lamejs) (LGPL v3) y conserva su propia licencia.

---

<div align="center">

Hecho con mucho amor por **Daniel Amorós** · [danielamoros.com](https://danielamoros.com/)

Si te ahorra tiempo, puedes [invitarme un café](https://www.paypal.com/paypalme/soydanielamoros/5USD) ☕

</div>
