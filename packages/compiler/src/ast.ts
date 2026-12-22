import {
  type Directive,
  type Expression,
  type ObjectExpression,
  type ObjectProperty,
  type Program,
  type PropertyKey,
  parseSync,
  type Statement,
  Visitor,
} from "oxc-parser"

export interface StaticCallbackButtonRef {
  cbk: string
  hasStaticData: boolean
  staticData?: Record<string, unknown>
}

export interface CommandAstMetadata {
  name?: string
  description?: string
  access?: string
  setInMenu?: boolean
  hasRun: boolean
  staticButtons: StaticCallbackButtonRef[]
}

export interface CallbackAstMetadata {
  access?: string
  hasSchema: boolean
  hasRun: boolean
  actions: string[]
  staticButtons: StaticCallbackButtonRef[]
}

export interface SharedAstMetadata {
  access?: string
  hasResolve: boolean
}

export interface MainAstMetadata {
  roles: string[]
  hasOnAccessDenied: boolean
  hasOnError: boolean
  hasOnShutdown: boolean
}

function unwrapExpression(expr: Expression): Expression {
  let current: Expression = expr
  while (true) {
    if (
      current.type === "TSAsExpression" ||
      current.type === "TSSatisfiesExpression" ||
      current.type === "ParenthesizedExpression"
    ) {
      current = current.expression
      continue
    }
    return current
  }
}

function findVariableInit(
  program: Program,
  name: string
): Expression | undefined {
  for (const stmt of program.body) {
    if (stmt.type !== "VariableDeclaration") {
      continue
    }
    for (const decl of stmt.declarations) {
      if (
        decl.id.type === "Identifier" &&
        decl.id.name === name &&
        decl.init !== null
      ) {
        return decl.init
      }
    }
  }
  return undefined
}

function resolveDefaultExportObject(
  program: Program
): ObjectExpression | undefined {
  for (const stmt of program.body as (Statement | Directive)[]) {
    if (stmt.type !== "ExportDefaultDeclaration") {
      continue
    }

    const decl = stmt.declaration
    if (
      decl.type === "FunctionDeclaration" ||
      decl.type === "ClassDeclaration" ||
      decl.type === "TSInterfaceDeclaration"
    ) {
      return undefined
    }

    let expr = unwrapExpression(decl as Expression)
    if (expr.type === "Identifier") {
      const init = findVariableInit(program, expr.name)
      if (!init) {
        return undefined
      }
      expr = unwrapExpression(init)
    }

    if (expr.type === "CallExpression" && expr.arguments.length > 0) {
      const firstArg = expr.arguments[0]
      if (firstArg && firstArg.type !== "SpreadElement") {
        let argExpr = unwrapExpression(firstArg as Expression)
        if (argExpr.type === "Identifier") {
          const init = findVariableInit(program, argExpr.name)
          if (init) {
            argExpr = unwrapExpression(init)
          }
        }
        if (argExpr.type === "ObjectExpression") {
          return argExpr
        }
      }
    }

    if (expr.type === "ObjectExpression") {
      return expr
    }
  }

  return undefined
}

function getPropertyKeyName(key: PropertyKey): string | undefined {
  if (key.type === "Identifier") {
    return key.name
  }
  if (key.type === "Literal" && typeof key.value === "string") {
    return key.value
  }
  return undefined
}

function getObjectProperties(
  obj: ObjectExpression
): Map<string, ObjectProperty> {
  const map = new Map<string, ObjectProperty>()
  for (const prop of obj.properties) {
    if (prop.type !== "Property") {
      continue
    }
    const name = getPropertyKeyName(prop.key)
    if (name !== undefined) {
      map.set(name, prop)
    }
  }
  return map
}

function extractStringLiteral(expr: Expression): string | undefined {
  const unwrapped = unwrapExpression(expr)
  if (unwrapped.type === "Literal" && typeof unwrapped.value === "string") {
    return unwrapped.value
  }
  if (
    unwrapped.type === "TemplateLiteral" &&
    unwrapped.expressions.length === 0 &&
    unwrapped.quasis.length === 1
  ) {
    return unwrapped.quasis[0]?.value.cooked ?? unwrapped.quasis[0]?.value.raw
  }
  return undefined
}

function extractBooleanLiteral(expr: Expression): boolean | undefined {
  const unwrapped = unwrapExpression(expr)
  if (unwrapped.type === "Literal" && typeof unwrapped.value === "boolean") {
    return unwrapped.value
  }
  return undefined
}

function extractObjectKeys(expr: Expression): string[] {
  const unwrapped = unwrapExpression(expr)
  if (unwrapped.type !== "ObjectExpression") {
    return []
  }

  const keys: string[] = []
  for (const prop of unwrapped.properties) {
    if (prop.type !== "Property") {
      continue
    }
    const name = getPropertyKeyName(prop.key)
    if (name !== undefined) {
      keys.push(name)
    }
  }
  return keys
}

