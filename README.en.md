<div align="center">

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="brand-kit/svg/lockup/desket-b3a-framed-dark.svg">
  <source media="(prefers-color-scheme: light)" srcset="brand-kit/svg/lockup/desket-b3a-framed-light.svg">
  <img src="brand-kit/svg/lockup/desket-b3a-framed-light.svg" height="64" alt="Desket">
</picture>

# Desket Core

[简体中文](README.md) · English

Desket Core (`@desket/core`) is the shared TypeScript library embedded by Desket desktop and mobile clients. It implements character instance lifecycle, state and routine progression, dialogue orchestration, memory recall, worldbooks, story timelines, and presentation protocols. Windowing, persistence, networking, audio playback, and system credentials are supplied by each platform host.

[Build and Verify](#build-and-verify) · [Integration](#integration) · [Development](#development) · [Related Repositories](#related-repositories)

</div>

## Build and Verify

Building and testing requires Bun 1.4.4. Run `bun run check` at the repository root to execute strict TypeScript typechecking, bundle `dist/desket-core.js` for native hosts, and run the test suite (including Bun and QuickJS/WASM embedded tests):

```sh
git clone https://github.com/Time-Inside-Studio/desket-core.git
cd desket-core
bun install --frozen-lockfile --ignore-scripts
bun run check
```

Verify host RPC packet parsing from the repository root:

```sh
bun -e 'import { parseRpcPacket } from "./src/host.ts"; console.log(parseRpcPacket({ id: 1, method: "role.open" })?.method)'
```

Printing `role.open` confirms the packet passes validation; changing `id` to `0` returns `null`. See [test/host.test.ts](test/host.test.ts) for framing and timeout behavior.

## Integration

| Use Case | Entry Point & Reference |
| --- | --- |
| Direct TypeScript / bundler import | Inspect [src/index.ts](src/index.ts) or import subpaths declared in [package.json](package.json) (e.g. `@desket/core/runtime`, `@desket/core/dialogue`, `@desket/core/presentation`) |
| Native app JS embedding | Load `dist/desket-core.js` once per JS context and access exports on `globalThis.DesketCore`; see [test/embedded.test.ts](test/embedded.test.ts) |
| Multi-character runtime & isolation | Share a runtime registry per process, bind each role to its package and profile, and inject platform ports; see [test/runtime.test.ts](test/runtime.test.ts) |
| Host RPC & presentation rendering | Implement Host Protocol v1, Platform Adapter ports, and Presentation Protocol v1 (IR / Plan / receipts) as specified in [docs/protocols.md](docs/protocols.md) |

Desket desktop consumes this repository via a source snapshot (`src/shared/core/`); Apple and Android clients embed `dist/desket-core.js` with pinned commit and digest metadata.

## Development

When changing runtime lifecycle or isolation logic, run the runtime test before the full check:

```sh
bun test ./test/runtime.test.ts
bun run check
```

See the [Contributing Guide](docs/contributing/README.md) and [Protocol Reference](docs/protocols.md) (Chinese) for module boundaries, host ports, desktop snapshot syncing, and release steps.

## Related Repositories

| Repository | Description |
| --- | --- |
| [desket](https://github.com/Time-Inside-Studio/desket) | Desktop client for Windows and macOS |
| [desket-pocket-apple](https://github.com/Time-Inside-Studio/desket-pocket-apple) | Apple client (iPhone / iPad) |
| [desket-pocket-android](https://github.com/Time-Inside-Studio/desket-pocket-android) | Android client |
