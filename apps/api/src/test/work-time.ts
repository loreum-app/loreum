/**
 * The processor time that this process has used, in milliseconds. It measures
 * work: unlike a clock, it stands still while other programs have the
 * processor, so a limit on it doesn't fail on a busy machine.
 */
export function workTime(): number {
  const { user, system } = process.cpuUsage();
  return (user + system) / 1_000;
}
