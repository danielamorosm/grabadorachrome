# Grabadora de Llamadas (Chrome / Edge)

Graba el audio de una pestaña (Meet, Zoom web, Teams web, YouTube…) **mezclado con tu micrófono**, en segundo plano, con una ventanita flotante, y lo descarga en **MP3 o WAV**. Opcionalmente lo transcribe y resume con IA usando **tu propia clave**.

**Todo se queda en tu computadora.** No hay servidor del autor: las grabaciones viven en IndexedDB del navegador y, solo si usas la IA, el audio va directo al proveedor que elijas (Gemini, OpenAI o Claude). El código está aquí para que lo revises.

## Instalar
Desde la **Chrome Web Store** (recomendado: se actualiza sola). <!-- TODO: enlace a la ficha -->

O a mano, desde el código:
1. Abre `chrome://extensions` (o `edge://extensions`).
2. Activa **Modo de desarrollador**.
3. **Cargar descomprimida** → selecciona esta carpeta.
4. Se abre una página de bienvenida: pulsa **Permitir micrófono**.

## Usar
- En la pestaña de la llamada: icono de la extensión → **Grabar esta pestaña**, o con el atajo `Alt+Shift+R` (Windows y Linux) / `⌥ Option+Shift+R` (Mac).
- Puedes cerrar el menú: la grabación sigue (vive en un *offscreen document*).
- Ventanita flotante: arrástrala, **–** la minimiza a un punto, el ojo la oculta (modo discreto), el botón de pantalla la **saca** a una mini-ventana que queda siempre al frente.
- Finaliza con el botón, con el mismo atajo, cerrando la pestaña o colgando en Google Meet (detección automática).
- El atajo se puede cambiar en `chrome://extensions/shortcuts`. En Linux, si `Alt+Shift` cambia la distribución del teclado en tu escritorio, asigna otro ahí.
- Archivos en `Descargas/Grabaciones/`. Todo queda también en la **Biblioteca** (icono de nota musical) para volver a descargar en otro formato.

## Prompt para IA (v1.1)
En la Biblioteca, cada grabación tiene **✨ Prompt IA**: eliges para qué lo quieres (resumen general, lista de pendientes, minuta para correo con acuerdos, recomendaciones sobre cómo llevaste la llamada o solo transcripción), y genera un prompt listo para pegar en ChatGPT / Gemini / Claude junto con el MP3.

El prompt incluye metadatos medidos por la grabadora:
- **Mapa de quién habla**: tramos de "Tú" (micrófono) vs "Otros" (audio de la llamada) y % de tiempo de habla.
- **Participantes** leídos de Google Meet (mejor esfuerzo; editables en el diálogo).
- Tu nombre y un contexto opcional.

## Identificar quién habla en Google Meet (v1.2)
Mientras grabas una llamada de Meet, la extensión observa la página:
- **Indicador de audio de cada recuadro**: cuando Meet anima las barritas de alguien, se registra su nombre y el tramo de tiempo. La ventanita muestra en vivo `🗣 Nombre`.
- **Subtítulos (CC)**: si los activas en Meet, se guardan con el nombre de cada persona. Es lo más fiable. Se pueden bajar como `.txt` desde el diálogo de Prompt IA.
Ambos datos se agregan al prompt para la IA. Meet no tiene API para esto: si Google cambia su página puede dejar de funcionar; en ese caso queda el mapa Tú/Otros.

## Transcribir y resumir con IA (v1.3)
En la Biblioteca, **✨ Resumir con IA** transcribe y analiza la llamada sin salir de la extensión, con **tu propia clave de API**:
- **Gemini (Google)**: escucha el audio y transcribe con hablantes. Tiene nivel gratuito.
- **ChatGPT (OpenAI)**: transcribe el audio en partes de 10 min (sin distinguir hablantes) y analiza.
- **Claude (Anthropic)**: solo analiza el texto; su API no acepta audio, así que necesitas también Gemini o ChatGPT para transcribir.

La transcripción se guarda con la grabación, así que pedir otro resultado (pendientes, minuta, coaching…) no vuelve a cobrar la transcripción. El audio que se sube a Gemini se borra de Google al terminar.

**Seguridad de las claves** (`lib/vault.js`): se guardan cifradas con AES-256-GCM. La llave de cifrado se genera en el navegador como *no exportable*, así que copiar los datos guardados de la extensión no sirve para usar las claves. Con un **PIN** opcional (PBKDF2-SHA256, 600 000 iteraciones) quedan protegidas incluso si alguien copia el perfil completo de Chrome. Recomendado: poner un límite de gasto en la cuenta de cada proveedor.

## Novedades v1.4–1.5
- **Cargar audio**: sube un audio o video (MP3, M4A, WAV, MP4, WebM…) grabado en otro lado y transcríbelo igual.
- **Transcripción por partes**: llamadas largas se transcriben en segmentos y se verifica que no falten tramos (marca los huecos si los hay).
- **Reproductor sincronizado**: escucha la llamada junto a la transcripción; la línea que suena se resalta y al mover la barra salta al tramo correspondiente. Clic en cualquier `[mm:ss]` para ir a ese momento.
- **Instrucciones editables**: el prompt por defecto de cada resultado se puede ajustar (se guarda) y se pueden añadir comentarios solo para una regeneración.
- **Regenerar resumen** sin volver a transcribir (no vuelve a cobrar el audio).

## Notas
- Formato por defecto: **MP3** (se puede cambiar a "Preguntar" o WAV en el menú).
- Por seguridad, Chrome solo deja **iniciar** la captura con un clic en la extensión o el atajo.
- Calidad "Voz" (16 kHz mono): ~15 MB/h en MP3 64 kbps. "Alta": 44.1 kHz.
- Si Chrome se cierra a mitad de llamada, lo grabado se recupera en la Biblioteca.

## Licencia
[MIT](LICENSE). `vendor/lame.min.js` es [lamejs](https://github.com/zhuker/lamejs) (LGPL v3) y conserva su propia licencia.

## Autor
Hecho por **Daniel Amorós** — [danielamoros.com](https://danielamoros.com/)

## Apoya el proyecto
Si la extensión te ahorra tiempo, puedes invitarme un café: **[Donar 5 USD con PayPal](https://www.paypal.com/paypalme/soydanielamoros/5USD)** 💜

## Archivos
- `background.js` — service worker, orquesta todo.
- `offscreen.js` + `pcm-worklet.js` — captura, mezcla y guardado PCM en IndexedDB.
- `encoder-worker.js` + `vendor/lame.min.js` — exporta WAV / MP3.
- `content/widget.js` — widget flotante; `content/meet-detector.js` — fin de llamada en Meet.
- `popup.*`, `onboarding.*`, `recordings.*` — interfaz; `recordings-ai.js` — transcribir y resumir con IA.
- `lib/ai.js` — llamadas a Gemini, OpenAI y Claude; `lib/vault.js` — cifrado de las claves de API.
