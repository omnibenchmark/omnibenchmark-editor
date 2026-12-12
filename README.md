# omnibenchmark-editor

Editor support for [OmniBenchmark](https://github.com/omnibenchmark/omnibenchmark)
plan files (`benchmark.yaml`) and module configurations (`omnibenchmark.yaml`):
inline diagnostics, quick fixes, completion, hover docs, and go to definition
for the ids of a plan.

The editor does not check the files itself. It asks the `ob` you have installed:

- `ob validate plan --format json` for the diagnostics of a plan and their fixes;
- `ob validate module` for those of a module's `omnibenchmark.yaml`;
- `ob schema` and `ob schema --module` for the JSON schemas behind completion
  and hover;
- `ob describe plan --symbols` for the ids of the plan: which outputs,
  environments and stages there are, and where.

So what the editor reports is what `ob` reports, for the version you run.

## Status

| Editor | Folder | State |
|---|---|---|
| VS Code | [`vscode/`](vscode/README.md) | plans and module configurations: diagnostics, quick fixes, completion, hover, go to definition and references |

Other editors can already use the schema and the command-line output without
this repository: see
[Editor support](https://docs.omnibenchmark.org/latest/editor-support/) in the
OmniBenchmark docs.

## Requirements

- omnibenchmark 0.8.3 or later for everything the editor does.
- 0.8.1 or 0.8.2 give the diagnostics of a plan alone: `ob schema`,
  `ob describe plan --symbols` and `ob validate module` came in 0.8.3.
- Linux or macOS, as `ob` itself. On Windows, use WSL or a remote session.

## Layout

Each editor has its own folder, with its own README on how to build, test and
install it. CI runs the tests of each editor on Linux and macOS, against a real
`ob`.

Dependabot proposes updates monthly. It leaves alone the majors of `@types/vscode`
and `@types/node`, which follow the lowest VS Code the extension supports, and of
`typescript`, until `typescript-eslint` accepts the next one.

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
- The same run publishes the VS Code extension to the
  [VS Code Marketplace](https://marketplace.visualstudio.com/vscode) and to
  [Open VSX](https://open-vsx.org), with trusted publishing: no tokens. Each
  registry has a trusted-publishing policy for `omnibenchmark/omnibenchmark-editor`
  and the workflow `release.yml`, on the publisher (Marketplace) or the
  namespace (Open VSX) `omnibenchmark`.
- GitHub starts no checks for the release PR, as release-please opens it with
  the default token: the release workflow starts them on its branch each time
  it opens or updates the PR.

Before 1.0.0, a `feat` raises the minor version and a `fix` the patch.

## License

Apache 2.0, see [LICENSE](LICENSE).
