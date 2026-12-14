#!/usr/bin/env python3
"""Safe Python source transformer for Repo Round.

Replaces only selected function bodies with ``raise NotImplementedError``,
leaving signatures, decorators, docstrings, imports and unrelated code intact.
Reads a JSON payload from stdin and writes transformed files into an existing
candidate workspace. The original repository is never written to.
"""

import ast
import io
import json
import os
import sys
import tokenize

FUNCTION_NODES = (ast.FunctionDef, ast.AsyncFunctionDef)


class TransformError(Exception):
    def __init__(self, code, message):
        super().__init__(message)
        self.code = code
        self.message = message


def annotation(node):
    if node is None:
        return None
    try:
        return ast.unparse(node)
    except Exception:
        return None


def read_source(path):
    with open(path, "rb") as handle:
        encoding, _ = tokenize.detect_encoding(handle.readline)
    with io.open(path, "r", encoding=encoding, newline="") as handle:
        return handle.read(), encoding


def iter_functions(tree):
    for node in tree.body:
        if isinstance(node, FUNCTION_NODES):
            yield node.name, node
        elif isinstance(node, ast.ClassDef):
            for child in node.body:
                if isinstance(child, FUNCTION_NODES):
                    yield f"{node.name}.{child.name}", child


def find_functions(tree):
    functions = {}
    duplicates = set()

    for qualified_name, node in iter_functions(tree):
        if qualified_name in functions:
            duplicates.add(qualified_name)
        else:
            functions[qualified_name] = node

    return functions, duplicates


def docstring_node(node):
    if not node.body:
        return None
    first = node.body[0]
    if (
        isinstance(first, ast.Expr)
        and isinstance(first.value, ast.Constant)
        and isinstance(first.value.value, str)
    ):
        return first
    return None


def references_line(statement, lines):
    line = lines[statement.lineno - 1]
    prefix = line[: statement.col_offset]
    if prefix.strip():
        raise TransformError(
            "unsafe-inline-body",
            "Function body shares a line with its signature or another statement.",
        )


def reference_code(node, lines):
    start_line = min(
        [node.lineno] + [decorator.lineno for decorator in node.decorator_list]
    )
    return "".join(lines[start_line - 1 : node.end_lineno])


def signature_dump(node):
    return (
        ast.dump(node.args, include_attributes=False),
        ast.dump(node.returns, include_attributes=False)
        if node.returns is not None
        else None,
        tuple(
            ast.dump(decorator, include_attributes=False)
            for decorator in node.decorator_list
        ),
        isinstance(node, ast.AsyncFunctionDef),
    )


def is_not_implemented_raise(statement):
    if not isinstance(statement, ast.Raise) or statement.exc is None:
        return False
    exc = statement.exc
    return (
        isinstance(exc, ast.Call)
        and isinstance(exc.func, ast.Name)
        and exc.func.id == "NotImplementedError"
    )


