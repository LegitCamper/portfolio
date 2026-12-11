# My Portfolio Site

The site is built using Rust and Rocket to achieve a fast static single page site.

Run UI interaction checks with Node.js (no packages required):

```sh
node --experimental-vm-modules site/tests/ui.test.mjs
```

The checks use DOM and game-loader stubs; verify responsive layout in a browser separately.
Local arcade builds and the resume PDF are generated assets, not committed files.
