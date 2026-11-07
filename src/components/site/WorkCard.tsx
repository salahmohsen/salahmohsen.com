import Image from 'next/image'
import Link from 'next/link'
import { realImage } from '@/lib/home'
import type { PublicProject } from '@/lib/content'
import { Arrow } from './Arrow'

export function ProjectMedia({ project, sizes }: { project: PublicProject; sizes: string }) {
  const cover = realImage(project.cover)
  if (cover?.url) {
    return (
      <Image
        src={cover.url}
        alt={cover.alt}
        width={cover.width ?? 1600}
        height={cover.height ?? 1200}
        sizes={sizes}
        unoptimized
      />
    )
  }
  return (
    <div className="plate" aria-hidden="true">
      <span>{project.title.slice(0, 2)}</span>
    </div>
  )
}

export function WorkCard({ project, index }: { project: PublicProject; index: number }) {
  const meta = [project.year, project.engagement, project.role].filter(Boolean)
  return (
    <Link
      className="work-card"
      href={`/projects/${project.slug}`}
      data-reveal
      style={{ ['--delay' as string]: `${Math.min(index, 3) * 80}ms` }}
    >
      <div className="work-card__media">
        <ProjectMedia project={project} sizes="(max-width: 52rem) 100vw, 55vw" />
      </div>
      <div>
        <p className="eyebrow work-card__meta">
          {meta.map((item) => (
            <span key={String(item)}>{item}</span>
          ))}
        </p>
        <h3>{project.title}</h3>
        <p>{project.summary}</p>
        <span className="work-card__more">
          Read the case study <Arrow />
        </span>
      </div>
    </Link>
  )
}
