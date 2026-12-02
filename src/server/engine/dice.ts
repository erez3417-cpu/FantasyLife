// Dice. The engine rolls them, never the game master. The random source is passed in,
// so tests and replays fix the rolls and get exact outcomes.

/** A random source: a number in [0, 1), like Math.random. */
export type Random = () => number;

/** One 20-sided die: a whole number from 1 to 20. */
export function rollD20(random: Random): number {
  return Math.floor(random() * 20) + 1;
}
