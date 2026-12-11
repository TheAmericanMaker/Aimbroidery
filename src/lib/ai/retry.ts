/**
 * retry.ts — Token estimation utilities.
 *
 * The fetchWithRetry function has been removed — pi-ai handles retry
 * logic internally. Only token estimation remains, used for context
 * window management in agentFactory.ts transformContext().
 */

/**
 * Approximate token count using chars/4 heuristic.
 * Good enough for context limit checks without adding a tokenizer dependency.
 */
export function estimateTokens(text: string): number {
  return Math.ceil(text.length / 4);
}

/**
 * Estimate total tokens for a message array.
 */
export function estimateMessageTokens(
  messages: Array<{ content: string; role: string }>
): number {
  let total = 0;
  for (const msg of messages) {
    // ~4 tokens overhead per message for role/formatting
    total += 4 + estimateTokens(msg.content);
  }
  return total;
}
