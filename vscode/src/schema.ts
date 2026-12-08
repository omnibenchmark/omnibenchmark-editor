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
    requestSchemaContent: (uri: string) => string | undefined,
    label?: string,
  ): boolean;
}

export class PlanSchema {
  private content: string | undefined;
  private generation = 0;
  private registered = false;

  /** `isPlan` says whether the file at a URI is a plan. */
  constructor(private readonly isPlan: (resource: string) => boolean) {}

  /** Whether the YAML extension has a schema of ours for plans. */
  get active(): boolean {
    return this.registered && this.content !== undefined;
  }

  /** Whether the YAML extension is installed. */
  static get available(): boolean {
    return vscode.extensions.getExtension(YAML_EXTENSION) !== undefined;
  }

  /**
   * Use `content` as the schema of plans from now on, or none if undefined.
   * Returns whether the YAML extension took it.
   */
  async set(content: string | undefined): Promise<boolean> {
    this.content = content;
    // A new URI, so that the YAML extension asks for the content again.
    this.generation++;
    if (content !== undefined && !this.registered) {
      this.registered = await this.register();
    }
    return this.active;
  }

  private async register(): Promise<boolean> {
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
        this.content !== undefined && this.isPlan(resource)
          ? `${SCHEME}://schema/plan-${this.generation}.json`
          : undefined,
      (uri) => (uri.startsWith(`${SCHEME}://`) ? this.content : undefined),
      "OmniBenchmark plan",
    );
  }
}
