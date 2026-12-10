/**
 * Runs `work`, then `done` however it ends; a rejection still rejects. A plain function so a
 * component's busy flag can be cleared without a try/finally in its own body, which the React
 * Compiler can't compile (the component would ship unmemoized).
 */
export async function settle<T>(work: () => Promise<T>, done: () => void): Promise<T> {
  try {
    return await work();
  } finally {
    done();
  }
}
