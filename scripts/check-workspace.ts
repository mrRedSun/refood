/**
 * Checks the workspace layout against the import matrix (scripts/import-matrix.ts), so a pull request cannot
 * widen what a package may import, or drop a package from the typecheck, by editing files that ESLint and
 * TypeScript don't look at:
 *
 * - every directory under packages/ and apps/ is in the matrix, and every matrix entry is a directory;
 * - each package is named `@refood/<directory>`;
 * - each `@refood/*` dependency (of any kind) is one the matrix allows;
 * - each tsconfig.json extends the base config, covers src/ and test/, and references exactly the packages it
 *   depends on, and the root tsconfig.json references every package, so `tsc -b` typechecks all of them;
 * - test files live under src/ or test/, where Vitest collects them;
 * - CI (.github/workflows/ci.yml) runs every part of the `check` script, which it splits across jobs.
 *
 * Run with `node scripts/check-workspace.ts` (part of `pnpm check`).
 */
import { existsSync, readdirSync, readFileSync } from "node:fs"
import { join, posix, relative } from "node:path"
import { importMatrix } from "./import-matrix.ts"

const root = join(import.meta.dirname, "..")
const workspaceParents = ["packages", "apps"]
const dependencyFields = ["dependencies", "devDependencies", "peerDependencies", "optionalDependencies"]
const testFile = /\.(test|spec)\.[cm]?tsx?$/
const scope = "@refood/"

const errors: string[] = []
const fail = (message: string): void => {
  errors.push(message)
}

const isRecord = (value: unknown): value is Readonly<Record<string, unknown>> =>
  typeof value === "object" && value !== null && !Array.isArray(value)

const readJson = (path: string): Readonly<Record<string, unknown>> | undefined => {
  if (!existsSync(join(root, path))) {
    fail(`${path} is missing.`)
    return undefined
  }
  try {
    const parsed: unknown = JSON.parse(readFileSync(join(root, path), "utf8"))
    if (isRecord(parsed)) return parsed
    fail(`${path} must hold a JSON object.`)
  } catch {
    fail(`${path} must be plain JSON (no comments or trailing commas), so this check can read it.`)
  }
  return undefined
}

const stringsOf = (value: unknown): readonly string[] =>
  Array.isArray(value) ? value.filter((item): item is string => typeof item === "string") : []

/** The directories a tsconfig.json references, relative to the repository root. */
const referencesOf = (tsconfigDir: string, tsconfig: Readonly<Record<string, unknown>>): readonly string[] => {
  const references = Array.isArray(tsconfig["references"]) ? tsconfig["references"] : []
  return references.flatMap((reference: unknown) => {
    if (!isRecord(reference) || typeof reference["path"] !== "string") return []
    return [posix.normalize(posix.join(tsconfigDir, reference["path"])).replace(/\/tsconfig\.json$/, "")]
  })
}

const sameSet = (left: readonly string[], right: readonly string[]): boolean =>
  left.length === right.length && left.every((item) => right.includes(item))

const listFiles = (dir: string): readonly string[] =>
  readdirSync(join(root, dir), { withFileTypes: true }).flatMap((entry) => {
    const path = posix.join(dir, entry.name)
    if (entry.isDirectory()) return entry.name === "node_modules" || entry.name.startsWith(".") ? [] : listFiles(path)
    return [path]
  })

const workspaceDirs = workspaceParents.flatMap((parent) =>
  existsSync(join(root, parent))
    ? readdirSync(join(root, parent), { withFileTypes: true })
        .filter((entry) => entry.isDirectory() && !entry.name.startsWith("."))
        .map((entry) => `${parent}/${entry.name}`)
    : []
)
const packageDirOf = (name: string): string => `packages/${name}`

for (const dir of Object.keys(importMatrix)) {
  if (!workspaceDirs.includes(dir)) fail(`scripts/import-matrix.ts lists ${dir}, which does not exist.`)
  for (const allowed of importMatrix[dir] ?? []) {
    if (!workspaceDirs.includes(packageDirOf(allowed))) {
      fail(
        `scripts/import-matrix.ts lets ${dir} import ${scope}${allowed}, but ${packageDirOf(allowed)} does not exist.`
      )
    }
  }
}

