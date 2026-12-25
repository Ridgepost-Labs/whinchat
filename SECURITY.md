# Security Policy

## Supported versions

Security fixes are provided for the latest release line (currently **1.0.x**).

## Reporting a vulnerability

Please report security problems privately by email to **RPL@ridgepost-labs.net** instead of posting exploit details publicly. Include steps to reproduce and the affected version. Never send real API keys, transcripts, file contents, or other personal data; redact them.

This is a small volunteer project, so response times are best-effort. Please allow time for a fix before public disclosure.

## Scope and design notes

- In scope: the Electron main/preload/renderer code, IPC channels, local data storage, packaging configuration, and the bundled speech runtime.
- Out of scope: third-party components such as Electron, Chromium, whisper.cpp, Microsoft runtime files, or Ollama; vulnerabilities requiring an attacker who already has code execution as your Windows user; and cloud AI services you choose to install separately.
- Layer boundaries: overlay content protection is best effort and does not hide the window from a phone camera or someone in the room. The app is a normal desktop process and is not designed to evade monitoring or proctoring software.
- Secrets at rest: Whinchat stores only settings and has no passwords or API keys. If you use Ollama, its model and service are managed by Ollama, not Whinchat.
- Network boundary: the renderer blocks navigation, windows, downloads, and remote URLs; main-process speech and optional Ollama calls are loopback-only and do not follow redirects. No cloud, telemetry, or updates are built in.