// Keep wire-level inputs only. Examples and prose may change independently.
function inputs(item, operation) {
  const fields = {};
  function add(name, schema = {}, required = false) {
    fields[name] = [
      required ? 'required' : 'optional', schema.type ?? 'any', schema.format,
      schema.nullable ? 'nullable' : undefined,
    ].filter(Boolean).join(' ');
    for (const [key, child] of Object.entries(schema.properties ?? {})) {
      add(name + '.' + key, child, schema.required?.includes(key));
    }
    if (schema.items) add(name + '[]', schema.items);
  }
  for (const p of [...(item.parameters ?? []), ...(operation.parameters ?? [])]) {
    add(p.in + ':' + (p.in === 'header' ? p.name.toLowerCase() : p.name), p.schema, p.required);
  }
  const body = operation.requestBody;
  for (const [mime, media] of Object.entries(body?.content ?? {})) {
    add('body:' + mime, media.schema, body.required);
  }
  return fields;
}

export function contract(spec) {
  const methods = {};
  for (const [path, item] of Object.entries(spec.paths)) {
    for (const verb of ['get','post','put','patch','delete','options','head','trace']) {
      const op = item[verb];
      if (!op) continue;
      const security = op.security ?? spec.security ?? [];
      methods[verb.toUpperCase() + ' ' + path] = {
        auth: security.map(rule => Object.keys(rule).sort().map(
          key => key + ':' + [...rule[key]].sort().join(',')
        ).join('+')).sort(),
        success: Object.keys(op.responses).filter(code => /^2\d\d$/.test(code)).sort(),
        inputs: inputs(item, op),
      };
    }
  }
  return methods;
}

export function problems(baseline, spec) {
  const current = contract(spec);
  const errors = [];
  for (const [route, old] of Object.entries(baseline.methods)) {
    const report = reason => errors.push(route + ' — ' + reason);
    const next = current[route];
    if (!next) {
      report('метод или путь отсутствует');
      continue;
    }
    if (JSON.stringify(old.auth) !== JSON.stringify(next.auth)) report('изменилась авторизация');
    for (const code of old.success) {
      if (!next.success.includes(code)) report('исчез код ' + code);
    }
    for (const [name, type] of Object.entries(old.inputs)) {
      const value = next.inputs[name];
      if (!value || (value !== type && value !== type.replace(/^required /, 'optional '))) {
        report(name + ' (' + type + ' → ' + (value ?? 'удалён') + ')');
      }
    }
    for (const [name, value] of Object.entries(next.inputs)) {
      if (!(name in old.inputs) && value.startsWith('required ')) report('новый обязательный ' + name);
    }
  }
  return errors;
}