def prepare_file(root, output_root, file_path, targets):
    errors = []
    absolute_path = os.path.join(root, *file_path.split("/"))

    if not os.path.isfile(absolute_path):
        return None, [
            {
                "filePath": file_path,
                "qualifiedName": None,
                "challengeId": None,
                "code": "missing-file",
                "message": "Target source file does not exist.",
            }
        ]

    try:
        source, encoding = read_source(absolute_path)
    except (OSError, SyntaxError, UnicodeError) as error:
        return None, [
            {
                "filePath": file_path,
                "qualifiedName": None,
                "challengeId": None,
                "code": "unreadable-file",
                "message": str(error),
            }
        ]

    try:
        tree = ast.parse(source, filename=file_path)
    except SyntaxError as error:
        return None, [
            {
                "filePath": file_path,
                "qualifiedName": None,
                "challengeId": None,
                "code": "syntax-error",
                "message": str(error),
            }
        ]

    lines = source.splitlines(keepends=True)
    functions, duplicates = find_functions(tree)
    newline = "\r\n" if "\r\n" in source else "\n"
    selected = {}
    target_challenges = {}

    for target in targets:
        qualified_name = target["qualifiedName"]
        challenge_id = target["challengeId"]
        # A challenge may own several components, so the duplicate check keys on
        # the (challenge, function) pair rather than the challenge alone.
        target_key = (challenge_id, qualified_name)

        try:
            if target_key in target_challenges:
                raise TransformError(
                    "duplicate-target", "Challenge target appears more than once."
                )
            target_challenges[target_key] = qualified_name

            if qualified_name in selected:
                raise TransformError(
                    "duplicate-target", "Function target appears more than once."
                )

            if qualified_name in duplicates:
                raise TransformError(
                    "ambiguous-function",
                    "More than one function has this qualified name.",
                )

            node = functions.get(qualified_name)
            if node is None:
                raise TransformError(
                    "target-not-found", "Selected function was not found in the file."
                )

            if (
                node.lineno != target["startLine"]
                or getattr(node, "end_lineno", None) != target["endLine"]
            ):
                raise TransformError(
                    "location-mismatch",
                    "Selected function source location no longer matches analysis.",
                )

            for statement in node.body:
                references_line(statement, lines)

            selected[qualified_name] = (node, target)
        except TransformError as error:
            errors.append(
                {
                    "filePath": file_path,
                    "qualifiedName": qualified_name,
                    "challengeId": challenge_id,
                    "code": error.code,
                    "message": error.message,
                }
            )

    if errors:
        return None, errors

    ordered = sorted(selected.values(), key=lambda item: item[0].lineno)
    for previous, current in zip(ordered, ordered[1:]):
        if current[0].lineno <= previous[0].end_lineno:
            errors.append(
                {
                    "filePath": file_path,
                    "qualifiedName": current[1]["qualifiedName"],
                    "challengeId": current[1]["challengeId"],
                    "code": "overlapping-targets",
                    "message": "Selected functions overlap or contain one another.",
                }
            )

    if errors:
        return None, errors

    selected_names = set(selected)
    before_dumps = {
        name: ast.dump(node, include_attributes=False)
        for name, node in functions.items()
    }
    before_signatures = {
        name: signature_dump(node) for name, node in functions.items()
    }
    before_docstrings = {
        name: ast.get_docstring(node, clean=False) for name, node in functions.items()
    }

    edits = []
    changes = []
    localized_expectations = {}

    for node, target in ordered:
        docstring = docstring_node(node)
        first_body = node.body[0]
        indentation = lines[first_body.lineno - 1][: first_body.col_offset]
        if indentation.strip():
            errors.append(
                {
                    "filePath": file_path,
                    "qualifiedName": target["qualifiedName"],
                    "challengeId": target["challengeId"],
                    "code": "unsafe-inline-body",
                    "message": "Could not determine the function body indentation.",
                }
            )
            continue

        mode = target.get("mode", "stub")
        if mode not in ("stub", "localized"):
            errors.append(
                {
                    "filePath": file_path,
                    "qualifiedName": target["qualifiedName"],
                    "challengeId": target["challengeId"],
                    "code": "invalid-mode",
                    "message": f'Unknown transform mode "{mode}"; expected "stub" or "localized".',
                }
            )
            continue

        if mode == "localized":
            statements = list(node.body)
            if docstring is not None:
                statements = statements[1:]
            if not statements:
                errors.append(
                    {
                        "filePath": file_path,
                        "qualifiedName": target["qualifiedName"],
                        "challengeId": target["challengeId"],
                        "code": "empty-body",
                        "message": "A localized modification needs at least one body statement to replace.",
                    }
                )
                continue

            max_changed = target.get("maxChangedStatements")
            if not isinstance(max_changed, int) or isinstance(max_changed, bool) or max_changed < 1:
                max_changed = 1

            region = target.get("region")
            selected_region = []
            if isinstance(region, dict):
                region_start = region.get("startLine")
                region_end = region.get("endLine")
                if not isinstance(region_start, int) or not isinstance(region_end, int):
                    errors.append(
                        {
                            "filePath": file_path,
                            "qualifiedName": target["qualifiedName"],
                            "challengeId": target["challengeId"],
                            "code": "invalid-region",
                            "message": "A localized region needs integer startLine and endLine values.",
                        }
                    )
                    continue
                for statement in statements:
                    if statement.lineno < region_start or statement.lineno > region_end:
                        if selected_region:
                            break
                        continue
                    if statement.end_lineno > region_end:
                        break
                    selected_region.append(statement)
                if not selected_region:
                    errors.append(
                        {
                            "filePath": file_path,
                            "qualifiedName": target["qualifiedName"],
                            "challengeId": target["challengeId"],
                            "code": "empty-region",
                            "message": "The declared region does not contain any whole body statement.",
                        }
                    )
                    continue
            else:
                window = min(max_changed, max(1, len(statements) - 1))
                selected_region = statements[-window:]

            if len(selected_region) > max_changed:
                errors.append(
                    {
                        "filePath": file_path,
                        "qualifiedName": target["qualifiedName"],
                        "challengeId": target["challengeId"],
                        "code": "edit-budget-exceeded",
                        "message": (
                            "The localized region contains "
                            f"{len(selected_region)} statements but the edit budget allows {max_changed}."
                        ),
                    }
                )
                continue

            replace_start = selected_region[0].lineno
            replace_end = selected_region[-1].end_lineno
            replacement = [
                f'{indentation}raise NotImplementedError("Implement {target["qualifiedName"]} (localized modification)")'
                + newline
            ]
            edits.append((replace_start, replace_end, replacement))

            localized_expectations[target["qualifiedName"]] = {
                "target": target,
                "remaining": [
                    ast.dump(statement, include_attributes=False)
                    for statement in statements
                    if statement not in selected_region
                ],
            }

            changes.append(
                {
                    "challengeId": target["challengeId"],
                    "qualifiedName": target["qualifiedName"],
                    "sourceStartLine": node.lineno,
                    "sourceEndLine": node.end_lineno,
                    "mode": "localized",
                    "regionStartLine": replace_start,
                    "regionEndLine": replace_end,
                    "referenceCode": "".join(lines[replace_start - 1 : replace_end]),
                }
            )
            continue

        if docstring is not None:
            replace_start = docstring.end_lineno + 1
        else:
            replace_start = first_body.lineno

        replacement = [
            f'{indentation}raise NotImplementedError("Implement {target["qualifiedName"]}")'
            + newline
        ]
        edits.append((replace_start, node.end_lineno, replacement))

        changes.append(
            {
                "challengeId": target["challengeId"],
                "qualifiedName": target["qualifiedName"],
                "sourceStartLine": node.lineno,
                "sourceEndLine": node.end_lineno,
                "mode": "stub",
                "referenceCode": reference_code(node, lines),
            }
        )

    if errors:
        return None, errors

    transformed_lines = list(lines)
    for replace_start, replace_end, replacement in sorted(
        edits, key=lambda edit: edit[0], reverse=True
    ):
        if replace_start > 1:
            previous_line = transformed_lines[replace_start - 2]
            if not previous_line.endswith(("\n", "\r")):
                transformed_lines[replace_start - 2] = previous_line + newline
        transformed_lines[replace_start - 1 : replace_end] = replacement

    transformed = "".join(transformed_lines)

    try:
        transformed_tree = ast.parse(transformed, filename=file_path)
    except SyntaxError as error:
        return None, [
            {
                "filePath": file_path,
                "qualifiedName": None,
                "challengeId": None,
                "code": "invalid-transformed-source",
                "message": f"Transformed file is not valid Python: {error}",
            }
        ]

    after, after_duplicates = find_functions(transformed_tree)
    if after_duplicates:
        return None, [
            {
                "filePath": file_path,
                "qualifiedName": None,
                "challengeId": None,
                "code": "invalid-transformed-source",
                "message": "Transformed file contains duplicate function definitions.",
            }
        ]

    for name, dump in before_dumps.items():
        if name in selected_names:
            continue
        if name not in after or dump != ast.dump(after[name], include_attributes=False):
            return None, [
                {
                    "filePath": file_path,
                    "qualifiedName": name,
                    "challengeId": None,
                    "code": "unrelated-code-changed",
                    "message": "Transformation would change an unrelated function.",
                }
            ]

    for qualified_name, (before, target) in selected.items():
        node = after.get(qualified_name)
        if node is None:
            return None, [
                {
                    "filePath": file_path,
                    "qualifiedName": qualified_name,
                    "challengeId": target["challengeId"],
                    "code": "invalid-transformed-source",
                    "message": "Selected function disappeared during transformation.",
                }
            ]

        if signature_dump(before) != signature_dump(node):
            return None, [
                {
                    "filePath": file_path,
                    "qualifiedName": qualified_name,
                    "challengeId": target["challengeId"],
                    "code": "signature-changed",
                    "message": "Transformation would change the function signature.",
                }
            ]

        if before_docstrings[qualified_name] != ast.get_docstring(node, clean=False):
            return None, [
                {
                    "filePath": file_path,
                    "qualifiedName": qualified_name,
                    "challengeId": target["challengeId"],
                    "code": "docstring-changed",
                    "message": "Transformation would change the function docstring.",
                }
            ]

        body = list(node.body)
        if docstring_node(node) is not None:
            body = body[1:]

        expectation = localized_expectations.get(qualified_name)
        if expectation is None:
            if len(body) != 1 or not is_not_implemented_raise(body[0]):
                return None, [
                    {
                        "filePath": file_path,
                        "qualifiedName": qualified_name,
                        "challengeId": target["challengeId"],
                        "code": "invalid-stub",
                        "message": "Transformed function body is not a NotImplementedError stub.",
                    }
                ]
        else:
            raises = [
                index
                for index, statement in enumerate(body)
                if is_not_implemented_raise(statement)
            ]
            if len(raises) != 1:
                return None, [
                    {
                        "filePath": file_path,
                        "qualifiedName": qualified_name,
                        "challengeId": target["challengeId"],
                        "code": "invalid-stub",
                        "message": "A localized modification must leave exactly one NotImplementedError raise in the body.",
                    }
                ]
            remaining = [
                ast.dump(statement, include_attributes=False)
                for index, statement in enumerate(body)
                if index != raises[0]
            ]
            if remaining != expectation["remaining"]:
                return None, [
                    {
                        "filePath": file_path,
                        "qualifiedName": qualified_name,
                        "challengeId": target["challengeId"],
                        "code": "unrelated-code-changed",
                        "message": "A localized modification changed statements outside the declared region.",
                    }
                ]

        for change in changes:
            if change["challengeId"] == target["challengeId"]:
                change["candidateStartLine"] = node.lineno
                change["candidateEndLine"] = node.end_lineno

    destination = os.path.join(output_root, *file_path.split("/"))
    os.makedirs(os.path.dirname(destination), exist_ok=True)

    plan = {
        "path": file_path,
        "destination": destination,
        "content": transformed.encode(encoding),
        "changes": changes,
    }
    return plan, []


