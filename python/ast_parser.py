#!/usr/bin/env python3
"""AST-based Python source analyser for Repo Round.

The target repository's code is parsed with the standard library ``ast``
module and is never imported or executed. Reads a JSON payload from stdin:
    {"root": "...", "files": ["relative/path.py", ...]}
and writes JSON to stdout.
"""

import ast
import json
import os
import sys
import tokenize


def annotation_text(node):
    if node is None:
        return None
    try:
        return ast.unparse(node)
    except Exception:
        return None


def parameters(arguments):
    result = []
    positional = list(getattr(arguments, "posonlyargs", [])) + list(arguments.args)
    defaults = list(arguments.defaults)
    first_default = len(positional) - len(defaults)

    for index, argument in enumerate(positional):
        default = None
        if index >= first_default:
            default = annotation_text(defaults[index - first_default])
        result.append(
            {
                "name": argument.arg,
                "annotation": annotation_text(argument.annotation),
                "default": default,
                "kind": "positional",
            }
        )

    if arguments.vararg is not None:
        result.append(
            {
                "name": arguments.vararg.arg,
                "annotation": annotation_text(arguments.vararg.annotation),
                "default": None,
                "kind": "vararg",
            }
        )

    for index, argument in enumerate(arguments.kwonlyargs):
        default_node = (
            arguments.kw_defaults[index]
            if index < len(arguments.kw_defaults)
            else None
        )
        result.append(
            {
                "name": argument.arg,
                "annotation": annotation_text(argument.annotation),
                "default": annotation_text(default_node),
                "kind": "keyword_only",
            }
        )

    if arguments.kwarg is not None:
        result.append(
            {
                "name": arguments.kwarg.arg,
                "annotation": annotation_text(arguments.kwarg.annotation),
                "default": None,
                "kind": "kwarg",
            }
        )

    return result


def function_info(node, file_path, parent_class):
    end_line = getattr(node, "end_lineno", None) or node.lineno
    qualified_name = f"{parent_class}.{node.name}" if parent_class else node.name

    return {
        "filePath": file_path,
        "name": node.name,
        "qualifiedName": qualified_name,
        "parentClass": parent_class,
        "parameters": parameters(node.args),
        "returnAnnotation": annotation_text(node.returns),
        "docstring": ast.get_docstring(node),
        "startLine": node.lineno,
        "endLine": end_line,
        "bodySize": end_line - node.lineno + 1,
    }


def import_infos(node, file_path):
    """Return one import record per imported name."""
    records = []

    if isinstance(node, ast.Import):
        for alias in node.names:
            records.append(
                {
                    "filePath": file_path,
                    "source": alias.name,
                    "name": alias.name,
                    "alias": alias.asname,
                    "startLine": node.lineno,
                }
            )
        return records

    source = "." * node.level + (node.module or "")
    for alias in node.names:
        records.append(
            {
                "filePath": file_path,
                "source": source,
                "name": alias.name,
                "alias": alias.asname,
                "startLine": node.lineno,
            }
        )
    return records


def analyse_file(root, relative_path):
    absolute_path = os.path.join(root, *relative_path.split("/"))

    try:
        with tokenize.open(absolute_path) as handle:
            source = handle.read()
        tree = ast.parse(source, filename=relative_path)
    except SyntaxError as error:
        message = f"SyntaxError: {error.msg}"
        if error.lineno:
            message += f" (line {error.lineno})"
        return {
            "path": relative_path,
            "functions": [],
            "classes": [],
            "imports": [],
            "error": message,
        }
    except (OSError, UnicodeError) as error:
        return {
            "path": relative_path,
            "functions": [],
            "classes": [],
            "imports": [],
            "error": f"{type(error).__name__}: {error}",
        }
    except Exception as error:  # Defensive: never crash the whole analysis.
        return {
            "path": relative_path,
            "functions": [],
            "classes": [],
            "imports": [],
            "error": f"{type(error).__name__}: {error}",
        }

    functions = []
    classes = []
    imports = []

    for node in tree.body:
        if isinstance(node, (ast.Import, ast.ImportFrom)):
            imports.extend(import_infos(node, relative_path))
            continue

        if isinstance(node, (ast.FunctionDef, ast.AsyncFunctionDef)):
            functions.append(function_info(node, relative_path, None))
            continue

        if not isinstance(node, ast.ClassDef):
            continue

        methods = [
            function_info(child, relative_path, node.name)
            for child in node.body
            if isinstance(child, (ast.FunctionDef, ast.AsyncFunctionDef))
        ]
        functions.extend(methods)

        end_line = getattr(node, "end_lineno", None) or node.lineno
        classes.append(
            {
                "filePath": relative_path,
                "name": node.name,
                "qualifiedName": node.name,
                "docstring": ast.get_docstring(node),
                "startLine": node.lineno,
                "endLine": end_line,
                "methodCount": len(methods),
            }
        )

    return {
        "path": relative_path,
        "functions": functions,
        "classes": classes,
        "imports": imports,
        "error": None,
    }


def main():
    try:
        payload = json.load(sys.stdin)
        root = payload["root"]
        files = payload.get("files", [])
        results = [analyse_file(root, relative_path) for relative_path in files]
    except Exception as error:
        sys.stderr.write(f"Python analyser error: {error}\n")
        return 1

    sys.stdout.buffer.write(
        json.dumps({"files": results}, ensure_ascii=False).encode("utf-8")
    )
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
