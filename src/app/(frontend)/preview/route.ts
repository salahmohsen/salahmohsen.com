import configPromise from '@payload-config'
import { draftMode, headers } from 'next/headers'
import { redirect } from 'next/navigation'
import { getPayload } from 'payload'

const slugPattern = /^[a-z0-9]+(?:-[a-z0-9]+)*$/

/** Turns on Next draft mode for signed-in CMS users, then opens the project. `?exit=1` turns it off. */
export async function GET(request: Request) {
  const { searchParams } = new URL(request.url)
  const draft = await draftMode()

  if (searchParams.has('exit')) {
    draft.disable()
    redirect('/')
  }

  const payload = await getPayload({ config: configPromise })
  const { user } = await payload.auth({ headers: await headers() })
  if (!user) return new Response('Sign in to the CMS to preview drafts.', { status: 401 })

  const slug = searchParams.get('slug') ?? ''
  if (searchParams.get('collection') !== 'projects' || !slugPattern.test(slug)) {
    return new Response('Unknown preview target.', { status: 400 })
  }
  draft.enable()
  redirect(`/projects/${slug}`)
}
