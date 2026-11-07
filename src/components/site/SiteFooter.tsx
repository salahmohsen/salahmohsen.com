import type { Profile } from '@/payload-types'

export function SiteFooter({
  email,
  location,
  links,
  resumeUrl,
}: {
  email: string | null
  location: string | null
  links: NonNullable<Profile['socialLinks']>
  resumeUrl: string | null
}) {
  return (
    <footer className="footer">
      <div className="wrap footer__grid">
        <p>
          © {new Date().getFullYear()} Salah Mohsen{location ? ` · ${location}` : ''}
        </p>
        <ul>
          {email ? (
            <li>
              <a href={`mailto:${email}`}>{email}</a>
            </li>
          ) : null}
          {links.map((link) => (
            <li key={link.id ?? link.url}>
              <a href={link.url} rel="noopener noreferrer" target="_blank">
                {link.label}
              </a>
            </li>
          ))}
          {resumeUrl ? (
            <li>
              <a href={resumeUrl}>Résumé (PDF)</a>
            </li>
          ) : null}
        </ul>
      </div>
    </footer>
  )
}
