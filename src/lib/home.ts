import 'server-only'
import { getHomepage, getProfile, getPublishedProjects, type PublicProject } from '@/lib/content'
import type { DeveloperHomepage, Media, Profile } from '@/payload-types'

/**
 * Proposed working copy from docs/planning/03-portfolio-references.md. It is shown only until
 * the CMS holds real content, and it makes no claims about delivery times or results.
 */
export const defaults = {
  headline: 'I build websites and product interfaces that your team can grow.',
  introduction:
    "I'm Salah, a frontend engineer in Cairo. I help teams launch polished web products, CMS websites, and English–Arabic experiences.",
  primaryAction: { label: 'Start a project', href: '/#contact' },
  services: [
    {
      title: 'CMS websites',
      description:
        'Marketing and portfolio sites your team edits without a developer: structured content, drafts, previews, and fast pages.',
    },
    {
      title: 'Product interfaces and dashboards',
      description:
        'Forms, data tables, permissions, and the awkward states real users reach, built as components your team can keep extending.',
    },
    {
      title: 'English–Arabic interfaces',
      description:
        'Right-to-left layout, mirrored components, and Arabic typography treated as part of the design, not a late patch.',
    },
  ],
}

export const process = [
  {
    title: 'Brief',
    text: 'You describe the product, the audience, and what has to change. I read what exists and ask what is unclear.',
  },
  {
    title: 'Scope',
    text: 'We agree what ships first, what waits, and what each side is responsible for. You approve it in writing.',
  },
  {
    title: 'Build',
    text: 'You see working pages early and often on a private preview, so decisions happen against real screens.',
  },
  {
    title: 'Handover',
    text: 'Your team gets the code, the CMS, and a walkthrough, and can publish and extend it without me.',
  },
]

export const mediaOf = (value: number | Media | null | undefined): Media | null =>
  value && typeof value === 'object' ? value : null

/** The seed placeholder is a 1px image. Treat anything this small as "no real image". */
export const realImage = (value: number | Media | null | undefined): Media | null => {
  const media = mediaOf(value)
  return media?.url && (media.width ?? 0) > 16 ? media : null
}

export type HomeContent = {
  headline: string
  introduction: string
  primaryAction: { label: string; href: string }
  services: { title: string; description: string }[]
  experience: NonNullable<DeveloperHomepage['experience']>
  availability: string | null
  contactIntroduction: string
  projects: PublicProject[]
  profile: Pick<Profile, 'name' | 'bio' | 'email' | 'location' | 'timeZone'> & {
    portrait: Media | null
    resume: Media | null
    socialLinks: NonNullable<Profile['socialLinks']>
  }
}

export async function getHomeContent(): Promise<HomeContent> {
  const home: DeveloperHomepage | null = await getHomepage().catch((): null => null)
  const profile: Profile | null = await getProfile().catch((): null => null)
  const all: PublicProject[] = await getPublishedProjects().catch((): PublicProject[] => [])

  const curated = (home?.selectedProjects ?? []).filter(
    (project): project is PublicProject => typeof project === 'object',
  )
  const projects = curated.length ? curated : all

  return {
    headline: home?.headline || defaults.headline,
    introduction: home?.introduction || defaults.introduction,
    primaryAction: {
      label: home?.primaryAction?.label || defaults.primaryAction.label,
      href: home?.primaryAction?.href || defaults.primaryAction.href,
    },
    services: home?.services?.length
      ? home.services.map(({ title, description }) => ({ title, description }))
      : defaults.services,
    experience: home?.experience ?? [],
    availability: home?.availability || null,
    contactIntroduction:
      home?.contactIntroduction ||
      'Tell me what you are building and what has to change. I read every message and reply by email.',
    projects,
    profile: {
      name: profile?.name || 'Salah Mohsen',
      bio: profile?.bio ?? null,
      email: profile?.email ?? null,
      location: profile?.location ?? 'Cairo',
      timeZone: profile?.timeZone ?? null,
      portrait: realImage(profile?.portrait),
      resume: mediaOf(profile?.resume),
      socialLinks: profile?.socialLinks ?? [],
    },
  }
}
