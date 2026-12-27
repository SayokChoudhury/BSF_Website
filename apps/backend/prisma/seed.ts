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

const PERMISSIONS: Array<{
  code: string;
  module: string;
  description: string;
}> = [
  {
    code: 'dashboard:read',
    module: 'dashboard',
    description: 'View administrative dashboard metrics',
  },
  {
    code: 'enquiry:read',
    module: 'enquiries',
    description: 'View and search submitted enquiries',
  },
  {
    code: 'enquiry:update',
    module: 'enquiries',
    description: 'Update enquiry status, assignee, and follow-up notes',
  },
  {
    code: 'enquiry:export',
    module: 'enquiries',
    description: 'Export enquiry records as CSV',
  },
  {
    code: 'content:read_draft',
    module: 'cms',
    description: 'View unpublished draft CMS content and preview tokens',
  },
  {
    code: 'content:write',
    module: 'cms',
    description:
      'Create and edit CMS pages, services, gallery, blog, announcements, FAQs',
  },
  {
    code: 'content:publish',
    module: 'cms',
    description: 'Publish or unpublish CMS content',
  },
  {
    code: 'content:delete',
    module: 'cms',
    description: 'Soft-delete CMS content',
  },
  {
    code: 'staff:manage',
    module: 'staff',
    description: 'Manage staff profiles and qualification verification flags',
  },
  {
    code: 'media:upload',
    module: 'media',
    description: 'Upload images and update media metadata',
  },
  {
    code: 'media:delete',
    module: 'media',
    description: 'Soft-delete unused media assets',
  },
  {
    code: 'settings:manage',
    module: 'settings',
    description: 'Manage global website settings and banners',
  },
  {
    code: 'users:manage',
    module: 'users',
    description: 'Create, update, and deactivate admin users',
  },
  {
    code: 'roles:manage',
    module: 'users',
    description: 'View and assign RBAC roles',
  },
  {
    code: 'audit:read',
    module: 'audit',
    description: 'View immutable administrative audit logs',
  },
  {
    code: 'admission:read',
    module: 'admissions',
    description: 'View and search patient admission records',
  },
  {
    code: 'admission:write',
    module: 'admissions',
    description: 'Create and update patient admission records',
  },
  {
    code: 'admission:export',
    module: 'admissions',
    description: 'Export patient admission records as Text, Word, or CSV',
  },
  {
    code: 'admission:archive:read',
    module: 'admissions',
    description:
      'View archived patient admission dossiers in read-only Admission Archive viewer',
  },
  {
    code: 'admission:archive:restore',
    module: 'admissions',
    description:
      'Restore archived patient admission dossiers from private B2 storage',
  },
  {
    code: 'finance:read',
    module: 'finance',
    description: 'View patient INR financial dashboards and transactions',
  },
  {
    code: 'finance:write',
    module: 'finance',
    description:
      'Record, update, check/uncheck pending, or cancel/refund patient transactions',
  },
  {
    code: 'finance:export',
    module: 'finance',
    description: 'Export patient financial transaction history as Excel CSV',
  },
  {
    code: 'finance:statements:read',
    module: 'finance',
    description:
      'View patient monthly/discharge financial statements and versions',
  },
  {
    code: 'finance:statements:generate',
    module: 'finance',
    description:
      'Generate monthly, individual, and discharge settlement statements',
  },
  {
    code: 'finance:statements:download',
    module: 'finance',
    description:
      'Mint short-lived presigned URLs to download archived financial PDFs',
  },
  {
    code: 'finance:statements:regenerate',
    module: 'finance',
    description: 'Issue audited regenerated financial statement versions',
  },
  {
    code: 'finance:email:read',
    module: 'finance',
    description: 'View guardian statement email campaigns and delivery logs',
  },
  {
    code: 'finance:email:send',
    module: 'finance',
    description: 'Create and dispatch guardian statement email campaigns',
  },
  {
    code: 'finance:email:resend',
    module: 'finance',
    description:
      'Authorize audited resends of already delivered guardian statement emails',
  },
  {
    code: 'finance:jobs:retry',
    module: 'finance',
    description: 'Retry failed background invoice or email queue jobs',
  },
  {
    code: 'finance:settings:manage',
    module: 'finance',
    description: 'Manage financial statement automation settings',
  },
  {
    code: 'admission:guardian:verify',
    module: 'admissions',
    description:
      'Verify guardian email addresses and manage statement email exclusions',
  },
  {
    code: 'admission:delete',
    module: 'admissions',
    description:
      'Permanently delete entire patient admission, episode, archive, and financial records with zero-trace verification',
  },
];

