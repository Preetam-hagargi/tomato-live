// Fastify type coercion is disabled, so validate query parameters as strings.
export function pageSchema(extra = {}) {
 return {
  type: 'object', additionalProperties: false,
  properties: {
   limit: { type: 'string', pattern: '^([1-9]|[1-9][0-9]|100)$' },
   offset: { type: 'string', pattern: '^(0|[1-9][0-9]{0,4}|100000)$' },
   ...extra,
  },
 };
}
export function page({ limit = '20', offset = '0' }) {
 return { limit: Number(limit), offset: Number(offset) };
}
