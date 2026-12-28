# Ark UI Solid navigation menu

This private package carries the navigation-menu source and its local imports from Chakra UI's [Ark UI commit d4c7d42](https://github.com/chakra-ui/ark/commit/d4c7d4235709a7bd1f585684f2c340185700b617), which updated Ark UI to Solid 2.0.5. The npm release named `6.0.0-next.0` predates the Solid 2 port. The `src/` files and [MIT license](LICENSE) are unmodified upstream files. The local manifest exposes `@ark-ui/solid/navigation-menu` and retains the upstream dependency versions and Solid peer requirements.

Reproduce the package contents with Git and Python 3 in a scratch directory. Run the script against a local Ark UI clone containing the pinned commit.

```sh
python3 /path/to/extract.py /path/to/ark /tmp/ark-ui-solid-d4c7d42
```

The extractor reads the navigation-menu entry point at the pinned commit and follows its relative imports and re-exports. It copies the files and license byte for byte and generates the local manifest. Compare the generated `src/`, `LICENSE` and `package.json` with the vendored copies. Replace the local package and rerun the navigation checks when Ark UI publishes a release that includes the Solid 2.0.5 port.