function extractStaticPrimitive(
  expr: Expression
): { ok: true; value: string | number | boolean | null } | { ok: false } {
  const unwrapped = unwrapExpression(expr)
  if (unwrapped.type === "Literal") {
    if (
      typeof unwrapped.value === "string" ||
      typeof unwrapped.value === "number" ||
      typeof unwrapped.value === "boolean" ||
      unwrapped.value === null
    ) {
      return { ok: true, value: unwrapped.value }
    }
  }
  if (
    unwrapped.type === "TemplateLiteral" &&
    unwrapped.expressions.length === 0 &&
    unwrapped.quasis.length === 1
  ) {
    return {
      ok: true,
      value:
        unwrapped.quasis[0]?.value.cooked ??
        unwrapped.quasis[0]?.value.raw ??
        "",
    }
  }
  return { ok: false }
}

function extractStaticDataObject(
  expr: Expression
): Record<string, unknown> | undefined {
  const unwrapped = unwrapExpression(expr)
  if (unwrapped.type !== "ObjectExpression") {
    return undefined
  }
  const result: Record<string, unknown> = {}
  for (const prop of unwrapped.properties) {
    if (prop.type !== "Property" || prop.computed) {
      return undefined
    }
    const key = getPropertyKeyName(prop.key)
    if (!key) {
      return undefined
    }
    const prim = extractStaticPrimitive(prop.value)
    if (prim.ok) {
      result[key] = prim.value
    } else {
      const nested = extractStaticDataObject(prop.value)
      if (!nested) {
        return undefined
      }
      result[key] = nested
    }
  }
  return result
}

function extractStaticButtons(program: Program): StaticCallbackButtonRef[] {
  const refs: StaticCallbackButtonRef[] = []
  const visitor = new Visitor({
    ObjectExpression(node) {
      const props = getObjectProperties(node)
      const cbkProp = props.get("cbk")
      if (!cbkProp) {
        return
      }
      const cbkName = extractStringLiteral(cbkProp.value)
      if (!cbkName) {
        return
      }
      const dataProp = props.get("data")
      const staticData = dataProp
        ? extractStaticDataObject(dataProp.value)
        : undefined
      refs.push({
        cbk: cbkName,
        hasStaticData: staticData !== undefined,
        staticData,
      })
    },
  })
  visitor.visit(program)
  return refs
}

function parseProgram(filePath: string, source: string): Program {
  const parsed = parseSync(filePath, source)
  if (parsed.errors.length > 0) {
    const firstErr = parsed.errors[0]
    throw new Error(
      `Syntax error in ${filePath}: ${firstErr?.message ?? "Parse error"}`
    )
  }
  return parsed.program
}

export function extractCommandAst(
  filePath: string,
  source: string
): CommandAstMetadata {
  const program = parseProgram(filePath, source)
  const staticButtons = extractStaticButtons(program)
  const obj = resolveDefaultExportObject(program)
  if (!obj) {
    return { hasRun: false, staticButtons }
  }

  const props = getObjectProperties(obj)
  const nameProp = props.get("name")
  const descProp = props.get("description")
  const accessProp = props.get("access")
  const setInMenuProp = props.get("setInMenu")

  return {
    name: nameProp ? extractStringLiteral(nameProp.value) : undefined,
    description: descProp ? extractStringLiteral(descProp.value) : undefined,
    access: accessProp ? extractStringLiteral(accessProp.value) : undefined,
    setInMenu: setInMenuProp
      ? extractBooleanLiteral(setInMenuProp.value)
      : undefined,
    hasRun: props.has("run"),
    staticButtons,
  }
}

export function extractCallbackAst(
  filePath: string,
  source: string
): CallbackAstMetadata {
  const program = parseProgram(filePath, source)
  const staticButtons = extractStaticButtons(program)
  const obj = resolveDefaultExportObject(program)
  if (!obj) {
    return { hasSchema: false, hasRun: false, actions: [], staticButtons }
  }

  const props = getObjectProperties(obj)
  const accessProp = props.get("access")
  const actionsProp = props.get("actions")

  return {
    access: accessProp ? extractStringLiteral(accessProp.value) : undefined,
    hasSchema: props.has("schema"),
    hasRun: props.has("run"),
    actions: actionsProp ? extractObjectKeys(actionsProp.value) : [],
    staticButtons,
  }
}

export function extractSharedAst(
  filePath: string,
  source: string
): SharedAstMetadata {
  const program = parseProgram(filePath, source)
  const obj = resolveDefaultExportObject(program)
  if (!obj) {
    return { hasResolve: false }
  }

  const props = getObjectProperties(obj)
  const accessProp = props.get("access")

  return {
    access: accessProp ? extractStringLiteral(accessProp.value) : undefined,
    hasResolve: props.has("resolve"),
  }
}

export function extractMainAst(
  filePath: string,
  source: string
): MainAstMetadata {
  const program = parseProgram(filePath, source)
  const obj = resolveDefaultExportObject(program)
  if (!obj) {
    return {
      roles: [],
      hasOnAccessDenied: false,
      hasOnError: false,
      hasOnShutdown: false,
    }
  }

  const props = getObjectProperties(obj)
  const rolesProp = props.get("roles")

  return {
    roles: rolesProp ? extractObjectKeys(rolesProp.value) : [],
    hasOnAccessDenied: props.has("onAccessDenied"),
    hasOnError: props.has("onError"),
    hasOnShutdown: props.has("onShutdown"),
  }
}
