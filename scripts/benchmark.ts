/** Comparacao manual, local e deliberada. Consulte docs/avaliacao-paralela.md. */
import { readFile, writeFile, mkdir } from "node:fs/promises";
import { createHash } from "node:crypto";
import { dirname, extname, resolve } from "node:path";
import { buildRegistry, buildRoutePlan } from "../src/server/ai/registry.js";
import { benchmarkCases, type BenchmarkCase } from "../src/server/evaluation/benchmark.js";

interface ManifestItem { id: string; image: string; width: number; height: number; asset?: string; timeframe?: string }
async function main() {
  const args = process.argv.slice(2);
  const manifest = args.find((v) => !v.startsWith("--"));
  if (!manifest || !args.includes("--execute")) {
    console.log("Uso: npx tsx scripts/benchmark.ts evaluation-data/manifest.json --execute [--shadow]");
    console.log("Chamadas reais custam créditos e enviam os prints aos provedores. Veja docs/avaliacao-paralela.md.");
    return;
  }
  const manifestPath = resolve(manifest);
  const list = JSON.parse(await readFile(manifestPath, "utf8")) as ManifestItem[];
  if (!Array.isArray(list) || list.length === 0 || list.length > 30) throw new Error("Manifesto deve conter de 1 a 30 imagens.");
  const registry = buildRegistry();
  const plan = buildRoutePlan(process.env, registry);
  if (!plan.length) throw new Error("Nenhum provedor configurado no ambiente local.");
  const seen = new Set<string>();
  const fingerprints: Record<string, string> = {};
  const cases: BenchmarkCase[] = [];
  for (const row of list) {
    if (!row || typeof row.id !== "string" || !row.id || seen.has(row.id) || typeof row.image !== "string" || !Number.isFinite(row.width) || !Number.isFinite(row.height) || row.width < 640 || row.height < 360) throw new Error("Caso inválido, ID duplicado ou dimensões menores que 640x360.");
    seen.add(row.id);
    const mime = ({ ".png": "image/png", ".jpg": "image/jpeg", ".jpeg": "image/jpeg", ".webp": "image/webp" } as Record<string,string>)[extname(row.image).toLowerCase()];
    if (!mime) throw new Error(`Formato não suportado: ${row.id}`);
    const data = await readFile(resolve(dirname(manifestPath), row.image));
    if (data.length > 2_900_000) throw new Error(`Imagem grande demais: ${row.id}`);
    fingerprints[row.id] = createHash("sha256").update(data).digest("hex");
    cases.push({ id: row.id, image: { mime, data: data.toString("base64") }, quality: { width: row.width, height: row.height, bytes: data.length, score: 90 }, asset: row.asset, timeframe: row.timeframe });
  }
  const shadow = args.includes("--shadow");
  console.log(`${cases.length} prints × ${plan.length} modelos × ${shadow ? 2 : 1} variante(s) = ${cases.length * plan.length * (shadow ? 2 : 1)} chamadas possíveis.`);
  const results = await benchmarkCases(cases, registry, plan, shadow);
  const dir = resolve("evaluation-data");
  await mkdir(dir, { recursive: true });
  const output = resolve(dir, `resultado-${Date.now()}.json`);
  await writeFile(output, JSON.stringify({ createdAt: new Date().toISOString(), fingerprints, shadow, results }, null, 2));
  console.log(`Concluído: ${results.filter((r) => r.ok).length}/${results.length} respostas válidas. Resultado local: ${output}`);
}
main().catch((error) => { console.error(error instanceof Error ? error.message : error); process.exitCode = 1; });
