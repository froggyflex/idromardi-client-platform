export function parseReading(input: string): number | null {
  if (!/^\d+$/.test(input.trim())) return null;
  const value = Number(input);
  return Number.isInteger(value) && value >= 0 && value <= 4294967295 ? value : null;
}
