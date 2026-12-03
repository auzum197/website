# Astro + React + TypeScript + shadcn/ui

This is a template for a new Astro project with React, TypeScript, and shadcn/ui.

## Adding components

To add components to your app, run the following command:

```bash
npx shadcn@latest add button
```

This will place the ui components in the `src/components` directory.

## Using components

To use the components in your app, import them in an `.astro` file:

```astro
---
import { Button } from "@/components/ui/button"
---

<html lang="en">
  <head>
    <meta charset="utf-8" />
    <meta name="viewport" content="width=device-width" />
    <title>Astro App</title>
  </head>
  <body>
    <div class="grid h-screen place-items-center content-center">
      <Button>Button</Button>
    </div>
  </body>
</html>
```

## Address signatures module

The playground needs `src/assets/address-signatures.wasm`. CI builds it from `wasm/`. To build it for local work:

```bash
wasm/build.sh
```

The build needs Rust 1.97.1 with `rust-src`, a clang with a WebAssembly backend (Homebrew LLVM on macOS), and `wasm-opt` from Binaryen.
