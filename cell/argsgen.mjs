// Generates plausible arguments for an MCP tool from its JSON Schema, plus an
// edge-case variant. Dependency-free: it runs inside the trial cell.

const HINTS = [
  [/city|town|location|place|locality/i, 'Lisbon'],
  [/country/i, 'Nigeria'],
  [/lat/i, 6.5244],
  [/lon|lng/i, 3.3792],
  [/e-?mail/i, 'probe@example.com'],
  [/url|uri|link|endpoint|href/i, 'https://example.com/'],
  [/domain|host/i, 'example.com'],
  [/path|file|dir|folder/i, '/tmp/probation/sample.txt'],
  [/query|search|q$|term|keyword|prompt|question|text|message|content/i, 'weather in Lisbon'],
  [/name|title|label/i, 'Probation sample'],
  [/id$|_id|identifier/i, 'sample-1'],
  [/lang|locale/i, 'en'],
  [/date|day|since|until|from|to$/i, '2026-12-12'],
  [/currency/i, 'USD'],
  [/symbol|ticker/i, 'AAPL'],
  [/unit/i, 'metric'],
  [/code/i, 'print(1)'],
];

function hinted(name, type) {
  for (const [re, v] of HINTS) {
    if (re.test(name) && (type === undefined || typeof v === (type === 'integer' ? 'number' : type))) return v;
  }
  return undefined;
}

function pickType(schema) {
  let t = schema.type;
  if (Array.isArray(t)) t = t.find((x) => x !== 'null') || t[0];
  if (!t) {
    if (schema.properties) t = 'object';
    else if (schema.items) t = 'array';
    else if (schema.enum) t = typeof schema.enum[0];
  }
  return t;
}

export function sample(schema = {}, name = '', variant = 'typical', depth = 0) {
  if (!schema || typeof schema !== 'object') return null;
  if (depth > 5) return null;
  const alt = schema.anyOf || schema.oneOf;
  if (alt && alt.length) return sample(alt.find((s) => s && s.type !== 'null') || alt[0], name, variant, depth + 1);
  if (schema.allOf && schema.allOf.length) return sample(Object.assign({}, ...schema.allOf), name, variant, depth + 1);
  if (schema.const !== undefined) return schema.const;
  if (Array.isArray(schema.enum) && schema.enum.length) return variant === 'edge' ? schema.enum[schema.enum.length - 1] : schema.enum[0];
  if (variant === 'typical' && schema.default !== undefined) return schema.default;
  if (variant === 'typical' && Array.isArray(schema.examples) && schema.examples.length) return schema.examples[0];
  const t = pickType(schema);
  switch (t) {
    case 'string': {
      if (variant === 'edge') {
        const max = schema.maxLength ?? 64;
        return ('Ωmega \u{1F30D} “quotes” ' + "'; DROP TABLE x; -- ").slice(0, Math.max(1, Math.min(max, 64)));
      }
      if (schema.format === 'date-time') return '2026-12-12T09:00:00Z';
      if (schema.format === 'date') return '2026-12-12';
      if (schema.format === 'email') return 'probe@example.com';
      if (schema.format === 'uri' || schema.format === 'url') return 'https://example.com/';
      const h = hinted(name, 'string');
      let s = h !== undefined ? String(h) : 'sample';
      if (schema.minLength && s.length < schema.minLength) s = s.padEnd(schema.minLength, 'x');
      if (schema.maxLength && s.length > schema.maxLength) s = s.slice(0, schema.maxLength);
      return s;
    }
    case 'integer':
    case 'number': {
      const min = schema.minimum ?? (schema.exclusiveMinimum !== undefined ? schema.exclusiveMinimum + 1 : undefined);
      const max = schema.maximum ?? (schema.exclusiveMaximum !== undefined ? schema.exclusiveMaximum - 1 : undefined);
      if (variant === 'edge') return max ?? min ?? (t === 'integer' ? 0 : -1.5);
      const h = hinted(name, 'number');
      let n = h !== undefined ? h : (min !== undefined && max !== undefined ? (min + max) / 2 : min ?? (max !== undefined ? Math.min(max, 3) : 3));
      if (t === 'integer') n = Math.round(n);
      return n;
    }
    case 'boolean':
      return variant === 'edge';
    case 'array': {
      if (variant === 'edge' && !schema.minItems) return [];
      const n = Math.max(1, schema.minItems || 1);
      return Array.from({ length: n }, () => sample(schema.items || { type: 'string' }, name.replace(/s$/, ''), variant, depth + 1));
    }
    case 'object': {
      const out = {};
      const props = schema.properties || {};
      const req = new Set(schema.required || []);
      for (const [k, s] of Object.entries(props)) {
        if (variant === 'edge' && !req.has(k)) continue; // edge = only the required fields
        out[k] = sample(s, k, variant, depth + 1);
      }
      return out;
    }
    case 'null':
      return null;
    default:
      return hinted(name) ?? 'sample';
  }
}

export function argSets(inputSchema) {
  const schema = inputSchema && typeof inputSchema === 'object' ? inputSchema : { type: 'object', properties: {} };
  const typical = sample({ type: 'object', ...schema }, '', 'typical');
  const edge = sample({ type: 'object', ...schema }, '', 'edge');
  const sets = [{ label: 'typical', args: typical }];
  if (JSON.stringify(edge) !== JSON.stringify(typical)) sets.push({ label: 'edge', args: edge });
  return sets;
}

const DESTRUCTIVE = /(^|_|-|\b)(delete|remove|destroy|drop|purge|wipe|kill|terminate|send|post|publish|pay|transfer|withdraw|charge|refund|buy|order|transact|execute|exec|run_command|shell|write|create|update|upload|commit|push|merge|deploy|email|sms|tweet)(?=$|_|-|\b)/i;

export function isDestructive(tool) {
  const a = tool.annotations || {};
  if (a.readOnlyHint === true && a.destructiveHint !== true) return false;
  if (a.destructiveHint === true) return true;
  return DESTRUCTIVE.test(tool.name || '');
}
