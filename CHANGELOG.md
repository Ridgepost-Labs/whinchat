# Changelog

## v1.0.0 — 2026-12-25

First release of Whinchat.

### Added
- Private, local-only Windows overlay that shows exact passages from a chosen folder during a call.
- Local speech recognition with bundled whisper.cpp `whisper-server`, the `small.en` model, and the required Microsoft Visual C++ runtime files.
- Keyword search that works without AI, plus optional local match by meaning through Ollama and `embeddinggemma`.
- Exact passages from `.txt`, `.md`, `.docx`, and `.pdf` files with file name and page or heading.
- First-run consent notice, content protection, one-folder read-only index, separate file-reader process, two-minute heard-word expiry, Pin, Stop, shortcuts, and tray controls.
- Unsigned per-user Windows x64 installer named `Whinchat-Setup-1.0.0.exe`; no administrator prompt, no automatic updates, and no publishing.
- `THIRD-PARTY-NOTICES.txt`, privacy notes, and security policy.