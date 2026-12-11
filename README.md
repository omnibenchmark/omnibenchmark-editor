# omnibenchmark-editor

Editor support for [OmniBenchmark](https://github.com/omnibenchmark/omnibenchmark)
plan files (`benchmark.yaml`): inline diagnostics, quick fixes, completion and
hover docs.

The editor does not check the plan itself. It asks the `ob` you have installed:

- `ob validate plan --format json` for the diagnostics and their fixes;
- `ob schema` for the JSON schema behind completion and hover;
- `ob describe plan --symbols` for the ids of the plan: which outputs,
  environments and stages there are, and where.

So what the editor reports is what `ob` reports, for the version you run.

## Status

Early development. The plan is in
[omnibenchmark#439](https://github.com/omnibenchmark/omnibenchmark/issues/439).

| Editor | Folder | State |
|---|---|---|
| VS Code | [`vscode/`](vscode/README.md) | diagnostics, quick fixes, completion, hover and go to definition; not published yet |

Other editors can already use the schema and the command-line output without
this repository: see
[Editor support](https://docs.omnibenchmark.org/latest/editor-support/) in the
OmniBenchmark docs.

## Requirements

- `ob` with `ob validate plan --format json` (omnibenchmark 0.8.1 or later).
- `ob schema` for completion and hover (the first release after 0.8.2).
- `ob describe plan --symbols` for the ids of a plan (not released yet).

## Layout

Each editor has its own folder, with its own README on how to build, test and
install it.

## Releases

The editors are released together, under one version.

- Pull requests are squashed, and the title becomes the commit. Titles follow
  [Conventional Commits](https://www.conventionalcommits.org), with the editor
  as scope: `feat(vscode): ...`, `fix(vscode): ...`.
- On every push to `main`, [release-please](https://github.com/googleapis/release-please)
  opens or updates a release PR with the next version and the entries of
  [CHANGELOG.md](CHANGELOG.md). Edit the entries there before merging.
- Merging the release PR tags `vX.Y.Z`, creates the GitHub release and
  attaches the package of each editor.
- The release PR runs the checks only if the `RELEASE_PLEASE_TOKEN` secret is
  set. Without it, close and reopen the PR to start them.

Before 1.0.0, a `feat` raises the minor version and a `fix` the patch.

## License

Apache 2.0, see [LICENSE](LICENSE).
