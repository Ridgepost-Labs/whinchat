# Packages and licenses

Pinned direct packages (`package.json` has exact versions, no ranges):

| Package | Version | License | Use |
|---|---:|---|---|
| electron | 45.8.2 | MIT | Desktop runtime (development and packaged app) |
| electron-builder | 26.18.0 | MIT | Build the Windows installer (development only) |
| mammoth | 1.13.1 | BSD-2-Clause | Read `.docx` text |
| pdfjs-dist | 6.5.438 | Apache-2.0 | Read text from `.pdf` |

## Runtime speech files

Included in the installer as `resources\bin\whisper\` and `resources\models\`:

| File | Reason | Size | SHA-256 |
|---|---|---:|---|
| whisper-server.exe | Local speech HTTP server | 747,520 | `214418f6705775f8a10fa21f9e4c76f1cd64b3446253cb4d6d9ce0d7c54e9292` |
| whisper.dll | Speech inference | 1,315,840 | `9b97c86cc0980bf630c673916b2ab7a3f8f591bc8ed59361210d21d111b61e79` |
| ggml.dll | ggml graph and API | 62,464 | `854b3c776bf7b5dfe12dc64206a81fece241582d49adff87346b934e1f006361` |
| ggml-base.dll | ggml base functions | 730,112 | `8d39c07aa87336605b9f635a620dca54717a05ee469a0a8360a98548c13f79f0` |
| ggml-cpu-alderlake.dll | CPU backend | 1,020,928 | `ad8f82b0844638d32ae3430164253c2959c6ced3df91dfe537bf4a4659a78192` |
| ggml-cpu-cannonlake.dll | CPU backend | 1,064,448 | `ee77279108cabd969f343d59e1b276cd4865e253fd9a95ff2964a3ffc8deb1e1` |
| ggml-cpu-cascadelake.dll | CPU backend | 1,069,056 | `5fc36128c3fd4bdd9695a15a6fb107f0ddae8dfdfff5ebeb2c164cb86fab6c44` |
| ggml-cpu-haswell.dll | CPU backend | 1,021,952 | `4f73242546d21ac9d969d7f0b65b59425b6735f200a282217e4bcdb1241b7412` |
| ggml-cpu-icelake.dll | CPU backend | 1,069,056 | `0c81fb0c1eb667d16704db6769746452204765948e0acccf5a4ac0c24d48de87` |
| ggml-cpu-sandybridge.dll | CPU backend | 1,051,136 | `7359322839c10611644a5f4905ae2bf94727f0d75199f7952c0156bbc07428a4` |
| ggml-cpu-skylakex.dll | CPU backend | 1,064,448 | `1677c24c9dfc47e78af1a23151c39d7275198bc6195c6d3c6b303ab845527d48` |
| ggml-cpu-sse42.dll | CPU backend | 854,016 | `12750ca1f363f89aac65897eec07e263f529fd4935d0ee12922663c7904b95e2` |
| ggml-cpu-x64.dll | CPU backend | 859,136 | `c693e520294a5c4c664676d32a5adbd4dd4afc737abd7f722299833d46807ad1` |
| ggml-small.en.bin | `small.en` speech model | 487,614,201 | `c6138d6d58ecc8322097e0f987c32f1be8bb0a18532a3f88f734d1bbf9c41e5d` |

All nine `ggml-cpu-*.dll` files are kept because each PC loads the backend matching its CPU. The other whisper.cpp programs, test executables, bench/stream tools, `SDL2.dll`, and model files are not included. The model revision is `5359861c739e955e79d9a303bcbc70fb988958b1` from `ggerganov/whisper.cpp`.

### Microsoft Visual C++ runtime

`whisper-server.exe`, `whisper.dll`, `ggml.dll`, `ggml-base.dll`, and the CPU backends import the Microsoft Visual C++ runtime. A new PC may not have it, so these four files are included beside `whisper-server.exe`. They were extracted from Microsoft’s official Visual C++ Redistributable x64, version `14.44.35211.0` (`https://aka.ms/vs/17/release/vc_redist.x64.exe`, SHA-256 `CC0FF0EB1DC3F5188AE6300FAEF32BF5BEEBA4BDD6E8E445A9184072096B713B`):

| File | Version | Size | SHA-256 |
|---|---:|---:|---|
| msvcp140.dll | 14.44.35211.0 | 557,728 | `0f885b509a685d2bbfa652fed26b5fb31d88fbdab0a978c641d1c7b8aa460aa9` |
| vcruntime140.dll | 14.44.35211.0 | 124,544 | `d5e4d9a3e835fa679450145d6a7d94e36573a509317111904d9b3712c30d9066` |
| vcruntime140_1.dll | 14.44.35211.0 | 49,792 | `1f2d41c4aa5db0bc33ebf7b66d72943a817d7ce6cbe880502a9403823633093f` |
| vcomp140.dll | 14.44.35211.0 | 193,152 | `55aba23cdcd6484fbb06f4155b8ca75adfce7a881f10afd0c49457165e677164` |

## Production npm packages

These packages are included in the installed app:

| Package | Version | License |
|---|---:|---|
| mammoth | 1.13.1 | BSD-2-Clause |
| pdfjs-dist | 6.5.438 | Apache-2.0 |
| @xmldom/xmldom | 0.8.15 | MIT |
| argparse | 3.0.5 | PSF-2.0 |
| base64-js | 1.5.1 | MIT |
| dingbat-to-unicode | 1.0.2 | BSD-2-Clause |
| jszip | 3.10.2 | (MIT OR GPL-3.0-or-later) |
| lop | 0.4.2 | BSD-2-Clause |
| underscore | 1.13.9 | MIT |
| xmlbuilder | 10.1.1 | MIT |
| lie | 3.3.0 | MIT |
| pako | 1.0.11 | (MIT AND Zlib) |
| readable-stream | 2.3.8 | MIT |
| setimmediate | 1.0.5 | MIT |
| duck | 0.1.12 | BSD |
| option | 0.2.4 | BSD-2-Clause |
| immediate | 3.0.6 | MIT |
| core-util-is | 1.0.3 | MIT |
| inherits | 2.0.4 | ISC |
| isarray | 1.0.0 | MIT |
| process-nextick-args | 2.0.1 | MIT |
| safe-buffer | 5.1.2 | MIT |
| string_decoder | 1.1.1 | MIT |
| util-deprecate | 1.0.2 | MIT |

`@napi-rs/canvas` and its Windows package are optional PDF rendering dependencies present in the development install but excluded from the installer; PDF text extraction does not use them.

Electron 45.8.2 is included as the desktop runtime, with Chromium bundled inside Electron. Full license texts for whisper.cpp, the speech model, Electron, Chromium, every production npm package, and the Microsoft runtime note are in [THIRD-PARTY-NOTICES.txt](THIRD-PARTY-NOTICES.txt).

Development-only tools include `electron-builder` 26.18.0 and its dependency tree; they are not included in the installed app. `npm audit --omit=dev` reports **0 vulnerabilities** in production packages. The full development-tree audit reports 8 findings (7 moderate, 1 high) in build tooling; package versions are pinned in `package-lock.json`.