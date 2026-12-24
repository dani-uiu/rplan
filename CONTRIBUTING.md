# Contributing to rplan

Thanks for helping. Bug reports with a small `.plan` file that shows the problem are as useful as code.

## Set up

You need [Rust](https://rustup.rs) (stable) and, for the interface tests, Node 22+ and Chrome or Edge.

```
git clone https://github.com/dani-uiu/rplan
cd rplan
cargo run --release -- demo demo.plan
cargo run --release -- demo.plan
```

There is no build step for the interface: its scripts and styles are in `src/ui/` and are built into the
program, so run `cargo build` again after changing them.

The web version also needs `rustup target add wasm32-unknown-unknown`:

```
node web/build.mjs && node web/serve.mjs
```

## Test

```
cargo test --release
cargo build --release && node tests/ui_test.mjs target/release/rplan      # rplan.exe on Windows
node web/build.mjs && node tests/web_test.mjs
```

## Before you write code

- Read [docs/DESIGN.md](docs/DESIGN.md) for how rplan should feel and [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md)
  for how it is put together and where a new feature goes.
- For something large, open an issue first, so nobody's work is wasted.
- rplan has almost no dependencies, on purpose. A pull request that adds one should say why it is worth it.
- A change in how dates are computed needs a test with the dates you expect and where they come from.

## License

rplan is source-available, not open source. By contributing you accept section 4 of the [license](LICENSE): you keep your
copyright, and you let the author use, change, distribute, sell and relicense your work as part of rplan.
