type LogFields = Record<string, string | number | boolean | null | undefined>;

/**
 * Logger estruturado. Nunca registrar chaves de API, tokens, codigos de acesso
 * ou conteudo de imagens — apenas metadados operacionais.
 */
export function log(event: string, fields: LogFields = {}): void {
  const safe: LogFields = {};
  for (const [key, value] of Object.entries(fields)) {
    if (/key|secret|token|password|image|code/i.test(key)) continue;
    safe[key] = value;
  }
  console.log(JSON.stringify({ t: new Date().toISOString(), scope: "neuryx", event, ...safe }));
}
