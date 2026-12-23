# Third-Party Notices

This tool is released under the MIT License (see the repository root [LICENSE](../../LICENSE)).

## Protocol Documentation Acknowledgements

The Canon BJNP framing and Canon PIXMA Generation 5 (`MP150`) scanner wire protocol implemented cleanly from scratch in `wasm/assembly/` and `src/shared/protocol.ts` are based on publicly documented open-source specifications and wire behavior from:

- **cups-bjnp** — Canon BJNP UDP/TCP framing, discovery, status, and session lifecycle documentation.
- **SANE (`sane-backends` — `pixma_mp150` / `pixma_bjnp`)** — Canon PIXMA Generation 5 command opcodes, XML `StartJob`/`ModeShift`/`EndJob` sequence, gamma LUT checksums, and 32-pixel-aligned scan parameter framing.

No GPL/LGPL source code was copied into this repository.

## Build-Time Development Dependencies

This project has **zero runtime dependencies**. The following open-source packages are used only at build/bundle time (`devDependencies` in `package.json`):

- **AssemblyScript** (`assemblyscript`) — Apache-2.0 License
- **esbuild** (`esbuild`) — MIT License
- **TypeScript** (`typescript`) — Apache-2.0 License
- **wbn** (`wbn`) — Apache-2.0 License
- **wbn-sign** (`wbn-sign`) — Apache-2.0 License
- **@types/node** (`@types/node`) — MIT License
