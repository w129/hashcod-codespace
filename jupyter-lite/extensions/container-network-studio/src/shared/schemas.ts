// JSON Schemas of the files the studio writes (also published in schemas/ for other tools).
export const TOPOLOGY_SCHEMA = {
  $schema: 'https://json-schema.org/draft/2020-12/schema', $id: 'https://hashcodcodespace.dev/schemas/cns-topology-v1.json', title: 'Container Network Studio — topología (v1)',
  type: 'object', required: ['schema', 'version', 'name', 'networks', 'nodes', 'links', 'firewall'],
  properties: { schema: { const: 'hashcod.cns/topology' }, version: { const: 1 }, name: { type: 'string' }, networks: { type: 'array' }, nodes: { type: 'array' }, links: { type: 'array' },
    firewall: { type: 'object', required: ['defaultAction', 'rules'] }, portMappings: { type: 'array' }, updatedAt: { type: 'string' } },
};
export const DIAGNOSTICS_SCHEMA = {
  $schema: 'https://json-schema.org/draft/2020-12/schema', $id: 'https://hashcodcodespace.dev/schemas/cns-diagnostics-v1.json', title: 'Container Network Studio — informe de diagnóstico (v1)',
  type: 'object', required: ['schema', 'version', 'id', 'at', 'findings', 'summary'],
  properties: { schema: { const: 'hashcod.cns/diagnostics' }, version: { const: 1 }, id: { type: 'string' }, at: { type: 'string', format: 'date-time' }, findings: { type: 'array' }, summary: { type: 'object' } },
};
