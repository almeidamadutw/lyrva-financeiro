export const app = 'lyvra';

export class HubError extends Error {
  /** @param {number} status */
  constructor(status) {
    super('Acesso pelo CEO Club Hub indisponível.');
    this.status = status;
  }
}

/** @param {string[]} units @param {string} id @param {string} value */
export function matchesUnit(units, id, value) {
  /** @param {string} name */
  function normalize(name) {
    const code = name.toLowerCase().trim().replace(/[ -]+/g, '_');
    return code === 'salto_de_pirapora' ? 'salto' : code;
  }
  return units.some(unit => normalize(unit) === id || normalize(unit) === normalize(value));
}
