# Whinchat

**A private, local-only overlay that shows exact passages from your own files while you are on a call.**

Whinchat sits above your other windows. It listens for questions from the other side of a call and shows the passages in a folder of your own documents that best match, with the file name and page or heading. It quotes your files exactly and never writes an answer, summary, or rewording of its own.

Whinchat has no account, no subscription, no telemetry, and no cloud connection. Speech recognition runs on this PC with the included whisper.cpp model. Keyword search works with no AI at all. Match by meaning is optional and uses a local Ollama instance if you install one.

Publisher: Ridgepost Labs · Contact: RPL@ridgepost-labs.net · Website: https://ridgepost-labs.net

## Install

1. Run `Whinchat-Setup-1.0.0.exe`. The installer will be on the project's GitHub Releases page.
2. Choose the folder where you want Whinchat installed. The installer is for the current Windows user only and does not need an administrator prompt.
3. Start Whinchat from the Start menu or the desktop shortcut.
4. Read the notice, accept it, choose your files folder in **Settings**, and optionally turn on the microphone. Press **Start listening** when you are ready.

The installer is **unsigned**, so Windows SmartScreen may show an “unknown publisher” warning. The speech program, the speech model, and the Microsoft Visual C++ runtime files needed by the speech program are included; Whinchat never has to download speech files while installing or starting.

Whinchat does not include Ollama. **Match by meaning** is optional. Without it, keyword search still works. To use match by meaning:

1. Install Ollama from **https://ollama.com**.
2. Run **`ollama pull embeddinggemma`** in a terminal.

Whinchat only talks to Ollama at `http://127.0.0.1:11434` and only accepts the local `embeddinggemma` model. It refuses cloud or remote model tags.

### Uninstall

Uninstall Whinchat from Windows **Settings → Apps → Installed apps**. Uninstalling removes the program. It leaves your settings in `%APPDATA%\Whinchat`; to remove those too, delete that folder after uninstalling.

## What it does with audio and files

- **Audio stays in memory.** While listening, Whinchat captures system audio, or system audio plus the microphone if you turn the microphone on. Audio is transcribed locally and is never written to disk. Heard words, questions, and ordinary speech stay in memory and each piece clears two minutes after it was heard or when you press **Stop**. Nothing records a transcript or a call.
- **Only exact file passages are shown.** Choose one folder. Whinchat reads `.txt`, `.md`, `.docx`, and `.pdf` files with selectable text and shows exact passages, with the file name and page or heading. It never generates an answer or summary. If nothing matches well, it says **Nothing found in your files.**
- **Your files are read-only.** Whinchat never edits or deletes a file. The file index and passages exist only in memory and are rebuilt at startup. Whinchat saves only its settings in `%APPDATA%\Whinchat\settings.json`; Electron also creates its own technical files and caches in `%APPDATA%\Whinchat`, and they do not hold call audio, heard words, searches, or file text.
- **No network service learns from you.** The window cannot load remote pages or follow downloads. Speech and optional Ollama calls go only to `127.0.0.1` and never follow redirects. There are no accounts, analytics, telemetry, update checks, or automatic publishing.
## Using Whinchat

- The overlay has **Start / Stop listening**, a search box, the heard question, and up to three passages. Each passage shows its file name and page or heading, with **Copy** and **Open file**.
- **Pin** keeps passages still. While pinned, a new question shows **New question heard** until you press it.
- Every heard piece—questions, ordinary speech, unfinished fragments, and words shown by the shortcut—expires two minutes after it was heard. Expiry removes that piece from memory, the heard line, and the stored query. Passages stay until a new result, **Stop**, or clearing, and pinned passages never move or disappear on their own. **Stop** clears heard results but keeps a typed-search result.
- If system audio ends or cannot start while the microphone keeps working, a persistent notice says Whinchat is still listening through the microphone. After three consecutive transcription failures, a persistent notice says speech is not being transcribed.
- If match by meaning is off or Ollama is unavailable, a quiet note on the overlay says answers may be missed. Settings shows how to turn it on.
- Only one copy runs. Starting Whinchat again brings the first window forward.
- The tray icon is red while listening. Its menu has **Show / Hide**, **Start / Stop listening**, **Settings**, and **Quit**.
- Default shortcuts (changeable in Settings; unavailable shortcuts say so there):

