# OmniBenchmark for VS Code

Checks [OmniBenchmark](https://github.com/omnibenchmark/omnibenchmark) benchmark
plans (`benchmark.yaml`) as you type.

- **Diagnostics** from `ob validate plan`: an input that names no output, an
  undeclared software environment, a missing environment file, and every
  other rule of the plan, at the place that breaks it.
- **Quick fixes** where `ob` knows one, such as `inptus:` to `inputs:`.
- **Completion and hover** from the schema of `ob`, through the
  [YAML extension](https://marketplace.visualstudio.com/items?itemName=redhat.vscode-yaml).
- **The ids of your plan**: after `inputs:` the outputs it declares are
  offered, after `software_environment:` its environments, and likewise for
  `gather`, `exclude`, `over` and the labels of `requires`. Go to Definition
  jumps from an id to where it is declared, Find All References lists where
  it is named, and hover says what it is.
- **A module's `omnibenchmark.yaml`**: diagnostics and quick fixes from
  `ob validate module`, such as `entrypoint:` to `entrypoints:` or an
  entrypoint whose script is not in the module, and completion and hover
  from `ob schema --module`.

The extension checks nothing itself. It runs the `ob` you have installed, so
the editor reports what `ob validate plan` reports, for the version you use.

## Requirements

- `ob` from omnibenchmark 0.8.1 or later, for the diagnostics.
- An `ob` with `ob schema` (the first release after 0.8.2) and the YAML
  extension, for completion and hover. Without them the diagnostics still
  work.
- An `ob` with `ob describe plan --symbols` (not released yet), for the ids
  of the plan.
- An `ob` with `ob validate module --stdin-filename` and
  `ob schema --module` (not released yet), for a module's
  `omnibenchmark.yaml`.
- Linux or macOS, as `ob` itself. On Windows, use WSL or a remote session.

## Which `ob` is used

The `ob` on `PATH`, as the editor sees it. The extension does not look into
pixi, conda or virtual environments on its own.

- Start the editor from a shell where `ob` runs, for example after
  `conda activate omnibenchmark` or inside `pixi shell`: `code .`
- Or set `omnibenchmark.obPath` to the absolute path of the executable. A
  workspace may set it too, so the extension is off in a workspace you have
  not trusted.

The extension looks for `ob` when you open the first plan, not before.

The language status item of a YAML file (`{}` in the status bar) shows the
version in use. Run **OmniBenchmark: Find ob Again and Reload the Schema**
after you install or upgrade `ob`.

## Which files are plans

A YAML file is a plan if its name matches `omnibenchmark.plans.include`
(default `**/benchmark*.{yaml,yml}`), or if it has the top-level keys
`stages:` and `software_backend:`. To check any other `.yaml` or `.yml` file,
run **OmniBenchmark: Validate This File as a Plan**: it is then checked like
a plan until you close it.

A file named `omnibenchmark.yaml` is the configuration of a module, and is
checked as one. Its scripts are looked for in its folder. The citation and
license of the module are not checked in the editor: run `ob validate module`
in a terminal for those.

## Settings

| Setting                               | Default                        | What it does                                  |
| ------------------------------------- | ------------------------------ | --------------------------------------------- |
| `omnibenchmark.obPath`                | empty                          | Path to `ob`, in place of the one on `PATH`   |
| `omnibenchmark.plans.include`         | `["**/benchmark*.{yaml,yml}"]` | Files that are plans                          |
| `omnibenchmark.plans.detectByContent` | `true`                         | Also find plans by their top-level keys       |
| `omnibenchmark.modules.enable`        | `true`                         | Check a module's `omnibenchmark.yaml`         |
| `omnibenchmark.validate.run`          | `onType`                       | `onType`, `onSave` or `off`                   |
| `omnibenchmark.validate.ignore`       | `[]`                           | Codes to hide, such as `missing-file`         |
| `omnibenchmark.schema.enable`         | `true`                         | Give the schema of `ob` to the YAML extension |

## Good to know

- With the schema in use, the YAML extension reports syntax errors, missing
  fields, unknown keys and wrong types. The extension hides `ob`'s findings
  for those, so each shows once, and keeps `ob`'s quick fixes for them.
- A field that the `api_version` of the plan does not have is reported by
  both, so it may show twice.
- `ob` lists the ids of a plan only while it is valid YAML, and it is asked
  a moment after you stop typing. Until it answers, and while a line is half
  typed, completion offers the ids of the last text `ob` could read.
- The ids are listed whatever `omnibenchmark.validate.run` says: that
  setting is for the diagnostics.
- A plan with a `# yaml-language-server: $schema=...` line keeps the schema
  that line names.

## Development

The tests run a real `ob`, the one on `PATH` or the one `OB` names. It needs
`ob schema`.

```bash
npm install
npm run lint          # eslint and prettier
npm test              # unit tests
npm run test:vscode   # in a downloaded VS Code, alone and with the YAML extension
npm run package       # omnibenchmark-<version>.vsix, with the changelog of the repository
```

`OB=/path/to/ob npm test` uses another `ob` than the one on `PATH`. Press F5 in
this folder to start VS Code with the extension.

To format, lint and type-check before every commit, install
[pre-commit](https://pre-commit.com) and run `pre-commit install` once at the
top of the repository.

Install the package with **Extensions: Install from VSIX...**.

| File               | What it holds                                        |
| ------------------ | ---------------------------------------------------- |
| `src/ob.ts`        | finding and running `ob`                             |
| `src/findings.ts`  | the JSON of `ob validate plan` and `validate module` |
| `src/positions.ts` | lines and columns of `ob` to offsets in the editor   |
| `src/schema.ts`    | the schema of `ob` for the YAML extension            |
| `src/extension.ts` | the editor: when to check, diagnostics, quick fixes  |

Only the last two import `vscode`.