for (const dir of workspaceDirs) {
  const allowed = importMatrix[dir]
  if (allowed === undefined) {
    fail(`${dir} is not in the import matrix. Add it to scripts/import-matrix.ts and to docs/ARCHITECTURE.md.`)
    continue
  }

  const manifest = readJson(`${dir}/package.json`)
  const name = posix.basename(dir)
  const dependsOn: string[] = []
  if (manifest !== undefined) {
    if (manifest["name"] !== `${scope}${name}`) fail(`${dir}/package.json must be named "${scope}${name}".`)
    for (const field of dependencyFields) {
      const dependencies = manifest[field]
      if (!isRecord(dependencies)) continue
      for (const dependency of Object.keys(dependencies)) {
        if (!dependency.startsWith(scope)) continue
        const target = dependency.slice(scope.length)
        if (allowed.includes(target)) dependsOn.push(packageDirOf(target))
        else {
          fail(
            `${dir}/package.json ${field} has ${dependency}, which the import matrix does not allow. ${dir} may depend on ${allowed.length > 0 ? allowed.map((item) => scope + item).join(", ") : "no workspace package"}.`
          )
        }
      }
    }
  }

  const tsconfig = readJson(`${dir}/tsconfig.json`)
  if (tsconfig !== undefined) {
    if (tsconfig["extends"] !== "../../tsconfig.base.json") {
      fail(`${dir}/tsconfig.json must extend "../../tsconfig.base.json".`)
    }
    const include = stringsOf(tsconfig["include"])
    if (!include.includes("src") || !include.includes("test"))
      fail(`${dir}/tsconfig.json must include "src" and "test".`)
    if ("files" in tsconfig || "exclude" in tsconfig) {
      fail(`${dir}/tsconfig.json may not set "files" or "exclude": the typecheck covers all of src and test.`)
    }
    const references = referencesOf(dir, tsconfig)
    if (!sameSet(references, dependsOn)) {
      fail(
        `${dir}/tsconfig.json must reference exactly the workspace packages it depends on: [${dependsOn.join(", ")}], not [${references.join(", ")}].`
      )
    }
  }

  for (const file of listFiles(dir)) {
    const inside = relative(dir, file).split("/")[0]
    if (testFile.test(file) && inside !== "src" && inside !== "test") {
      fail(`${file} is outside src/ and test/, so Vitest would not run it.`)
    }
  }
}

const rootTsconfig = readJson("tsconfig.json")
if (rootTsconfig !== undefined) {
  const references = referencesOf(".", rootTsconfig)
  const missing = workspaceDirs.filter((dir) => !references.includes(dir))
  if (missing.length > 0) fail(`tsconfig.json must reference every workspace package; missing: ${missing.join(", ")}.`)
}

// CI runs the parts of `pnpm check` as jobs of their own, so a part added to the script must be added there.
const rootManifest = readJson("package.json")
const scripts = rootManifest?.["scripts"]
const check = isRecord(scripts) ? scripts["check"] : undefined
if (typeof check !== "string") {
  fail('package.json must have a "check" script.')
} else {
  const workflow = ".github/workflows/ci.yml"
  const ci = existsSync(join(root, workflow)) ? readFileSync(join(root, workflow), "utf8") : ""
  const parts = [...check.matchAll(/pnpm run ([\w:-]+)/gu)].map(([, part = ""]) => part)
  if (parts.length === 0) fail('package.json\'s "check" script must run its parts as `pnpm run <script>`.')
  const missing = parts.filter((part) => !new RegExp(`^\\s*- run: pnpm run ${part}(?=\\s|$)`, "mu").test(ci))
  if (missing.length > 0) fail(`${workflow} must run every part of \`pnpm check\`; missing: ${missing.join(", ")}.`)
}

if (errors.length > 0) {
  for (const error of errors) console.error(`check-workspace: ${error}`)
  process.exitCode = 1
} else {
  console.log(`check-workspace: ${String(workspaceDirs.length)} workspace packages match the import matrix.`)
}
