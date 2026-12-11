import { FunctionInfo } from "../analysis/index.js";

export function dependencyComplexity(fn: FunctionInfo): number {
  return new Set([...fn.dependencies, ...fn.calls]).size;
}

export function meaningfulParameters(fn: FunctionInfo) {
  return fn.parameters.filter(
    (parameter) => parameter.name !== "self" && parameter.name !== "cls",
  );
}
