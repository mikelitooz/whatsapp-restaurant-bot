/**
 * Quick script to reset the admin password.
 * Run: node reset-admin-password.js
 */
const { PrismaClient } = require('@prisma/client');
const bcrypt = require('bcrypt');
const prisma = new PrismaClient();

const EMAIL = 'admin@24manager.com';
const NEW_PASSWORD = process.env.ADMIN_API_KEY || 'Admin2024!';

async function main() {
    const salt = await bcrypt.genSalt(10);
    const hashed = await bcrypt.hash(NEW_PASSWORD, salt);

    const updated = await prisma.adminUser.upsert({
        where: { email: EMAIL },
        update: { password: hashed },
        create: {
            email: EMAIL,
            password: hashed,
            name: 'Super Admin',
            role: 'superadmin',
        },
    });

    console.log(`✅ Admin password reset successfully!`);
    console.log(`   Email: ${updated.email}`);
    console.log(`   Password: ${NEW_PASSWORD}`);
}

main()
    .catch(console.error)
    .finally(() => prisma.$disconnect());