| Action | Default |
|---|---|
| Show / hide | Ctrl+Alt+F9 |
| Start / stop listening | Ctrl+Alt+F10 |
| Search the last thing heard | Ctrl+Alt+F11 |
| Hide at once and stop listening | Ctrl+Alt+F12 |

Ctrl+Alt+F11 searches the last non-small-talk utterance, including a question the normal question detector missed.

The overlay uses Windows content protection by default, so it is left out of screen sharing and screen capture where Windows supports it. This is best effort and does not hide it from a phone camera or someone in the room. You can turn content protection off in Settings.

## Notice — required before listening works

Listening captures other people on the call. Laws differ from place to place, and some places require everyone's consent. **You are responsible for having that consent.** Do not use Whinchat for exams, tests, or any setting where outside help is not allowed. Audio and heard words stay in memory on this PC and are discarded when you press Stop or after two minutes. There is no feature that detects, avoids, or blocks proctoring, monitoring, or anti-cheat software.

## Limits

- Windows 11 x64 only. No Linux or macOS build, installer signing, cloud AI, saved transcripts or notes, screen reading, multiple folders, `.xlsx`, `.pptx`, scanned-file OCR, or AI-written answers.
- One chosen folder and its subfolders. Reads `.txt`, `.md`, `.docx`, and `.pdf` with text. Limits: 500 files and 25 MB each. Skipped files are listed in Settings with the reason. Locked, missing, time-limited, or failed-reader files are retried about every 30 seconds; **Rescan** reads every file again while keeping unchanged meaning vectors.
- Passages target about 80–150 words at paragraph or heading breaks; short files produce shorter passages.
- Keyword search works with no AI, handles common word endings and accented Latin letters, and keeps single digits such as `tier 3`. Match by meaning is optional and local. It uses embeddinggemma, keeps vectors in memory only for unchanged passages, embeds only new or changed passages, and shows progress in Settings. It only accepts `embeddinggemma` and refuses tags containing `cloud` or any `remote_host` / `remote_model` value, checking again before each use.
- System audio is the default listening source. The microphone is a separate setting, off by default. Only “you” and “them” are separated, not individual speakers.
- Shortcuts can fail to register if another program already owns them; Settings reports that.
- Speech accuracy depends on audio quality and accents. Whinchat aims to show a result within 4 seconds after the end of a question and displays its measured time.
- Whinchat is an ordinary desktop process. It is not designed to evade proctoring or monitoring software and does not hide from Task Manager or system monitors.
## Responsible use

- **Get consent and follow the law.** Recording, eavesdropping, and privacy laws vary. Some places require one person's consent; many require everyone's consent. You are responsible for complying with the law and with workplace, school, meeting-host, and platform rules.
- **Do not use it for exams or tests.** Whinchat is not allowed for exams, tests, or any setting where outside help is not allowed, and it has no feature to avoid or defeat monitoring.
- **Be careful with other people's data.** Your files and call audio can contain sensitive information. Only choose files you are allowed to use and only listen when you have permission.
- **You are responsible for optional models.** If you install Ollama or another local component, follow that component's license and security guidance. Whinchat never installs Ollama for you.

## Privacy and security

