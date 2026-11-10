import type { Metadata } from 'next'
import Image from 'next/image'
import Link from 'next/link'
import { Card } from '@/components/arc/card/card'
import { HeroSection } from '@/components/arc/blocks/hero-section/hero-section'
import { BilingualDemo } from '@/components/site/BilingualDemo'
import { ContactForm } from '@/components/site/ContactForm'
import { ProjectMedia } from '@/components/site/WorkCard'
import { getHomeContent, process } from '@/lib/home'
import styles from './home.module.css'

export const dynamic = 'force-dynamic'

export const metadata: Metadata = { alternates: { canonical: '/' } }

export default async function HomePage() {
  const home = await getHomeContent()
  const { profile } = home

  return (
    <>
      <HeroSection
        variant="split"
        title={home.headline}
        description={home.introduction}
        primaryAction={home.primaryAction}
        secondaryAction={{ label: 'Explore selected work', href: '/#work' }}
        meta={[home.availability, profile.location].filter((item): item is string => Boolean(item))}
        media={<BilingualDemo />}
      />

      <section className={styles.section} id="work" aria-labelledby="work-title">
        <div className={styles.container}>
          <h2 id="work-title" className={styles.heading}>
            Real products, with my role stated plainly.
          </h2>
          {home.projects.length ? (
            <div className={styles.work}>
              {home.projects.map((project) => (
                <Link key={project.id} href={`/projects/${project.slug}`} className={styles.workLink}>
                  <Card
                    title={project.title}
                    description={project.summary}
                    meta={[project.year, project.engagement, project.role].filter(Boolean).join(' · ')}
                    media={<ProjectMedia project={project} sizes="(max-width: 52rem) 100vw, 50vw" />}
                  />
                </Link>
              ))}
            </div>
          ) : (
            <p className={styles.muted}>
              Case studies are being written. Check back soon, or start a project below.
            </p>
          )}
        </div>
      </section>

      <section className={styles.section} id="services" aria-labelledby="services-title">
        <div className={styles.container}>
          <h2 id="services-title" className={styles.heading}>
            What you can hire me to build.
          </h2>
          <ul className={styles.columns}>
            {home.services.map((service) => (
              <li key={service.title}>
                <h3 className={styles.subheading}>{service.title}</h3>
                <p className={styles.muted}>{service.description}</p>
              </li>
            ))}
          </ul>
        </div>
      </section>

      <section className={styles.section} aria-labelledby="process-title">
        <div className={`${styles.container} ${styles.split}`}>
          <h2 id="process-title" className={styles.heading}>
            Four steps, and you stay in the loop for each.
          </h2>
          <ol className={styles.rows}>
            {process.map((step) => (
              <li key={step.title}>
                <h3 className={styles.subheading}>{step.title}</h3>
                <p className={styles.muted}>{step.text}</p>
              </li>
            ))}
          </ol>
        </div>
      </section>

      <section className={styles.section} id="about" aria-labelledby="about-title">
        <div className={`${styles.container} ${styles.split}`}>
          <div className={styles.aboutHead}>
            <h2 id="about-title" className={styles.heading}>
              A frontend engineer who owns the details.
            </h2>
            {profile.portrait?.url ? (
              <Image
                className={styles.portrait}
                src={profile.portrait.url}
                alt={profile.portrait.alt}
                width={profile.portrait.width ?? 800}
                height={profile.portrait.height ?? 1000}
                sizes="(max-width: 52rem) 80vw, 30vw"
                unoptimized
              />
            ) : null}
          </div>
          <div className={styles.aboutBody}>
            <p>
              {profile.bio ||
                'I work across the whole frontend: structure, content models, interaction, and the quality of every state in between.'}
            </p>
            {home.experience.length ? (
              <ul className={styles.rows}>
                {home.experience.map((item) => (
                  <li key={item.id ?? item.company}>
                    <h3 className={styles.subheading}>
                      {item.role}, {item.company}
                    </h3>
                    <p className={styles.muted}>{[item.period, item.summary].filter(Boolean).join(' · ')}</p>
                  </li>
                ))}
              </ul>
            ) : null}
          </div>
        </div>
      </section>

      <section className={styles.section} id="contact" aria-labelledby="contact-title">
        <div className={`${styles.container} ${styles.split}`}>
          <div className={styles.contactCopy}>
            <h2 id="contact-title" className={styles.heading}>
              Tell me what you are building.
            </h2>
            <p className={styles.muted}>{home.contactIntroduction}</p>
            {profile.email ? <a href={`mailto:${profile.email}`}>{profile.email}</a> : null}
          </div>
          <ContactForm services={home.services.map((service) => service.title)} />
        </div>
      </section>
    </>
  )
}
