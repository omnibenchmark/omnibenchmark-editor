# omnibenchmark-editor

Editor support for [OmniBenchmark](https://github.com/omnibenchmark/omnibenchmark)
plan files (`benchmark.yaml`): inline diagnostics, quick fixes, completion and
hover docs.

The editor does not check the plan itself. It asks the `ob` you have installed:

- `ob validate plan --format json` for the diagnostics and their fixes;
- `ob schema` for the JSON schema behind completion and hover.

So what the editor reports is what `ob` reports, for the version you run.

## Status

Early development. The plan is in
[omnibenchmark#439](https://github.com/omnibenchmark/omnibenchmark/issues/439).

| Editor | Folder | State |
|---|---|---|
| VS Code | [`vscode/`](vscode/README.md) | diagnostics, quick fixes, completion and hover; not published yet |

Other editors can already use the schema and the command-line output without
this repository: see
[Editor support](https://docs.omnibenchmark.org/latest/editor-support/) in the
OmniBenchmark docs.

## Requirements

- `ob` with `ob validate plan --format json` (omnibenchmark 0.8.1 or later).
- `ob schema` for completion and hover (the first release after 0.8.2).

## Layout

Each editor has its own folder, with its own README on how to build, test and
install it.

## Releases

The editors are released together, under one version. [CHANGELOG.md](CHANGELOG.md)
lists what changed for each.

## License

Apache 2.0, see [LICENSE](LICENSE).
