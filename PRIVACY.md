# Whinchat Privacy Notes

Whinchat is a local desktop app with no Whinchat account, no telemetry, no analytics, no ads, no update checks, and no automatic publishing. It only contacts local services on `127.0.0.1` when you use them.

## What is stored on your PC

Whinchat saves only settings in `%APPDATA%\Whinchat\settings.json`:

- The folder you chose, your notice acceptance time, window position and size, shortcut choices, and the microphone, content-protection, and match-by-meaning switches.
- Uninstalling Whinchat removes the program but leaves `%APPDATA%\Whinchat`. Delete that folder yourself if you also want to remove settings.

Electron also creates its own technical files and caches in `%APPDATA%\Whinchat`; they do not hold call audio, heard words, searches, or file text.

Whinchat does not save transcripts, call audio, search history, file text, or passages. The file index and meaning vectors are in memory only and are rebuilt at startup.

## What leaves your PC

Nothing leaves your PC. Whinchat has no cloud service and does not send data to any remote server.

- **Speech** is transcribed by the bundled local `whisper-server` over a random loopback port and random request path.
- **Match by meaning** is optional. If you install Ollama and `embeddinggemma`, Whinchat sends text only to Ollama at `http://127.0.0.1:11434`. It never accepts cloud or remote model tags and never follows redirects.
- **Files** are read only from the folder you choose. Files outside that folder and links or junctions are not opened or followed.

## Audio, files, and memory

- **Audio:** system audio is captured only while **Listen** is on; the microphone is captured only if you enable it and listen. Audio stays in memory and is discarded after transcription. Heard words clear two minutes after each heard piece is heard, or immediately on **Stop**.
- **Files:** your folder is read-only to Whinchat. The separate file-reading process has time and memory limits. A damaged, locked, scanned, password-protected, unsupported, or oversized file is skipped and listed with a reason.
- **Overlay protection:** content protection is on by default so supported screen capture does not include the overlay. This is best effort and does not hide it from a phone camera or someone in the room.

## Your controls

- Press **Stop** to stop listening and clear heard results immediately.
- Turn off the microphone in Settings if you only want system audio.
- Turn off match by meaning in Settings at any time.
- Press the panic-hide shortcut (default `Ctrl+Alt+F12`) to hide the overlay and stop listening at once.
- Delete `%APPDATA%\Whinchat` to remove all saved settings.

## Consent and lawful use

You are responsible for obtaining any consent required by law or policy before capturing people or calls, and for following workplace, school, meeting-host, and platform rules. Do not use Whinchat for exams, tests, or any setting where outside help is not allowed. It has no feature to detect, avoid, or block proctoring or monitoring software. See the README's notice section.

## Security reporting

Please report security issues privately to RPL@ridgepost-labs.net as described in [SECURITY.md](SECURITY.md).