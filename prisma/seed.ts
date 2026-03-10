import { PrismaClient } from '@prisma/client';

const prisma = new PrismaClient();

async function main() {
    console.log('🌱 Seeding database...');

    // Create default tenant
    const tenant = await prisma.tenant.upsert({
        where: { slug: 'tasty-bites' },
        update: {},
        create: {
            id: 'tenant-1',
            name: 'Tasty Bites Restaurant',
            slug: 'tasty-bites',
            adminPhone: '+2348123456789',
            email: 'orders@tastybites.ng',
            industry: 'fast_food',
        },
    });

    console.log(`✅ Created tenant: ${tenant.name}`);

    // Create restaurant under tenant
    const restaurant = await prisma.restaurant.upsert({
        where: { id: 'restaurant-1' },
        update: {},
        create: {
            id: 'restaurant-1',
            name: 'Tasty Bites Restaurant',
            description: 'Delicious Nigerian & Continental cuisine',
            phone: '+234 812 345 6789',
            email: 'orders@tastybites.ng',
            address: '123 Victoria Island, Lagos, Nigeria',
            operatingHours: {
                mon: { open: '09:00', close: '22:00' },
                tue: { open: '09:00', close: '22:00' },
                wed: { open: '09:00', close: '22:00' },
                thu: { open: '09:00', close: '22:00' },
                fri: { open: '09:00', close: '23:00' },
                sat: { open: '10:00', close: '23:00' },
                sun: { open: '12:00', close: '21:00' },
            },
            deliveryAreas: ['Victoria Island', 'Ikoyi', 'Lekki Phase 1', 'Lagos Island'],
            deliveryFee: 1500,
            minimumOrder: 5000,
            requiresPrepayment: false,
            acceptsCash: true,
            acceptsCard: true,
            acceptsTransfer: true,
            tenantId: tenant.id,
        },
    });

    console.log(`✅ Created restaurant: ${restaurant.name}`);

    // Menu items
    const menuItems = [
        // Main Dishes
        { name: 'Jollof Rice', description: 'Nigerian party jollof with smoky flavor, served with choice of protein', price: 3500, category: 'Main Dishes', isAvailable: true, isUpsellItem: false },
        { name: 'Fried Rice', description: 'Colorful fried rice with vegetables and prawns', price: 3500, category: 'Main Dishes', isAvailable: true, isUpsellItem: false },
        { name: 'Pounded Yam & Egusi', description: 'Smooth pounded yam with rich egusi soup and assorted meat', price: 4500, category: 'Main Dishes', isAvailable: true, isUpsellItem: false },
        { name: 'Pepper Soup', description: 'Spicy catfish pepper soup with yam', price: 4000, category: 'Main Dishes', isAvailable: true, isUpsellItem: false },
        { name: 'Grilled Chicken', description: 'Whole grilled chicken marinated in special spices', price: 5500, category: 'Main Dishes', isAvailable: true, isUpsellItem: false },
        { name: 'Suya Platter', description: 'Spicy grilled beef suya with onions and tomatoes', price: 3000, category: 'Main Dishes', isAvailable: true, isUpsellItem: false },
        // Sides
        { name: 'Plantain', description: 'Fried ripe plantains (dodo)', price: 800, category: 'Sides', isAvailable: true, isUpsellItem: false },
        { name: 'Coleslaw', description: 'Fresh vegetable coleslaw', price: 600, category: 'Sides', isAvailable: true, isUpsellItem: false },
        { name: 'Extra Meat', description: 'Additional assorted meat', price: 1500, category: 'Sides', isAvailable: true, isUpsellItem: false },
        // Drinks (Upsell items)
        { name: 'Chapman', description: 'Nigerian cocktail mocktail with sprite and fruit', price: 1500, category: 'Drinks', isAvailable: true, isUpsellItem: true },
        { name: 'Coca-Cola', description: '50cl bottle', price: 500, category: 'Drinks', isAvailable: true, isUpsellItem: true },
        { name: 'Zobo', description: 'Traditional hibiscus drink', price: 800, category: 'Drinks', isAvailable: true, isUpsellItem: true },
        { name: 'Fresh Orange Juice', description: 'Freshly squeezed orange juice', price: 1200, category: 'Drinks', isAvailable: true, isUpsellItem: true },
        // Desserts (Upsell items)
        { name: 'Puff Puff', description: 'Sweet Nigerian doughnuts (6 pieces)', price: 800, category: 'Desserts', isAvailable: true, isUpsellItem: true },
        { name: 'Chin Chin', description: 'Crunchy fried snack', price: 600, category: 'Desserts', isAvailable: true, isUpsellItem: true },
        { name: 'Ice Cream', description: 'Vanilla ice cream with chocolate sauce', price: 1000, category: 'Desserts', isAvailable: true, isUpsellItem: true },
    ];

    for (const item of menuItems) {
        await prisma.menuItem.upsert({
            where: { id: `menu-${item.name.toLowerCase().replace(/\s+/g, '-')}` },
            update: { ...item, restaurantId: restaurant.id },
            create: { id: `menu-${item.name.toLowerCase().replace(/\s+/g, '-')}`, ...item, restaurantId: restaurant.id },
        });
    }

    console.log(`✅ Created ${menuItems.length} menu items`);

    // Create default billing plans
    const plans = [
        {
            name: 'Basic Plan',
            description: 'Perfect for startups or solo entrepreneurs automating customer engagement and order management.',
            defaultPrice: 40000,
            billingCycle: 'MONTHLY' as const,
            features: ['1 WhatsApp AI Bot (predefined template)', '1 User Access', 'Manage orders, bookings, and FAQs', 'AI ↔ Human mode switching', 'Bulk messaging (approved templates)', 'Delivery integration (Glovo, etc.)', 'Social media account management']
        },
        {
            name: 'Professional Plan',
            description: 'For growing businesses managing multiple brands or departments.',
            defaultPrice: 75000,
            billingCycle: 'MONTHLY' as const,
            features: ['3 WhatsApp AI Accounts', 'Unlimited Users', 'Front Office AI, Back Office AI, and Management AI', 'Everything in Basic + advanced workflow integrations', 'Priority support', 'Custom templates', 'Advanced analytics']
        },
        {
            name: 'Enterprise Plan',
            description: 'For franchises or large operations needing full automation. Custom pricing available.',
            defaultPrice: 150000,
            billingCycle: 'MONTHLY' as const,
            features: ['7 WhatsApp AI Accounts', 'Unlimited Users', 'Centralized analytics & multi-branch integration', 'Advanced automation workflows', 'Priority support', 'Dedicated account manager', 'Custom integrations']
        },
    ];

    for (const plan of plans) {
        await prisma.plan.upsert({
            where: { id: `plan-${plan.name.toLowerCase()}` },
            update: plan,
            create: { id: `plan-${plan.name.toLowerCase()}`, ...plan },
        });
    }

    console.log(`✅ Created ${plans.length} billing plans`);
    console.log('🎉 Seeding complete!');
}

main()
    .catch((e) => {
        console.error('❌ Seeding failed:', e);
        process.exit(1);
    })
    .finally(async () => {
        await prisma.$disconnect();
    });
