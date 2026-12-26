/**
 * The last steps of the app, sent with an error (errorLogs.ts). Safari often gives "Type error" with no stack: the
 * step before it then tells where it happened. Names are fixed labels of the code, never a title or a file name.
 */
export interface Breadcrumb {
  step: string;
  /** Moment of the step, in ms since the page was opened. */
  at: number;
}

const KEPT = 40;
const steps: Breadcrumb[] = [];

export function noteStep(step: string): void {
  steps.push({ step, at: Math.round(performance.now()) });
  if (steps.length > KEPT) steps.shift();
}

export const lastSteps = (): Breadcrumb[] => [...steps];
