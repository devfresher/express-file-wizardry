/** Rejects misspelt options, because an ignored limit would go unnoticed. */
export const assertOptions = (options: object, known: readonly string[], label: string): void => {
  if (typeof options !== 'object' || options === null) throw new TypeError(`${label}: an object is required`);
  const unknown = Object.keys(options).find((option) => !known.includes(option));
  if (unknown !== undefined) throw new TypeError(`${label}: unknown option '${unknown}'. Options are ${known.join(', ')}`);
};

export const assertBoolean = (value: unknown, label: string): void => {
  if (typeof value !== 'boolean') throw new TypeError(`${label} must be true or false`);
};

export const assertOptionalFunction = (value: unknown, label: string): void => {
  if (value !== undefined && typeof value !== 'function') throw new TypeError(`${label} must be a function`);
};

export const assertNotReserved = (settings: object, reserved: readonly string[], label: string): void => {
  const found = reserved.find((name) => name in settings);
  if (found) throw new TypeError(`${label} cannot contain ${found}, because it is set for each file`);
};
