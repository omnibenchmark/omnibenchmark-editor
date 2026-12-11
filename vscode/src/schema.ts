/**
 * Give the schema of the installed `ob` to the YAML extension, which then
 * completes keys and values and shows the description of a field on hover.
 *
 * The schema is not packaged with this extension: it is what `ob schema`
 * prints, so it describes the plan as the user's own `ob` reads it.
 */

import * as vscode from "vscode";

const YAML_EXTENSION = "redhat.vscode-yaml";
const SCHEME = "omnibenchmark";

/** What `redhat.vscode-yaml` exports. */
interface YamlExtensionApi {
  registerContributor(
    schema: string,
    requestSchema: (resource: string) => string | undefined,
    requestSchemaContent: (uri: string) => string | Promise<string> | undefined,
    label?: string,
  ): boolean;
}

export class PlanSchema {
  private generation = 0;
  private registering: Promise<boolean> | undefined;
  private registered = false;
  /** Whether `ob` gave a schema: undefined until that is known. */
  private has: boolean | undefined;

  /**
   * `isPlan` says whether the file at a URI is a plan. `content` gives the
   * schema once `ob` is found, or undefined if there is none.
   */
  constructor(
    private readonly isPlan: (resource: string) => boolean,
    private readonly content: () => Promise<string | undefined>,
  ) {}

  /** Whether the YAML extension has a schema of ours for plans. */
  get active(): boolean {
    return this.registered && this.has === true;
  }

  /** Whether the YAML extension is installed. */
  static get available(): boolean {
    return vscode.extensions.getExtension(YAML_EXTENSION) !== undefined;
  }

  /**
   * The schema is another one from now on, or there is none (`has` false).
   * A new URI makes the YAML extension ask for the content again.
   */
  changed(has: boolean | undefined): void {
    this.has = has;
    this.generation++;
  }

  /**
   * Tell the YAML extension, once, that plans have a schema of ours. It asks
   * for the content when it first checks a plan, and waits for `ob` then: a
   * plan that is open before `ob` is found is checked against the schema
   * too. Returns whether the YAML extension took it.
   */
  register(): Promise<boolean> {
    this.registering ??= this.contribute().then((taken) => {
      this.registered = taken;
      return taken;
    });
    return this.registering;
  }

  private async contribute(): Promise<boolean> {
    const extension = vscode.extensions.getExtension(YAML_EXTENSION);
    if (extension === undefined) {
      return false;
    }
    const api = (await extension.activate()) as YamlExtensionApi | undefined;
    if (typeof api?.registerContributor !== "function") {
      return false;
    }
    return api.registerContributor(
      SCHEME,
      (resource) =>
        this.has !== false && this.isPlan(resource)
          ? `${SCHEME}://schema/plan-${this.generation}.json`
          : undefined,
      (uri) =>
        uri.startsWith(`${SCHEME}://`)
          ? // No schema after all: one that allows everything.
            this.content().then((content) => content ?? "{}")
          : undefined,
      "OmniBenchmark plan",
    );
  }
}