- Passages are copied exactly from files. Whinchat never generates an answer, summary, or rewording, and says **Nothing found in your files.** for weak or missing matches.
- Audio, heard words, searches, and file text stay in memory. The file index is in memory only and rebuilt at startup. Whinchat saves only its settings in `%APPDATA%\Whinchat`; Electron also creates its own technical files and caches in `%APPDATA%\Whinchat`, and they do not hold call audio, heard words, searches, or file text.
- The renderer has context isolation, sandbox, no Node access, a strict content security policy, sender-checked IPC, navigation/window/download blocking, and audio-only permissions after the notice. A result arriving does not take keyboard focus.
- Only the main process contacts Ollama and whisper-server, only on `127.0.0.1`, without following redirects. No cloud, accounts, telemetry, update checks, or automatic publishing.
- Speech uses whisper.cpp’s `whisper-server` with the bundled `small.en` model on a random loopback port and random request path per run, tuned locally to 4–8 threads and a 1024 audio context. It starts only on Start and is ended on Stop, Quit, or a crash by a watchdog process.
- Files are only read. Files outside the chosen folder, and links or junctions, are never opened or followed. File reading uses a separate process with time and memory limits; `.docx` archives are checked for zip bombs, and a password-protected PDF is listed as **password protected** instead of damaged.
- See [PRIVACY.md](PRIVACY.md) for privacy notes and [SECURITY.md](SECURITY.md) for how to report a security problem privately.

## Developer steps

Requirements: Windows 11 x64, Node.js 22 or newer, npm, and Git (for a source checkout). The installed app needs none of these.

```powershell
npm ci
npm start
```

`npm ci` installs Electron and development tools. If Electron’s binary is not present, run `node node_modules/electron/install.js` once, then `npm start`.

The source copy expects speech files beside the code. They are ignored by Git. Run `./scripts/get-speech-files.ps1` to download and verify them from the official addresses, or place them manually:

- `bin\whisper\` needs `whisper-server.exe`, `whisper.dll`, `ggml.dll`, `ggml-base.dll`, every `ggml-cpu-*.dll`, and the Microsoft runtime DLLs `msvcp140.dll`, `vcruntime140.dll`, `vcruntime140_1.dll`, and `vcomp140.dll`. The speech binaries come from the official `ggml-org/whisper.cpp` Windows x64 build (tested with nightly `b5907`, 9,168,428 bytes for the original archive, SHA-256 `ecca07b277d943e9b9f4712856a144b857271a6b333104e511e1988e80db582b`). The four runtime DLLs are from Microsoft’s official Visual C++ Redistributable x64, version `14.44.35211.0`; see [PACKAGES.md](PACKAGES.md). The other whisper.cpp example programs, tests, and SDL2 are not needed.
- `models\ggml-small.en.bin` comes from the official `ggerganov/whisper.cpp` model repository, revision `5359861c739e955e79d9a303bcbc70fb988958b1` (487,614,201 bytes, SHA-256 `c6138d6d58ecc8322097e0f987c32f1be8bb0a18532a3f88f734d1bbf9c41e5d`).
- Optional for match by meaning: Ollama at `http://127.0.0.1:11434` with `embeddinggemma:latest`. Never use a cloud or remote model.
Tests:

```powershell
npm test
npm run test:window
npm run benchmark
```

`npm test` runs the headless suite (117 tests) with the made-up 18-file Harborlight Kite Works folder, computer-made speech WAVs, a fake local Ollama, and the real local whisper-server when installed. `npm run test:window` briefly opens the app (ask for approval before running it), uses no sound or microphone, and covers offline behavior, synthetic speech, Stop during a delayed audio start, and single-instance reveal. `npm run benchmark` runs the frozen 40 questions against local Ollama `embeddinggemma` and prints the full table.

Build the unsigned per-user installer:

```powershell
npm run build:win
```

Output: `dist\Whinchat-Setup-1.0.0.exe`. Publishing and automatic updates are off. The packaged app contains only the program, its runtime files, the needed speech files and model, and third-party notices; tests, fixtures, build scripts, Git files, logs, and local paths are excluded.

Package versions and licenses are in [PACKAGES.md](PACKAGES.md). Third-party license texts are in `THIRD-PARTY-NOTICES.txt`, which is also installed with Whinchat. Version history is in [CHANGELOG.md](CHANGELOG.md).

## License

MIT, Copyright (c) 2026 Ridgepost Labs. `src/audio.js` and the loopback handler are adapted from Glasswing under the same MIT notice; see [LICENSE](LICENSE).