/** Texto de um erro qualquer, para o relatório e o log. */
export function errorMessage(err: unknown): string {
  return err instanceof Error ? err.message : String(err);
}
