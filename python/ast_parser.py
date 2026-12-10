#!/usr/bin/env python3
"""AST-based Python source analyser for Repo Round.

The target repository's code is parsed with the standard library ``ast``
module and is never imported or executed. Reads a JSON payload from stdin:
    {"root": "...", "files": ["relative/path.py", ...]}
and writes JSON to stdout.
"""

import ast
import builtins
import json
import os
import sys
import tokenize

BUILTIN_NAMES = set(dir(builtins))

DECISION_NODES = (
    ast.If,
    ast.For,
    ast.AsyncFor,
    ast.While,
    ast.Try,
    ast.IfExp,
    ast.BoolOp,
    ast.comprehension,
)
if hasattr(ast, "Match"):
    DECISION_NODES = DECISION_NODES + (ast.Match,)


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


def decorator_names(node):
    names = []
    for decorator in getattr(node, "decorator_list", []):
        target = decorator.func if isinstance(decorator, ast.Call) else decorator
        text = annotation_text(target)
        if text:
            names.append(text)
    return names


def local_names(node):
    names = {parameter["name"] for parameter in parameters(node.args)}
    for child in ast.walk(node):
        if isinstance(child, ast.Name) and isinstance(child.ctx, (ast.Store, ast.Del)):
            names.add(child.id)
    return names


def dependency_names(node, local_names_set):
    names = set()
    for child in ast.walk(node):
        if not isinstance(child, ast.Name) or not isinstance(child.ctx, ast.Load):
            continue
        name = child.id
        if name in local_names_set or name in BUILTIN_NAMES or name in {"self", "cls"}:
            continue
        names.add(name)
    return sorted(names)


def call_names(node, local_names_set):
    names = set()
    for child in ast.walk(node):
        if not isinstance(child, ast.Call):
            continue
        text = annotation_text(child.func)
        if not text:
            continue
        root = text.split(".", 1)[0]
        if root in BUILTIN_NAMES or root in local_names_set or root in {"self", "cls"}:
            continue
        names.add(text)
    return sorted(names)


def is_docstring_statement(statement):
    return (
        isinstance(statement, ast.Expr)
        and isinstance(statement.value, ast.Constant)
        and isinstance(statement.value.value, str)
    )


def is_ellipsis_statement(statement):
    return (
        isinstance(statement, ast.Expr)
        and isinstance(statement.value, ast.Constant)
        and statement.value.value is Ellipsis
    )


def body_statement_count(node):
    count = 0
    for statement in node.body:
        for child in ast.walk(statement):
            if not isinstance(child, ast.stmt):
                continue
            if (
                is_docstring_statement(child)
                or isinstance(child, ast.Pass)
                or is_ellipsis_statement(child)
            ):
                continue
            count += 1
    return count


def is_stub(node):
    meaningful = [
        statement
        for statement in node.body
        if not is_docstring_statement(statement)
        and not isinstance(statement, ast.Pass)
        and not is_ellipsis_statement(statement)
    ]

    if not meaningful:
        return True

    if len(meaningful) == 1:
        statement = meaningful[0]
        if isinstance(statement, ast.Raise):
            return "NotImplementedError" in (annotation_text(statement.exc) or "")
        if isinstance(statement, ast.Return):
            return statement.value is None or (
                isinstance(statement.value, ast.Constant)
                and statement.value.value is None
            )

    return False


def complexity(node):
    return 1 + sum(1 for child in ast.walk(node) if isinstance(child, DECISION_NODES))


def signature_text(node):
    """Return a canonical one-line signature without decorators."""
    try:
        arguments = ast.unparse(node.args)
    except Exception:
        arguments = ", ".join(
            parameter["name"] for parameter in parameters(node.args)
        )
    prefix = "async def " if isinstance(node, ast.AsyncFunctionDef) else "def "
    result = f"{prefix}{node.name}({arguments})"
    returns = annotation_text(node.returns)
    if returns:
        result += f" -> {returns}"
    return result


def function_info(node, file_path, parent_class):
    end_line = getattr(node, "end_lineno", None) or node.lineno
    qualified_name = f"{parent_class}.{node.name}" if parent_class else node.name
    local_names_set = local_names(node)

    return {
        "filePath": file_path,
        "name": node.name,
        "qualifiedName": qualified_name,
        "parentClass": parent_class,
        "parameters": parameters(node.args),
        "returnAnnotation": annotation_text(node.returns),
        "signature": signature_text(node),
        "docstring": ast.get_docstring(node),
        "startLine": node.lineno,
        "endLine": end_line,
        "bodySize": end_line - node.lineno + 1,
        "decorators": decorator_names(node),
        "isAsync": isinstance(node, ast.AsyncFunctionDef),
        "isStub": is_stub(node),
        "complexity": complexity(node),
        "bodyStatementCount": body_statement_count(node),
        "dependencies": dependency_names(node, local_names_set),
        "calls": call_names(node, local_names_set),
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
