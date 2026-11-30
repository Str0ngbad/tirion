import { PrismaClient } from '@prisma/client';
const prisma = new PrismaClient();
try {
  const r = await prisma.auditAction.findUnique({ where: { actionName: 'DistributionCompleted' } });
  console.log('DistributionCompleted:', JSON.stringify(r));
} catch(e) {
  console.error('Error:', e.message);
} finally {
  await prisma.$disconnect();
}
