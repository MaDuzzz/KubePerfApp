import type { FlowDefinition } from '../types';

const PALETTE = ['#3B82F6', '#2DD4BF', '#F59E0B', '#A78BFA', '#EC4899', '#10B981'];

export interface ParsedCurl {
  baseUrl?: string;
  flow: FlowDefinition;
}

/** Parses common cURL commands (-X, -H, -d / --data / --data-raw, URL) into a FlowDefinition. */
export function parseCurl(raw: string, colorIndex = 0): ParsedCurl {
  const cleaned = raw.replace(/\\\r?\n/g, ' ').trim();
  const tokens: string[] = [];
  let cur = '';
  let quote: '"' | "'" | null = null;
  for (let i = 0; i < cleaned.length; i++) {
    const ch = cleaned[i];
    if (quote) {
      if (ch === quote) quote = null;
      else cur += ch;
    } else if (ch === '"' || ch === "'") {
      quote = ch;
    } else if (/\s/.test(ch)) {
      if (cur) { tokens.push(cur); cur = ''; }
    } else {
      cur += ch;
    }
  }
  if (cur) tokens.push(cur);

  let method = '';
  let fullUrl = '';
  const headers: Record<string, string> = {};
  let body = '';

  for (let i = 0; i < tokens.length; i++) {
    const t = tokens[i];
    if (t === 'curl') continue;
    if ((t === '-X' || t === '--request') && tokens[i + 1]) {
      method = tokens[++i].toUpperCase();
    } else if ((t === '-H' || t === '--header') && tokens[i + 1]) {
      const h = tokens[++i];
      const sep = h.indexOf(':');
      if (sep > 0) headers[h.slice(0, sep).trim()] = h.slice(sep + 1).trim();
    } else if ((t === '-d' || t === '--data' || t === '--data-raw' || t === '--data-binary') && tokens[i + 1]) {
      body = tokens[++i];
    } else if (/^https?:\/\//i.test(t) || t.startsWith('/')) {
      fullUrl = t;
    }
  }

  if (!fullUrl) throw new Error('No URL found in cURL command');
  if (!method) method = body ? 'POST' : 'GET';

  let baseUrl: string | undefined;
  let path = fullUrl;
  if (/^https?:\/\//i.test(fullUrl)) {
    const u = new URL(fullUrl);
    baseUrl = u.origin;
    path = u.pathname + u.search;
  }

  const seg = path.split('/').filter(Boolean).pop() || 'endpoint';
  const isWrite = ['POST', 'PUT', 'PATCH', 'DELETE'].includes(method);
  return {
    baseUrl,
    flow: {
      name: `${method} ${seg}`,
      service: `${seg.replace(/[^a-zA-Z0-9-]/g, '') || 'api'}-svc`,
      weight_pct: 0,
      is_write: isWrite,
      color: PALETTE[colorIndex % PALETTE.length],
      steps: [{ name: seg, method, path, headers, body, assert: ['status == 200'] }],
    },
  };
}

/** Parses OpenAPI 3.x / Swagger 2.x JSON or Postman Collection v2.1 JSON into FlowDefinitions. */
export function parseSpecJSON(rawJSON: string): { baseUrl?: string; flows: FlowDefinition[] } {
  const doc = JSON.parse(rawJSON);
  const flows: FlowDefinition[] = [];
  let baseUrl: string | undefined;

  // OpenAPI 3.x / Swagger 2.x
  if (doc && typeof doc === 'object' && doc.paths) {
    if (Array.isArray(doc.servers) && doc.servers[0]?.url) {
      baseUrl = String(doc.servers[0].url);
    } else if (doc.host) {
      const scheme = Array.isArray(doc.schemes) && doc.schemes[0] ? doc.schemes[0] : 'https';
      baseUrl = `${scheme}://${doc.host}${doc.basePath || ''}`;
    }
    const methods = ['get', 'post', 'put', 'patch', 'delete'];
    let idx = 0;
    for (const [p, ops] of Object.entries<Record<string, Record<string, unknown>>>(doc.paths)) {
      for (const m of methods) {
        const op = ops?.[m];
        if (!op) continue;
        const method = m.toUpperCase();
        const isWrite = method !== 'GET';
        const name = String(op.summary || op.operationId || `${method} ${p}`);
        const tag = Array.isArray(op.tags) && op.tags[0] ? String(op.tags[0]).toLowerCase() : 'api';
        flows.push({
          name,
          service: `${tag.replace(/[^a-z0-9-]/g, '') || 'api'}-svc`,
          weight_pct: 0,
          is_write: isWrite,
          color: PALETTE[idx % PALETTE.length],
          steps: [{ name, method, path: p.replace(/\{([^}]+)\}/g, '{{csv.$1}}'), headers: {}, body: isWrite ? '{}' : '', assert: ['status == 200'] }],
        });
        idx++;
      }
    }
    return { baseUrl, flows };
  }

  // Postman Collection v2.1
  if (doc && typeof doc === 'object' && Array.isArray(doc.item)) {
    let idx = 0;
    const walk = (items: Record<string, unknown>[]) => {
      for (const it of items) {
        if (Array.isArray(it.item)) {
          walk(it.item as Record<string, unknown>[]);
          continue;
        }
        const req = it.request as Record<string, unknown> | undefined;
        if (!req) continue;
        const method = String(req.method || 'GET').toUpperCase();
        let rawUrl = '';
        if (typeof req.url === 'string') rawUrl = req.url;
        else if (req.url && typeof req.url === 'object') rawUrl = String((req.url as Record<string, unknown>).raw || '');
        let path = rawUrl || '/';
        if (/^https?:\/\//i.test(rawUrl)) {
          try {
            const u = new URL(rawUrl);
            if (!baseUrl) baseUrl = u.origin;
            path = u.pathname + u.search;
          } catch {
            // keep rawUrl
          }
        }
        const headers: Record<string, string> = {};
        if (Array.isArray(req.header)) {
          for (const h of req.header as Record<string, unknown>[]) {
            if (h.key && !h.disabled) headers[String(h.key)] = String(h.value || '');
          }
        }
        let body = '';
        if (req.body && typeof req.body === 'object') {
          const b = req.body as Record<string, unknown>;
          if (b.mode === 'raw' && b.raw) body = String(b.raw);
        }
        const name = String(it.name || `${method} ${path}`);
        const isWrite = method !== 'GET';
        flows.push({
          name,
          service: 'api-svc',
          weight_pct: 0,
          is_write: isWrite,
          color: PALETTE[idx % PALETTE.length],
          steps: [{ name, method, path, headers, body, assert: ['status == 200'] }],
        });
        idx++;
      }
    };
    walk(doc.item as Record<string, unknown>[]);
    return { baseUrl, flows };
  }

  throw new Error('Unsupported JSON format. Paste OpenAPI 3 / Swagger 2 or Postman Collection v2.1 JSON.');
}
