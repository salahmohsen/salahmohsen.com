import type { Metadata } from 'next'
import { draftMode } from 'next/headers'
import Link from 'next/link'
import { notFound } from 'next/navigation'
import { ContactForm } from '@/components/site/ContactForm'
import { Arrow } from '@/components/site/Arrow'
import { ProjectMedia } from '@/components/site/WorkCard'
import { getProjectBySlug } from '@/lib/content'
import { defaults } from '@/lib/home'
import { ProjectBody } from '@/lib/richtext'
import { buildMetadata } from '@/lib/seo'

export const dynamic = 'force-dynamic'

type Props = { params: Promise<{ slug: string }> }

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const { slug } = await params
  const project = await getProjectBySlug(slug)
  if (!project) return {}
  return buildMetadata({
    seo: project.seo,
    fallbackTitle: project.title,
    fallbackDescription: project.summary,
    path: `/projects/${project.slug}`,
  })
}

export default async function ProjectPage({ params }: Props) {
  const { slug } = await params
  const project = await getProjectBySlug(slug)
  if (!project) notFound()
  const preview = (await draftMode()).isEnabled

  const facts = [
    ['Role', project.role],
    ['Engagement', project.engagement],
    ['Year', project.year ? String(project.year) : null],
    ['Client', project.client],
    ['With', project.collaborators],
  ].filter((entry): entry is [string, string] => Boolean(entry[1]))

  return (
    <article>
      {preview ? (
        <p className="wrap eyebrow" style={{ paddingTop: '1rem' }}>
          Draft preview · <Link href="/preview?exit=1">Exit preview</Link>
        </p>
      ) : null}
      <div className="wrap">
        <header className="case__head">
          <p className="eyebrow">
            <Link href="/#work">← Selected work</Link>
          </p>
          <h1>{project.title}</h1>
          <p className="case__summary">{project.summary}</p>
          <dl className="case__facts">
            {facts.map(([label, value]) => (
              <div key={label}>
                <dt>{label}</dt>
                <dd>{value}</dd>
              </div>
            ))}
            {project.services?.length ? (
              <div>
                <dt>Services</dt>
                <dd>{project.services.map((item) => item.name).join(', ')}</dd>
              </div>
            ) : null}
            {project.technologies?.length ? (
              <div>
                <dt>Built with</dt>
                <dd>{project.technologies.map((item) => item.name).join(', ')}</dd>
              </div>
            ) : null}
            {project.liveURL ? (
              <div>
                <dt>Live</dt>
                <dd>
                  <a href={project.liveURL} rel="noopener noreferrer" target="_blank">
                    Visit the site
                  </a>
                </dd>
              </div>
            ) : null}
          </dl>
        </header>

        <div className="case__cover" data-reveal>
          <ProjectMedia project={project} sizes="(max-width: 78rem) 100vw, 78rem" />
        </div>
      </div>

      {project.outcomes?.length ? (
        <section className="section" aria-labelledby="outcomes-title">
          <div className="wrap">
            <div className="section-head" data-reveal>
              <p className="eyebrow">Outcomes</p>
              <h2 id="outcomes-title">What changed.</h2>
            </div>
            <ul className="outcomes">
              {project.outcomes.map((item) => (
                <li key={item.id ?? item.statement} data-reveal>
                  {item.statement}
                </li>
              ))}
            </ul>
          </div>
        </section>
      ) : null}

      <section className="section">
        <div className="wrap">
          <div className="richtext" data-reveal>
            <ProjectBody data={project.body} />
          </div>
        </div>
      </section>

      <section className="section section--night" id="contact" aria-labelledby="contact-title">
        <div className="wrap contact">
          <div className="contact__side" data-reveal>
            <p className="eyebrow">Start a project</p>
            <h2 id="contact-title" className="section-title">
              Have something like this in mind?
            </h2>
            <p>Tell me what you are building. I reply by email.</p>
            <Link className="btn btn--ghost" href="/#work" style={{ width: 'fit-content' }}>
              More work <Arrow />
            </Link>
          </div>
          <div data-reveal>
            <ContactForm
              services={defaults.services.map((service) => service.title)}
              project={project.slug}
            />
          </div>
        </div>
      </section>
    </article>
  )
}