def main():
    try:
        payload = json.load(sys.stdin)
    except json.JSONDecodeError as error:
        print(json.dumps({"errors": [{"message": f"Invalid input: {error}"}]}))
        return 1

    root = payload.get("root")
    output_root = payload.get("outputRoot")
    targets = payload.get("targets", [])

    if not root or not output_root or not os.path.isdir(root) or not os.path.isdir(output_root):
        print(
            json.dumps(
                {
                    "errors": [
                        {
                            "message": "root and outputRoot must be existing directories."
                        }
                    ]
                }
            )
        )
        return 1

    grouped = {}
    for target in targets:
        file_path = target.get("filePath", "")
        if (
            not file_path
            or os.path.isabs(file_path)
            or ".." in file_path.replace("\\", "/").split("/")
        ):
            print(
                json.dumps(
                    {
                        "errors": [
                            {
                                "filePath": file_path,
                                "message": "Target file path must be repository-relative.",
                            }
                        ]
                    }
                )
            )
            return 1
        grouped.setdefault(file_path, []).append(target)

    plans = []
    errors = []
    for file_path, file_targets in grouped.items():
        plan, file_errors = prepare_file(root, output_root, file_path, file_targets)
        errors.extend(file_errors)
        if plan is not None:
            plans.append(plan)

    if errors:
        print(json.dumps({"errors": errors}))
        return 0

    for plan in plans:
        with open(plan["destination"], "wb") as handle:
            handle.write(plan["content"])

    print(
        json.dumps(
            {
                "files": [
                    {
                        "path": plan["path"],
                        "changes": plan["changes"],
                    }
                    for plan in plans
                ],
                "errors": [],
            }
        )
    )
    return 0


if __name__ == "__main__":
    sys.exit(main())
