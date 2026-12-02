import { existsSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import argon2 from 'argon2';
import { PrismaPg } from '@prisma/adapter-pg';
import { ContentStatus, PrismaClient } from '../src/generated/prisma/client.js';

const currentDir = dirname(fileURLToPath(import.meta.url));
const envPath = resolve(currentDir, '../.env');
if (existsSync(envPath)) {
  process.loadEnvFile(envPath);
}

const connectionString = process.env.DATABASE_URL;
if (!connectionString) {
  throw new Error('DATABASE_URL is required to run prisma/seed.ts');
}

const adapter = new PrismaPg({ connectionString });
const prisma = new PrismaClient({ adapter });

const PERMISSIONS: Array<{ code: string; module: string; description: string }> = [
  { code: 'dashboard:read', module: 'dashboard', description: 'View administrative dashboard metrics' },
  { code: 'enquiry:read', module: 'enquiries', description: 'View and search submitted enquiries' },
  { code: 'enquiry:update', module: 'enquiries', description: 'Update enquiry status, assignee, and follow-up notes' },
  { code: 'enquiry:export', module: 'enquiries', description: 'Export enquiry records as CSV' },
  { code: 'content:read_draft', module: 'cms', description: 'View unpublished draft CMS content and preview tokens' },
  { code: 'content:write', module: 'cms', description: 'Create and edit CMS pages, services, gallery, blog, announcements, FAQs' },
  { code: 'content:publish', module: 'cms', description: 'Publish or unpublish CMS content' },
  { code: 'content:delete', module: 'cms', description: 'Soft-delete CMS content' },
  { code: 'staff:manage', module: 'staff', description: 'Manage staff profiles and qualification verification flags' },
  { code: 'media:upload', module: 'media', description: 'Upload images and update media metadata' },
  { code: 'media:delete', module: 'media', description: 'Soft-delete unused media assets' },
  { code: 'settings:manage', module: 'settings', description: 'Manage global website settings and banners' },
  { code: 'users:manage', module: 'users', description: 'Create, update, and deactivate admin users' },
  { code: 'roles:manage', module: 'users', description: 'View and assign RBAC roles' },
  { code: 'audit:read', module: 'audit', description: 'View immutable administrative audit logs' },
];

const ROLES: Array<{ name: string; description: string; permissions: string[] }> = [
  {
    name: 'SUPER_ADMIN',
    description: 'Full system access including user/role management, configuration, and audit logs.',
    permissions: PERMISSIONS.map((p) => p.code),
  },
  {
    name: 'ADMIN',
    description: 'Website content, enquiry, media, staff, FAQ, and global settings management.',
    permissions: [
      'dashboard:read',
      'enquiry:read',
      'enquiry:update',
      'enquiry:export',
      'content:read_draft',
      'content:write',
      'content:publish',
      'content:delete',
      'staff:manage',
      'media:upload',
      'media:delete',
      'settings:manage',
    ],
  },
  {
    name: 'CONTENT_MANAGER',
    description: 'Manage pages, blog articles, gallery, announcements, FAQs, and media uploads.',
    permissions: [
      'dashboard:read',
      'content:read_draft',
      'content:write',
      'content:publish',
      'media:upload',
    ],
  },
  {
    name: 'ENQUIRY_MANAGER',
    description: 'View enquiries, update enquiry status, and record follow-up notes.',
    permissions: ['dashboard:read', 'enquiry:read', 'enquiry:update'],
  },
];

async function seedRolesAndPermissions(): Promise<Map<string, string>> {
  const permissionIdByCode = new Map<string, string>();
  for (const perm of PERMISSIONS) {
    const saved = await prisma.permission.upsert({
      where: { code: perm.code },
      update: { module: perm.module, description: perm.description },
      create: perm,
    });
    permissionIdByCode.set(saved.code, saved.id);
  }

  const roleIdByName = new Map<string, string>();
  for (const roleDef of ROLES) {
    const role = await prisma.role.upsert({
      where: { name: roleDef.name },
      update: { description: roleDef.description, isSystem: true },
      create: { name: roleDef.name, description: roleDef.description, isSystem: true },
    });
    roleIdByName.set(role.name, role.id);

    for (const permCode of roleDef.permissions) {
      const permissionId = permissionIdByCode.get(permCode);
      if (!permissionId) continue;
      await prisma.rolePermission.upsert({
        where: { roleId_permissionId: { roleId: role.id, permissionId } },
        update: {},
        create: { roleId: role.id, permissionId },
      });
    }
  }

  return roleIdByName;
}

async function seedSuperAdmin(roleIdByName: Map<string, string>): Promise<string> {
  const email = (process.env.INITIAL_SUPER_ADMIN_EMAIL ?? '').trim().toLowerCase();
  const password = process.env.INITIAL_SUPER_ADMIN_PASSWORD ?? '';

  if (!email || !password) {
    throw new Error(
      'INITIAL_SUPER_ADMIN_EMAIL and INITIAL_SUPER_ADMIN_PASSWORD must be set in .env',
    );
  }

  let user = await prisma.adminUser.findFirst({
    where: { email, deletedAt: null },
  });

  if (!user) {
    const passwordHash = await argon2.hash(password, {
      type: argon2.argon2id,
      memoryCost: 65536,
      timeCost: 3,
      parallelism: 1,
    });

    user = await prisma.adminUser.create({
      data: {
        email,
        fullName: 'Initial Super Administrator',
        passwordHash,
        isActive: true,
      },
    });
  }

  const superAdminRoleId = roleIdByName.get('SUPER_ADMIN');
  if (superAdminRoleId) {
    await prisma.userRoleAssignment.upsert({
      where: { userId_roleId: { userId: user.id, roleId: superAdminRoleId } },
      update: {},
      create: { userId: user.id, roleId: superAdminRoleId, assignedById: user.id },
    });
  }

  return user.id;
}

async function seedWebsiteSettings(adminUserId: string): Promise<void> {
  const settings: Array<{ key: string; valueJson: Record<string, unknown> }> = [
    {
      key: 'site_identity',
      valueJson: {
        name: 'Bolpur Shanti Foundation',
        tagline: 'De-addiction and Rehabilitation Centre',
        establishedYear: 2018,
        logoMediaId: null,
        faviconMediaId: null,
      },
    },
    {
      key: 'contact_info',
      valueJson: {
        address: '[PLACEHOLDER: Verified street address in Bolpur, Birbhum, West Bengal]',
        city: 'Bolpur',
        district: 'Birbhum',
        state: 'West Bengal',
        phones: ['[PLACEHOLDER: Official office telephone]'],
        whatsappNumber: '[PLACEHOLDER: Official WhatsApp number]',
        email: '[PLACEHOLDER: Official contact email]',
        officeHours: '[PLACEHOLDER: Verified office hours]',
        googleMapsEmbedUrl: '',
        googleMapsLink: '',
      },
    },
    {
      key: 'social_links',
      valueJson: {
        facebook: null,
        instagram: null,
        youtube: null,
        linkedin: null,
      },
    },
    {
      key: 'seo_defaults',
      valueJson: {
        defaultTitle: 'Bolpur Shanti Foundation | De-addiction & Rehabilitation Centre',
        titleTemplate: '%s | Bolpur Shanti Foundation',
        defaultDescription:
          'Bolpur Shanti Foundation (Est. 2018) supports individuals and families in Bolpur, Birbhum, West Bengal through structured de-addiction rehabilitation, counselling, and recovery guidance.',
        ogImageMediaId: null,
      },
    },
    {
      key: 'donation_info',
      valueJson: {
        enabled: true,
        introText:
          '[PLACEHOLDER: Verified information on how individuals and institutions can support Bolpur Shanti Foundation.]',
        bankDetailsAuthorized: false,
        bankDetails: null,
      },
    },
    {
      key: 'announcement_banner',
      valueJson: {
        enabled: false,
        text: '',
        ctaLabel: null,
        ctaUrl: null,
      },
    },
  ];

  for (const item of settings) {
    await prisma.websiteSetting.upsert({
      where: { key: item.key },
      update: {},
      create: {
        key: item.key,
        valueJson: item.valueJson as object,
        updatedById: adminUserId,
      },
    });
  }
}

async function seedWebsitePages(adminUserId: string): Promise<void> {
  const now = new Date();
  const pages = [
    {
      slug: 'home',
      title: 'Bolpur Shanti Foundation',
      seoTitle: 'Bolpur Shanti Foundation | De-addiction & Rehabilitation Centre (Est. 2018)',
      seoDescription:
        'Compassionate, structured de-addiction rehabilitation, counselling, and family support in Bolpur, Birbhum, West Bengal since 2018.',
      sections: [
        {
          sectionKey: 'hero',
          heading: 'Compassionate Support Toward Lasting Recovery',
          subheading:
            'Bolpur Shanti Foundation — Supporting individuals and families in Bolpur, Birbhum since 2018.',
          bodyJson: {
            primaryCtaLabel: 'Submit an Enquiry',
            primaryCtaHref: '/enquire',
            secondaryCtaLabel: 'Explore Programmes',
            secondaryCtaHref: '/services',
          },
          displayOrder: 1,
        },
        {
          sectionKey: 'introduction',
          heading: 'About Bolpur Shanti Foundation',
          subheading: 'Established in 2018 in Bolpur, Birbhum, West Bengal',
          bodyJson: {
            content:
              '[PLACEHOLDER: Verified foundation introduction describing how Bolpur Shanti Foundation supports individuals affected by substance dependence and guides families through recovery.]',
          },
          displayOrder: 2,
        },
        {
          sectionKey: 'mission_vision',
          heading: 'Our Vision & Mission',
          subheading: null,
          bodyJson: {
            vision: '[PLACEHOLDER: Verified institutional vision statement.]',
            mission: '[PLACEHOLDER: Verified institutional mission statement.]',
          },
          displayOrder: 3,
        },
      ],
    },
    {
      slug: 'about',
      title: 'About Us',
      seoTitle: 'About Us | Bolpur Shanti Foundation',
      seoDescription: 'Learn about Bolpur Shanti Foundation, established in 2018 in Bolpur, West Bengal.',
      sections: [
        {
          sectionKey: 'history',
          heading: 'Our History Since 2018',
          subheading: 'Serving Bolpur, Birbhum, and surrounding communities',
          bodyJson: {
            content: '[PLACEHOLDER: Verified establishment history since 2018 and institutional background.]',
          },
          displayOrder: 1,
        },
        {
          sectionKey: 'values',
          heading: 'Core Values & Objectives',
          subheading: null,
          bodyJson: {
            values: [
              'Dignity and respect for every individual',
              'Confidentiality and ethical care',
              'Family engagement and community awareness',
            ],
          },
          displayOrder: 2,
        },
      ],
    },
    {
      slug: 'process',
      title: 'Rehabilitation Process',
      seoTitle: 'Rehabilitation Process | Bolpur Shanti Foundation',
      seoDescription: 'Step-by-step overview of how enquiries, assessment, rehabilitation planning, and family engagement work.',
      sections: [
        {
          sectionKey: 'steps',
          heading: 'Our General Rehabilitation Journey',
          subheading: 'Clear, supportive guidance for individuals and families',
          bodyJson: {
            disclaimer:
              'Informational Overview Only: This process outline is provided for general guidance and does not substitute for an individual medical or clinical assessment by authorised personnel.',
            steps: [
              'Initial enquiry',
              'Preliminary discussion',
              'Assessment by authorised personnel',
              'Admission-related procedures',
              'Individualised rehabilitation planning',
              'Counselling and recovery support',
              'Family engagement',
              'Discharge planning and follow-up (where available)',
            ],
          },
          displayOrder: 1,
        },
      ],
    },
    {
      slug: 'donate',
      title: 'Support & Donations',
      seoTitle: 'Support Our Mission | Bolpur Shanti Foundation',
      seoDescription: 'Learn how to connect with Bolpur Shanti Foundation regarding institutional support and donations.',
      sections: [
        {
          sectionKey: 'overview',
          heading: 'Support Bolpur Shanti Foundation',
          subheading: null,
          bodyJson: {
            content:
              '[PLACEHOLDER: Authorised information on how supporters and institutions can contribute or submit a donation enquiry.]',
          },
          displayOrder: 1,
        },
      ],
    },
    {
      slug: 'contact',
      title: 'Contact Us',
      seoTitle: 'Contact Us | Bolpur Shanti Foundation',
      seoDescription: 'Reach Bolpur Shanti Foundation in Bolpur, Birbhum, West Bengal.',
      sections: [
        {
          sectionKey: 'intro',
          heading: 'Get in Touch',
          subheading: 'Confidential and supportive communication for individuals and families',
          bodyJson: {
            content:
              '[PLACEHOLDER: Verified guidance for reaching our office by telephone, WhatsApp, email, or in person.]',
          },
          displayOrder: 1,
        },
      ],
    },
    {
      slug: 'privacy-policy',
      title: 'Privacy Policy',
      seoTitle: 'Privacy Policy | Bolpur Shanti Foundation',
      seoDescription: 'How Bolpur Shanti Foundation handles enquiry details, consent, and data privacy.',
      sections: [
        {
          sectionKey: 'policy',
          heading: 'Privacy & Confidentiality Notice',
          subheading: null,
          bodyJson: {
            content:
              '[PLACEHOLDER: Draft privacy policy explaining minimal enquiry data collection, consent to be contacted, restricted staff access, and data deletion requests.]',
          },
          displayOrder: 1,
        },
      ],
    },
    {
      slug: 'terms',
      title: 'Terms & Disclaimers',
      seoTitle: 'Terms & Disclaimers | Bolpur Shanti Foundation',
      seoDescription: 'Website terms of use and informational disclaimers for Bolpur Shanti Foundation.',
      sections: [
        {
          sectionKey: 'terms',
          heading: 'Terms of Use & Informational Disclaimer',
          subheading: null,
          bodyJson: {
            content:
              '[PLACEHOLDER: Draft terms clarifying that website content is informational and does not constitute medical advice or emergency intervention.]',
          },
          displayOrder: 1,
        },
      ],
    },
  ];

  for (const pageDef of pages) {
    const page = await prisma.websitePage.upsert({
      where: { slug: pageDef.slug },
      update: {},
      create: {
        slug: pageDef.slug,
        title: pageDef.title,
        seoTitle: pageDef.seoTitle,
        seoDescription: pageDef.seoDescription,
        status: ContentStatus.PUBLISHED,
        publishedAt: now,
        updatedById: adminUserId,
      },
    });

    for (const sec of pageDef.sections) {
      await prisma.pageSection.upsert({
        where: { pageId_sectionKey: { pageId: page.id, sectionKey: sec.sectionKey } },
        update: {},
        create: {
          pageId: page.id,
          sectionKey: sec.sectionKey,
          heading: sec.heading,
          subheading: sec.subheading,
          bodyJson: sec.bodyJson as object,
          displayOrder: sec.displayOrder,
          isVisible: true,
        },
      });
    }
  }
}

async function seedFaqs(): Promise<void> {
  const categories = [
    {
      slug: 'general-rehabilitation',
      name: 'General & Rehabilitation',
      displayOrder: 1,
      faqs: [
        {
          question: 'What is de-addiction rehabilitation?',
          answer:
            '[PLACEHOLDER: Verified overview of structured de-addiction rehabilitation, counselling, and recovery support.]',
          displayOrder: 1,
        },
        {
          question: 'How can families approach the foundation?',
          answer:
            '[PLACEHOLDER: Verified guidance for family members and guardians seeking support for a loved one.]',
          displayOrder: 2,
        },
        {
          question: 'What support is available after rehabilitation?',
          answer:
            '[PLACEHOLDER: Verified information on follow-up and aftercare support where available.]',
          displayOrder: 3,
        },
      ],
    },
    {
      slug: 'admissions-enquiries',
      name: 'Admissions & Enquiries',
      displayOrder: 2,
      faqs: [
        {
          question: 'How does the admission process work?',
          answer:
            '[PLACEHOLDER: Verified step-by-step explanation of initial enquiry, assessment by authorised personnel, and admission procedures.]',
          displayOrder: 1,
        },
        {
          question: 'What information is required for an enquiry?',
          answer:
            '[PLACEHOLDER: Basic contact details and enquiry category—no sensitive medical records are required in the online form.]',
          displayOrder: 2,
        },
        {
          question: 'How can someone contact the foundation?',
          answer:
            '[PLACEHOLDER: Via our Contact Us / Enquire page, official office telephone, email, or WhatsApp during verified office hours.]',
          displayOrder: 3,
        },
      ],
    },
  ];

  for (const catDef of categories) {
    const category = await prisma.faqCategory.upsert({
      where: { slug: catDef.slug },
      update: {},
      create: {
        slug: catDef.slug,
        name: catDef.name,
        displayOrder: catDef.displayOrder,
      },
    });

    const existingCount = await prisma.faq.count({
      where: { categoryId: category.id, deletedAt: null },
    });

    if (existingCount === 0) {
      for (const faq of catDef.faqs) {
        await prisma.faq.create({
          data: {
            categoryId: category.id,
            question: faq.question,
            answer: faq.answer,
            displayOrder: faq.displayOrder,
            status: ContentStatus.DRAFT,
          },
        });
      }
    }
  }
}

async function main(): Promise<void> {
  console.log('Seeding Bolpur Shanti Foundation database...');
  const roleIdByName = await seedRolesAndPermissions();
  const superAdminId = await seedSuperAdmin(roleIdByName);
  await seedWebsiteSettings(superAdminId);
  await seedWebsitePages(superAdminId);
  await seedFaqs();
  console.log('Database seed completed cleanly.');
}

main()
  .catch((error) => {
    console.error('Database seed failed:', error);
    process.exit(1);
  })
  .finally(async () => {
    await prisma.$disconnect();
  });
