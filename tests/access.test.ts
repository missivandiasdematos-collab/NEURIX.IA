import assert from "node:assert/strict";
import { test } from "node:test";
import {
  getAccessConfig,
  issueToken,
  parseHashes,
  rateLimit,
  resetRateLimit,
  sha256Hex,
  TOKEN_TTL_MS,
  verifyCode,
  verifyToken,
} from "../src/server/access";

const SECRET = "test-secret-with-32-characters!!";
const CODE = "MEU-CODIGO-SECRETO";
const HASH = sha256Hex(CODE);

function config() {
  return getAccessConfig({
    PRIVATE_ACCESS_CODE_HASHES: HASH,
    ACCESS_SECRET: SECRET,
  } as NodeJS.ProcessEnv);
}

test("parseHashes aceita lista separada por virgula, espaco e prefixo sha256:", () => {
  const other = sha256Hex("outro");
  const parsed = parseHashes(`${HASH}, sha256:${other.toUpperCase()} ;${HASH}`);
  assert.deepEqual(parsed, [HASH, other]);
});

test("parseHashes ignora valores invalidos", () => {
  assert.deepEqual(parseHashes("xyz,123,,abc"), []);
  assert.deepEqual(parseHashes(undefined), []);
});

test("gate so liga com hash valido e segredo >= 16 chars", () => {
  assert.equal(config().gateEnabled, true);
  assert.equal(getAccessConfig({ PRIVATE_ACCESS_CODE_HASHES: HASH, ACCESS_SECRET: "curto" } as NodeJS.ProcessEnv).gateEnabled, false);
  assert.equal(getAccessConfig({} as NodeJS.ProcessEnv).gateEnabled, false);
});

test("verifyCode aceita o codigo correto (com trim) e rejeita errado", () => {
  const cfg = config();
  assert.equal(verifyCode(`  ${CODE}  `, cfg), HASH);
  assert.equal(verifyCode("codigo-errado", cfg), null);
  assert.equal(verifyCode("", cfg), null);
});

test("token emitido e validado; expiracao e adulteracao sao rejeitadas", () => {
  const cfg = config();
  const now = 1_000_000;
  const token = issueToken(HASH, cfg, now);

  assert.equal(verifyToken(token, cfg, now + 1000).ok, true);
  assert.equal(verifyToken(token, cfg, now + TOKEN_TTL_MS + 1).ok, false);

  const [payload] = token.split(".");
  const forged = `${payload}.assinatura-falsa`;
  assert.equal(verifyToken(forged, cfg, now + 1000).ok, false);
  assert.equal(verifyToken("lixo", cfg, now).ok, false);
});

test("token e revogado quando o hash sai da lista", () => {
  const cfg = config();
  const token = issueToken(HASH, cfg);
  const rotated = getAccessConfig({
    PRIVATE_ACCESS_CODE_HASHES: sha256Hex("novo-codigo"),
    ACCESS_SECRET: SECRET,
  } as NodeJS.ProcessEnv);
  assert.equal(verifyToken(token, rotated).ok, false);
});

test("rateLimit bloqueia acima do limite e reseta com a janela", () => {
  resetRateLimit();
  const now = 5_000_000;
  for (let i = 0; i < 3; i += 1) assert.equal(rateLimit("ip-x", 3, 1000, now), true);
  assert.equal(rateLimit("ip-x", 3, 1000, now), false);
  assert.equal(rateLimit("ip-x", 3, 1000, now + 1001), true);
  resetRateLimit();
});
