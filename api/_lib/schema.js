/*
 * Field schema validation for the Vireo Playground engine.
 *
 * A schema is a list of fields. Each field is a boolean or an enum, and each
 * option lists the keywords that point to it. validateFields() reports every
 * problem at once, so an editor can show them all next to the right field.
 */
(function (root, factory) {
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  if (typeof window !== 'undefined') window.VireoSchema = api;
})(this, function () {
  'use strict';

  const NAME = /^[a-z][a-z0-9_]{0,39}$/;
  const TYPES = ['boolean', 'enum'];
  const MAX_FIELDS = 12;
  const MAX_OPTIONS = 8;

  const keywords = (k) => String(k || '').split(',').map((s) => s.trim().toLowerCase()).filter(Boolean);

  /**
   * Check a list of fields.
   * Returns { ok, errors } where each error is { field, message }.
   */
  function validateFields(fields) {
    const errors = [];
    const err = (field, message) => errors.push({ field, message });

    if (!Array.isArray(fields)) return { ok: false, errors: [{ field: null, message: 'fields must be a list' }] };
    if (!fields.length) err(null, 'add at least one field');
    if (fields.length > MAX_FIELDS) err(null, `use at most ${MAX_FIELDS} fields`);

    const seen = new Set();
    fields.forEach((f, i) => {
      const label = f && f.name ? f.name : `field ${i + 1}`;
      if (!f || typeof f !== 'object') return err(label, 'must be an object');

      if (!NAME.test(f.name || '')) err(label, 'name must start with a letter and use only a-z, 0-9 and _ (max 40)');
      else if (seen.has(f.name)) err(label, 'name is used twice');
      seen.add(f.name);

      if (!TYPES.includes(f.type)) return err(label, `type must be ${TYPES.join(' or ')}`);
      if (!Array.isArray(f.options) || !f.options.length) return err(label, 'needs at least one option');

      if (f.type === 'boolean' && f.options.length !== 1) err(label, 'a boolean field has exactly one option, the keywords for true');
      if (f.type === 'enum' && f.options.length < 2) err(label, 'an enum field needs at least two options');
      if (f.options.length > MAX_OPTIONS) err(label, `use at most ${MAX_OPTIONS} options`);

      const values = new Set();
      f.options.forEach((o, j) => {
        const v = o && String(o.v || '').trim();
        if (!v) err(label, `option ${j + 1} needs a value`);
        else if (values.has(v)) err(label, `option value "${v}" is used twice`);
        values.add(v);
        if (!keywords(o && o.k).length) err(label, `option ${v || j + 1} needs at least one keyword`);
      });
    });

    return { ok: errors.length === 0, errors };
  }

  /** Trim names and values, lowercase and dedupe keywords. Does not validate. */
  function normalizeFields(fields) {
    return fields.map((f) => ({
      name: String(f.name || '').trim(),
      type: f.type,
      options: (f.options || []).map((o) => ({
        v: String(o.v || '').trim(),
        k: [...new Set(keywords(o.k))].join(', '),
      })),
    }));
  }

  return { validateFields, normalizeFields, limits: { MAX_FIELDS, MAX_OPTIONS } };
});
