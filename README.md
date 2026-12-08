<div align="center">

<img src="icons/icon128.png" width="96" alt="Call Recorder">

# Call Recorder

**Record the audio of your video calls in Chrome as small files, then turn them into transcripts and meeting notes with AI.**

Free · Open source · No servers · For Chrome and Edge

**English** · [Español](README.es.md)

[How it works (article)](https://danielamoros.com/record-video-calls-chrome/) · [Install](#install) · [Use](#use) · [AI](#transcribe-and-summarize-with-ai) · [Privacy](#privacy)

</div>

<p align="center">
  <img src="https://danielamoros.com/wp-content/uploads/2026/12/grabadora-llamadas-biblioteca.webp" alt="Call Recorder library" width="760">
</p>

## Why it exists

Recording your meetings is a great habit: weeks later you can pick any topic back up, with the exact words of whoever said it. But the options out there didn't convince me. The built-in meeting assistants give you a summary, not the whole call, and recording with OBS left me with files of about 3 GB per hour.

This extension records **only the audio**: the call's tab mixed with your microphone, as MP3. One hour weighs about **15 MB**.

The full story, with a step-by-step tutorial, is on the blog: **[How to record video calls in Chrome with a free, open-source extension](https://danielamoros.com/record-video-calls-chrome/)**.

## What it does

| | |
| --- | --- |
| 🎙️ **Records tab + microphone** | Meet, Zoom web, Teams web or any tab, in the background, with a small floating widget. |
| 🪶 **Small files** | Voice-quality MP3 (~15 MB per hour), or WAV if you prefer. |
| 🗣️ **Knows who is speaking** | A You / Others timeline and, in Google Meet, participant names and captions. |
| 📝 **Transcribes and summarizes** | With Gemini or OpenAI using your own API key, or with a ready-made prompt for the AI you already pay for. |
| ⏱️ **Synced player** | Click any `[mm:ss]` in the transcript and hear that exact moment. |
| 🛟 **Nothing gets lost** | Autosave: if Chrome closes mid-call, the recording is recovered. |
| 📂 **Import audio** | Upload MP3, M4A, WAV, MP4 or WebM recorded elsewhere and transcribe it the same way. |

The interface is in English, or in Spanish if your browser is set to Spanish.

## Install

**[Install from the Chrome Web Store](https://chromewebstore.google.com/detail/grabadora-de-llamadas/fnllgbmiblbghlnfahmbgkffaombniho)** (updates itself).

Meanwhile, from the source code:

1. Download this repository (**Code → Download ZIP**) and unzip it, or clone it.
2. Open `chrome://extensions` (or `edge://extensions`).
3. Turn on **Developer mode**.
4. Click **Load unpacked** and pick the folder.
5. On the welcome page, click **Allow microphone**.

## Use

1. Join your call in a browser tab.
2. Extension icon → **Record this tab**, or the shortcut:

   | System | Shortcut |
   | --- | --- |
   | Windows and Linux | `Alt` + `Shift` + `R` |
   | Mac | `⌥ Option` + `Shift` + `R` |

   You can change it at `chrome://extensions/shortcuts`. On Linux, if `Alt+Shift` switches your keyboard layout, assign a different one there.
3. Close the menu if you like: recording continues. The floating widget can be dragged, shrunk to a dot, hidden, or popped out into a mini window that stays on top.
4. Stop with the button, the same shortcut, by closing the tab, or by hanging up in Google Meet (detected automatically).

The file is saved to `Downloads/Grabaciones/` and also kept in the extension's **Library**.

> It only records calls open in the browser. Desktop apps (installed Zoom or Teams) are not captured.

## Transcribe and summarize with AI

Three ways, pick the one that suits you:

- **Whisper on your computer** (free, offline): download the MP3 and transcribe it with [Whisper](https://github.com/openai/whisper).
- **Inside the extension, with your own key**:
  - **Gemini (Google):** transcribes and tells speakers apart. Has a free tier ([Google AI Studio](https://aistudio.google.com)).
  - **ChatGPT (OpenAI):** transcribes in 10-minute chunks, without telling speakers apart.
  - **Claude (Anthropic):** analyzes text only (its API doesn't take audio).
- **Prompt only:** builds instructions ready to paste into ChatGPT, Gemini or Claude along with the audio or the transcript.

From the transcript you can ask for a summary, meeting minutes, to-dos or feedback on how you ran the call. Instructions are editable and saved, and you can regenerate a summary without paying for the transcription again.

## Privacy

- **There is no author server.** Recordings and transcripts live only in your browser (IndexedDB) and your Downloads folder.
- If you use AI, the audio goes **straight** from your computer to the provider you choose. Audio uploaded to Gemini is deleted from Google when the job finishes.
- API keys are stored encrypted with **AES-256-GCM** and a non-exportable key created by the browser. Optional PIN (PBKDF2-SHA256, 600,000 iterations). Recommended: set a spending limit with each provider.
- Always tell participants before recording; the law varies by country.

## Code structure

| File | What it does |
| --- | --- |
| `background.js` | Service worker, orchestrates everything. |
| `offscreen.js`, `pcm-worklet.js` | Capture, mixing and PCM storage in IndexedDB. |
| `encoder-worker.js`, `vendor/lame.min.js` | Export to WAV and MP3. |
| `content/widget.js`, `content/meet-detector.js` | Floating widget and end-of-call detection in Meet. |
| `popup.*`, `onboarding.*`, `recordings.*` | Interface and Library. |
| `recordings-ai.js`, `lib/ai.js`, `lib/prompts.js` | Transcription and summaries with Gemini, OpenAI and Claude. |
| `lib/vault.js` | API key encryption. |
| `_locales/` | English and Spanish texts. |

Found a bug or have an idea? Open an [issue](https://github.com/danielamorosm/grabadorachrome/issues) or a pull request.

## License

[MIT](LICENSE): use it, read it and adapt it freely. `vendor/lame.min.js` is [lamejs](https://github.com/zhuker/lamejs) (LGPL v3) and keeps its own license.

---

<div align="center">

Made with lots of love by **Daniel Amorós** · [danielamoros.com](https://danielamoros.com/)

If it saves you time, you can [buy me a coffee](https://www.paypal.com/paypalme/soydanielamoros/5USD) ☕

</div>
