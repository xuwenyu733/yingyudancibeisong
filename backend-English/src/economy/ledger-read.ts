import type { Prisma } from '@prisma/client';

// A deliberately narrow read adapter. The packaged client binds the same
// query literals with its local SQLite driver, on the current transaction.
export function ledgerReader(db: Prisma.TransactionClient) {
  return (parts: TemplateStringsArray, ...values:(string|number)[]) =>
    db.$queryRaw<{id:string}[]>(parts, ...values);
}
