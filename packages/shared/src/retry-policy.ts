// One policy for every transient error, including provider 429 and SQL deadlocks.
export const retryPolicy = {
  maxAttempts: 4,
  delaysMs: [1000, 3000, 9000],
  routes: ["summaries.retry", "summaries.retry.3s", "summaries.retry.9s"],
};
export function retryStep(attempt: number) {
  if (
    !Number.isInteger(attempt) ||
    attempt < 1 ||
    attempt >= retryPolicy.maxAttempts
  )
    return null;
  return {
    delayMs: retryPolicy.delaysMs[attempt - 1],
    route: retryPolicy.routes[attempt - 1],
  };
}
