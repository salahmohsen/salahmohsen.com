import type { Metadata } from 'next'
import Image from 'next/image'
import Link from 'next/link'
import { Arrow } from '@/components/site/Arrow'
import { ContactForm } from '@/components/site/ContactForm'
import { Hero } from '@/components/site/Hero'
import { WorkCard } from '@/components/site/WorkCard'
import { getHomeContent, process } from '@/lib/home'

export const dynamic = 'force-dynamic'

export const metadata: Metadata = { alternates: { canonical: '/' } }

export default async function HomePage() {
  const home = await getHomeContent()
  const { profile } = home

  return (
    <>
      <Hero
        headline={home.headline}
        introduction={home.introduction}
        action={home.primaryAction}
        availability={home.availability}
      />

      <section className="section" id="work" aria-labelledby="work-title">
        <div className="wrap">
          <div className="section-head" data-reveal>
            <p className="eyebrow">Selected work</p>
            <h2 id="work-title">Real products, with my role stated plainly.</h2>
          </div>
          {home.projects.length ? (
            <div className="work-grid">
              {home.projects.map((project, index) => (
                <WorkCard key={project.id} project={project} index={index} />
              ))}
            </div>
          ) : (
            <p className="empty">Case studies are being written. Check back soon, or start a project below.</p>
          )}
        </div>
      </section>

      <section className="section section--night" id="services" aria-labelledby="services-title">
        <div className="wrap">
          <div className="section-head" data-reveal>
            <p className="eyebrow">Services</p>
            <h2 id="services-title">What you can hire me to build.</h2>
          </div>
          <div className="services">
            {home.services.map((service, index) => (
              <article
                className="service"
                key={service.title}
                data-reveal
                style={{ ['--delay' as string]: `${index * 90}ms` }}
              >
                <h3>{service.title}</h3>
                <p>{service.description}</p>
              </article>
            ))}
          </div>
        </div>
      </section>

      <section className="section" aria-labelledby="process-title">
        <div className="wrap">
          <div className="section-head" data-reveal>
            <p className="eyebrow">How an engagement works</p>
            <h2 id="process-title">Four steps, and you stay in the loop for each.</h2>
          </div>
          <ol className="steps">
            {process.map((step, index) => (
              <li
                className="step"
                key={step.title}
                data-reveal
                style={{ ['--delay' as string]: `${index * 80}ms` }}
              >
                <h3>{step.title}</h3>
                <p>{step.text}</p>
              </li>
            ))}
          </ol>
        </div>
      </section>

      <section className="section" id="about" aria-labelledby="about-title">
        <div className="wrap about">
          {profile.portrait?.url ? (
            <div className="portrait" data-reveal>
              <Image
                src={profile.portrait.url}
                alt={profile.portrait.alt}
                width={profile.portrait.width ?? 800}
                height={profile.portrait.height ?? 1000}
                sizes="(max-width: 52rem) 80vw, 30vw"
                unoptimized
              />
            </div>
          ) : (
            <div className="section-head" data-reveal>
              <p className="eyebrow">About</p>
              <h2 id="about-title">A frontend engineer who owns the details.</h2>
            </div>
          )}
          <div className="about__text" data-reveal>
            {profile.portrait?.url ? <h2 className="sr-only" id="about-title">About Salah</h2> : null}
            <p>
              {profile.bio ||
                'I work across the whole frontend: structure, content models, interaction, and the quality of every state in between.'}
            </p>
            {home.experience.length ? (
              <ul className="facts">
                {home.experience.map((item) => (
                  <li className="fact" key={item.id ?? item.company}>
                    <span className="eyebrow">{item.period}</span>
                    <span>
                      <b>
                        {item.role}, {item.company}
                      </b>
                      {item.summary ? <small>{item.summary}</small> : null}
                    </span>
                  </li>
                ))}
              </ul>
            ) : null}
          </div>
        </div>
      </section>

      <section className="section section--night" id="contact" aria-labelledby="contact-title">
        <div className="wrap contact">
          <div className="contact__side" data-reveal>
            <p className="eyebrow">Start a project</p>
            <h2 id="contact-title" className="section-title">
              Tell me what you are building.
            </h2>
            <p>{home.contactIntroduction}</p>
            {profile.email ? (
              <a className="contact__mail" href={`mailto:${profile.email}`}>
                {profile.email}
              </a>
            ) : null}
            <Link className="btn btn--ghost" href="/#work" style={{ width: 'fit-content' }}>
              Review the work first <Arrow />
            </Link>
          </div>
          <div data-reveal>
            <ContactForm services={home.services.map((service) => service.title)} />
          </div>
        </div>
      </section>
    </>
  )
}
