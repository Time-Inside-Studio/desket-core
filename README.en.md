<div align="center">

<img src="brand-kit/png/lockup-bg/desket-b3a-framed-bg-light.png" height="74" alt="Desket">

# Desket Core

Shared TypeScript core library embedded by Desket desktop and mobile clients for runtime lifecycle, dialogue, memory, and presentation protocols

[简体中文](README.md) · **English**

[![Runtime](https://img.shields.io/badge/runtime-TypeScript%20%C2%B7%20ES2022-1D1815?style=flat-square)](#integration)
[![Toolchain](https://img.shields.io/badge/toolchain-Bun%201.4.4-4A423C?style=flat-square)](#build-from-source)
[![Targets](https://img.shields.io/badge/targets-Desktop%20%C2%B7%20Android%20%C2%B7%20Apple-766D66?style=flat-square)](#related-repositories)
[![License](https://img.shields.io/badge/license-MITNC--1.0-1D1815?style=flat-square)](LICENSE)

[Features](#features) · [Integration](#integration) · [Build from Source](#build-from-source) · [Related Repositories](#related-repositories)

</div>

## Features

- **Instance-isolated character runtime**: Shares an in-process registry across characters, binds each role to its package, profile, and write lease, serializes state commits, and cancels stale async work on role switches or shutdown.
- **State, routine, and appearance engine**: Implements care-meter progression, touch interactions, wardrobe draft validation, and outfit substate evaluation across platforms.
- **Dialogue orchestration & memory recall**: Standardizes session metadata, built-in lines, streaming online dialogue, budgeted memory recall, personal/collection worldbooks, and story timeline boundaries.
- **Host & Presentation Protocol v1**: Defines platform-agnostic adapter ports, framed RPC request/receipt codecs, and Presentation IR / Plan payloads driven autonomously by native players.
- **Zero host lock-in**: Targets ES2022 with windowing, persistence, networking, audio, and system credentials supplied by each host, verified in both Bun and QuickJS/WASM embedded runtimes.
- **Shared brand kit & cross-platform specs**: Centralizes the official [Brand Kit](brand-kit/README.md) and [Cross-Platform Dev Specs](dev-specs/README.md) (Chinese) used across desktop and mobile clients.

## Integration

Each platform host consumes Desket Core via TypeScript subpath imports, a pinned desktop source snapshot, or the bundled IIFE script:

| Consumer / Use Case | Entry Point | Notes & Reference |
| --- | --- | --- |
| Direct TypeScript / bundler import | [src/index.ts](src/index.ts) & [package.json](package.json) `exports` | 16 subpath entry points including `@desket/core/runtime`, `@desket/core/dialogue`, and `@desket/core/presentation` |
| Native app JS embedding | `dist/desket-core.js` (single-file IIFE) | Load once per JS context and access exports on `globalThis.DesketCore`; see [test/embedded.test.ts](test/embedded.test.ts) |
| Desket desktop | Source snapshot `src/shared/core/` + `snapshot.json` | Compiled directly by the desktop repo with per-module SHA-256 verification |
| Desket Pocket (Android / Apple) | Bundled `dist/desket-core.js` + `vendor.json` | Embedded in AndroidX JavaScriptEngine and Apple JavaScriptCore with pinned commit digests |

**Minimal runtime example**

```ts
import { createCoreRuntime, createRuntimeRegistry } from '@desket/core/runtime';

const registry = createRuntimeRegistry();
const runtime = createCoreRuntime({ registry, binding, platform, create: createRoleDriver });

const state = await runtime.ready;
if (state.phase === 'ready') {
  await runtime.activity('background', true);
  await runtime.activity('background', false);
}
const result = await runtime.close();
```

See the [Protocol Reference](docs/protocols.md) (Chinese) for Host Protocol v1, Platform Adapter ports, and Presentation Protocol v1, plus [test/runtime.test.ts](test/runtime.test.ts) and [test/host.test.ts](test/host.test.ts) for reference usage.

## Build from Source

Building and testing requires Bun 1.4.4. Run `bun run check` at the repository root to execute strict TypeScript typechecking, bundle `dist/desket-core.js` for native hosts, and run the full test suite (including Bun and QuickJS/WASM embedded tests):

```sh
git clone https://github.com/Time-Inside-Studio/desket-core.git
cd desket-core
bun install --frozen-lockfile --ignore-scripts
bun run check
```

**Common commands**

| Task | Command | Notes |
| --- | --- | --- |
| Focused runtime tests | `bun test ./test/runtime.test.ts` | Fast feedback when modifying lifecycle or isolation rules |
| Verify RPC packet parsing | `bun -e 'import { parseRpcPacket } from "./src/host.ts"; console.log(parseRpcPacket({ id: 1, method: "role.open" })?.method)'` | Prints `role.open` on valid input; changing `id` to `0` returns `null` |
| Bundle embedded script | `bun run build` | Builds `dist/desket-core.js` for Android and Apple hosts |

See the [Contributing Guide](docs/contributing/README.md) (Chinese) for module boundaries, desktop snapshot syncing, and release steps.

## Related Repositories

| Repository | Description |
| --- | --- |
| [desket](https://github.com/Time-Inside-Studio/desket) | Desktop client for Windows and macOS (includes package authoring tools) |
| [desket-pocket-android](https://github.com/Time-Inside-Studio/desket-pocket-android) | Native Android client for Desket Pocket |
| [desket-pocket-apple](https://github.com/Time-Inside-Studio/desket-pocket-apple) | Native Apple client for Desket Pocket (iPhone / iPad) |

## Support

Starring the repository is the easiest way to support the project. Report bugs, protocol questions, and feature proposals on [GitHub Issues](https://github.com/Time-Inside-Studio/desket-core/issues).

## License

The project’s own code is licensed under the [MIT + NO CLAUDE License (MITNC-1.0)](LICENSE). Third-party components and resources are governed by their respective licenses.
