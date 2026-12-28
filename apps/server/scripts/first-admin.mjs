/**
 * Promotes an existing account to ADMIN. Use after registering the first real
 * account in a fresh production database (the demo seed is refused in prod):
 *
 *   npm run admin:first -w @voidlink/server -- <username-or-email>
 *
 * Plain Node, not TypeScript: the production image installs only runtime
 * dependencies, so tsx is not available there.
 */
import { PrismaPg } from '@prisma/adapter-pg';
import { PrismaClient } from '../src/generated/prisma/client';

const connectionString = process.env.DATABASE_URL;
if (!connectionString) {
  console.error('DATABASE_URL is required.');
  process.exit(1);
}
const prisma = new PrismaClient({ adapter: new PrismaPg({ connectionString }) });
const target = process.argv.slice(2).find((arg) => !arg.startsWith('-'));

async function main() {
  if (!target) {
    console.error('Usage: npm run admin:first -w @voidlink/server -- <username-or-email>');
    process.exitCode = 1;
    return;
  }

  const user = await prisma.user.findFirst({
    where: { OR: [{ username: target }, { email: target }] },
    select: { id: true, username: true, role: true, bannedAt: true, deletedAt: true },
  });
  if (!user || user.deletedAt) {
    console.error(`No account matches "${target}". Register the account in the app first.`);
    process.exitCode = 1;
    return;
  }
  if (user.bannedAt) {
    console.error(`@${user.username} is banned. Unban the account before promoting it.`);
    process.exitCode = 1;
    return;
  }

  if (user.role !== 'ADMIN') {
    await prisma.user.update({ where: { id: user.id }, data: { role: 'ADMIN' } });
    // Existing sessions carry the role in the access token; a refresh picks it up.
    await prisma.session.deleteMany({ where: { userId: user.id } });
  }
  console.log(`@${user.username} is now an admin. Sign in again to see the Admin entry.`);
}

main()
  .catch((error) => {
    console.error(error instanceof Error ? error.message : String(error));
    process.exitCode = 1;
  })
  .finally(() => prisma.$disconnect());