const ROLES: Array<{
  name: string;
  description: string;
  permissions: string[];
}> = [
  {
    name: 'SUPER_ADMIN',
    description:
      'Full system access including user/role management, configuration, and audit logs.',
    permissions: PERMISSIONS.map((p) => p.code),
  },
  {
    name: 'ADMIN',
    description:
      'Website content, enquiry, media, staff, FAQ, global settings, admission details, and patient finance management.',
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
      'admission:read',
      'admission:write',
      'admission:export',
      'admission:archive:read',
      'admission:archive:restore',
      'finance:read',
      'finance:write',
      'finance:export',
      'finance:statements:read',
      'finance:statements:generate',
      'finance:statements:download',
      'finance:statements:regenerate',
      'finance:email:read',
      'finance:email:send',
      'finance:email:resend',
      'finance:jobs:retry',
      'finance:settings:manage',
      'admission:guardian:verify',
    ],
  },
  {
    name: 'CONTENT_MANAGER',
    description:
      'Manage pages, blog articles, gallery, announcements, FAQs, and media uploads.',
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
    description:
      'View enquiries, update enquiry status, and record follow-up notes.',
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
      create: {
        name: roleDef.name,
        description: roleDef.description,
        isSystem: true,
      },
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

async function seedSuperAdmin(
  roleIdByName: Map<string, string>,
): Promise<string> {
  const email = (process.env.INITIAL_SUPER_ADMIN_EMAIL ?? '')
    .trim()
    .toLowerCase();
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
      create: {
        userId: user.id,
        roleId: superAdminRoleId,
        assignedById: user.id,
      },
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
        address:
          'Kalikapur Bus Stand, Bolpur Palitpur Road, Kalikapur, West Bengal 731204',
        city: 'Bolpur',
        district: 'Birbhum',
        state: 'West Bengal',
        phones: ['[PLACEHOLDER: Official office telephone]'],
        whatsappNumber: '[PLACEHOLDER: Official WhatsApp number]',
        email: '[PLACEHOLDER: Official contact email]',
        officeHours: '[PLACEHOLDER: Verified office hours]',
        googleMapsEmbedUrl:
          'https://www.google.com/maps/embed?pb=!1m18!1m12!1m3!1d3654.310120557326!2d87.71118007518461!3d23.66486517872858!2m3!1f0!2f0!3f0!3m2!1i1024!2i768!4f13.1!3m3!1m2!1s0x39f9c3334eabb141%3A0x456045241e5031f1!2sBolpur%20Shanti%20Foundation!5e0!3m2!1sen!2sin!4v1798196181078!5m2!1sen!2sin',
        googleMapsLink: 'https://maps.app.goo.gl/Hx8QxezjzisvRviJ6',
      },
    },
    {
      key: 'social_links',
      valueJson: {
        facebook: 'https://tinyurl.com/bsf-facebook',
        instagram: null,
        youtube: 'https://tinyurl.com/bsf-youtube',
        linkedin: null,
      },
    },
    {
      key: 'seo_defaults',
      valueJson: {
        defaultTitle:
          'Bolpur Shanti Foundation | De-addiction & Rehabilitation Centre',
        titleTemplate: '%s | Bolpur Shanti Foundation',
        defaultDescription:
          'Bolpur Shanti Foundation (Estd. 2018) supports individuals and families in Bolpur, Birbhum, West Bengal through structured de-addiction rehabilitation, counselling, and recovery guidance.',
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
        backgroundImageOpacity: 25,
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
  const sharedVisionMission = {
    heading: 'Our Vision & Mission',
    subheading: null,
    bodyJson: {
      visionHeading: 'Our Vision',
      vision:
        'A supportive community where individuals affected by substance addiction and their families can access dignified, structured recovery support.',
      missionHeading: 'Our Mission',
      mission:
        'To provide compassionate rehabilitation, counselling, and family education rooted in confidentiality, respect, and responsible guidance.',
    },
    displayOrder: 3,
  };

  const pages = [
    {
      slug: 'home',
      title: 'Bolpur Shanti Foundation',
      seoTitle:
        'Bolpur Shanti Foundation | De-addiction & Rehabilitation Centre (Estd. 2018)',
      seoDescription:
        'Compassionate, structured de-addiction rehabilitation, counselling, and family support in Bolpur, Birbhum, West Bengal since 2018.',
      sections: [
        {
          sectionKey: 'hero',
          heading: 'Compassionate Support Toward Lasting Recovery',
          subheading:
            'Bolpur Shanti Foundation — Supporting individuals and families all over India since 2018.',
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
          ...sharedVisionMission,
        },
        {
          sectionKey: 'services_overview',
          heading: 'Rehabilitation Services Overview',
          subheading:
            'Explore our verified support programmes, counselling sessions, and recovery pathways.',
          bodyJson: {
            eyebrow: 'Programmes & Care',
            ctaLabel: 'View All Services',
            ctaHref: '/services',
          },
          displayOrder: 4,
        },
        {
          sectionKey: 'why_choose_us',
          heading: 'Why Families Trust Our Approach',
          subheading:
            'Calm, structured care designed to reduce fear and support lasting recovery.',
          bodyJson: {
            eyebrow: 'Our Standards',
            points: [
              'Confidentiality First — Every admission enquiry and family conversation is treated with strict privacy and dignity.',
              'Structured Recovery Routine — Clear daily guidance, supportive counselling, and steady rehabilitation milestones.',
              'Family Involvement — Educating parents, spouses, and guardians on addiction and sustainable long-term support.',
              'Honest & Ethical Guidance — Transparent communication without exaggerated claims, grounded in individual assessment.',
            ],
          },
          displayOrder: 5,
        },
        {
          sectionKey: 'awareness_info',
          heading: 'Understanding Recovery & Family Support',
          subheading: 'Education & Family Guidance',
          bodyJson: {
            content:
              'Addiction is a complex health and behavioural challenge—not a personal failing. Reliable information helps individuals and families take informed, timely steps toward structured assessment and care.',
            disclaimer:
              'Educational guidance only: Information shared on this platform supports family awareness and does not replace an individual medical or clinical assessment.',
            primaryCtaLabel: 'Read Recovery Articles',
            primaryCtaHref: '/blog',
            secondaryCtaLabel: 'Browse Frequently Asked Questions',
            secondaryCtaHref: '/faq',
          },
          displayOrder: 6,
        },
        {
          sectionKey: 'facilities',
          heading: 'Facilities & Environment',
          subheading: null,
          bodyJson: {
            content:
              'Located in Bolpur, Birbhum, our campus is structured around calm daily routines, dedicated counselling spaces, and a respectful residential environment.',
            ctaLabel: 'View Campus Gallery',
            ctaHref: '/gallery?category=INFRASTRUCTURE',
          },
          displayOrder: 7,
        },
        {
          sectionKey: 'activities',
          heading: 'Activities & Community Programmes',
          subheading: null,
          bodyJson: {
            content:
              'Daily group counselling, awareness workshops, wellness routines, and family engagement sessions form an essential part of structured recovery.',
            ctaLabel: 'Explore Activities & Events',
            ctaHref: '/gallery',
          },
          displayOrder: 8,
        },
        {
          sectionKey: 'testimonials',
          heading: 'Family & Community Reflections',
          subheading: 'Shared strictly with documented informed consent.',
          bodyJson: {
            eyebrow: 'Verified Voices',
          },
          displayOrder: 9,
        },
        {
          sectionKey: 'announcements',
          heading: 'Latest Announcements',
          subheading: 'Notices & Events',
          bodyJson: {
            ctaLabel: 'All Announcements',
            ctaHref: '/announcements',
          },
          displayOrder: 10,
        },
        {
          sectionKey: 'contact_summary',
          heading: 'Contact Summary',
          subheading: 'Reach Our Bolpur Office',
          bodyJson: {
            content:
              'Individuals and family members can reach out confidentially for admission guidance, counselling enquiries, or institutional visits in Bolpur, Birbhum.',
            ctaLabel: 'Full Contact Page',
            ctaHref: '/contact',
            mapCtaLabel: 'Open in Google Maps',
            mapCtaHref: '',
            locationLabel: 'Location',
            locationText: '',
            telephoneLabel: 'Telephone',
            telephoneText: '',
            whatsappLabel: 'WhatsApp',
            whatsappText: '',
            emailLabel: 'Official Email',
            emailAddress: '',
            officeHoursLabel: 'Office Hours',
            officeHoursText: '',
          },
          displayOrder: 11,
        },
        {
          sectionKey: 'cta',
          heading: 'Taking the First Step Begins with a Safe Conversation',
          subheading: null,
          bodyJson: {
            content:
              'Whether you are seeking guidance for yourself or a family member, our team responds with patience, confidentiality, and clarity.',
            primaryCtaLabel: 'Enquire Confidentially',
            primaryCtaHref: '/enquire',
            secondaryCtaLabel: 'View Admission Process',
            secondaryCtaHref: '/process',
          },
          displayOrder: 12,
        },
      ],
    },
    {
      slug: 'about',
      title: 'About Us',
      seoTitle: 'About Us | Bolpur Shanti Foundation',
      seoDescription:
        'Learn about Bolpur Shanti Foundation, established in 2018 in Bolpur, West Bengal.',
      sections: [
        {
          sectionKey: 'hero',
          heading: null,
          subheading:
            'De-addiction and Rehabilitation Centre dedicated to dignified recovery, counselling, and family guidance in West Bengal.',
          bodyJson: {
            badgeText: 'Established 2018 · Bolpur, Birbhum',
          },
          displayOrder: 1,
        },
        {
          sectionKey: 'history',
          heading: 'Our History Since 2018',
          subheading: 'Serving Bolpur, Birbhum, and surrounding communities',
          bodyJson: {
            content:
              '[PLACEHOLDER: Verified establishment history since 2018 and institutional background.]',
          },
          displayOrder: 2,
        },
        {
          sectionKey: 'vision_mission',
          ...sharedVisionMission,
        },
        {
          sectionKey: 'values',
          heading: 'Core Values',
          subheading: null,
          bodyJson: {
            values: [
              'Dignity and respect for every individual',
              'Confidentiality and ethical care',
              'Family engagement and community awareness',
            ],
          },
          displayOrder: 4,
        },
        {
          sectionKey: 'objectives',
          heading: 'Key Objectives',
          subheading: null,
          bodyJson: {
            objectives: [
              'Provide structured de-addiction rehabilitation and recovery support in a calm, safe setting.',
              'Guide families and guardians with accurate, stigma-free education on addiction and recovery.',
              'Maintain transparent admission procedures beginning with confidential enquiry and authorised assessment.',
              'Collaborate responsibly with community members, social workers, and healthcare professionals in Birbhum.',
            ],
          },
          displayOrder: 5,
        },
        {
          sectionKey: 'management',
          heading: 'Governance & Care Team',
          subheading: 'Leadership & Staff',
          bodyJson: {
            content:
              'Our centre operates through structured institutional governance, dedicated counselling personnel, and verified team oversight.',
            primaryCtaLabel: 'Meet Our Team',
            primaryCtaHref: '/team',
            secondaryCtaLabel: 'Explore Admission Process',
            secondaryCtaHref: '/process',
          },
          displayOrder: 6,
        },
      ],
    },
    {
      slug: 'process',
      title: 'Rehabilitation Process',
      seoTitle: 'Rehabilitation Process | Bolpur Shanti Foundation',
      seoDescription:
        'Step-by-step overview of how enquiries, assessment, rehabilitation planning, and family engagement work.',
      sections: [
        {
          sectionKey: 'hero',
          heading: null,
          subheading: 'Clear, supportive guidance for individuals and families',
          bodyJson: {
            badgeText: 'Admission & Care Pathway',
          },
          displayOrder: 1,
        },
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
          displayOrder: 2,
        },
        {
          sectionKey: 'cta',
          heading: 'Ready to take Stage 1?',
          subheading: null,
          bodyJson: {
            content:
              'Submit a confidential admission or counselling enquiry to speak with Bolpur Shanti Foundation staff. No sensitive medical history or ID documents are collected in the online enquiry form.',
            primaryCtaLabel: 'Start Confidential Enquiry',
            primaryCtaHref: '/enquire',
            secondaryCtaLabel: 'Read Admissions FAQs',
            secondaryCtaHref: '/faq',
          },
          displayOrder: 3,
        },
      ],
    },
    {
      slug: 'donate',
      title: 'Support & Donations',
      seoTitle: 'Support Our Mission | Bolpur Shanti Foundation',
      seoDescription:
        'Learn how to connect with Bolpur Shanti Foundation regarding institutional support and donations.',
      sections: [
        {
          sectionKey: 'hero',
          heading: null,
          subheading:
            'Learn how supporters and institutions can connect with Bolpur Shanti Foundation to support rehabilitation and family awareness.',
          bodyJson: {
            badgeText: 'Institutional Support',
          },
          displayOrder: 1,
        },
        {
          sectionKey: 'overview',
          heading: 'Support Bolpur Shanti Foundation',
          subheading: null,
          bodyJson: {
            content:
              '[PLACEHOLDER: Authorised information on how supporters and institutions can contribute or submit a donation enquiry.]',
            transparencyTitle: 'Transparency & Verification',
            transparencyText:
              'We do not process unverified online card payments on this website. All contributions are coordinated transparently through authorised foundation channels.',
          },
          displayOrder: 2,
        },
        {
          sectionKey: 'verification_notice',
          heading: 'Direct Contribution Verification',
          subheading: null,
          bodyJson: {
            content:
              'Official bank transfer details are shared directly by our authorised office once verified. Please submit the donation enquiry form to connect with our team.',
            authorizedHeading: 'Authorised Bank Transfer Details',
          },
          displayOrder: 3,
        },
        {
          sectionKey: 'enquiry_form',
          heading: 'Donation & Support Enquiry',
          subheading:
            'Share your contact details if you would like to support our awareness camps, facility upkeep, or community programmes.',
          bodyJson: {},
          displayOrder: 4,
        },
      ],
    },
    {
      slug: 'contact',
      title: 'Contact Us',
      seoTitle: 'Contact Us | Bolpur Shanti Foundation',
      seoDescription:
        'Reach Bolpur Shanti Foundation in Bolpur, Birbhum, West Bengal.',
      sections: [
        {
          sectionKey: 'hero',
          heading: null,
          subheading:
            'Confidential and supportive communication for individuals and families',
          bodyJson: {
            badgeText: 'Bolpur, Birbhum, West Bengal',
          },
          displayOrder: 1,
        },
        {
          sectionKey: 'intro',
          heading: 'Get in Touch',
          subheading:
            'Confidential and supportive communication for individuals and families',
          bodyJson: {
            content:
              '[PLACEHOLDER: Verified guidance for reaching our office by telephone, WhatsApp, email, or in person.]',
          },
          displayOrder: 2,
        },
        {
          sectionKey: 'enquiry_form',
          heading: 'Send Us a Message',
          subheading:
            'Use this form for general questions, appointment requests, or callback enquiries.',
          bodyJson: {},
          displayOrder: 3,
        },
      ],
    },
    {
      slug: 'privacy-policy',
      title: 'Privacy Policy',
      seoTitle: 'Privacy Policy | Bolpur Shanti Foundation',
      seoDescription:
        'How Bolpur Shanti Foundation handles enquiry details, consent, and data privacy.',
      sections: [
        {
          sectionKey: 'hero',
          heading: null,
          subheading:
            'How we protect confidentiality, limit data collection, and respect your privacy when you enquire online.',
          bodyJson: {
            badgeText: 'Privacy & Data Protection',
          },
          displayOrder: 1,
        },
        {
          sectionKey: 'policy',
          heading: 'Privacy & Confidentiality Notice',
          subheading: null,
          bodyJson: {
            content:
              '[PLACEHOLDER: Draft privacy policy explaining minimal enquiry data collection, consent to be contacted, restricted staff access, and data deletion requests.]',
          },
          displayOrder: 2,
        },
        {
          sectionKey: 'data_collection',
          heading: '1. Minimal Data Collection',
          subheading: null,
          bodyJson: {
            content:
              'Our public enquiry forms collect only basic contact information (name, relationship, phone number, optional email, preferred contact method, and a brief enquiry note). We explicitly ask visitors not to submit medical diagnoses, clinical histories, or government ID numbers through public web forms.',
          },
          displayOrder: 3,
        },
        {
          sectionKey: 'consent_purpose',
          heading: '2. Explicit Consent & Purpose Limitation',
          subheading: null,
          bodyJson: {
            content:
              'Enquiry details are collected only after you tick the explicit consent checkbox and are used solely by authorised Bolpur Shanti Foundation staff to respond to your request.',
          },
          displayOrder: 4,
        },
        {
          sectionKey: 'confidentiality',
          heading: '3. Confidentiality & Restricted Access',
          subheading: null,
          bodyJson: {
            content:
              'Submitted enquiries are never published or shared publicly. Access in the backend Admin Portal is restricted via role-based permissions and encrypted transport. Identifiable photos or testimonials are never published without documented informed consent.',
          },
          displayOrder: 5,
        },
        {
          sectionKey: 'retention_deletion',
          heading: '4. Data Retention & Deletion Requests',
          subheading: null,
          bodyJson: {
            content:
              'Enquiry records are retained only as long as reasonably needed to handle your enquiry and institutional record-keeping obligations. You may request review, correction, or deletion of your submitted enquiry contact details by contacting our office.',
          },
          displayOrder: 6,
        },
        {
          sectionKey: 'compliance_note',
          heading: null,
          subheading: null,
          bodyJson: {
            content:
              'Aligned with Indian data protection principles including purpose limitation, explicit consent, and confidential access controls.',
          },
          displayOrder: 7,
        },
      ],
    },
    {
      slug: 'terms',
      title: 'Terms & Disclaimers',
      seoTitle: 'Terms & Disclaimers | Bolpur Shanti Foundation',
      seoDescription:
        'Website terms of use and informational disclaimers for Bolpur Shanti Foundation.',
      sections: [
        {
          sectionKey: 'hero',
          heading: null,
          subheading:
            'Institutional terms and important informational boundaries for visitors using our website.',
          bodyJson: {
            badgeText: 'Terms & Disclaimers',
          },
          displayOrder: 1,
        },
        {
          sectionKey: 'terms',
          heading: 'Terms of Use & Informational Disclaimer',
          subheading: null,
          bodyJson: {
            content:
              '[PLACEHOLDER: Draft terms clarifying that website content is informational and does not constitute medical advice or emergency intervention.]',
          },
          displayOrder: 2,
        },
        {
          sectionKey: 'medical_disclaimer',
          heading: 'Not Medical Advice',
          subheading: null,
          bodyJson: {
            content:
              'Content on this website is for institutional awareness and general guidance only. It does not constitute medical advice, clinical diagnosis, or emergency intervention.',
          },
          displayOrder: 3,
        },
        {
          sectionKey: 'informational_purpose',
          heading: '1. Informational Purpose',
          subheading: null,
          bodyJson: {
            content:
              'This website is operated by Bolpur Shanti Foundation to provide accurate public information about our programmes, admission enquiry process, and awareness resources.',
          },
          displayOrder: 4,
        },
        {
          sectionKey: 'assessment_admissions',
          heading: '2. Assessment & Admission Decisions',
          subheading: null,
          bodyJson: {
            content:
              'Submitting an online enquiry does not guarantee admission or constitute a clinical relationship. Suitability and care planning require an individual assessment by authorised personnel.',
          },
          displayOrder: 5,
        },
        {
          sectionKey: 'acceptable_use',
          heading: '3. Acceptable Use & Privacy',
          subheading: null,
          bodyJson: {
            content:
              'Visitors agree not to misuse public forms, attempt unauthorised access, or submit false information. Use of submitted contact data is governed by our Privacy Policy.',
          },
          displayOrder: 6,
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
        where: {
          pageId_sectionKey: { pageId: page.id, sectionKey: sec.sectionKey },
        },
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

    if (
      page.status === ContentStatus.PUBLISHED &&
      page.publishedSnapshotJson === null
    ) {
      const currentSections = await prisma.pageSection.findMany({
        where: { pageId: page.id },
        orderBy: [{ displayOrder: 'asc' }, { sectionKey: 'asc' }],
      });
      await prisma.websitePage.update({
        where: { id: page.id },
        data: {
          publishedSnapshotJson: {
            title: page.title,
            seoTitle: page.seoTitle,
            seoDescription: page.seoDescription,
            publishedAt: (page.publishedAt ?? now).toISOString(),
            sections: currentSections.map((sec) => ({
              sectionKey: sec.sectionKey,
              heading: sec.heading,
              subheading: sec.subheading,
              bodyJson: sec.bodyJson,
              displayOrder: sec.displayOrder,
              isVisible: sec.isVisible,
            })),
          } as object,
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
