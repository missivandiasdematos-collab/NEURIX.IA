import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, readdirSync, statSync } from "node:fs";
import { join } from "node:path";

function* walk(dir: string): Generator<string> {
  for (const name of readdirSync(dir)) {
    const p = join(dir, name);
    if (statSync(p).isDirectory()) yield* walk(p);
    else if (p.endsWith(".ts")) yield p;
  }
}

/**
 * Guarda de regressao do bug de producao (HTTP 500):
 * com "type":"module", a Vercel compila cada .ts para ESM nativo separado,
 * e o Node ESM EXIGE extensao .js nos imports relativos. Sem ela, a funcao
 * quebra no load (ERR_MODULE_NOT_FOUND) e toda chamada vira 500.
 * Este teste falha se alguem adicionar um import relativo sem extensao.
 */
test("ESM: imports relativos no codigo de servidor usam extensao .js", () => {
  const files = [...walk("api"), ...walk("src/server")];
  const offenders: string[] = [];
  for (const file of files) {
    const src = readFileSync(file, "utf8");
    const re = /from\s+"(\.\.?\/[^"]+)"/g;
    let m: RegExpExecArray | null;
    while ((m = re.exec(src))) {
      if (!/\.(js|mjs|cjs|json)$/.test(m[1]!)) offenders.push(`${file}: ${m[1]}`);
    }
  }
  assert.deepEqual(
    offenders,
    [],
    `Imports relativos sem extensao .js (quebram o ESM nativo na Vercel):\n${offenders.join("\n")}`,
  );
});
