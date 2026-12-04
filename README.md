# Grabadora de Llamadas (Chrome / Edge)

Graba el audio de una pestaña (Meet, Zoom web, Teams web, YouTube…) **mezclado con tu micrófono**, en segundo plano, con una ventanita flotante. Al terminar te pregunta si lo quieres en **MP3 o WAV**.

## Instalar
1. Abre `chrome://extensions` (o `edge://extensions`).
2. Activa **Modo de desarrollador**.
3. **Cargar descomprimida** → selecciona esta carpeta.
4. Se abre una página de bienvenida: pulsa **Permitir micrófono**.

## Usar
- En la pestaña de la llamada: icono de la extensión → **Grabar esta pestaña**, o `Alt+Shift+R`.
- Puedes cerrar el menú: la grabación sigue (vive en un *offscreen document*).
- Ventanita flotante: arrástrala, **–** la minimiza a un punto, el ojo la oculta (modo discreto), el botón de pantalla la **saca** a una mini-ventana que queda siempre al frente.
- Finaliza con el botón, con `Alt+Shift+R`, cerrando la pestaña o colgando en Google Meet (detección automática).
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

## Notas
- Formato por defecto: **MP3** (se puede cambiar a "Preguntar" o WAV en el menú).
- Por seguridad, Chrome solo deja **iniciar** la captura con un clic en la extensión o el atajo.
- Calidad "Voz" (16 kHz mono): ~15 MB/h en MP3 64 kbps. "Alta": 44.1 kHz.
- Si Chrome se cierra a mitad de llamada, lo grabado se recupera en la Biblioteca.

## Autor
Hecho por **Daniel Amorós** — [danielamoros.com](https://danielamoros.com/)

## Apoya el proyecto
Si la extensión te ahorra tiempo, puedes invitarme un café: **[Donar 5 USD con PayPal](https://www.paypal.com/paypalme/soydanielamoros/5USD)** 💜

## Archivos
- `background.js` — service worker, orquesta todo.
- `offscreen.js` + `pcm-worklet.js` — captura, mezcla y guardado PCM en IndexedDB.
- `encoder-worker.js` + `vendor/lame.min.js` — exporta WAV / MP3.
- `content/widget.js` — widget flotante; `content/meet-detector.js` — fin de llamada en Meet.
- `popup.*`, `onboarding.*`, `recordings.*` — interfaz.
