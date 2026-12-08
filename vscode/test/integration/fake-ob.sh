#!/bin/sh
# Stands in for `ob` in the editor tests: it prints what a real ob prints for
# the plan of the test, whatever it reads.
case "$1 $2" in
  "--version "*)
    echo "OmniBenchmark CLI, version 9.9.9" ;;
  "validate plan")
    if [ "$3" = "--help" ]; then
      echo "  --format [text|gcc|json]"
      echo "  --stdin-filename PATH"
      exit 0
    fi
    file="$6"
    cat > /dev/null
    cat <<JSON
{
  "version": 1,
  "diagnostics": [
    {
      "severity": "error", "code": "unknown-environment",
      "message": "Software environment with id 'hots' is not declared.",
      "path": "stages[0].modules[0].software_environment", "file": "$file",
      "range": {"line": 7, "column": 31, "end_line": 7, "end_column": 35},
      "suggestion": "host",
      "fix": {"range": {"line": 7, "column": 31, "end_line": 7, "end_column": 35}, "text": "host"}
    },
    {
      "severity": "error", "code": "unknown-key",
      "message": "Unknown key 'inptus' (perhaps you meant 'inputs'?); it is ignored.",
      "path": "stages[0].inptus", "file": "$file",
      "range": {"line": 5, "column": 5, "end_line": 5, "end_column": 16},
      "suggestion": "inputs",
      "fix": {"range": {"line": 5, "column": 5, "end_line": 5, "end_column": 11}, "text": "inputs"}
    },
    {
      "severity": "warning", "code": "deprecated",
      "message": "Field 'version' should be a string.",
      "path": "version", "file": "$file",
      "range": {"line": 2, "column": 10, "end_line": null, "end_column": null},
      "suggestion": null, "fix": null
    }
  ]
}
JSON
    exit 1 ;;
  "schema --help")
    exit 0 ;;
  "schema ")
    echo '{"title": "OmniBenchmark plan", "type": "object", "properties": {"id": {"type": "integer"}}}' ;;
  *)
    echo "Error: No such command '$1'." >&2
    exit 2 ;;
esac
